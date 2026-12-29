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
const { openVerifyWindow, closeVerifyWindow } = require('./lib/verify')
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
        // 上游明确要求人工验证时持久化「需验证」标记，重启后也能在面板上看到入口
        verifyRequired: Boolean(entry.verifyRequiredAt),
        verifyReason: entry.verifyReason || '',
      }
    })
  }

  function markVerifyRequired(uid, reason) {
    const entries = readRegistry()
    const entry = entries.find(item => item.uid === uid)
    if (!entry) return
    const text = String(reason || '').slice(0, 300)
    if (entry.verifyRequiredAt && entry.verifyReason === text) return
    entry.verifyRequiredAt = Date.now()
    entry.verifyReason = text
    writeRegistry(entries)
    notify()
  }

  function clearVerifyRequired(uid) {
    const entries = readRegistry()
    const entry = entries.find(item => item.uid === uid)
    if (!entry || !entry.verifyRequiredAt) return
    entry.verifyRequiredAt = 0
    entry.verifyReason = ''
    writeRegistry(entries)
    notify()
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

  // preserveVerify：验证窗口打开期间同步 Cookie 时保留「需验证」标记和冷却，
// 只在窗口关闭后由 watchVerifyWindow 统一清除；否则页面自己刷新一个 Cookie
// 就会让面板上的验证提示提前消失。
  // 上游轮换 Cookie（Set-Cookie）时的落盘回调：只写凭据文件，不重建 session，
  // 避免把内存里的 jar / ready 状态清掉。
  function sessionCookieSink(uid) {
    let lastKey = ''
    return (cookies) => {
      if (!uid || !cookies?.length) return
      const key = cookieKeyOf(cookies)
      if (!key || key === lastKey) return
      lastKey = key
      const latest = accounts.getCredential(dataDir, PROVIDER, uid)
      if (!latest) return
      if (cookieKeyOf(latest.cookies || []) === key) return
      accounts.setCredential(dataDir, PROVIDER, uid, {
        ...latest,
        cookies,
        clientInfo: mergeClientInfo(latest.clientInfo, cookies),
      })
    }
  }

  function saveBinding(binding, { preserveVerify = false } = {}) {
    accounts.setCredential(dataDir, PROVIDER, binding.uid, binding)
    sessions.set(binding.uid, new DesktopSession(binding, { onCookiesChanged: sessionCookieSink(binding.uid) }))
    if (preserveVerify) {
      updateAccount(binding.uid, { name: binding.name || binding.uid })
      return
    }
    // 重新登录 / 导入 Cookie = 凭据换新：清掉账号级冷却、登录态失效停用和「需验证」标记，
    // 否则刚验证完仍会被内存里的 5 分钟冷却挡住。
    blockedUntil.delete(binding.uid)
    updateAccount(binding.uid, {
      name: binding.name || binding.uid,
      enabled: true,
      disabledReason: '',
      verifyRequiredAt: 0,
      verifyReason: '',
    })
  }

  function sessionFor(uid) {
    let session = sessions.get(uid)
    if (session) return session
    const binding = accounts.getCredential(dataDir, PROVIDER, uid)
    if (!binding) throw new ProviderError('豆包账号未登录或凭据丢失，请重新添加账号。', 401, 'sign_in_required', { signIn: 'expired' })
    session = new DesktopSession(binding, { onCookiesChanged: sessionCookieSink(uid) })
    sessions.set(uid, session)
    return session
  }

  // 额度耗尽 / 限流的账号级冷却：uid → until（毫秒）。命中就跳过，不再打上游 ——
  // 不记的话耗尽额度或被限流的号会排在最前面，每个请求都白打一次。
  const blockedUntil = new Map()
  // 选号用的两个内存账本：单号在途数、最近派发时刻（进程重启清零）
  const inflight = new Map()
  const lastUsedAt = new Map()

  function blockedLeft(uid) {
    const until = blockedUntil.get(uid) || 0
    if (until <= Date.now()) {
      blockedUntil.delete(uid)
      return 0
    }
    return until - Date.now()
  }

  // 单号并发闸门：面板「渠道设置」里的 maxConcurrency（默认 1）。
  // 豆包对同一会话并发很敏感，不限并发会让多个请求互相把对方挤进风控。
  function maxConcurrencyLimit() {
    const raw = Number((settings?.forProvider?.('doubao') || settings?.get?.() || {}).maxConcurrency)
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
  }

  function abortError(signal) {
    const reason = signal?.reason
    if (reason instanceof Error) return reason
    const error = new Error('请求已取消')
    error.name = 'AbortError'
    return error
  }

  async function acquireSlot(uid, limit, signal) {
    if (limit <= 0) {
      inflight.set(uid, (inflight.get(uid) || 0) + 1)
      return
    }
    while ((inflight.get(uid) || 0) >= limit) {
      if (signal?.aborted) throw abortError(signal)
      await sleep(40)
    }
    if (signal?.aborted) throw abortError(signal)
    inflight.set(uid, (inflight.get(uid) || 0) + 1)
  }

  // 上游明确说登录态死了：这种结论才允许停用账号（重新导入 Cookie 会重新启用）。
  function isSignInFailure(error) {
    if (!error) return false
    if (error.signIn) return true
    return /^(sign_in|session_expired|account_changed)/.test(String(error.code || ''))
  }

  // chat() 把上游错误映射好之后包成 Response 返回（见 lib/chat.js 的 catch）。
  // 直接压成 502 会丢掉「要重新登录 / 限流 / 风控 / 额度墙」这些结论，
  // 路由层只能当上游故障处理，面板上也看不出是哪个号要重新登录。
  async function providerErrorFrom(response) {
    const text = await response.text().catch(() => '')
    let payload
    try { payload = JSON.parse(text) } catch { payload = undefined }
    const detail = payload?.error && typeof payload.error === 'object' ? payload.error : {}
    const status = Number(response.status) || 502
    const code = String(detail.code || detail.type || 'upstream_error')
    const error = new ProviderError(
      String(detail.message || text || `豆包网关返回 HTTP ${status}`).slice(0, 500),
      status,
      code,
    )
    // 登录类结论在 Response 里只剩一个头（见 lib/errors.js），正文再按 code 兜一次
    if (response.headers.get('x-magpie-sign-in') || /^(sign_in|session_expired|account_changed)/.test(code)) {
      error.signIn = 'expired'
    }
    if (Number.isFinite(detail.resetsAt)) error.resetsAt = detail.resetsAt
    if (code === 'captcha_required') error.verifyRequired = true
    return error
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
    // 渠道测试 / 巡检的一次性调用：告诉 chat() 用完就把上游会话删掉，不进会话复用登记
    if (request.ephemeral === true) body._airoute_ephemeral = true
    const usable = listAccounts().filter(row => row.enabled !== false && row.hasCredential)
    const candidates = usable.filter(row => blockedLeft(row.uid) === 0)
    if (!candidates.length) {
      // 全在冷却：说清是「等一会儿」而不是「没登录」，否则用户会去重新登录
      const cooling = usable.map(row => blockedLeft(row.uid)).filter(left => left > 0)
      if (cooling.length) {
        throw new ProviderError(
          `豆包工作的账号都在冷却中，约 ${Math.ceil(Math.min(...cooling) / 60000)} 分钟后恢复`,
          429, 'rate_limited',
        )
      }
      // 有账号但都被停用：多半是登录态过期。直接说清，别让用户以为没加过号。
      const disabled = listAccounts().filter(row => row.enabled === false)
      if (disabled.length) {
        const reason = disabled.find(row => row.disabledReason)?.disabledReason || '账号已停用'
        throw new ProviderError(`豆包工作的账号已停用：${reason}`, 401, 'sign_in_required')
      }
      throw new ProviderError('豆包工作还没有登录账号，请先在渠道面板添加账号。', 401, 'sign_in_required')
    }

    let lastError
    // 选号顺序：最闲优先（在途数少的先上），同档里取闲置最久的前 5 个随机打散 ——
    // 固定清单顺序会让并发请求全压到第一个号上（口径同 doubao2api 的 Pick）。
    const ordered = [...candidates].sort((a, b) => {
      const load = (inflight.get(a.uid) || 0) - (inflight.get(b.uid) || 0)
      if (load !== 0) return load
      return (lastUsedAt.get(a.uid) || 0) - (lastUsedAt.get(b.uid) || 0)
    })
    const head = ordered.slice(0, 5)
    for (let i = head.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[head[i], head[j]] = [head[j], head[i]]
    }
    const sequence = [...head, ...ordered.slice(5)]
    const limit = maxConcurrencyLimit()

    for (const row of sequence) {
      let emitted = false
      let acquired = false
      const forward = chunk => {
        if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta' || chunk.type === 'tool-call-delta') emitted = true
        onChunk(chunk)
      }
      try {
        await acquireSlot(row.uid, limit, signal)
        acquired = true
        lastUsedAt.set(row.uid, Date.now())
        const session = sessionFor(row.uid)
        const req = new Request(CHAT_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        })
        const response = await chat(session, req)
        if (!response.ok) throw await providerErrorFrom(response)
        const usage = await consumeSse(response, forward, signal)
        if (row.verifyRequired) clearVerifyRequired(row.uid)
        return { servedUid: row.uid, usage }
      } catch (error) {
        if (signal?.aborted || emitted) throw error
        if (error?.code === 'captcha_required' || error?.verifyRequired) {
          markVerifyRequired(row.uid, error.message || '上游要求人工验证')
        }
        if (isSignInFailure(error)) {
          // 登录态被上游判死：停用并写明原因。不停用的话这个号会一直留在候选里，
          // 每个请求都要白跑一次 initialize()（两次上游调用）才失败。
          sessions.delete(row.uid)
          // 顺手清掉「需验证」：登录态过期是另一码事，留着它面板会一直显示「去验证」，
          // 用户按提示去开验证窗口也修不好，还会把真正的「重新登录」提示盖住。
          clearVerifyRequired(row.uid)
          updateAccount(row.uid, { enabled: false, disabledReason: '登录态已失效，需要重新登录（浏览器登录或粘贴 Cookie）' })
          logger.warn?.(`[doubao] 账号 ${row.uid} 登录态已失效，已停用`)
        } else if (error?.code === 'quota_exhausted' || error?.code === 'rate_limited') {
          // 额度墙按上游给的恢复时刻歇，限流默认 5 分钟：风控期间每多打一次，
          // 解除时间都可能往后推（见 lib/errors.js 的 Issue #22 注释）。
          const until = error.code === 'quota_exhausted' && Number.isFinite(error.resetsAt)
            ? error.resetsAt * 1000
            : Date.now() + 5 * 60 * 1000
          // 只延不缩：一次 5 分钟的限流不该把已经生效的额度冷却提前放出来
          blockedUntil.set(row.uid, Math.max(blockedUntil.get(row.uid) || 0, until, Date.now() + 60 * 1000))
        }
        lastError = error
        logger.warn?.(`[doubao] 账号 ${row.uid} 补全失败，尝试下一个：${error.message}`)
      } finally {
        if (acquired) inflight.set(row.uid, Math.max(0, (inflight.get(row.uid) || 1) - 1))
      }
    }
    throw lastError || new ProviderError('豆包补全失败', 502, 'upstream_error')
  }

  // 人工验证窗口：直接用账号保存的同一套 Cookie / s_v_web_id 开浏览器，
  // 用户在窗口里发一句话完成验证。普通浏览器里验证是另一套指纹，不会同步到
  // AirRoute 保存的会话（之前提示只让打开官网，导致验证了仍然 710022004）。
  // 只比较会话相关 Cookie：页面里的 LARK_SUITE_DPOP 等短命 Cookie 会来回增删，
  // 全量比较会被它带着每 2 秒触发一次「Cookie 变了」，既频繁写盘又提前清掉「需验证」。
  const SESSION_COOKIE_RE = /^(sessionid|sessionid_ss|sid_tt|sid_guard|sid_ucp_v1|ssid_ucp_v1|uid_tt|uid_tt_ss|user_token|passport_csrf_token|passport_csrf_token_default|s_v_web_id|ttwid|odin_tt|multi_sids|x-tt-multi-sids|n_mh)$/
  function cookieKeyOf(cookies) {
    const list = cookies || []
    const picked = list.filter(c => SESSION_COOKIE_RE.test(String(c.name || '')))
    const relevant = picked.length ? picked : list.filter(c => !String(c.name || '').startsWith('LARK_'))
    return relevant.map(c => `${c.domain}|${c.name}=${c.value}`).sort().join('|')
  }

  function mergeClientInfo(prev, cookies) {
    const fresh = clientInfoFromCookies(cookies)
    const merged = { ...(prev || {}) }
    for (const field of ['deviceId', 'webId', 'teaUuid', 'fingerprint']) {
      if (fresh[field]) merged[field] = fresh[field]
    }
    merged.raw = { ...(prev?.raw || {}), ...Object.fromEntries(Object.entries(fresh.raw || {}).filter(([, v]) => v)) }
    return merged
  }

  async function watchVerifyWindow(uid, port, initialBinding) {
    let lastKey = cookieKeyOf(initialBinding.cookies || [])
    const deadline = Date.now() + 10 * 60 * 1000
    const sync = (cookies) => {
      if (!cookies?.length) return false
      const key = cookieKeyOf(cookies)
      if (key === lastKey) return false
      lastKey = key
      const latest = accounts.getCredential(dataDir, PROVIDER, uid) || initialBinding
      const next = {
        ...latest,
        version: 1,
        uid,
        cookies,
        clientInfo: mergeClientInfo(latest.clientInfo, cookies),
      }
      saveBinding(next, { preserveVerify: true })
      logger.info?.(`[doubao] 验证窗口同步了账号 ${uid} 的 Cookie`)
      return true
    }
    while (Date.now() < deadline) {
      await sleep(2000)
      let found
      try {
        found = await cookiesFromDebugPort('doubao.com', port, { requireSession: false })
      } catch {
        break // 窗口被用户关掉了
      }
      sync(found.cookies)
    }
    // 窗口关闭后再读一次最终 Cookie；验证通过后的放行状态是按会话记的，
    // 这里重建会话并清掉本地风控冷却，下一次测试就能直接验证结果。
    try {
      const found = await cookiesFromDebugPort('doubao.com', port, { requireSession: false })
      sync(found.cookies)
    } catch { /* 窗口已关 */ }
    await closeVerifyWindow({ binding: { uid } })
    blockedUntil.delete(uid)
    clearVerifyRequired(uid)
    const latest = accounts.getCredential(dataDir, PROVIDER, uid)
    if (latest) sessions.set(uid, new DesktopSession(latest, { onCookiesChanged: sessionCookieSink(uid) }))
    notify()
  }

  async function verify(uid) {
    const binding = accounts.getCredential(dataDir, PROVIDER, uid)
    if (!binding) throw new ProviderError('豆包账号未登录或凭据丢失，请重新添加账号。', 401, 'sign_in_required', { signIn: 'expired' })
    const session = sessionFor(uid)
    const jarCookies = [...(session.jar?.cookies?.values?.() ?? [])]
    const currentCookies = jarCookies.length ? jarCookies : (binding.cookies || [])
    const opened = await openVerifyWindow(session, { userInitiated: true })
    if (!opened.opened) {
      const reason = opened.reason || '验证窗口没有打开'
      if (/已经开着/.test(reason)) {
        return { opened: true, alreadyOpen: true, message: '验证窗口已经开着：请在已打开的窗口里发一句话完成验证，完成后关闭窗口。' }
      }
      return { opened: false, reason }
    }
    void watchVerifyWindow(uid, opened.port, { ...binding, cookies: currentCookies.length ? currentCookies : binding.cookies })
    return { opened: true, message: '已打开验证窗口：在窗口里给豆包发一句话完成验证，完成后关闭窗口再回来测试。' }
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
    // 在途 / 最近派发账本只在内存里，进程收尾时一并清掉，避免残留的 0 值把选号带偏
    inflight.clear()
    lastUsedAt.clear()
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
    verify,
    refresh,
    setEvents(handlers) { events = handlers || {} },
    shutdown,
  }
}

module.exports = { createDoubao }
