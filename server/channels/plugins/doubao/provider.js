// 豆包工作渠道：账号 / 模型 / 补全 / 浏览器登录 / 签到 / 额度
//
// 协议实现全在 lib/ 下（会话、对话、签到、额度），这里只做渠道插件的适配：
// 账号注册表与凭据、把豆包的 OpenAI SSE 翻成 AiRoute 的内部 chunk、
// 以及通过 CDP 开浏览器窗口抓 Cookie 的登录流程。

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const { DesktopSession } = require('./lib/session')
const { chat } = require('./lib/chat')
const { checkin: runCheckin } = require('./lib/checkin')
const { normalizeQuota } = require('./lib/quota')
const { fallbackModels } = require('./lib/models')
const { cookiesFromDebugPort, launchDebugBrowser } = require('./lib/cdp')
const { clientInfoFromCookies } = require('./lib/cookie-import')
const { ProviderError } = require('./lib/errors')

const PROVIDER = 'doubao'
const CHAT_URL = 'https://www.doubao.com/chat/completions'
const LOGIN_URL = 'https://www.doubao.com/chat/'
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000

function localDay(ms) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// OpenAI usage → AiRoute 内部 usage（input 是未命中缓存的部分）
function internalUsage(reported) {
  if (!reported) return undefined
  const cached = Number(reported.prompt_tokens_details?.cached_tokens) || 0
  const prompt = Number(reported.prompt_tokens) || 0
  const output = Number(reported.completion_tokens) || 0
  return {
    inputTokens: Math.max(0, prompt - cached),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
    outputTokens: output,
    totalTokens: Number(reported.total_tokens) || prompt + output,
    reasoningTokens: Number(reported.completion_tokens_details?.reasoning_tokens) || 0,
  }
}

function createDoubao({ dataDir, logger = console, credentials, settings, versions }) {
  if (!credentials) throw new Error('豆包插件缺少凭据服务（credentials）')
  const accounts = credentials

  const registryFile = path.join(dataDir, 'doubao-accounts.json')
  const sessions = new Map() // uid → DesktopSession
  const loginSessions = new Map() // state → { phase, uid, message, launched }
  let events = {}

  function readRegistry() {
    try {
      const parsed = JSON.parse(fs.readFileSync(registryFile, 'utf8'))
      return Array.isArray(parsed?.accounts) ? parsed.accounts : []
    } catch {
      return []
    }
  }

  function writeRegistry(entries) {
    fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(registryFile, JSON.stringify({ accounts: entries }, null, 2), { mode: 0o600 })
  }

  function notify() {
    try { events.onChanged?.() } catch (error) { logger.warn?.(`[doubao] onChanged 失败：${error.message}`) }
  }

  function listAccounts() {
    const entries = readRegistry()
    const byUid = new Map(entries.map(entry => [entry.uid, entry]))
    for (const { uid, credential, suffix } of accounts.listCredentials(dataDir, PROVIDER)) {
      if (!uid) continue
      const id = `${PROVIDER}-${suffix}`
      const existing = byUid.get(uid)
      if (!existing) {
        byUid.set(uid, {
          uid, id,
          name: credential.name || uid,
          enabled: true,
          addedAt: 0,
        })
      } else if (existing.id !== id) {
        byUid.set(uid, { ...existing, id })
      }
    }
    const today = localDay(Date.now())
    return [...byUid.values()].map(entry => {
      const credential = accounts.getCredential(dataDir, PROVIDER, entry.uid)
      return {
        ...entry,
        name: entry.name || entry.uid,
        hasCredential: credential !== undefined,
        refreshable: true,
        expired: credential === undefined,
        checkinDone: entry.lastCheckinDay === today,
        lastCheckinAt: Number(entry.lastCheckinAt) || 0,
      }
    })
  }

  function updateAccount(uid, patch) {
    const entries = readRegistry()
    const index = entries.findIndex(entry => entry.uid === uid)
    if (index === -1) {
      entries.push({ uid, id: accounts.accountId(PROVIDER, uid), name: patch.name || uid, enabled: true, addedAt: Date.now(), ...patch })
    } else {
      entries[index] = { ...entries[index], ...patch }
    }
    writeRegistry(entries)
    notify()
  }

  function noteCheckinDone(uid, { stampAt = true } = {}) {
    const entries = readRegistry()
    const index = entries.findIndex(entry => entry.uid === uid)
    const patch = { lastCheckinDay: localDay(Date.now()) }
    if (stampAt) patch.lastCheckinAt = Date.now()
    if (index === -1) {
      const existing = listAccounts().find(entry => entry.uid === uid)
      entries.push({ uid, id: existing?.id || accounts.accountId(PROVIDER, uid), name: existing?.name || uid, enabled: true, addedAt: Date.now(), ...patch })
    } else {
      entries[index] = { ...entries[index], ...patch }
    }
    writeRegistry(entries)
  }

  function removeAccount(uid) {
    accounts.removeCredential(dataDir, PROVIDER, uid)
    writeRegistry(readRegistry().filter(entry => entry.uid !== uid))
    sessions.delete(uid)
    notify()
  }

  function saveBinding(binding) {
    accounts.setCredential(dataDir, PROVIDER, binding.uid, binding)
    sessions.set(binding.uid, new DesktopSession(binding))
    updateAccount(binding.uid, { name: binding.name || binding.uid })
  }

  function sessionFor(uid) {
    let session = sessions.get(uid)
    if (session) return session
    const binding = accounts.getCredential(dataDir, PROVIDER, uid)
    if (!binding) throw new ProviderError('豆包账号未登录或凭据丢失，请重新添加账号。', 401, 'sign_in_required', { signIn: 'expired' })
    session = new DesktopSession(binding)
    sessions.set(uid, session)
    return session
  }

  // 模型目录：在线目录要按账号读，listModels() 没有账号参数，所以先试第一个有凭据的账号，
  // 读不到就用内置基线（和参考实现同口径：绝不因为一次网络抖动让目录空掉）。
  async function listModels() {
    let catalog = null
    const first = listAccounts().find(row => row.hasCredential && row.enabled !== false)
    if (first) {
      try {
        catalog = await sessionFor(first.uid).models(undefined, true)
      } catch (error) {
        logger.warn?.(`[doubao] 在线模型目录读取失败，使用内置基线：${error.message}`)
      }
    }
    if (!catalog || !catalog.size) catalog = fallbackModels()
    return [...catalog.values()].map(model => ({
      id: model.id,
      name: model.name,
      displayName: model.name,
      maxContext: model.context || 256000,
      maxOutput: 0,
      vision: true,
      ...(Number.isFinite(model.rate) ? { creditRate: model.rate } : {}),
      ...(Object.keys(model.levels || {}).length
        ? { reasoning: { efforts: Object.keys(model.levels), defaultEffort: model.defaultEffort } }
        : {}),
    }))
  }

  // 把豆包返回的 OpenAI Chat SSE 翻成 AiRoute 内部 chunk。
  // 豆包把完整工具调用一次性放在一个 delta 里，这里按增量事件发出去即可。
  async function consumeSse(response, onChunk, signal) {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let reported
    let finishKind = 'stop'

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        const dataLine = raw.split('\n').find(line => line.startsWith('data:'))
        if (!dataLine) continue
        const data = dataLine.slice(5).trim()
        if (!data || data === '[DONE]') continue
        let frame
        try { frame = JSON.parse(data) } catch { continue }
        if (frame.error) {
          throw new ProviderError(frame.error.message || '豆包上游返回错误', Number(frame.error.status) || 502, frame.error.type || 'upstream_error')
        }
        if (frame.usage) reported = frame.usage
        const choice = frame.choices?.[0]
        if (!choice) continue
        const delta = choice.delta || {}
        if (delta.reasoning_content) onChunk({ type: 'reasoning-delta', text: delta.reasoning_content })
        if (delta.content) onChunk({ type: 'text-delta', text: delta.content })
        if (Array.isArray(delta.tool_calls)) {
          for (const call of delta.tool_calls) {
            onChunk({
              type: 'tool-call-delta',
              index: Number(call.index) || 0,
              id: call.id || '',
              name: call.function?.name,
              argumentsDelta: call.function?.arguments || '',
            })
          }
        }
        if (choice.finish_reason === 'tool_calls') finishKind = 'tool-calls'
        else if (choice.finish_reason === 'length') finishKind = 'max-tokens'
        else if (choice.finish_reason === 'error') finishKind = 'error'
      }
    }
    const usage = internalUsage(reported)
    if (usage) onChunk({ type: 'usage', usage })
    onChunk({ type: 'finish', reason: { kind: finishKind } })
    return usage
  }

  async function complete(request, onChunk, signal) {
    const model = String(request.model || '').replace(/^doubao\//, '').replace(/^doubao-/, '')
    const body = { ...(request.openAi || {}), model, stream: true }
    const candidates = listAccounts().filter(row => row.enabled !== false && row.hasCredential)
    if (!candidates.length) {
      throw new ProviderError('豆包工作还没有登录账号，请先在渠道面板添加账号。', 401, 'sign_in_required')
    }

    let lastError
    for (const row of candidates) {
      let emitted = false
      const forward = chunk => {
        if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta' || chunk.type === 'tool-call-delta') emitted = true
        onChunk(chunk)
      }
      try {
        const session = sessionFor(row.uid)
        const req = new Request(CHAT_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        })
        const response = await chat(session, req)
        if (!response.ok) throw new ProviderError(`豆包网关返回 HTTP ${response.status}`, 502, 'upstream_error')
        const usage = await consumeSse(response, forward, signal)
        return { servedUid: row.uid, usage }
      } catch (error) {
        if (signal?.aborted || emitted) throw error
        lastError = error
        logger.warn?.(`[doubao] 账号 ${row.uid} 补全失败，尝试下一个：${error.message}`)
      }
    }
    throw lastError || new ProviderError('豆包补全失败', 502, 'upstream_error')
  }

  // 浏览器登录：开一个带调试端口的浏览器窗口，用户自己登录，插件轮询 Cookie。
  // 成功后把 Cookie / 设备标识连同 uid 一起存进凭据，后续与浏览器完全解耦。
  async function startLogin() {
    const state = crypto.randomUUID()
    const record = { phase: 'launching', uid: '', message: '', launched: null }
    loginSessions.set(state, record)
    void (async () => {
      try {
        let launched
        try {
          // 登录窗口由插件自己开（带调试端口的专用 Chrome）；拿不到就立刻报错，
          // 不要静默挂到 5 分钟超时让用户干等
          launched = await launchDebugBrowser({ url: LOGIN_URL })
        } catch (error) {
          record.phase = 'error'
          record.message = `专用 Chrome 窗口启动失败：${String(error?.message || error).slice(0, 400)}。请安装 Chrome，或重新点一次登录`
          logger.warn?.(`[doubao] 登录窗口启动失败：${record.message}`)
          return
        }
        record.launched = launched
        record.phase = 'waiting'
        let session
        let lastError
        let lastCookieKey = ''
        const deadline = Date.now() + LOGIN_TIMEOUT_MS
        while (Date.now() < deadline) {
          try {
            // 不按 Cookie 名预判登录完成：飞书(Lark) SSO 登录的账号只落
            // user_token / LARK_SUITE_ACCESS_TOKEN，没有 sessionid，按名字判断会
            // 一直卡在等待。真正算不算登录由下面 session.ready() 调会话接口回答。
            const found = await cookiesFromDebugPort('doubao.com', launched.port, { requireSession: false })
            if (found.cookies?.length) {
              // Cookie 没变化就不必再打一次会话接口：登录等待期间每 2 秒校验一次
              // 会连打 passport / launch，既慢又像脚本。
              const cookieKey = found.cookies.map((c) => `${c.name}=${c.value}`).sort().join('|')
              if (cookieKey !== lastCookieKey) {
                lastCookieKey = cookieKey
                try {
                  const clientInfo = clientInfoFromCookies(found.cookies)
                  const candidate = new DesktopSession({ profile: 'browser-login', cookies: found.cookies, clientInfo, bot: '' })
                  // Cookie 在登录过程中可能先出现、但会话还没就绪，校验通过才算登录成功
                  await candidate.ready()
                  session = candidate
                  break
                } catch (error) {
                  lastError = error
                  logger.warn?.(`[doubao] 读到登录 Cookie 但会话校验未通过：${error.message}`)
                }
              }
            }
          } catch (error) {
            // 浏览器窗口被用户关掉时，读 Cookie 会一直失败，早点收手别空转
            if (error?.message?.includes('没找到开着调试端口的浏览器')) throw error
          }
          await sleep(2000)
        }
        if (!session) {
          record.phase = 'timeout'
          record.message = lastError
            ? `读到了豆包 Cookie，但登录态一直没生效：${lastError.message}`
            : `等了 ${Math.round(LOGIN_TIMEOUT_MS / 60000)} 分钟也没读到豆包登录 Cookie，请重试。`
          return
        }
        saveBinding({
          version: 1,
          uid: session.uid,
          name: session.name || '',
          bot: session.bot || '',
          profile: 'browser-login',
          cookies: [...session.jar.cookies.values()],
          clientInfo: session.clientInfo || {},
          clientVersion: session.clientVersion || '',
        })
        sessions.set(session.uid, session)
        record.uid = session.uid
        record.phase = 'done'
      } catch (error) {
        record.message = String(error?.message || error).slice(0, 500)
        record.phase = 'failed'
        logger.warn?.(`[doubao] 浏览器登录失败：${record.message}`)
      } finally {
        try { await record.launched?.close() } catch { /* 窗口已关 */ }
      }
    })()
    // 不返回登录链接：登录窗口是插件自己弹出的专用 Chrome，
    // 前端拿到链接就会把用户送去系统默认浏览器，登录态落在另一个容器里读不到
    return { state, loginUrl: '' }
  }

  function pollLogin(provider, state) {
    const record = loginSessions.get(String(state || ''))
    if (!record) return { status: 'failed', message: '登录会话不存在，请重新发起登录。' }
    if (record.phase === 'done') return { status: 'done', uid: record.uid }
    if (record.phase === 'failed' || record.phase === 'error' || record.phase === 'timeout') {
      return { status: 'failed', message: record.message || '登录失败' }
    }
    return { status: 'pending' }
  }

  async function checkin(uid) {
    const result = await runCheckin(sessionFor(uid))
    if (result.outcome === 'claimed' || result.outcome === 'done') {
      noteCheckinDone(uid, { stampAt: result.outcome === 'claimed' })
    }
    return { outcome: result.outcome, credit: result.credit, message: result.message }
  }

  async function balance(uid) {
    const session = sessionFor(uid)
    await session.ready()
    const settle = async (url, body) => {
      try { return await session.json(url, body) } catch { return undefined }
    }
    const summary = await settle('/alice/commerce/sale/subscription/quota/summary/', { product_line: 'membership' })
    if (!summary) throw new ProviderError('额度汇总暂时取不到，稍后会自动重试', 502, 'upstream_error')
    const overview = await settle('/alice/commerce/sale/subscription/overview/', { product_line: 'membership' })
    const cards = await settle('/alice/commerce/marketing/card/list/', { status_in: [1, 2, 3, 4], with_limit_status: true })
    let checkinState
    try {
      const { _internal } = require('./lib/checkin')
      const group = await _internal.resolveGroup(session)
      checkinState = _internal.readCheckin(await session.json(_internal.DETAIL_PATH, { campaign_group_code: group }))
    } catch { /* 签到状态不影响额度 */ }
    const quota = normalizeQuota(overview || {}, summary, session.name, checkinState, cards)
    let remaining = 0
    let total = 0
    const packages = []
    for (const window of quota.windows || []) {
      if (Number.isFinite(window.amount) && Number.isFinite(window.limit)) {
        total += window.limit
        remaining += Math.max(0, window.limit - window.amount)
        packages.push({ used: window.amount, limit: window.limit, name: window.name })
      } else if (Number.isFinite(window.amount)) {
        // 赠送卡只有剩余次数
        remaining += window.amount
      }
    }
    return { balance: remaining, total, packages, plan: quota.plan, windows: quota.windows }
  }

  async function checkLogin(uid) {
    try {
      await sessionFor(uid).ready()
      return { valid: true }
    } catch (error) {
      return { valid: false, errorCode: error?.code || error?.message || 'unknown' }
    }
  }

  async function refreshAccount(uid) {
    sessions.delete(uid)
    await sessionFor(uid).ready()
  }

  function refresh() {
    // 每个会话的模型目录缓存 60 秒；清掉会话让下次读取重新初始化
    sessions.clear()
  }

  function shutdown() {
    for (const record of loginSessions.values()) {
      try { record.launched?.close() } catch { /* 忽略 */ }
    }
    loginSessions.clear()
    sessions.clear()
  }

  return {
    providers: [PROVIDER],
    listAccounts,
    listModels,
    complete,
    updateAccount,
    removeAccount,
    refreshAccount,
    startLogin,
    pollLogin,
    checkin,
    balance,
    checkLogin,
    refresh,
    setEvents(handlers) { events = handlers || {} },
    shutdown,
  }
}

module.exports = { createDoubao }
