/**
 * 会话复用以命中上游缓存。
 *
 * 之前每次请求都建新会话（conversation_id 为空、need_create_conversation 为 true），
 * 并把完整历史序列化成一条消息发过去。服务端两边都拿不到好处：
 *   - 每次都是新会话，上下文从零开始；
 *   - 历史每次都重发，缓存命中率永远是 0%。
 *
 * 实测网页版的做法（抓包 + 复现）：
 *   第一轮 need_create_conversation=true，拿到 conversation_id；
 *   第二轮传同一个 id、need_create_conversation=false、last_message_index 递增，
 *   只发新消息，历史由服务端保存。第二轮验证模型确实记得上一轮。
 *
 * 所以这里做的是：给「一段对话」算一个稳定的键，把 conversation_id 存下来复用。
 *
 * 键怎么算：用**除最后一条之外的全部消息**做 sha256。
 *   - 同一段历史继续聊 → 前缀不变 → 命中同一个会话，上游只算新增部分
 *   - 历史被改（编辑、重生成、换分支） → 前缀变了 → 键不同 → 开新会话
 *   - 新对话 → 前缀为空 → 键固定为空，走首次创建
 *
 * 为什么不复用「临时会话」那套清理逻辑：临时会话（conversation_type=3）是用完即删的，
 * 删了就没有上下文可复用。这里是长期会话，由 TTL + 数量上限收口。
 */
const {  createHash, randomUUID  } = require('node:crypto')
const {  mkdir, readdir, readFile, rename, unlink, writeFile, stat  } = require('node:fs/promises')
const {  join  } = require('node:path')
const {  cacheRoot  } = require('./paths.js')
/** 会话闲置超过这个时间就丢弃，避免无限堆积 */
const TTL_MS = 2 * 60 * 60_000
/** 每个账号最多保留多少条会话记录 */
const MAX_ENTRIES = 32


/**
 * 算会话键。
 *
 * 拿来做两件事：查上一轮存的会话、存这一轮的会话。这两次的入参不一样——
 * 查询时传「本轮消息」（末尾是本轮 user），存的时候能拿到的只有「本轮消息 +
 * 本轮回复」。所以键必须落在两者相同的那部分上：最后一条 assistant 之前的
 * 全部消息。
 *
 * 之前是 `slice(0, -1)`，只在查询时对：查询时切掉末尾 user，正好落在上一条
 * assistant 之后；但存的时候末尾是 assistant 回复，切掉它得到的前缀还含本轮
 * 的 user，跟下一轮查询算出来的键差一层，于是永远不命中。
 *
 * @param {Array} messages 归一化后的对话消息（不含 system / developer）
 * @param {object} selected 选中的模型
 * @returns {{ key: string, prefixCount: number }}
 */
function conversationKey(messages, selected) {
  // 冷启动：conversation 里只有一条 user，没有任何 assistant，
  // 前缀为空，走首次创建。
  const prefix = settledPrefix(messages)
  const shape = {
    // 换模型就得换会话：不同模型的上下文不通用
    model: `${selected.key}|${selected.modeId}|${selected.agentMode}`,
    // 工具定义变了也换：工具是会话级设定
    history: prefix.map((m) => [m.role, m.content, m.tool_calls ? m.tool_calls.length : 0]),
  }
  if (!prefix.length) return { key: 'empty', prefixCount: 0 }
  return {
    key: createHash('sha256').update(JSON.stringify(shape)).digest('hex').slice(0, 32),
    prefixCount: prefix.length,
  }
}

/**
 * 已经「定了」的那段前缀：最后一条 assistant 之前的全部消息。
 *
 * 两种入参都能算出同一个结果：
 *   - 本轮消息 [.. A1, U2]       → 切到 A1 之前 → [.. A1]
 *   - 本轮消息 + 回复 [.. A1, U2, A2] → 切到 A2 之前 → [.. A1]
 * 于是存的时候和下一轮查的时候用的是同一个键。
 *
 * 一轮里有并行工具调用时，U2 之后可能跟多个 tool 消息、或者 tool + 提醒，
 * 它们都算「本轮新增」，不进前缀——否则同一轮的不同阶段会算出不同键。
 */
function settledPrefix(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'assistant') return messages.slice(0, i)
  }
  return []
}

class ConversationRegistry {
  constructor(session) {
    this.session = session
    this.dir = join(cacheRoot(), 'contexts', createHash('sha256').update(`${session.profile}:${session.uid}`).digest('hex'))
  }

  file(key) {
    return join(this.dir, `${key}.json`)
  }

  /** 读出这个键对应的会话记录，没有就返回 undefined */
  async get(key) {
    if (key === 'empty') return undefined
    try {
      const raw = await readFile(this.file(key), 'utf8')
      const record = JSON.parse(raw)
      if (!record?.conversationId) return undefined
      if (Date.now() - (record.updatedAt ?? 0) > TTL_MS) return undefined
      return record
    } catch (error) {
      // 文件不存在是正常的（第一次聊这个话题），静默返回。
      // 但**文件在、解析失败**说明缓存坏了——那种要清掉，
      // 否则每次请求都会读一个坏文件、每次都要失败一次。
      if (error?.code !== 'ENOENT') {
        await unlink(this.file(key)).catch(() => {})
        console.warn(`[doubao] 会话缓存损坏已丢弃（${key.slice(0, 8)}…）：${error.message}`)
      }
      return undefined
    }
  }

  /** 记下会话 id 与当前进度 */
  async put(key, record) {
    if (key === 'empty') return
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const next = { ...record, updatedAt: Date.now() }
    const temp = `${this.file(key)}.${randomUUID()}.part`
    await writeFile(temp, JSON.stringify(next), { mode: 0o600 })
    await rename(temp, this.file(key))
  }

  /** 删掉一个键对应的记录 */
  async delete(key) {
    if (!key || key === 'empty') return
    await unlink(this.file(key)).catch(() => {})
  }

  /**
   * 清掉过期和超量的记录。
   *
   * onEvict 在删本地文件之前调用，参数是那条记录。长期会话被淘汰时，
   * 服务端那份会话也该删掉——本地不留记录了，就再没人会去用它，
   * 留着只是占服务端的会话列表。
   */
  async prune(onEvict = undefined) {
    let names
    try { names = await readdir(this.dir) }
    catch { return }
    const entries = []
    const now = Date.now()
    for (const name of names) {
      const path = join(this.dir, name)
      // 写一半被中断留下的 .part 文件：put() 里 writeFile 成功但 rename 失败时会有。
      // 它们永远不会被读到（get 只认 .json），不清就是纯垃圾。
      if (/\.part$/.test(name)) {
        await unlink(path).catch(() => {})
        continue
      }
      if (!/^[a-f0-9]{32}\.json$/.test(name)) continue
      try {
        const info = await stat(path)
        entries.push({ path, mtime: info.mtimeMs })
      } catch { /* 没了就算了 */ }
    }
    const expired = entries.filter((item) => now - item.mtime > TTL_MS)
    const alive = entries.filter((item) => now - item.mtime <= TTL_MS).sort((a, b) => b.mtime - a.mtime)
    for (const item of [...expired, ...alive.slice(MAX_ENTRIES)]) {
      if (onEvict) {
        try {
          const record = JSON.parse(await readFile(item.path, 'utf8'))
          if (record?.conversationId) await onEvict(record)
        } catch { /* 清理服务端失败也要把本地删掉，否则永远重试 */ }
      }
      await unlink(item.path).catch(() => {})
    }
  }
}


module.exports = { conversationKey, ConversationRegistry }
