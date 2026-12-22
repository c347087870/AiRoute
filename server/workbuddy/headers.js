// WorkBuddy 出站请求头构造

const crypto = require('crypto')
const C = require('./constants')

// 读 identity 覆盖值（缺失/非字符串返回空串；调用方按「空串回落默认」消费）
function idv(opts, key) {
  const v = opts && opts.identity ? opts.identity[key] : ''
  return typeof v === 'string' ? v : ''
}

// ===== 区域判定 =====
// 区域有两个来源，二者都要认：
//   1. account.realm —— 账号对象自身（请求转发 / 账号运维等已有账号的场景）
//   2. opts.realm    —— 调用方显式指定（OAuth 登录阶段**还没有账号对象**，
//                       此时 account 传的是 null，区域只能靠 opts 带进来）
// 早先只认 account.realm，导致「选国际版添加账号」时 OAuth 仍走国内域名——
// 授权链接指向国内站，登录自然拿不到国际版凭证。
function isGlobalAccount(account, opts) {
  if (account && account.realm === 'global') return true
  if (opts && opts.realm === 'global') return true
  return false
}

// Accept-Language：国际版 en-US，国内版 zh-CN
// identity.acceptLanguage 覆盖只在国内版生效（与域名覆盖同理：它是给国内链路的调节项）
function acceptLanguage(opts = {}, account = null) {
  if (isGlobalAccount(account, opts)) return C.GLOBAL_ACCEPT_LANGUAGE
  return idv(opts, 'acceptLanguage') || 'zh-CN'
}

// Origin/Referer 基础域：国际版 workbuddy.ai，国内版 codebuddy.cn
// identity.originReferer 覆盖同样只在国内版生效
function originRefererOf(account, opts = {}) {
  if (isGlobalAccount(account, opts)) return C.ORIGIN_REFERER_GLOBAL
  return idv(opts, 'originReferer') || C.ORIGIN_REFERER_CN
}

// 客户端出站 UA（chat / refresh / 模型目录共用）：按「使用端身份」（opts.clientIdentity）组装——
// workbuddy（默认）= 官方 WorkBuddy 桌面端三段式；codebuddy = 官方 CodeBuddy IDE 两段式
// （官网积分记录「使用端」列按出站 UA 服务端归因，故身份切换即改这里）
// identity 可整串覆盖（workbuddyUA / codebuddyUA），也可只覆盖版本号段
// 国际版账号：平台段必须换成官方国际版 productName（WorkBuddy AI），
// 送成国内版的 WorkBuddy 可能触发上游 403 code 11140
function userAgent(account, opts = {}) {
  if (opts.userAgent) return opts.userAgent // 显式覆盖一切
  const clientVersion = idv(opts, 'clientVersion') || C.DEFAULT_CLIENT_VERSION
  const cliVersion = idv(opts, 'cliVersion') || C.DEFAULT_CLI_VERSION

  // 国际版优先于 clientIdentity：平台段（WorkBuddy AI）是国际链路的硬要求，
  // 送错可能触发上游 403 code 11140；而 clientIdentity 是国内站「使用端」归因的概念，
  // 对国际站不适用。曾把 clientIdentity 判断放在前面，导致配置里选了 codebuddy 时
  // 国际版账号拿到 CodeBuddyIDE/... 的 UA（既不是 WorkBuddy AI，也不是国际形态）。
  if (isGlobalAccount(account, opts)) {
    // workbuddyUA 是「整串 UA 覆盖」，其持久化值通常是从界面保存下来的国内版形态
    // （WorkBuddy/<v> WorkBuddy/<v> CLI/<v>）——直接采信会把平台段降级。
    // 仅当覆盖串本身就含国际版平台段时才采信；版本号覆盖照常生效。
    const override = idv(opts, 'workbuddyUA')
    if (override && override.includes(C.GLOBAL_UA_PLATFORM)) return override
    return `WorkBuddy/${clientVersion} ${C.GLOBAL_UA_PLATFORM}/${clientVersion} CLI/${cliVersion}`
  }

  if (opts.clientIdentity === 'codebuddy') {
    const ideVersion = idv(opts, 'ideVersion') || C.DEFAULT_IDE_VERSION
    return idv(opts, 'codebuddyUA') || `CodeBuddyIDE/${ideVersion} CodeBuddy/${ideVersion}`
  }
  return idv(opts, 'workbuddyUA') || `WorkBuddy/${clientVersion} WorkBuddy/${clientVersion} CLI/${cliVersion}`
}

// 桌面端事件链 UA（默认按桌面版本 + CLI 版本段拼接；identity.desktopUA 可整串覆盖）
function desktopUA(opts = {}) {
  const dv = idv(opts, 'desktopVersion') || C.DEFAULT_DESKTOP_VERSION
  const cliVersion = idv(opts, 'cliVersion') || C.DEFAULT_CLI_VERSION
  return idv(opts, 'desktopUA') || `WorkBuddy/${dv} WorkBuddy/${dv} CLI/${cliVersion}`
}

// /v3/config 探测 UA（默认按 IDE 版本段拼接；identity.v3ConfigUA 可整串覆盖）
function v3ConfigUA(opts = {}) {
  const v = idv(opts, 'ideVersion') || C.DEFAULT_IDE_VERSION
  return idv(opts, 'v3ConfigUA') || `CodeBuddyIDE/${v} CodeBuddy/${v}`
}

// OAuth 设备授权 UA（默认官方 CLI 串；identity.oauthUA 可整串覆盖）
function oauthUA(opts = {}) {
  return idv(opts, 'oauthUA') || C.CODEBUDDY_CLI_UA
}

// billing 域 UA：单段无 CLI 段；SaaS 归属模式不设 UA；codebuddy 身份用 CodeBuddy 品牌单段
// 国际版：平台段同为官方国际版 productName（WorkBuddy AI）
function billingUA(opts = {}, account = null) {
  const name = opts.clientName || 'WorkBuddy'
  if (name === 'SaaS') return ''
  const clientVersion = idv(opts, 'clientVersion') || C.DEFAULT_CLIENT_VERSION
  // 国际版优先于 clientIdentity（同 userAgent：平台段是国际链路硬要求）
  if (isGlobalAccount(account, opts)) {
    // 持久化的 workbuddyBillingUA 通常是国内版形态（WorkBuddy/<v>），直接采信会降级平台段
    const override = idv(opts, 'workbuddyBillingUA')
    if (override && override.includes(C.GLOBAL_UA_PLATFORM)) return override
    return `${C.GLOBAL_UA_PLATFORM}/${clientVersion}`
  }
  if (opts.clientIdentity === 'codebuddy') {
    const ideVersion = idv(opts, 'ideVersion') || C.DEFAULT_IDE_VERSION
    return idv(opts, 'codebuddyBillingUA') || `CodeBuddy/${ideVersion}`
  }
  return idv(opts, 'workbuddyBillingUA') || `WorkBuddy/${clientVersion}`
}

// 账号级稳定设备头派生：sha256("wb2a:"+purpose+":"+uid) 前 18 字节 hex（36 字符）
// 盐固定 wb2a:，跨进程重启恒定
function deriveAccountStableID(uid, purpose) {
  if (!uid) return ''
  return crypto.createHash('sha256').update(`wb2a:${purpose}:${uid}`).digest('hex').slice(0, 36)
}

// 解析设备 token：账号级 > 全局配置 > 文件兜底（文件读取由调用方注入 deviceTokenFileReader）
function resolveDeviceToken(account, opts = {}) {
  if (account?.deviceToken) return account.deviceToken
  if (opts.deviceToken) return opts.deviceToken
  if (opts.deviceTokenFileReader) {
    try {
      const v = opts.deviceTokenFileReader()
      if (v) return String(v).trim()
    } catch {
      /* 读失败 → 空串，优雅降级 */
    }
  }
  return ''
}

// 用量归属头：默认使用官方桌面端指纹；SaaS 模式走旧行为；
// codebuddy 身份跟随 CodeBuddy 品牌与 IDE 版本（后台用量归因与「使用端」口径一致）
function attribHeaders(opts = {}) {
  const name = opts.clientName || 'WorkBuddy'
  if (name === 'SaaS') return { 'X-Product': 'SaaS' }
  const codebuddy = opts.clientIdentity === 'codebuddy'
  const ideName = codebuddy ? 'CodeBuddy' : name
  const version = codebuddy
    ? idv(opts, 'ideVersion') || C.DEFAULT_IDE_VERSION
    : idv(opts, 'clientVersion') || C.DEFAULT_CLIENT_VERSION
  return {
    'X-Agent-Purpose': 'conversation',
    'X-IDE-Name': ideName,
    'X-IDE-Type': ideName,
    'X-IDE-Version': version,
    'X-Product': ideName
  }
}

// 生成 32 位 hex 消息 ID
function newMessageID() {
  return crypto.randomBytes(16).toString('hex')
}

// 校验 B3 TraceId 合法性：长度 16 或 32 且全 hex
function validTraceID(s) {
  const v = String(s || '')
  if (v.length !== 16 && v.length !== 32) return false
  return /^[0-9a-fA-F]+$/.test(v)
}

// ===== CN 官方客户端契约（2026-12-21 对齐）=====
// 依据 misakano7545/workbuddy2api-panel 的 internal/upstream/cn_contract_test.go：
// 黄金头集来自 WorkBuddy 5.9.3 / 5.11.3 / 5.13.1 真机抓包，逐路径**精确**比对
// （多发或漏发任何一个头都算偏差）。
//
// 本地此前 CN chat 漏发 17 个官方头（x-stainless-* 七件套、x-agent-type/intent/runtime、
// x-private-data、acp-connection-id、baggage、b3、traceparent、x-b3-parentspanid），
// 多发 2 个客户端从不发的哨兵头（X-No-Enterprise-Id / X-No-Department-Info），
// Accept 与 X-Product 取值也与真机不同。实测后果：3 个国内号各自「首次 200 之后整条
// 会话被吊销」（WWW-Authenticate: invalid_token / Session has been revoked），RT 连带作废。
//
// 国际版网关另有一套校验，本次不动——避免动到正在正常工作的链路。

// openai-node SDK 自带指纹 + 业务 agent 头（两版真机一致；客户端升级时需同步这三个常量）
const CN_SDK_HEADERS = {
  'X-Stainless-Lang': 'js',
  'X-Stainless-Package-Version': '6.25.0',
  'X-Stainless-OS': 'Windows',
  'X-Stainless-Arch': 'x64',
  'X-Stainless-Runtime': 'node',
  'X-Stainless-Runtime-Version': 'v22.21.1',
  'X-Stainless-Retry-Count': '0'
}

// 16 位 hex 随机 span id（B3 规范要求 16 位；不能从消息 ID 截取——那会带出时间前缀）
function newSpanID() {
  return crypto.randomBytes(8).toString('hex')
}

// 32 位 hex 随机 trace id
function newTraceID() {
  return crypto.randomBytes(16).toString('hex')
}

// UUID 形态（36 字符带横线，任意版本）
function isUUIDShape(s) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''))
}

// 组装 UUIDv7：48 位毫秒时间前缀 + 版本/变体位（真机 X-Conversation-ID 恒为该形态）
function formatUUIDv7(ms, tail) {
  const u = Buffer.alloc(16)
  u.writeUIntBE(Math.max(0, Math.floor(ms)), 0, 6)
  Buffer.from(tail).copy(u, 6, 0, 10)
  u[6] = (u[6] & 0x0f) | 0x70
  u[8] = (u[8] & 0x3f) | 0x80
  const h = u.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// 时间前缀锚定 2026-01-01 起 24 个月窗口（与参考实现同口径）
const V7_ANCHOR_MS = 1767225600000
const V7_WINDOW_MS = 24 * 30 * 24 * 60 * 60 * 1000

// 按 (账号, 会话源, 用途) 稳定派生 UUIDv7：同会话恒定、跨账号不同、形态与真机一致。
// uid 参与哈希输入 → 不同账号打同一会话也不会共用上游前缀缓存槽。
function stableTimeOrderedID(uid, convSrc, purpose = '') {
  const sum = crypto
    .createHash('sha256')
    .update(`${uid}|${convSrc}${purpose ? `|${purpose}` : ''}`)
    .digest()
  const ms = V7_ANCHOR_MS + Number(sum.readBigUInt64BE(8) % BigInt(V7_WINDOW_MS))
  return formatUUIDv7(ms, sum.subarray(0, 10))
}

// 无会话源时现造一个客户端同形态的时间有序 UUIDv7
function newTimeOrderedID() {
  return formatUUIDv7(Date.now(), crypto.randomBytes(10))
}

// 会话级稳定 trace / parent span：真机同会话多次调用同值，只有 span 逐次变化
function sessionTraceID(uid, convSrc) {
  return crypto.createHash('sha256').update(`wb2a:trace:${uid}:${convSrc}`).digest('hex').slice(0, 32)
}

function sessionParentSpanID(uid, convSrc) {
  return crypto.createHash('sha256').update(`wb2a:pspan:${uid}:${convSrc}`).digest('hex').slice(0, 16)
}

// base URL → 裸主机名（X-Domain 兜底用；解析失败回落 fallback）
function hostOfBase(base, fallback) {
  try {
    return new URL(base).host || fallback
  } catch {
    return fallback
  }
}

// ===== 第一方 origin 的客户端身份头（官方 main/client-identity.js）=====
// 官方把这组头通过 origin 拦截器注入到「第一方 origin」（product.json 的 endpoint）的
// **所有** 请求上——chat / billing / refresh / growth 全在同一个域，因此都要带。
// 平台段官方取 process.platform 归一（windows / macos / linux），这里跟随本机真实平台。
function clientPlatformOf(value = process.platform) {
  const s = String(value || '').toLowerCase()
  if (s.includes('darwin') || s.includes('mac')) return 'macos'
  if (s.includes('win')) return 'windows'
  if (s.includes('linux')) return 'linux'
  return ''
}

function clientIdentityHeaders(account, opts = {}) {
  const headers = {}
  // 版本段与 UA 的 WorkBuddy/<ver> 同源，避免「UA 旧、头新」自相矛盾
  const version = idv(opts, 'clientVersion') || C.DEFAULT_CLIENT_VERSION
  if (version) headers['X-Client-Version'] = version
  const platform = clientPlatformOf(opts.clientPlatform)
  if (platform) headers['X-Client-Platform'] = platform
  // 产品名对应「该区域官方客户端的 applicationName」：国内 WorkBuddy，国际 WorkBuddy AI
  // （官方 toSafeHeaderValue 会把空格归一成 '-'，故国际版发 WorkBuddy-AI）
  headers['X-Client-Product'] = isGlobalAccount(account, opts)
    ? C.CLIENT_IDENTITY_PRODUCT_GLOBAL
    : C.CLIENT_IDENTITY_PRODUCT
  return headers
}

// 公共请求头（所有 API 共享）
function commonHeaders(account, opts = {}) {
  const origin = originRefererOf(account, opts)
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    Origin: origin,
    Referer: `${origin}/`,
    'User-Agent': userAgent(account, opts),
    'X-CodeBuddy-Request': '1', // 官方风控闸门头，所有 API 必带
    'Accept-Language': acceptLanguage(opts, account)
  }
  Object.assign(headers, clientIdentityHeaders(account, opts))
  const uid = account?.uid || ''
  if (uid) {
    headers['X-Machine-ID'] = deriveAccountStableID(uid, 'machine')
    headers['X-Session-ID'] = deriveAccountStableID(uid, 'session')
  }
  return headers
}

// 会话头族（消息级 32 hex ID + 轮级聚合 ID + 会话 ID + 链路族）
// X-Conversation-ID **始终发送**：国际端点收紧了通道校验，缺该头会直接
// 400 / 11-128（conversation id missing）。
// account 缺省（无账号上下文的直接调用）或国际版账号 → 保持原形态；
// 国内版账号 → 按真机契约（见文件头 CN 契约注释）。
function conversationHeaders(meta = {}, account = null) {
  const messageID = newMessageID()
  const convReqID = meta.conversationRequestId || newMessageID()
  const rawConv = String(meta.conversationId || '')

  if (!account || isGlobalAccount(account)) {
    return {
      'X-Conversation-ID': rawConv || newMessageID(),
      'X-Conversation-Request-ID': convReqID,
      'X-Conversation-Message-ID': messageID,
      'X-Request-ID': messageID,
      'X-Root-Request-ID': convReqID,
      'X-Trace-ID': meta.traceId || convReqID,
      'X-B3-TraceId': validTraceID(convReqID) ? convReqID : messageID,
      'X-B3-SpanId': messageID.slice(0, 16),
      'X-B3-Sampled': '1'
    }
  }

  const uid = account.uid || ''
  // 客户端声明了 UUID 形态会话 → 原样透传（保持会话语义）；否则按 (账号, 会话源)
  // 派生稳定 v7——真机该头恒为 v7，32 hex / 自造串本身就是可判别形态。
  const conversationID = isUUIDShape(rawConv)
    ? rawConv
    : rawConv
      ? stableTimeOrderedID(uid, rawConv)
      : newTimeOrderedID()
  // X-Trace-ID 与 request id 互不回落（真机两族恒不相等）；trace 挂会话上下文
  const traceID = validTraceID(meta.traceId)
    ? meta.traceId
    : rawConv
      ? sessionTraceID(uid, rawConv)
      : newTraceID()
  const spanID = newSpanID()
  const parentSpanID = rawConv ? sessionParentSpanID(uid, rawConv) : newSpanID()
  return {
    'X-Conversation-ID': conversationID,
    'X-Conversation-Request-ID': convReqID,
    'X-Conversation-Message-ID': messageID,
    'X-Request-ID': messageID,
    'X-Root-Request-ID': convReqID,
    'X-Trace-ID': traceID,
    'X-B3-TraceId': traceID,
    'X-B3-SpanId': spanID,
    'X-B3-ParentSpanId': parentSpanID,
    'X-B3-Sampled': '1',
    // B3 单头与 W3C traceparent：官方两版都双发，只发 X-B3-* 三件套本身就是偏差
    b3: `${traceID}-${spanID}-1-${parentSpanID}`,
    traceparent: `00-${traceID}-${spanID}-01`,
    // acp-connection-id 与会话 ID 同为 v7 形态、同会话稳定、但值不同
    'acp-connection-id': rawConv ? stableTimeOrderedID(uid, rawConv, 'acp') : newTimeOrderedID(),
    // baggage：OTel 传播器序列化，成员集合固定 4 个（两个 buddy 键留空值也发）
    baggage: `buddyId=,buddyName=,codebuddy.session_id=${conversationID},codebuddy.conversation_request_id=${convReqID}`
  }
}

// 聊天请求头：CommonHeaders + 鉴权 + 账号头 + 归属头 + 会话头族 + 设备头
function chatHeaders(account, meta = {}, opts = {}) {
  const headers = { ...commonHeaders(account, opts) }
  const global = isGlobalAccount(account, opts)
  // CN chat 对齐官方 WorkBuddy 桌面端真机形态：
  //   - misakano7545/workbuddy2api-panel 的 cn_contract_test.go（5.9.3/5.11.3 真机抓包）
  //     把 Origin/Referer/Accept-Language/X-Machine-ID/X-Session-ID 列为 chat 的 absent 头；
  //   - smart-open/TraeWorkAssistant 018e99b 真机复现：多带这些头会被上游判为「非真实客户端」，
  //     首次 200 后整个会话被吊销（invalid_token / "Session has been revoked"），RT 连带作废。
  // 客户端走 RPC（node fetch）无浏览器语义，这几个头一律不发。仅 CN 生效：
  // 国际版（workbuddy.ai）网关另有一套校验，头集保持原样。
  if (!global) {
    delete headers.Origin
    delete headers.Referer
    delete headers['Accept-Language']
    delete headers['X-Machine-ID']
    delete headers['X-Session-ID']
  }
  // Accept：真机 chat 只发 application/json（SSE 照样收）；多带 ", text/event-stream" 属自造
  headers.Accept = global ? 'application/json, text/event-stream' : 'application/json'

  const accessToken = account?.accessToken || ''
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  else headers['X-No-Authorization'] = '1'

  const uid = account?.uid || ''
  if (uid) headers['X-User-Id'] = uid
  else headers['X-No-User-Id'] = '1'

  // 企业与域头
  // 国际版例外（见下）：企业头与域头都写死为国际版形态，不回退登录返回的 domain
  const enterpriseId = account?.enterpriseId || ''
  if (global) {
    // 国际版 chat 专属声明：显式声明「无企业」+ 域写死 workbuddy.ai。
    // 登录返回的 domain 可能是别的取值，透传会被上游判为可疑请求
    headers['X-No-Enterprise-Id'] = '1'
    delete headers['X-Enterprise-Id']
    headers['X-Domain'] = C.GLOBAL_DOMAIN_HEADER
  } else {
    // CN 桌面端**只发有值的**企业头：X-No-Enterprise-Id / X-No-Department-Info 是
    // CodeBuddy CLI 的哨兵约定，桌面端从不发——多发一个客户端不存在的头同样是指纹。
    if (enterpriseId) headers['X-Enterprise-Id'] = enterpriseId
    else delete headers['X-No-Enterprise-Id']
    // X-Domain 必发：缺 domain 时回落 chat base 主机名，而不是干脆不发（缺头同样可判别）
    headers['X-Domain'] = account?.domain || hostOfBase(chatBaseOf(account, opts), 'www.workbuddy.cn')
    delete headers['X-No-Department-Info']
  }

  Object.assign(headers, attribHeaders(opts))
  if (!global) {
    // X-Product 是 SKU 段，真机恒 SaaS（X-IDE-* 才承载产品名）；本地原先填产品名
    headers['X-Product'] = 'SaaS'
    // X-Private-Data：开了模型优化 → false（CN 个人号真机恒 false；企业版默认关优化 → true）
    headers['X-Private-Data'] = enterpriseId ? 'true' : 'false'
    headers['X-Agent-Runtime'] = 'local-agent'
    headers['X-Agent-Type'] = 'main'
    headers['X-Agent-Intent'] = 'craft'
    Object.assign(headers, CN_SDK_HEADERS)
  }

  const ip = opts.clientIP || ''
  if (opts.passthroughIP && ip) {
    headers['X-Forwarded-For'] = ip
    headers['X-Real-IP'] = ip
    headers['X-Client-IP'] = ip
  }

  const deviceToken = resolveDeviceToken(account, opts)
  if (deviceToken) headers['X-Device-Token'] = deviceToken

  Object.assign(headers, conversationHeaders(meta, account))
  // 安全红线：chat 请求永不携带 X-Refresh-Token
  return headers
}

// billing / growth 域请求头
// CN 按真机 billing 族契约（5.13.1 抓包，见文件头注释）：
//   不发 X-CodeBuddy-Request / Accept-Language / X-Machine-ID / X-Session-ID / X-Tenant-Id
//   （客户端从不发；此前「与 chat 保持设备身份一致」是按 CodeBuddy CLI 口径补的），
//   必带 X-Request-ID（32 hex 随机）。国际版保持原形态。
function billingHeaders(account, opts = {}) {
  const global = isGlobalAccount(account, opts)
  const headers = {
    Authorization: `Bearer ${account?.accessToken || ''}`,
    Accept: 'application/json',
    'Content-Type': 'application/json'
  }
  const ua = opts.userAgent || billingUA(opts, account)
  if (ua) headers['User-Agent'] = ua

  const uid = account?.uid || ''
  if (uid) headers['X-User-Id'] = uid
  const enterpriseId = account?.enterpriseId || ''
  if (enterpriseId) headers['X-Enterprise-Id'] = enterpriseId

  if (global) {
    headers['X-CodeBuddy-Request'] = '1'
    headers['Accept-Language'] = acceptLanguage(opts, account)
    if (uid) {
      headers['X-Machine-ID'] = deriveAccountStableID(uid, 'machine')
      headers['X-Session-ID'] = deriveAccountStableID(uid, 'session')
    }
    if (enterpriseId) headers['X-Tenant-Id'] = enterpriseId // 与 Enterprise-Id 同值，同时发
    // 国际版：域写死 workbuddy.ai，与 chat 通道口径一致
    headers['X-Domain'] = C.GLOBAL_DOMAIN_HEADER
  } else {
    headers['X-Request-ID'] = newMessageID()
    headers['X-Domain'] = account?.domain || hostOfBase(billingBaseOf(account, opts), 'www.codebuddy.cn')
  }

  const deviceToken = resolveDeviceToken(account, opts)
  if (deviceToken) headers['X-Device-Token'] = deviceToken
  // billing 域同属第一方 origin，身份头与 chat 一致
  Object.assign(headers, clientIdentityHeaders(account, opts))
  return headers
}

// token 刷新请求头（X-Refresh-Token 仅允许出现在此）
// CN 按真机 refresh 契约：RPC 族不发 Origin/Referer/Accept-Language/X-CodeBuddy-Request/
// X-Requested-With，必带 X-Product: SaaS 与 X-Request-ID。国际版保持原形态。
function refreshHeaders(account, refreshToken, opts = {}) {
  if (!isGlobalAccount(account, opts)) {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/plain, */*',
      'User-Agent': userAgent(account, opts),
      Authorization: `Bearer ${account?.accessToken || ''}`,
      'X-Refresh-Token': refreshToken,
      'X-Auth-Refresh-Source': 'plugin',
      'X-Product': 'SaaS',
      'X-Request-ID': newMessageID(),
      'X-User-Id': account?.uid || '',
      'X-Domain': account?.domain || hostOfBase(chatBaseOf(account, opts), 'www.workbuddy.cn'),
      ...clientIdentityHeaders(account, opts)
    }
  }

  const headers = { ...commonHeaders(account, opts) }
  headers['X-Refresh-Token'] = refreshToken
  const enterpriseId = account?.enterpriseId || ''
  if (enterpriseId) headers['X-Enterprise-Id'] = enterpriseId
  headers['X-Auth-Refresh-Source'] = 'plugin'
  return headers
}

// 桌面端事件链请求头（report / 外观设置）
function desktopHeaders(account, opts = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: '*/*',
    'User-Agent': desktopUA(opts),
    'X-CodeBuddy-Request': '1',
    Authorization: `Bearer ${account?.accessToken || ''}`,
    'X-User-Id': account?.uid || '',
    'x-client-platform': 'desktop'
  }
  const enterpriseId = account?.enterpriseId || ''
  if (enterpriseId) headers['X-Enterprise-Id'] = enterpriseId
  return headers
}

// 官网域请求头（web 口径领奖 / 上报）
function webHeaders(account, opts = {}) {
  const origin = originRefererOf(account, opts)
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': userAgent(account, opts),
    'X-CodeBuddy-Request': '1',
    'x-client-platform': 'web',
    Origin: origin,
    Referer: `${origin}/`,
    Authorization: `Bearer ${account?.accessToken || ''}`,
    'X-User-Id': account?.uid || ''
  }
}

// /v3/config 专用请求头（UA 敏感：缺 CodeBuddy 版本号会 400 code=12403）
// uaOverride：国际版目录探测需要并发多种 UA（不同 UA 下发不同模型集），
// 传了就用它，不再走 v3ConfigUA 的 identity 覆盖
// CN 按真机契约补 X-Request-ID 与 X-Client-* 三头、去掉 X-CodeBuddy-Request（客户端不发）；
// UA 仍走本地多 UA 探测策略（三种都是官方客户端 UA，取并集是本地刻意行为，不改）。
function v3ConfigHeaders(account, opts = {}, uaOverride = '') {
  const headers = {
    Accept: 'application/json, text/plain, */*',
    'X-Requested-With': 'XMLHttpRequest',
    Authorization: `Bearer ${account?.accessToken || ''}`,
    'X-Product': 'SaaS',
    'User-Agent': uaOverride || opts.userAgent || v3ConfigUA(opts)
  }
  const uid = account?.uid || ''
  if (uid) headers['X-User-Id'] = uid
  headers['X-Domain'] = v3ConfigDomain(account, opts)
  if (isGlobalAccount(account, opts)) {
    headers['X-CodeBuddy-Request'] = '1'
  } else {
    headers['X-Request-ID'] = newMessageID()
    Object.assign(headers, clientIdentityHeaders(account, opts))
  }
  return headers
}

// /v3/config 的 X-Domain：账号 domain 去 scheme/尾斜杠 > chatBase host > 默认
function v3ConfigDomain(account, opts = {}) {
  const raw = String(account?.domain || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .trim()
  if (raw) return raw
  const chatBase = chatBaseOf(account, opts)
  try {
    return new URL(chatBase).host
  } catch {
    return 'copilot.tencent.com'
  }
}

// chat 域：按账号区域切（国际版 workbuddy.ai / 国内版 copilot.tencent.com）
// 优先级：显式 chatBaseCN > 账号区域 > identity.chatBase 覆盖 > 内置默认
//
// 注意：identity 的域名覆盖（chatBase/billingBase/webBase）语义是「给国内版换自定义端点」，
// 因此**只在国内版生效**。曾把它放在区域判断之后无条件读取，导致配置里一旦设过
// identity.chatBase，国际版也会被拉回该域名（实测：选了国际版仍拿到国内站授权链接）。
function chatBaseOf(account, opts = {}) {
  if (opts.chatBaseCN) return opts.chatBaseCN
  if (isGlobalAccount(account, opts)) return C.GLOBAL_CHAT_BASE
  return idv(opts, 'chatBase') || C.CHAT_BASE_CN
}

// billing 域：国际版与 chat 同域
function billingBaseOf(account, opts = {}) {
  if (opts.billingBaseCN) return opts.billingBaseCN
  if (isGlobalAccount(account, opts)) return C.GLOBAL_BILLING_BASE
  return idv(opts, 'billingBase') || C.BILLING_BASE_CN
}

// 官网域：国际版与 chat 同域
function webBaseOf(account, opts = {}) {
  if (opts.webBaseCN) return opts.webBaseCN
  if (isGlobalAccount(account, opts)) return C.GLOBAL_WEB_BASE
  return idv(opts, 'webBase') || C.WEB_BASE_CN
}

// ===== 计费域路径（按区域）=====
// 国内版只认带 /v2 前缀的形态；国际版反过来——无前缀优先，404 时回落 /v2。
// 顺序写反会让国际版计费调用常态失败（每次多一次 404 往返，甚至直接判失败）。

// 余额查询路径候选序列（按优先级）
// opts：与其它头函数一致，用于 OAuth / 无账号对象场景下按 opts.realm 判定区域
function billingMeterPathsOf(account, opts = {}) {
  if (isGlobalAccount(account, opts)) return [C.BILLING_METER_PATH_GLOBAL, C.BILLING_METER_PATH_GLOBAL_V2]
  return [C.BILLING_METER_PATH_V2]
}

// 签到路径候选序列（按优先级）
function checkinPathsOf(account, opts = {}) {
  if (isGlobalAccount(account, opts)) return [C.DAILY_CHECKIN_PATH_GLOBAL, C.DAILY_CHECKIN_PATH_GLOBAL_V2]
  return [C.DAILY_CHECKIN_PATH_V2]
}

// 从入站请求提取客户端 IP（X-Forwarded-For 第一段，回落 X-Real-IP）
function extractClientIP(headers) {
  const get = name => {
    if (!headers) return ''
    const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase())
    return key ? String(headers[key] ?? '') : ''
  }
  const xff = get('x-forwarded-for')
  if (xff) {
    const first = xff.split(',')[0].trim()
    if (first) return first
  }
  return get('x-real-ip').trim()
}

module.exports = {
  idv,
  userAgent,
  billingUA,
  desktopUA,
  v3ConfigUA,
  oauthUA,
  deriveAccountStableID,
  resolveDeviceToken,
  newMessageID,
  validTraceID,
  acceptLanguage,
  originRefererOf,
  commonHeaders,
  clientIdentityHeaders,
  clientPlatformOf,
  conversationHeaders,
  chatHeaders,
  billingHeaders,
  refreshHeaders,
  desktopHeaders,
  webHeaders,
  v3ConfigHeaders,
  chatBaseOf,
  billingBaseOf,
  webBaseOf,
  extractClientIP,
  // 区域
  isGlobalAccount,
  billingMeterPathsOf,
  checkinPathsOf,
  v3ConfigHeaders
}
