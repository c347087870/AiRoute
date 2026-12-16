/**
 * 豆包工作的服务端事件流。
 *
 * 它给的不是 OpenAI 的 SSE，而是一套带补丁语义的事件：
 *  - FULL_MSG_NOTIFY / STREAM_MSG_NOTIFY：整块消息
 *  - STREAM_CHUNK：带 patch_op 的增量补丁
 *  - CHUNK_DELTA：只给文字的最短增量，靠上一块的上下文
 *  - SSE_ACK / SSE_REPLY_END：会话确认与结束
 *
 * 文本以 block 为单位（block_type 10000 正文 / 10040 思考），
 * 所以必须维护 block 表做增量拼接，不能简单地把文本串起来。
 */
const {  ProviderError, upstreamError  } = require('./errors.js')
/** 只解析 data: 行的事件流 */
/**
 * 单次读的超时。只要还在收数据就一直续期，真正卡住才断。
 *
 * 之前用的是覆盖整个请求的 180 秒硬超时，长回复（生成代码、长文档）
 * 会被从中间掐断，用户拿到半截内容。改成空闲超时之后：
 * 模型一直在吐数据就不会被打断，上游真的没动静了才超时。
 */
const IDLE_TIMEOUT_MS = 90_000

async function* events(response) {
  if (!response.body) throw new ProviderError('豆包返回了空事件流。', 502, 'empty_stream')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      // 每次 read 都有独立的超时；收到数据就进入下一轮重新计时。
      // 这样「慢但一直在动」的流不会被误杀，「完全不动」的流才会超时。
      let timer
      const idle = new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new ProviderError(`豆包上游超过 ${IDLE_TIMEOUT_MS / 1000} 秒没有新数据，已中断。`, 504, 'upstream_idle')),
          IDLE_TIMEOUT_MS,
        )
      })
      let chunk
      try {
        chunk = await Promise.race([reader.read(), idle])
      } finally {
        clearTimeout(timer)
      }
      const { done, value } = chunk
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let cut
      while ((cut = nextEventEnd(buffer)) !== -1) {
        const raw = buffer.slice(0, cut.start)
        buffer = buffer.slice(cut.end)
        const event = parseEvent(raw)
        if (event) yield event
      }
    }
    buffer += decoder.decode()
    const tail = parseEvent(buffer)
    if (tail) yield tail
  } finally {
    try { await reader.cancel() } catch { /* 已结束 */ }
    try { reader.releaseLock() } catch { /* 已释放 */ }
  }
}

/**
 * 找下一个事件结束位置。
 *
 * SSE 规范里行结束符可以是 CRLF、LF 或单独的 CR，事件之间用空行分隔，
 * 所以三种组合都要认。只按 "\n\n" 切会在 CRLF 源上漏事件。
 */
function nextEventEnd(buffer) {
  const lf = buffer.indexOf('\n\n')
  const crlf = buffer.indexOf('\r\n\r\n')
  const cr = buffer.indexOf('\r\r')

  let start = -1
  let end = -1
  if (crlf >= 0) { start = crlf; end = crlf + 4 }
  if (cr >= 0 && (start < 0 || cr < start)) { start = cr; end = cr + 2 }
  if (lf >= 0 && (start < 0 || lf < start)) { start = lf; end = lf + 2 }
  return start < 0 ? -1 : { start, end }
}

/**
 * 取出一个消息里的块数组。
 *
 * 上游有两种给法：直挂 `content_block`，或者放在 `content` 里、是一段 JSON 编码
 * 的块数组。只认前者会漏掉整条消息，所以两种都要看。
 * `content` 是纯文本时包成一个文本块，不要当空处理。
 */
function blocksOf(holder) {
  if (!holder || typeof holder !== 'object') return []
  if (Array.isArray(holder.content_block)) return holder.content_block
  const raw = holder.content
  if (Array.isArray(raw)) return raw
  // content 可能是再包一层的对象，块挂在它下面
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.content_block)) return raw.content_block
    return []
  }
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text)
        if (Array.isArray(parsed)) return parsed
      } catch { /* 不是块数组，按纯文本处理 */ }
    }
    if (text) return [{ content: { text_block: { text: raw } } }]
  }
  return []
}

function parseEvent(raw) {
  if (!raw.trim()) return undefined
  let name = 'message'
  const data = []
  // 三种行结束符都可能出现，统一成 \n 再按行处理
  for (const line of raw.split(/\r\n|\r|\n/)) {
    if (line.startsWith('event:')) name = line.slice(6).trim()
    else if (line.startsWith('data:')) data.push(line.slice(5).trim())
  }
  return { event: name, data: data.join('\n') }
}

/**
 * 把豆包事件流翻译成 { content } / { reasoning_content } 增量。
 *
 * 只连发一个块、且服务端已经在流里报错时，这里抛出对应状态码，
 * 让网关能按 401 / 429 做故障切换而不是当成空回复。
 */
async function* readDoubao(response, signal, observe = async () => {}, onUsage = undefined) {
  const type = response.headers.get('content-type') || ''
  if (!type.includes('text/event-stream')) {
    const text = await response.text()
    let payload
    try { payload = JSON.parse(text) } catch { payload = { message: text.slice(0, 300) } }
    throw upstreamError(payload)
  }

  const blocks = new Map()
  let finished = false
  let produced = false
  // 上游在 patch_object=50 里给的真实 token 用量，流结束时交出去
  let reported

  function* apply(messageId, updates, operation = 2) {
    for (const block of updates || []) {
      if (!block?.block_id) throw new ProviderError('豆包内容块缺少标识。', 502, 'invalid_stream')
      const key = `${messageId}:${block.block_id}`
      const prior = blocks.get(key)
      const type = block.patch_type ?? operation
      if (type === 3 || block.is_deleted) {
        if (prior?.text) throw new ProviderError('豆包撤回了已发送的内容。', 502, 'replaced_stream')
        blocks.delete(key)
        continue
      }
      if (type !== 1 && type !== 2) throw new ProviderError(`未知的内容块操作 ${type}。`, 502, 'invalid_stream')

      const current = { ...prior, ...block, text: prior?.text ?? '' }
      blocks.set(key, current)
      const text = block.content?.text_block?.text
      if (text === undefined) continue
      if (typeof text !== 'string') throw new ProviderError('豆包文本字段类型发生变化。', 502, 'invalid_stream')

      const next = type === 1 ? current.text + text : text
      if (!next.startsWith(current.text)) throw new ProviderError('豆包改写了已发送的内容。', 502, 'replaced_stream')
      const delta = next.slice(current.text.length)
      current.text = next
      if (!delta) continue

      // 沿 parent 链判断这块属于正文还是思考
      let reasoning = current.block_type === 10040
      let parent = current
      const seen = new Set()
      while (parent.parent_id) {
        if (seen.has(parent.parent_id)) throw new ProviderError('豆包内容块父级成环。', 502, 'invalid_stream')
        seen.add(parent.parent_id)
        parent = blocks.get(`${messageId}:${parent.parent_id}`)
        if (!parent) break
        reasoning ||= parent.block_type === 10040
      }
      produced = true
      yield reasoning ? { reasoning_content: delta } : { content: delta }
    }
  }

  let lastChunk
  for await (const event of events(response)) {
    signal?.throwIfAborted()
    if (event.event === 'gateway-error') throw upstreamError(safeJson(event.data))
    const data = safeJson(event.data)
    await observe(event.event, data)

    if (event.event === 'STREAM_ERROR' || data.error_code || data.error_details?.has_error) {
      throw upstreamError({ ...data, message: data.error_msg || data.error_details?.error_message })
    }
    if (event.event === 'SSE_REPLY_END' && data.end_type === 3) { finished = true; break }
    if (event.event === 'FULL_MSG_NOTIFY' && data.message?.user_type === 2) {
      yield* apply(data.message.message_id, blocksOf(data.message))
    }
    if (event.event === 'STREAM_MSG_NOTIFY') {
      yield* apply(data.meta.message_id, blocksOf(data.content))
    }
    if (event.event === 'STREAM_CHUNK') {
      for (const patch of data.patch_op || []) {
        // patch_object=50 是上游的附注（token 用量、性能标记），不是内容块。
        // 这里把 context_window_usage 记下来交给调用方——它是上游真实的 token 数，
        // 比我们按字符估算的准得多。
        if (patch.patch_object === 50) {
          const ext = patch.patch_value?.ext
          const rawUsage = ext?.context_window_usage
          if (rawUsage) {
            try { reported = JSON.parse(rawUsage) } catch { /* 格式变了就当没有 */ }
          }
          continue
        }
        if (patch.patch_object !== 1) continue
        yield* apply(data.message_id, patch.patch_value.content_block, patch.patch_type)
        const blocks_ = patch.patch_value.content_block
        if (blocks_?.length === 1) lastChunk = { message: data.message_id, block: blocks_[0] }
      }
    }
    if (event.event === 'CHUNK_DELTA') {
      if (!lastChunk?.block?.content?.text_block) throw new ProviderError('豆包增量缺少文本块上下文。', 502, 'invalid_stream')
      yield* apply(lastChunk.message, [{ ...lastChunk.block, patch_type: 1, content: { text_block: data } }], 1)
    }
  }

  if (!finished) throw new ProviderError('豆包事件流提前结束。', 502, 'incomplete_stream')
  if (!produced) throw new ProviderError('豆包事件流没有回复正文。', 502, 'empty_stream')
  // 把上游报的真实用量交出去。它比按字符估算的准：里面还包含豆包自己
  // 拼上去的系统提示词和上下文（约 1.2 万 token），估算看不到这部分。
  if (reported && onUsage) onUsage(reported)
}

function safeJson(text) {
  if (!text) return {}
  try { return JSON.parse(text) } catch { return { message: text.slice(0, 300) } }
}


module.exports = { readDoubao }
