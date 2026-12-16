/**
 * 临时会话的建立与清理。
 *
 * 豆包工作每问一次就产生一个会话，客户端侧边栏会一直留着。插件发出的是
 * 临时会话（conversation_type=3），请求结束就删掉，靠 local_conversation_id
 * 在历史列表里认领自己的那条，避免误删用户自己的对话。
 *
 * 清理记录落盘，进程被杀后下次请求前会补做，不会留下孤儿会话。
 */
const {  createHash, randomUUID  } = require('node:crypto')
const {  mkdir, readdir, readFile, rename, unlink, writeFile  } = require('node:fs/promises')
const {  homedir  } = require('node:os')
const {  join  } = require('node:path')
const {  ProviderError  } = require('./errors.js')
const active = new Set()
const LOCAL_ID = /^local_[a-f0-9]{32}$/
// begin() 里的补清理要有上限：一条找不到归属的记录要翻历史列表，单条就可能
// 花几十秒。积压到几百条时，每个请求光清理就超过自己的超时，永远建不成会话，
// 失败的记录又回写 retry，越积越多。这里限时间、限条数、限分页。
const CLEANUP_BUDGET_MS = 3_000
const CLEANUP_MAX_RECORDS = 8
const CLEANUP_MAX_PAGES = 5
const CLEANUP_TIMEOUT_MS = 5_000
// 超过这么久还没清掉的记录不再联网重试，只丢占位文件，给积压一个上限。
const CLEANUP_GIVE_UP_MS = 7 * 24 * 60 * 60 * 1000

function cacheRoot() {
  if (process.env.DOUBAO_WORK_CACHE) return process.env.DOUBAO_WORK_CACHE
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'magpie-doubao-work-auth')
  }
  return join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'magpie-doubao-work-auth')
}

/** 豆包的 IM 接口：cmd + sequence_id + uplink_body */
async function im(session, path, cmd, key, body, timeoutMs = 30_000) {
  const response = await session.request(
    path,
    { cmd, sequence_id: randomUUID(), channel: 2, version: '1', uplink_body: { [key]: body } },
    AbortSignal.timeout(timeoutMs),
    {},
    { 'Content-Type': 'application/json; encoding=utf-8' },
  )
  const data = await response.json()
  if (data.status_code !== 0) {
    throw new ProviderError(`豆包会话接口失败：${data.status_desc || '未知错误'}（${data.status_code}）`, 502, 'conversation_api_error')
  }
  if (!data.downlink_body) throw new ProviderError('豆包会话接口缺少响应数据。', 502, 'invalid_conversation_response')
  return data.downlink_body
}

async function findOwned(session, record, { pages = 100, deadline, timeoutMs } = {}) {
  let cursor = '0'
  const seen = new Set()
  for (let page = 0; page < pages; page++) {
    if (deadline && Date.now() > deadline) return undefined
    const data = await im(session, '/im/chain/recent_conv', 3200, 'pull_recent_conv_chain_uplink_body', {
      api_version: 1,
      conv_version: Number(cursor),
      direction: cursor === '0' ? 3 : 1,
      limit: 50,
      message_count_per_conv: 0,
      option: { not_need_message: true, need_complete_conversation: true, need_coco_conversation: true, need_coco_bot: true },
    }, timeoutMs)
    const chain = data.pull_recent_conv_chain_downlink_body
    if (String(chain?.user_id ?? '') !== String(session.uid)) {
      throw new ProviderError('临时会话清理的账号校验失败。', 401, 'account_changed')
    }
    if (!Array.isArray(chain?.cells) || typeof chain.has_more !== 'boolean') {
      throw new ProviderError('豆包历史列表格式发生变化。', 502, 'invalid_conversation_response')
    }
    for (const cell of chain.cells) {
      const conversation = cell.conversation
      if (conversation?.conv_extra?.local_conversation_id !== record.localId) continue
      if (String(conversation.bot_id) !== String(record.bot) || !/^[1-9]\d*$/.test(String(conversation.conversation_id))) {
        throw new ProviderError('临时会话归属校验失败。', 502, 'conversation_ownership_error')
      }
      return String(conversation.conversation_id)
    }
    if (!chain.has_more) return undefined
    cursor = String(chain.next_conv_version)
    if (!/^[1-9]\d*$/.test(cursor) || seen.has(cursor)) {
      throw new ProviderError('豆包历史列表分页游标无效。', 502, 'invalid_conversation_response')
    }
    seen.add(cursor)
  }
  return undefined
}

async function removeOwned(session, record, options = {}) {
  const id = record.conversationId || await findOwned(session, record, options)
  if (!id) return false
  const data = await im(session, '/im/conversation/batch_del_user_conv', 4171, 'batch_delete_user_conversation_uplink_body', {
    conversation_id: [id], delete_all: false, conversation_type: 3,
  }, options.timeoutMs)
  const result = data.batch_delete_user_conversation_downlink_body?.result
  if (!result || typeof result[id] !== 'boolean') {
    throw new ProviderError('豆包未确认临时会话的删除结果。', 502, 'conversation_cleanup_failed')
  }
  return true
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true }
  catch (error) { return error.code !== 'ESRCH' }
}

/**
 * 按 conversation_id 删掉服务端会话。
 *
 * 长期会话被 registry 淘汰时用这个收尾——本地记录都删了，就再没有人会去
 * 用它，留在服务端只是占着会话列表。
 */
async function deleteConversation(session, conversationId, timeoutMs = CLEANUP_TIMEOUT_MS) {
  if (!conversationId) return false
  return removeOwned(session, { conversationId: String(conversationId) }, { timeoutMs })
}

class ConversationLease {
  constructor(session, body, reuse = undefined) {
    if (!session.uid || !session.profile) throw new Error('临时会话必须绑定已验证的账号。')
    this.session = session
    this.dir = join(cacheRoot(), 'conversations', createHash('sha256').update(`${session.profile}:${session.uid}`).digest('hex'))
    // 复用会话时把要复用的 id 记下来：observe() 拿它比对上游 ACK 的归属，
    // finish() 靠它决定该不该删——复用中的会话下一轮还要用，不能删。
    this.reused = Boolean(reuse?.conversationId)
    this.record = {
      localId: body.client_meta.local_conversation_id,
      ...(reuse?.conversationId ? { conversationId: String(reuse.conversationId) } : {}),
      bot: session.bot,
      startedAt: Date.now(),
      pid: process.pid,
    }
    if (!LOCAL_ID.test(this.record.localId)) throw new Error('临时会话标识格式异常。')
    this.file = join(this.dir, `${this.record.localId}.json`)
    this.started = false
  }

  async persist() {
    const temp = `${this.file}.${randomUUID()}.part`
    await writeFile(temp, JSON.stringify(this.record), { mode: 0o600, flag: 'wx' })
    await rename(temp, this.file)
  }

  async begin() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const deadline = Date.now() + CLEANUP_BUDGET_MS
    let cleaned = 0
    for (const name of await readdir(this.dir)) {
      if (!/^local_[a-f0-9]{32}\.json$/.test(name)) continue
      const file = join(this.dir, name)
      if (active.has(file)) continue
      let raw
      try { raw = await readFile(file, 'utf8') }
      catch (error) { if (error.code === 'ENOENT') continue; throw error }
      let record
      try { record = JSON.parse(raw) } catch { continue }
      if (record?.bot !== this.record.bot) continue
      // 5 分钟内的活进程记录当作并发请求，跳过
      if (Date.now() - record.startedAt < 300_000 && processAlive(record.pid)) continue
      // 长期清不掉的记录不再联网重试，只丢掉占位文件，让积压有上限
      if (record.retry && Date.now() - record.startedAt > CLEANUP_GIVE_UP_MS) {
        try { await unlink(file) } catch { /* 下次再补 */ }
        continue
      }
      // 剩下的留给后面的请求：本次已经花满预算，或者清够条数了
      if (cleaned >= CLEANUP_MAX_RECORDS || Date.now() > deadline) break
      cleaned += 1
      try {
        await removeOwned(this.session, record, {
          pages: CLEANUP_MAX_PAGES,
          deadline,
          timeoutMs: CLEANUP_TIMEOUT_MS,
        })
        await unlink(file)
      } catch { /* 下次再补 */ }
    }
    active.add(this.file)
    try { await this.persist(); this.started = true }
    catch (error) { active.delete(this.file); throw error }
  }

  async observe(event, data) {
    if (event !== 'SSE_ACK') return
    const meta = data.ack_client_meta
    const id = String(meta?.conversation_id ?? '')
    // 复用已有会话时，上游 ACK 里的 local_conversation_id 可能还是首轮建会话
    // 那次的值（服务端记着的是首个 local id），跟本次的 localId 对不上。
    // 只要 conversation_id 跟我们复用的那条一致，归属就是确定的。
    const localMatch = meta?.local_conversation_id === this.record.localId
    const reuseMatch = this.reused && id && id === this.record.conversationId
    if (!localMatch && !reuseMatch) {
      throw new ProviderError('豆包确认的临时会话与本次请求不匹配。', 502, 'conversation_ownership_error')
    }
    if (!/^[1-9]\d*$/.test(id)) return
    if (this.record.conversationId && this.record.conversationId !== id) {
      throw new ProviderError('豆包返回了多个临时会话标识。', 502, 'conversation_ownership_error')
    }
    if (!this.record.conversationId) {
      this.record.conversationId = id
      await this.persist()
    }
  }

  /**
   * 交出会话所有权，不做服务端删除。
   *
   * 这个会话已经交给 ConversationRegistry 记着、下一轮还要接着用，
   * 在这里删掉等于白建——下一轮即使拿到 id，服务端那边也没了。
   * 只清本地占位文件：它的作用是「进程死了帮下一轮找出孤儿会话」，
   * 既然会话是长期留下的，占位文件就没意义了。
   */
  async release() {
    if (!this.started) return
    this.started = false
    try { await unlink(this.file) } catch { /* 已不存在 */ }
    finally { active.delete(this.file) }
  }

  async finish(originalError) {
    if (!this.started) return
    this.cleanup ??= (async () => {
      try {
        await removeOwned(this.session, this.record)
        // 占位文件可能已经被别的清理流程删掉了（prune、或上一次重试）。
        // 那不是错误——服务端会话已经删掉，本地也没留下东西，正是想要的结果。
        await unlink(this.file).catch((error) => { if (error?.code !== 'ENOENT') throw error })
      } catch (cause) {
        this.record.retry = true
        try { await this.persist() } catch { /* 目录不可写时只能放弃 */ }
        // 清理失败不该把已经拿到的回复变成错误，用户侧只关心内容
        if (!originalError) throw new ProviderError(`临时会话清理失败：${cause.message}`, 502, 'conversation_cleanup_failed', { cause })
      } finally {
        active.delete(this.file)
      }
    })()
    return this.cleanup
  }
}


module.exports = { deleteConversation, ConversationLease }
