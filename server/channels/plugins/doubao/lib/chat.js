/**
 * chat completions 端点。
 *
 * 一个请求就是一个新的豆包临时会话：begin 建记录，SSE_ACK 记下 conversation_id，
 * 结束时（成功、报错、被取消都算）调删除接口并核对结果。这样调用方用 Agent
 * 跑一天下来，豆包客户端的侧边栏不会被塞满几百条「未知对话」。
 */
const {  randomUUID  } = require('node:crypto')
const {  prepareRequest, upstreamBody, decodeReply  } = require('./protocol.js')
const {  readDoubao  } = require('./stream.js')
const {  selectModel  } = require('./models.js')
const {  ProviderError, errorResponse, quotaWallError  } = require('./errors.js')
const {  probeQuotaWall  } = require('./quota-wall.js')
const {  BASE, traceId  } = require('./session.js')
const {  ConversationLease, deleteConversation  } = require('./lease.js')
const {  openVerifyWindow, autoWindowEnabled, verifyHint  } = require('./verify.js')
const {  ConversationRegistry, conversationKey  } = require('./context.js')
const {  uploadImage  } = require('./image.js')
const {  loadImage  } = require('./image-source.js')
const {  responsesToChat, chatToResponses, responsesEventStream  } = require('./responses.js')
const {  saveDiagnostic, pruneDiagnostics  } = require('./diag.js')
async function chat(session, input, init = {}) {
  const request = new Request(input, init)
  const url = new URL(request.url)
  if (url.origin !== BASE || request.method !== 'POST') {
    return errorResponse(new ProviderError('插件只接受发往豆包网关的 POST 请求。', 400, 'unsupported_endpoint'))
  }
  // magpie 会把 Responses API 的请求原样转过来（Codex 的 wire_api = "responses"）。
  // 我们的上游是 chat completions 形状，所以这里换个解析器，后续流程完全一样。
  const isResponses = url.pathname.replace(/\/+$/, '').endsWith('/responses')

  const abort = new AbortController()
  // 只跟随客户端断开，不设整个请求的硬超时。
  //
  // 之前这里挂了 AbortSignal.timeout(180_000)，会把长回复从中间掐断——
  // 生成大段代码或长文档时经常超过 3 分钟，用户拿到半截内容还不知道为什么。
  // 现在把「卡住」的判断交给读流那一侧（lib/stream.mjs 的空闲超时）：
  // 只要上游还在吐数据就一直续期，真的没动静了才断。
  // 建连阶段的超时仍由 session.request 里的 fetch 超时兜底。
  const signal = AbortSignal.any([request.signal, abort.signal])
  let lease
  let upstream
  let prepared
  // 分段计时：40 秒首字这种问题，光看总耗时没法定位是卡在哪一段。
  // 各段都记下来，慢的时候一眼能看出是上传、建会话还是等模型生成。
  const timeline = { started: Date.now() }
  const mark = (name) => { timeline[name] = Date.now() - timeline.started }

  try {
    let body
    try { body = await request.json() }
    catch (cause) { throw new ProviderError(`请求不是合法 JSON：${cause.message}`, 400, 'invalid_json', { cause }) }
    // 渠道测试 / 巡检的一次性调用（provider 从 request.ephemeral 透传过来的标记）。
    // 这类调用不该在用户侧边栏留会话，也不该进会话复用登记，走完由 lease.finish() 删掉。
    const ephemeral = body?._airoute_ephemeral === true

    // Codex 走 Responses 协议时传的是 input 而不是 messages，先折成 chat 形状
    if (isResponses) body = responsesToChat(body)

    prepared = prepareRequest(body)
    await session.ready(signal)
    mark('sessionReady')

    // 刚被要求过人工验证就直接返回，不再打上游。
    // 验证没过之前每多打一次都可能让解除时间推后，客户端重试时尤其明显。
    let left = session.challengeLeft?.() ?? 0
    if (left > 0) {
      const minutes = Math.ceil(left / 60_000)
      // 默认不自动弹窗口（issue #24）。只在用户显式开了 DOUBAO_VERIFY_WINDOW=auto 时才开。
      if (autoWindowEnabled()) openVerifyWindow(session).catch(() => {})
      // 不带 refused：让 magpie 继续试这个供应商的其他账号。
      // 冷却按账号记，被限的这个在本地挡住，其他账号不受影响。
      throw new ProviderError(
        `豆包风控冷却中（约 ${minutes} 分钟后自动恢复）。${verifyHint(session)}`,
        403, 'captcha_required',
      )
    }

    const catalog = await session.models(signal)
    mark('models')
    const selected = selectModel(catalog, prepared.request)

    // 查这个对话前缀有没有可复用的会话。命中就只发新内容，历史交给服务端——
    // 这是命中上游缓存的关键：新建会话时整段历史每次都要重算。
    // 之前这里永远是新建，所以缓存命中率恒为 0%。
    const registry = new ConversationRegistry(session)
    const { key: ctxKey } = conversationKey(prepared.conversation, selected)
    const reuse = await registry.get(ctxKey)
    if (reuse) mark('ctxReuse')
    // 复用时要接着上次的序号；新建从 0 起
    const lastIndex = reuse?.messageIndex ?? 0
    // 上游在流末尾报的真实 token 用量，拿到就用它，拿不到再退回估算
    let upstreamUsage

    // 有图片就先上传，拿到 attachment 再拼进消息
    let attachments = []
    if (prepared.images?.length) {
      attachments = await Promise.all(prepared.images.map(async (url) => {
        const image = await loadImage(url)
        return uploadImage(session, image, signal)
      }))
      mark('imagesUploaded')
    }

    upstream = upstreamBody(session, prepared, selected, attachments, reuse)
    // 这一轮实际发给上游的字符数。复用会话时只有新内容，远小于完整 prompt，
    // 两者的差值就是服务端已持有、不用重算的部分。
    const sentChars = upstream.messages[0].content_block
      .filter((b) => b.block_type === 10000)
      .reduce((n, b) => n + (b.content?.text_block?.text?.length ?? 0), 0)

    // 串行：同一账号同一时刻只跑一个对话会话。
    // 并发打上游既容易触发风控，也会让会话清理互相干扰。
    // 锁只覆盖「建会话 + 拿到响应头」，读流时不占锁，否则一个长回复会把队列堵死。
    lease = new ConversationLease(session, upstream, reuse)
    const response = await session.exclusive(async () => {
      await lease.begin()
      mark('leaseBegin')
      return session.request('/chat/completion', upstream, signal, {}, {
        Accept: 'text/event-stream',
        'x-flow-trace': traceId(),
        'last-event-id': 'undefined',
      })
    })
    mark('upstreamHeaders')

    async function* tracked() {
      let failure
      let firstDelta = true
      // 本轮的 conversation_id。流跑完后用它算下一轮的查询键并释放租约，
      // 所以要在循环里收集，不能只写在 SSE_ACK 回调里。
      let ackedId = reuse?.conversationId
      let rawContent = ''
      // 额度墙探测：墙文是 200 正文，不拦就会当成正常回复发出去，
      // magpie 看到 200 就不换号，整个会话卡在同一句话上。
      let wallProbe = ''
      let wallProbing = true
      try {
        for await (const delta of readDoubao(response, signal, (event, data) => {
          lease.observe(event, data)
          if (event === 'SSE_ACK') {
            const id = String(data?.ack_client_meta?.conversation_id ?? '')
            if (/^[1-9]\d*$/.test(id)) ackedId = id
          }
        }, (usage) => { upstreamUsage = usage })) {
          if (firstDelta) { mark('upstreamFirstDelta'); firstDelta = false }
          // 判定阶段：先攒一小段，认定是墙就抛 429，认定不是就原样放行。
          // 「确定不是」要立刻放出去，不然正常回复提到「额度」会一直被缓冲，
          // 首字延迟变成整个生成时长——那比墙文本身还糟。
          if (wallProbing && delta.content) {
            wallProbe += delta.content
            const probe = probeQuotaWall(wallProbe)
            if (probe.wall) throw quotaWallError(wallProbe)
            if (!probe.hold) {
              wallProbing = false
              rawContent += wallProbe
              yield { ...delta, content: wallProbe }
              wallProbe = ''
            }
            continue
          }
          rawContent += delta.content ?? ''
          yield delta
        }

        // 流结束了还有没放出去的探测前缀：它不是墙（是墙早抛了），原样发。
        if (wallProbe) {
          rawContent += wallProbe
          yield { content: wallProbe }
          wallProbe = ''
        }

        // 流正常结束：把本轮回复补进对话，用它算下一轮的查询键。
        //
        // 之前是拿本轮的查询键 ctxKey 直接存。那个键只覆盖到上一条 assistant
        // 为止，而下一轮带着新 user 来查时前缀往前推了一格，算出来是另一个
        // 键，于是永远不命中——这就是复用从没生效过的根因。
        // 现在存「含本轮回复」对应的那个键，与下一轮查询结果严格相等。
        if (ackedId && !ephemeral) {
          let reply
          try { reply = decodeReply(rawContent, prepared) }
          catch { reply = { role: 'assistant', content: rawContent } }
          const assistantEntry = {
            role: 'assistant',
            content: reply?.content ?? '',
            ...(reply?.tool_calls?.length ? { tool_calls: reply.tool_calls } : {}),
          }
          const { key: nextKey } = conversationKey([...prepared.conversation, assistantEntry], selected)
          if (nextKey !== 'empty') {
            // 同一句单轮测试重复跑时每次都落在同一个 nextKey 上，直接覆盖会丢掉
            // 旧记录：那条服务端会话再也查不到、也永远删不掉，侧边栏里就是一堆
            // 重复的「ping测试」。覆盖前先记下旧的，换个会话后顺手删掉。
            const previous = await registry.get(nextKey).catch(() => undefined)
            await registry.put(nextKey, {
              conversationId: ackedId,
              messageIndex: lastIndex + 2,
            }).catch(() => {})
            // 复用命中后旧键没用了（前缀已经往前推进），清掉免得堆积
            if (reuse && ctxKey !== nextKey) await registry.delete(ctxKey)
            // 把会话所有权交给 registry。不能再走 lease.finish() 的服务端删除，
            // 否则下一轮拿着 id 过去，服务端那边已经删掉了。
            await lease.release()
            if (previous?.conversationId && String(previous.conversationId) !== String(ackedId)) {
              deleteConversation(session, previous.conversationId).catch(() => {})
            }
            // 淘汰过期/超量记录时顺手清服务端会话，别留着没人用的会话
            registry.prune((record) => deleteConversation(session, record.conversationId)).catch(() => {})
          }
        }
      } catch (error) {
        failure = error
        // 复用的会话出错说明这条链废了，清掉键下一轮重新建；服务端那条也跟着删掉，
        // 不然它就从侧边栏里多出来一条谁也认不回的孤儿会话
        if (reuse) {
          registry.delete(ctxKey).catch(() => {})
          deleteConversation(session, reuse.conversationId).catch(() => {})
        }
        // 被风控拦一次就进入冷却，后面的请求别再往上撞
        if (error?.code === 'captcha_required') {
          session.noteChallenge?.()
          // 默认不自动开窗（issue #24）：agent 在后台跑时用户不在电脑前，
          // 突然弹出一个浏览器很打扰。只在显式开启时才开。
          if (autoWindowEnabled()) openVerifyWindow(session).catch(() => {})
        }
        throw error
      } finally {
        mark('streamEnd')
        logTimeline(timeline, prepared, '完成')
        // release() 之后 started 已是 false，这里不会重复清理
        await lease.finish(failure)
      }
    }

    const source = tracked()
    const meta = { id: `chatcmpl-${randomUUID()}`, created: Math.floor(Date.now() / 1000), model: prepared.request.model }

    if (!prepared.request.stream) {
      let content = ''
      let reasoning = ''
      for await (const delta of source) {
        content += delta.content ?? ''
        reasoning += delta.reasoning_content ?? ''
      }
      const message = decodeReply(content, prepared)
      if (reasoning) message.reasoning_content = reasoning
      const completion = {
        id: meta.id,
        object: 'chat.completion',
        created: meta.created,
        model: meta.model,
        choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
        usage: buildUsage(prepared, content + reasoning, upstreamUsage, sentChars),
      }
      if (isResponses) return Response.json(chatToResponses(completion, meta.model))
      return Response.json(completion)
    }

    if (isResponses) {
      const finalUsage = (text) => {
        const u = buildUsage(prepared, text, upstreamUsage, sentChars)
        return {
          input_tokens: u.prompt_tokens,
          output_tokens: u.completion_tokens,
          total_tokens: u.total_tokens,
          ...(u.prompt_tokens_details ? { input_tokens_details: u.prompt_tokens_details } : {}),
        }
      }
      // 把 prepared 和 decodeReply 传进去：带工具的请求要收完整段才能解析 tool_calls，
      // 之前这里直接把原始增量当正文发，工具调用的 JSON 会原样出现在正文里。
      return new Response(responsesEventStream(meta, source, finalUsage, prepared, decodeReply), {
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' },
      })
    }

    return sseResponse(source, meta, prepared, abort, () => upstreamUsage, sentChars)
  } catch (error) {
    abort.abort()
    // 建会话/拉响应头阶段被风控拦下（还没走到读流）同样要进冷却，
    // 否则同一进程里的重试会立刻再撞一次上游，把解除时间往后推。
    if (error?.code === 'captcha_required') session.noteChallenge?.()
    // Issue #8：上游 400 invalid_param 时把请求体（脱敏）落盘，便于定位被拒的参数。
    // 只记上游明确拒绝的情况，本地校验错误不记。
    if (error?.status === 400 && upstream && prepared) {
      const file = await saveDiagnostic(error, upstream, prepared, session)
      if (file) await pruneDiagnostics()
    }
    mark('failed')
    // 失败时把时间线打出来：卡在哪一段只有分段的数字能说清
    logTimeline(timeline, prepared, '失败')
    try { await lease?.finish(error) }
    catch (cleanupError) { return errorResponse(cleanupError) }
    return errorResponse(error)
  }
}

/**
 * 分段耗时打到日志。
 *
 * 只在慢的时候打：正常几秒的请求不需要噪音，超过 10 秒才有参考价值。
 * 40 秒首字这种反馈，光看「总耗时 40s」定位不了任何东西——
 * 得知道是卡在上传、建会话，还是在等模型吐第一个字。
 */
function logTimeline(timeline, prepared, tag) {
  const total = Date.now() - timeline.started
  if (total < 10_000 && tag !== '失败') return

  const segs = Object.entries(timeline)
    .filter(([k]) => k !== 'started')
    .map(([k, v]) => `${k}=${v}ms`)
    .join(' ')

  const extra = [
    prepared?.images?.length ? `图片 ${prepared.images.length} 张` : '',
    prepared?.prompt ? `prompt ${prepared.prompt.length} 字符` : '',
  ].filter(Boolean).join('，')

  console.warn(`[doubao] 请求${tag} 总耗时 ${total}ms（${segs}${extra ? '，' + extra : ''}）`)
}

/**
 * 判断已收到的开头是不是工具调用的 JSON。
 *
 * 指令要求（见 protocol.mjs 的工具传输协议）：要调工具时只输出一个 JSON，
 * 不需要调时直接输出正文。所以看开头就能判断，不用等整段。
 *
 * 认三种写法：
 *  - 直接以 { 开头
 *  - ```json 围栏
 *  - 前后带一句解释再跟 { 的情况（decodeReply 里也兼容这种）
 *
 * 认错了的后果是可控的：把 JSON 当正文流式发出去，用户看到一坨原文、这次工具调用丢了，
 * 但不会崩、也不会误执行。相比之下反过来（把正文当 JSON 缓冲）只是慢，不会丢内容，
 * 所以这里的判断偏向「宁可多缓冲」——只有明确像正文时才流式。
 */
function looksLikeToolJson(text) {
  const head = String(text ?? '').trimStart()
  if (!head) return false
  if (head.startsWith('{')) return true
  if (head.startsWith('```')) return true
  // 开头是一小段话、后面才出 JSON 的情况。这里要保守：正文里出现大括号很常见
  // （举例说明、代码片段、数学公式），误判成工具调用会让整段回复被缓冲。
  // 只有前面明确是「要执行动作」的说法才认。
  const brace = head.indexOf('{')
  if (brace > 0 && brace < 200) {
    const before = head.slice(0, brace)
    // 以冒号/逗号/括号结尾的，基本是在举例
    if (/[：:，,、（(]\s*$/.test(before)) return false
    // 句号结尾说明上一句已经说完了，后面的大括号是独立内容
    if (/[。！？.!?]\s*$/.test(before)) return false
    // 剩下的：明确带调用/执行一类的动词才算
    return /tool|调用|执行|读取|运行/.test(before)
  }
  return false
}

/**
 * 攒到的开头够不够判断形态。
 *
 * 只等「能下结论」所需的最少量：
 *  - 空 → 继续等
 *  - 以 { 或 ``` 开头 → 能判断（是工具 JSON）
 *  - 已经明确是正文（首字符不是 { 也不是 `）→ 能判断
 *  - 极短且只有空白/半截围栏 → 再等一块
 *
 * 关键是不能用固定字数当门槛：短回复永远攒不够，就会退化成全缓冲。
 */
function decided(text) {
  const head = String(text ?? '').trimStart()
  if (!head) return false
  if (head.startsWith('{')) return true
  if (head.startsWith('`')) {
    // 半截围栏（只有一个反引号）再等等，三个就确定是代码块
    return head.startsWith('```')
  }
  return true // 首字符不是 { 也不是 `，就是正文
}

function sseResponse(source, meta, prepared, abort, getUsage = () => undefined, sentChars = undefined) {
  const encoder = new TextEncoder()
  let canceled = false
  const iterator = source[Symbol.asyncIterator]()
  // usage 只在最后一个块里给一次，和 OpenAI 的 stream_options.include_usage 行为一致
  let output = ''
  const startedAt = Date.now()
  let upstreamFirstAt = 0
  const finalUsage = () => buildUsage(prepared, output, getUsage(), sentChars)

  const emit = (controller, delta, finish = null, usage) =>
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk(meta, delta, finish, usage))}\n\n`))
  const closeWithDone = (controller, finish = 'stop') => {
    emit(controller, {}, finish, finalUsage())
    controller.enqueue(encoder.encode('data: [DONE]\n\n'))
    controller.close()
  }

  // 带工具的请求有两种输出形态（见 protocol.mjs 的工具传输协议）：
  //   1. 要调用工具 → 只输出一个 JSON：{"content":"...","tool_calls":[...]}
  //   2. 不需要调用 → 直接输出正文，不包 JSON
  //
  // 以前一律整段缓冲，于是纯文本回复也要等全部生成完才吐字——issue #9 的「首字
  // 十几秒」和 #14 的「看不到工作过程」都是这个原因。现在先收一小段判断形态：
  // 像工具 JSON 就继续缓冲（必须完整才能解析），确认是纯文本就逐块转发。
  //
  // 关键：pull() 每次只推进一步。之前在一个 pull 里 while 把整条流读完再吐，
  // 等于没流式——数据照样攒到最后。所以这里用 mode/pending 记住进度。
  const buffered = Boolean(prepared.tools || prepared.structured)
  let mode = buffered ? '' : 'text' // '' 未判定 | 'text' 流式 | 'tool' 缓冲
  let pendingText = ''
  let done = false

  const stream = new ReadableStream({
    async pull(controller) {
      try {
        if (canceled) return

        // 还没判定形态：只等第一个非空块，看首字符决定，不再攒固定字数。
        //
        // 之前攒 200 字符再判定，短回复（"改这一行""是/否"）永远攒不够，
        // 于是一直等到整段生成完才吐字——实测那段时间是 6-12 秒，等于没流式。
        // 判断「像不像工具 JSON」其实只看开头就够：`{` 或 ``` 围栏。
        // 「先说一句再输出 JSON」的少数情况交给 tool 分支的分级兜底处理。
        //
        // reasoning 不参与判定，也不等它——它不可能是工具 JSON，先发出去。
        if (mode === '') {
          // 只等到「能判断」为止：收到第一个正文块后，如果它像 JSON 就转 tool，
          // 不像就立刻转 text。
          //
          // reasoning 不参与判定，也不能跟正文混在一个窗口里等——开推理档时豆包
          // 会先流一大段 reasoning_content，正文要等推理结束才来，如果把它算进
          // 「攒到了东西」，就会在正文还没到时误判成 text，后面真正的工具 JSON
          // 就被当正文转发出去了（issue #18）。
          // 所以拿到 reasoning 立刻转发，继续等正文。
          let guard = 0
          while (!done && !decided(pendingText) && guard++ < 32) {
            const next = await iterator.next()
            if (next.done) { done = true; break }
            if (!upstreamFirstAt) upstreamFirstAt = Date.now() - startedAt
            const piece = next.value
            if (piece.reasoning_content) {
              output += piece.reasoning_content
              emit(controller, { reasoning_content: piece.reasoning_content })
              continue
            }
            pendingText += piece.content ?? ''
          }
          // 正文一直没来（只有 reasoning 的回复，或上游连发空块）时按缓冲处理：
          // 判错的代价是「慢几秒」，判成 text 的代价是「丢掉这一轮工具调用」，
          // 两者不该同等对待。
          if (!pendingText) {
            mode = buffered ? 'tool' : 'text'
          } else {
            // 结构化输出必须完整 JSON，强制走缓冲
            mode = (prepared.structured || looksLikeToolJson(pendingText)) ? 'tool' : 'text'
          }
          if (mode === 'text') {
            if (pendingText) {
              output += pendingText
              emit(controller, { role: 'assistant', content: pendingText })
              pendingText = ''
            }
            if (done) return closeWithDone(controller)
            return
          }
          // 落到 tool 分支继续往下走
        }

        if (mode === 'text') {
          // 注意：空块不能直接 return——pull 只有在 enqueue 之后才会被再次调用，
          // 遇到空块就 return 会让整个流卡死（issue #17 后续测试暴露的问题）。
          // 这里用循环跳过空块，直到拿到有内容的块或流结束。
          let guard = 0
          while (guard++ < 100) {
            const next = await iterator.next()
            if (next.done) return closeWithDone(controller)
            const piece = next.value
            if (piece.reasoning_content) {
              output += piece.reasoning_content
              emit(controller, { reasoning_content: piece.reasoning_content })
              return
            }
            if (piece.content) {
              output += piece.content
              emit(controller, { content: piece.content })
              return
            }
            // 空块：继续要下一块
          }
          return
        }

        // mode === 'tool'：必须收完整段才能解析 tool_calls
        let text = pendingText
        // reasoning 在判定阶段已经即时转发过了，这里从空开始，
        // 只收后续块里可能还有的思考内容。
        let reasoning = ''
        while (!done) {
          const next = await iterator.next()
          if (next.done) { done = true; break }
          if (!upstreamFirstAt) upstreamFirstAt = Date.now() - startedAt
          text += next.value.content ?? ''
          reasoning += next.value.reasoning_content ?? ''
        }
        if (canceled) return
        const total = Date.now() - startedAt
        if (total > 5000) {
          console.warn(
            `[doubao] 工具调用整段耗时 ${total}ms（上游首块 ${upstreamFirstAt}ms，回复 ${text.length} 字）。` +
            '工具调用必须收完才能解析，这段等待无法避免。',
          )
        }
        if (reasoning) emit(controller, { reasoning_content: reasoning })
        const message = decodeReply(text, prepared)
        const delta = { role: 'assistant' }
        if (message.content) delta.content = message.content
        if (message.tool_calls) delta.tool_calls = message.tool_calls.map((call, index) => ({ index, ...call }))
        output = text + reasoning
        // 先把带内容的 delta 发出去，再发结束标记。
        // 漏了这一步的话 tool_calls 永远不会到达客户端，只剩一个空的 finish 事件。
        if (delta.content || delta.tool_calls) emit(controller, delta)
        closeWithDone(controller, message.tool_calls ? 'tool_calls' : 'stop')
        return
      } catch (error) {
        abort.abort()
        if (canceled) return
        if (error instanceof ProviderError) {
          const payload = { error: { message: error.message, type: error.code, code: error.code } }
          // 额度墙：帧里带数字 status 和恢复时间，magpie 才会把 200 流里的这一帧
          // 当成 429 额度耗尽、把账号歇到真实恢复点（它读 error.status 和
          // error.resets_at；只给 code 字符串它是认不出的）。
          if (error.code === 'quota_exhausted') {
            payload.error.status = error.status
            if (error.resetsAt) payload.error.resets_at = error.resetsAt
          }
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
          controller.close()
        } else controller.error(error)
      }
    },
    async cancel() {
      canceled = true
      abort.abort()
      try { await iterator.return?.() } catch (error) {
        if (!['AbortError', 'TimeoutError'].includes(error?.name)) throw error
      }
    },
  })
  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' },
  })
}

function chunk(meta, delta, finish = null, usage) {
  const out = { ...meta, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] }
  if (usage) out.usage = usage
  return out
}

/**
 * 组装 OpenAI 协议的 usage。
 *
 * 优先用上游报的真实值。它和我们的估算差很多，因为豆包在请求之外自己拼了
 * 约 1.2 万 token 的东西（system_prompt 4790 + 额外上下文），估算根本看不见。
 *
 * **cached_tokens 由我们自己算。** 豆包不在 usage 里报缓存字段（查过它全部的
 * patch_object=50，只有 system_prompt / messages / skills / tools），
 * 但它确实会保留会话上下文——复用会话时我们只发这一轮的新内容。
 * 所以「这一轮没重发的部分」就是命中的部分，按 sentChars 换算成 token 报给客户端。
 *
 * 客户端（zcode 等）拿 prompt_tokens_details.cached_tokens 算命中率，
 * 不填就是 0.00%。填真实值比一直显示 0 有用。
 *
 * @param {object} prepared 归一化后的请求
 * @param {string} output 生成的正文
 * @param {object} [reported] 上游的 context_window_usage
 * @param {number} [sentChars] 这一轮实际发给上游的字符数（复用会话时远小于 prompt）
 */
function buildUsage(prepared, output, reported, sentChars) {
  const completionTokens = estimateTokens(output)

  if (reported && Number.isFinite(reported.system_prompt) && Number.isFinite(reported.messages)) {
    // system_prompt 是豆包自己的系统提示词，messages 是它实际处理的对话部分。
    // 两者都算进 prompt：对客户端来说这就是这一轮消耗的输入。
    const promptTokens = reported.system_prompt + reported.messages + (reported.skills ?? 0) + (reported.tools ?? 0)
    return {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      ...cacheDetail(promptTokens, prepared, sentChars),
    }
  }

  const promptTokens = estimateTokens(prepared.prompt)
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
    ...cacheDetail(promptTokens, prepared, sentChars),
  }
}

/**
 * 算命中缓存的 token 数。
 *
 * 复用会话时，这一轮只发了 sentChars 个字符，其余（prompt 总长减去它）
 * 是服务端已经持有的前缀——那部分不用重算，就是缓存命中。
 * 新建会话时 sentChars 等于 prompt 长度，命中为 0，如实报告。
 */
function cacheDetail(promptTokens, prepared, sentChars) {
  const total = prepared?.prompt?.length ?? 0
  if (!total || sentChars === undefined || sentChars >= total) {
    return promptTokens > 0 ? { prompt_tokens_details: { cached_tokens: 0 } } : {}
  }
  // 按字符比例换算，和 estimateTokens 的口径一致
  const hit = Math.min(promptTokens, Math.round((promptTokens * (total - sentChars)) / total))
  return hit > 0 ? { prompt_tokens_details: { cached_tokens: hit } } : { prompt_tokens_details: { cached_tokens: 0 } }
}

/**
 * 估算 token 用量。
 *
 * 豆包的事件流不带 usage 字段（整条流只有 SSE_HEARTBEAT / STREAM_* / SSE_REPLY_END），
 * 但 OpenAI 协议里 usage 是必填的，Codex 这类客户端靠它判断上下文占用了多少。
 * 缺了它客户端会一直显示 0，甚至据此误判「上下文没满」而不做压缩。
 *
 * 这里按字符估算：中日韩字符约 1 token/字，其余按 4 字符/token。只用于让客户端
 * 拿到一个合理的量级，不用于计费，所以取整就够。
 */
function estimateTokens(text) {
  if (!text) return 0
  let cjk = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)
    if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0x3400 && code <= 0x9fff) ||
        (code >= 0xac00 && code <= 0xd7af) || (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xff00 && code <= 0xffef)) cjk += 1
  }
  return Math.ceil(cjk + (text.length - cjk) / 4)
}

/** 测试钩子：内部函数暴露给单测，不对外使用。 */
const _internal = { logTimeline }


module.exports = { chat, looksLikeToolJson, decided, sseResponse, buildUsage, estimateTokens, _internal }
