/**
 * 豆包工作桌面会话。
 *
 * 关键事实：这套接口是给客户端自己用的，请求要靠四个东西才被认成「桌面端」——
 * 登录 Cookie、桌面客户端的查询参数（aid=582478、pc_version、channel 等）、
 * 设备标识（device_id / web_id / tea_uuid），以及启动接口下发的 bot_id。
 * 少任何一个，服务端要么判 login invalid，要么报 common invalid param，
 * 要么把请求当成网页脚本触发人工验证。
 */
const {  ProviderError, upstreamError  } = require('./errors.js')
const {  parseModels, parseSsrModels, fallbackModels  } = require('./models.js')
const {  join  } = require('node:path')
const {  homedir  } = require('node:os')
const {  execFileSync  } = require('node:child_process')
const {  randomBytes  } = require('node:crypto')
const BASE = 'https://www.doubao.com'

/** 与已安装豆包客户端版本不一致时，服务端容易把请求判成异常客户端。 */
const DEFAULT_CLIENT_VERSION = '2.41.16'
const APP_RUNTIME_VERSION = '3.50.7'
const APP_CHROMIUM_VERSION = '147.0.7727.149'
const APP_CHANNEL = '1001'

/** 客户端固定参数。
 *
 * 这些值来自豆包桌面客户端 2.41.16 的入口脚本（entry-main 的 CommonParams）：
 * aid=582478 是桌面端应用 ID，497858 是网页登录用的，拿网页参数直接打
 * /chat/completion 会被风控判定语义验证；web_platform=desktop 配合
 * doubao_device_platform=desktop 才是桌面客户端身份。
 */
const DESKTOP_PARAMS = {
  aid: '582478',
  real_aid: '582478',
  pkg_type: 'release_version',
  device_platform: 'web',
  doubao_device_platform: 'desktop',
  web_platform: 'desktop',
  version_code: '20800',
  language: 'zh',
  samantha_web: '1',
  'use-olympus-account': '1',
  runtime: 'web',
}

/** 读取本机豆包客户端版本；读不到就用当前实测可用的版本兜底。 */
let detectedVersion
function detectClientVersion() {
  const override = String(process.env.DOUBAO_CLIENT_VERSION || '').trim()
  if (/^\d+(?:\.\d+)+$/.test(override)) return override
  if (detectedVersion) return detectedVersion
  if (process.platform === 'win32') {
    try {
      const output = execFileSync('reg', ['query', 'HKCU\\Software\\Doubao', '/v', 'Version'], {
        encoding: 'utf8', windowsHide: true, timeout: 1500,
      })
      const match = output.match(/Version\s+REG_SZ\s+(\d+(?:\.\d+)+)/i)
      if (match) {
        detectedVersion = match[1]
        return detectedVersion
      }
    } catch {}
  }
  detectedVersion = DEFAULT_CLIENT_VERSION
  return detectedVersion
}

function clientUserAgent(version) {
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/${version}`
}

function traceId() {
  return `04-${randomBytes(16).toString('hex')}-${randomBytes(8).toString('hex')}-01`
}

// 风控冷却时长。豆包的验证是按账号投的，用户不打开网页去验证就一直是拦着的，
// 所以这里宁可等久一点，也不要在冷却期内反复试探。
const CHALLENGE_COOLDOWN = 5 * 60_000

/**
 * 两次对话请求之间的最小间隔。
 *
 * **默认 0（不限制）**——真实用户不会一秒打一次，人手问一句要几十秒，
 * 插件自己限速纯属多余，还会拖慢正常对话。
 *
 * 这个开关是给调试和批量验证用的：那种场景才会一秒连着发好几个请求，
 * 而密集请求正是豆包风控最敏感的特征，一旦进验证状态要等很久才恢复。
 * 调试验证时设 `DOUBAO_MIN_GAP_MS=10000` 之类，强制自己放慢。
 */
function minGapMs() {
  const raw = Number(process.env.DOUBAO_MIN_GAP_MS)
  if (Number.isFinite(raw) && raw > 0) return raw
  return 0
}

/** 没有客户端时用的 bot_id 兜底值（豆包工作桌面端的默认助手） */
const FALLBACK_BOT = '7338286299411103781'

/** 豆包工作客户端的默认数据目录 */
/**
 * 客户端 User Data 目录的候选位置。
 *
 * 豆包工作不同版本/不同渠道装的目录名不一样，实测见过 `Doubao` 和 `DoubaoWork`
 * 两种，还有可能装在 Roaming 下。只认死一个名字会让用户被迫手填路径，
 * 所以这里列出所有见过的位置，逐个试。
 */
function userDataDirCandidates() {
  const home = homedir()
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    const roaming = process.env.APPDATA || join(home, 'AppData', 'Roaming')
    return [
      join(local, 'Doubao', 'User Data'),
      join(local, 'DoubaoWork', 'User Data'),
      join(roaming, 'Doubao', 'User Data'),
      join(roaming, 'DoubaoWork', 'User Data'),
    ]
  }
  if (process.platform === 'darwin') {
    const support = join(home, 'Library', 'Application Support')
    return [join(support, 'Doubao'), join(support, 'DoubaoWork')]
  }
  const config = process.env.XDG_CONFIG_HOME || join(home, '.config')
  return [join(config, 'Doubao'), join(config, 'DoubaoWork')]
}

/** 极简 cookie jar：豆包只在 doubao.com 下用，按域名后缀匹配即可 */
class Jar {
  constructor(cookies = []) { this.cookies = new Map() }
  static from(cookies) {
    const jar = new Jar()
    for (const cookie of cookies) {
      const key = `${cookie.domain}|${cookie.path || '/'}|${cookie.name}`
      jar.cookies.set(key, { ...cookie })
    }
    return jar
  }
  headerFor(url) {
    const host = new URL(url).hostname
    const now = Math.floor(Date.now() / 1000)
    const parts = []
    for (const cookie of this.cookies.values()) {
      const domain = cookie.domain.replace(/^\./, '')
      if (host !== domain && !host.endsWith(`.${domain}`)) continue
      // expires <= 0 是会话 Cookie（CDP 给的 -1 / 导入给的 0），不能当过期丢掉
      if (cookie.expires > 0 && cookie.expires < now) continue
      parts.push(`${cookie.name}=${cookie.value}`)
    }
    return parts.join('; ')
  }
  absorb(url, setCookies) {
    const host = new URL(url).hostname
    for (const raw of setCookies) {
      const [pair, ...attrs] = raw.split(';')
      const index = pair.indexOf('=')
      if (index < 0) continue
      const name = pair.slice(0, index).trim()
      const value = pair.slice(index + 1).trim()
      if (!name) continue
      const cookie = { name, value, domain: host, path: '/', expires: 0, secure: true }
      for (const attr of attrs) {
        const [k, v = ''] = attr.split('=')
        const key = k.trim().toLowerCase()
        if (key === 'domain') cookie.domain = v.trim().replace(/^\./, '')
        else if (key === 'path') cookie.path = v.trim() || '/'
        else if (key === 'max-age') cookie.expires = Math.floor(Date.now() / 1000) + Number(v)
        else if (key === 'expires') { const t = Date.parse(v); if (!Number.isNaN(t)) cookie.expires = Math.floor(t / 1000) }
        else if (key === 'secure') cookie.secure = true
      }
      this.cookies.set(`${cookie.domain}|${cookie.path}|${cookie.name}`, cookie)
    }
  }
}

class DesktopSession {
  constructor(binding, { fetcher = fetch, importer } = {}) {
    this.binding = binding
    this.fetcher = fetcher
    this.importer = importer
    this.readyAt = 0
    // 串行化：同一账号同一时刻只跑一个对话请求。
    // 并发打上游既容易触发风控，也会让会话清理错乱。
    this.queue = Promise.resolve()
    this.inFlight = 0
    // 被豆包要求人工验证后，一段时间内不再打上游。
    // 风控是按账号+出口 IP 记的，验证没过之前每多打一次都可能让解除时间推后。
    this.challengeUntil = 0
  }

  /** 风控冷却中？返回剩余毫秒，0 表示可以请求 */
  challengeLeft() {
    return Math.max(0, this.challengeUntil - Date.now())
  }

  /** 记一次风控拦截，进入冷却 */
  noteChallenge(ms = CHALLENGE_COOLDOWN) {
    this.challengeUntil = Math.max(this.challengeUntil, Date.now() + ms)
    // 从此刻开始计 30 秒，避免下一个请求立刻用 launch 探测把冷却清掉、又撞一次上游
    this.lastProbeAt = Date.now()
  }

  /**
   * 冷却期内用只读接口探测服务端是否已放行，放行则提前清除冷却（Issue: 过验证后仍要等满 5 分钟）。
   * 约束：距上次探测至少 30 秒，避免变成每次请求都打上游、反而推后风控解除。
   * 探测用 /alice/user/launch（纯查询、不建会话、不消耗额度）。
   * @returns {Promise<boolean>} true 表示已放行，冷却已清除
   */
  async probeChallenge(signal) {
    if (!this.challengeUntil || Date.now() - (this.lastProbeAt ?? 0) < 30_000) return false
    this.lastProbeAt = Date.now()
    try {
      // 直接走底层 request，不经过 chat，只读 GET
      await this.json('/alice/user/launch', {}, signal)
      // 没抛 captcha，说明服务端已放行
      this.challengeUntil = 0
      return true
    } catch (error) {
      // 还没放行，把冷却至少再续 30 秒，避免每次都探。
      // 风控可能走 403 也可能走 429（Issue #22），两种都算「仍被挡」。
      if (error?.code === 'captcha_required' || error?.status === 403 || error?.status === 429) {
        this.challengeUntil = Math.max(this.challengeUntil, Date.now() + 30_000)
      }
      // 其他错误（网络抖动）不影响冷却判断
      return false
    }
  }

  /**
   * 排队执行一个对话请求，保证同账号串行，并强制两次请求之间的最小间隔。
   *
   * 最小间隔是为了防「短时间内连着打」——那正是豆包风控最敏感的行为模式。
   * 人手在网页上问一句要几十秒，而脚本（尤其是自动化测试）经常一秒一次，
   * 连续几次就会被打进验证状态，恢复要等很久。
   *
   * 默认 3 秒：正常人连着追问也不会比这更快，不影响体验；
   * 需要更保守可以设 DOUBAO_MIN_GAP_MS。
   */
  async exclusive(task) {
    const run = this.queue.then(async () => {
      const gap = minGapMs()
      const wait = (this.lastRequestAt ?? 0) + gap - Date.now()
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      this.inFlight++
      try {
        return await task()
      } finally {
        this.inFlight--
        this.lastRequestAt = Date.now()
      }
    })
    // 无论成败都要放行下一个，否则一次失败会把队列永久堵死
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  async ready(signal) {
    signal?.throwIfAborted()
    if (Date.now() - this.readyAt < 60_000) return
    this.pending ??= this.initialize().finally(() => { this.pending = undefined })
    await this.pending
    signal?.throwIfAborted()
  }

  async load() {
    if (this.importer) return this.importer(this.binding)
    // AiRoute 的凭据由宿主保管库（channel-credentials.json）持有，binding 里直接带
    // cookies / clientInfo，不再依赖豆包客户端的本地文件。
    return {
      profile: this.binding.profile || 'browser',
      cookies: this.binding.cookies || [],
      clientInfo: this.binding.clientInfo || {},
      clientVersion: this.binding.clientVersion || '',
    }
  }

  async initialize() {
    const local = await this.load()
    this.jar = Jar.from(local.cookies)
    this.profile = local.profile
    this.clientVersion = /^\d+(?:\.\d+)+$/.test(String(local.clientVersion || ''))
      ? String(local.clientVersion)
      : detectClientVersion()
    this.clientInfo = local.clientInfo

    // passport 接口的会话过期（error_code 13）要在这里就说清楚。
    // 之前它落到 502 upstream_error，magpie 显示「暂时无法获取额度」，
    // 用户不知道是登录过期，只会以为插件坏了。
    let identity
    try {
      identity = await this.json('/passport/account/info/v2/', undefined, undefined, {
        account_sdk_source: 'web', sdk_version: '2.2.5',
      })
    } catch (error) {
      if (error?.upstreamCode === 13) {
        throw new ProviderError(
          '豆包账号的登录态已过期，需要重新登录这个账号（在豆包工作客户端重新登录一次，或用浏览器登录/粘贴 Cookie 重新导入）。',
          401, 'sign_in_expired', { signIn: 'expired', cause: error },
        )
      }
      throw error
    }
    const uid = String(identity.user_id_str ?? identity.user_id ?? '')
    if (!uid || uid === '0' || identity.is_visitor_account) {
      throw new ProviderError('豆包工作的登录态已失效，请在客户端重新登录后重试。', 401, 'session_expired', { signIn: 'expired' })
    }
    if (this.binding.uid && this.binding.uid !== uid) {
      throw new ProviderError('豆包工作客户端已切换账号，请重新导入；绑定账号不会被静默替换。', 401, 'account_changed', { signIn: 'expired' })
    }
    const launch = await this.json('/alice/user/launch', {})
    const bot = String(launch.assistant_bot_id ?? '')
    // 用粘贴的 Cookie 登录时拿不到 bot_id，用约定的桌面端兜底值；
    // 装了客户端的话这里会是真值，两者都能被服务端接受。
    this.bot = /^[1-9]\d*$/.test(bot) ? bot : (this.binding.bot || FALLBACK_BOT)

    this.uid = uid
    this.launch = launch
    this.country = launch.country || ''
    this.name = identity.screen_name || identity.name || this.profile

    // 设备标识：粘贴 Cookie 时 clientInfo 字段是空的，而这些参数上游会校验。
    // launch 里带着服务端认可的值（在 config 下，不在顶层），用它补齐——比伪造稳定得多。
    //
    // web_id 和 device_id 用同一个值是对的：实测网页发出的 /chat/completion 里
    // device_id、web_id、tea_uuid 三项就是同一个数字。别的实现里有把两者分开的，
    // 那是客户端登录态的差异，不代表网页会话该分开。
    const launchWebId = String(launch.config?.web_id ?? launch.web_id ?? '')
    const launchTtwid = String(launch.config?.ttwid ?? launch.ttwid ?? '')
    if (/^[1-9]\d*$/.test(launchWebId)) {
      this.clientInfo ??= {}
      if (!this.clientInfo.webId) this.clientInfo.webId = launchWebId
      if (!this.clientInfo.deviceId) this.clientInfo.deviceId = launchWebId
      if (!this.clientInfo.teaUuid) this.clientInfo.teaUuid = launchWebId
    }
    if (launchTtwid) {
      this.clientInfo ??= {}
      this.clientInfo.ttwid = launchTtwid
    }

    this.readyAt = Date.now()
  }

  buildUrl(path, params = {}) {
    const url = new URL(path, BASE)
    if (url.origin !== BASE) throw new Error('请求主机不匹配。')
    const client = this.clientInfo
    const deviceId = String(client?.deviceId || '')
    const version = this.clientVersion || DEFAULT_CLIENT_VERSION
    url.search = new URLSearchParams({
      ...DESKTOP_PARAMS,
      os: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux',
      runtime_version: APP_RUNTIME_VERSION,
      client_platform: 'pc_client',
      chromium_version: APP_CHROMIUM_VERSION,
      channel: APP_CHANNEL,
      pc_version: version,
      doubao_pc_version: version,
      ...(this.paramsOverride ?? {}),
      ...(client ? {
        web_id: client.webId, device_id: client.deviceId, tea_uuid: client.teaUuid,
        // 客户端 CommonParams 的 fp 约定就是 verify_${device_id}；Cookie 里的
        // s_v_web_id 是登录会话标识，不能拿来当桌面端查询参数。
        ...(deviceId ? { iid: deviceId, fp: `verify_${deviceId}` } : (client.fingerprint ? { fp: client.fingerprint } : {})),
        // ttwid 由 launch 下发，和 Cookie 里那份一致；不带它会少一个服务端认的身份。
        ...(client.ttwid ? { ttwid: client.ttwid } : {}),
        tz_name: Intl.DateTimeFormat().resolvedOptions().timeZone,
      } : {}),
      ...(this.country ? { region: this.country, sys_region: this.country } : {}),
      ...params,
    }).toString()
    return url
  }

  async request(path, body, signal, params = {}, extraHeaders = {}) {
    const url = this.buildUrl(path, params)
    // 建连超时只保护「连不上」和「迟迟不返回响应头」。
    //
    // 关键点：AbortSignal.timeout 一旦触发会中止整个 response.body，
    // 所以不能让它跨到读流阶段——之前把 180 秒挂在 fetch 上，等于给流式输出
    // 设了硬上限，长回复（生成大段代码、长文档）会被从中间切断。
    // 这里用独立 controller，拿到响应头后清掉定时器；读流阶段的「卡住」
    // 交给 lib/stream.mjs 的空闲超时。
    const connectTimeoutMs = this.connectTimeoutMs ?? 60_000
    const connectAbort = new AbortController()
    const connectTimer = setTimeout(
      () => connectAbort.abort(new Error(`连接豆包超时（${Math.round(connectTimeoutMs / 1000)} 秒没有响应）`)),
      connectTimeoutMs,
    )
    const requestSignal = signal ? AbortSignal.any([signal, connectAbort.signal]) : connectAbort.signal

    let response
    try {
      const cookieHeader = this.jar.headerFor(url.href)
      const csrf = cookieHeader.match(/(?:^|;\s*)passport_csrf_token=([^;]+)/)?.[1] || ''
      const version = this.clientVersion || DEFAULT_CLIENT_VERSION
      response = await this.fetcher(url, {
        method: body === undefined ? 'GET' : 'POST',
        redirect: 'error',
        signal: requestSignal,
        headers: {
          'Content-Type': 'application/json',
          'Agw-Js-Conv': 'str',
          Origin: BASE,
          Referer: `${BASE}/`,
          'User-Agent': clientUserAgent(version),
          Cookie: cookieHeader,
          ...(csrf ? { 'X-Tt-Passport-Csrf-Token': csrf } : {}),
          ...extraHeaders,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } finally {
      // 响应头拿到了（或失败了），建连超时就没意义了。
      // 清掉定时器，避免它在这之后还去 abort 一个已经开着的流。
      clearTimeout(connectTimer)
    }

    const setCookies = response.headers.getSetCookie?.() ?? []
    if (setCookies.length) this.jar.absorb(url.href, setCookies)
    if (!response.ok) {
      const type = response.headers.get('content-type') || ''
      const payload = type.includes('json')
        ? await response.json().catch(() => ({}))
        : { message: (await response.text()).slice(0, 300) }
      const error = upstreamError(payload, response.status)
      // 签到那侧要按豆包自己的业务码分支，把原始码带出去
      error.upstreamCode = payload?.error?.code ?? payload?.error_code ?? payload?.code
      if (error.signIn) this.readyAt = 0
      throw error
    }
    return response
  }

  async json(path, body, signal, params) {
    const response = await this.request(path, body, signal, params)
    const text = await response.text()
    let result
    try { result = JSON.parse(text) }
    catch { throw new ProviderError(`豆包返回的不是 JSON：${text.slice(0, 200)}`, 502, 'invalid_response') }
    if ((result.code !== undefined && result.code !== 0) || (result.message === 'error')) {
      const payload = result.data?.error_code !== undefined ? result.data : result
      const error = upstreamError(payload)
      error.upstreamCode = payload?.error_code ?? payload?.code
      throw error
    }
    if (!result.data) throw new ProviderError('豆包响应缺少 data 字段。', 502, 'invalid_response')
    return result.data
  }

  /** 模型菜单（按账号缓存 60 秒；在线拿不到就用内置基线） */
  async models(signal, force = false) {
    await this.ready(signal)
    if (!force && this.catalog && Date.now() - this.catalogAt < 60_000) return this.catalog

    // 并发去重：同一时刻只允许一个请求去拉模型列表。
    // 不做的话，缓存没命中时（比如刚启动、几个客户端同时发请求）会同时打上游，
    // 既浪费又容易触发风控。和 ready() 用同一套 pending 模式。
    if (!force) {
      this.modelsPending ??= this.loadModels(signal).finally(() => { this.modelsPending = undefined })
      return this.modelsPending
    }
    return this.loadModels(signal, true)
  }

  /** 真正去拉模型列表。并发控制交给外层。 */
  async loadModels(signal, force = false) {
    if (!force && this.catalog && Date.now() - this.catalogAt < 60_000) return this.catalog

    // 先试在线接口。真正带多模型的那份数据由网页 SSR loader 取，
    // 这个接口通常只返回 entry_list；落空后再取 /chat 的 HTML 解析 SSR。
    // 两者都失败才用基线。失败后 10 分钟内不再重试，避免每次都白打请求。
    if (!force && this.modelsFailedAt && Date.now() - this.modelsFailedAt < 600_000 && this.catalog) {
      return this.catalog
    }
    let catalog
    let source = 'live'
    try {
      const payload = await this.json('/alice/slot/action_bar_v3/brief_list', {
        language_code: 'zh',
        bot_id: this.bot,
      }, signal)
      catalog = parseModels(payload)
    } catch (error) {
      if (error?.signIn) throw error
    }
    let ssr
    try {
      const response = await this.request('/chat', undefined, signal, {}, { Accept: 'text/html' })
      ssr = parseSsrModels(await response.text())
      if (ssr) source = 'ssr'
    } catch (error) {
      if (error?.signIn) throw error
    }
    // SSR 那份按账号类型给：订阅账号能拿到 Qwen 那几档，飞书账号只有自动和 2.1 Lite
    // （飞书没有 office 的 model_list）。直接替换会让飞书账号的模型从 9 个掉到 2 个，
    // 所以和基线取并集，只增不减，谁的账号都不会变少。
    const baseline = fallbackModels()
    catalog = mergeCatalogs(catalog, ssr, baseline)
    if (catalog.size <= baseline.size) {
      // SSR 没带来新模型（飞书号、免费号都这样），对外仍算基线
      if (!catalog.size) this.modelsFailedAt = Date.now()
      source = ssr ? 'live' : 'baseline'
    }
    // 记下 SSR 给了几档，账号类型不同差得很多（实测订阅号 13 条、飞书号 3 条）。
    // 只用于诊断，不参与选模型。
    this.ssrSize = ssr?.size ?? 0
    this.catalogSource = source
    this.catalog = catalog
    this.catalogAt = Date.now()
    return catalog
  }
}

/** 按顺序合并几份模型表，先出现的优先，只增不减；全空返回 null */
function mergeCatalogs(...catalogs) {
  const merged = new Map()
  for (const one of catalogs) {
    if (!one) continue
    for (const [key, entry] of one) if (!merged.has(key)) merged.set(key, entry)
  }
  return merged.size ? merged : null
}


module.exports = { BASE, DESKTOP_PARAMS, FALLBACK_BOT, userDataDirCandidates, traceId, DesktopSession }
