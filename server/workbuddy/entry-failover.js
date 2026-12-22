// WorkBuddy 国内版「入口故障切换」（对齐官方桌面端 productFeaturesConfig.NetworkFailover）
//
// 官方桌面端把国内 SaaS 的对话入口分两类：
//   前门  www.workbuddy.cn / copilot.tencent.com（AiRoute 默认用前者，与官方桌面端一致）
//   备用  wb.tencentbuddy.com
// 前门出「基础设施类」错误时，同一请求换一次入口重发；备用入口再错就不再切。
// 每个入口独立熔断：60s 窗内 3 次基础设施失败即熔断 15s，之后每次失败把窗口拉到
// 30 / 60 / 120s，一次成功全清；前门熔断期间直接走备用入口，不再白撞前门。
//
// 只对国内 SaaS 的前门生效：国际版（workbuddy.ai）与自定义 / 私有化端点换了也不是
// 同一个网关，切过去只会多打一次上游。状态只在内存，进程重启即清空。

const CN_FRONT_DOORS = ['https://www.workbuddy.cn', 'https://copilot.tencent.com']
const CN_BACKUP_ENTRY = 'https://wb.tencentbuddy.com'

// 换入口的判据（官方口径）：DNS / 建连失败、408/502/503/504，以及没有 HTTP 状态码的
// 传输层失败（连接被重置等）。500 不算：它多半是应用侧错误，换入口也一样。
// 响应头超时（首字节超时）也不算：那是「上游慢」而不是「入口坏了」，换入口只会把
// 等待时间翻倍（AiRoute 的首字节上限是 120s）—— 这是与官方口径的一处有意偏差。
const SWITCH_STATUSES = new Set([408, 502, 503, 504])

// 计入熔断的判据比「可换入口」更窄（官方口径）：
//   · 状态码只认 502/503/504 —— 408 是请求侧超时，不足以证明入口坏了；
//   · 传输层只认 DNS / 连接被重置 / 连接被拒 / 超时这几类 —— TLS 证书错误、EOF
//     多半是本机网络或代理的问题，记到入口头上会把好入口冤枉掉。
const BREAKER_STATUSES = new Set([502, 503, 504])
const BREAKER_TRANSPORT_CODES = new Set([
  'ECONNRESET', 'ECONNABORTED', 'ECONNREFUSED', 'ETIMEDOUT',
  'ENOTFOUND', 'EAI_AGAIN',
])

const FAILURE_WINDOW_MS = 60 * 1000
const FAILURE_THRESHOLD = 3
const FAILURE_OPEN_MS = 15 * 1000
// 熔断期内再失败时，打开期依次延长到的时长（超过档数后停在 120s）
const OPEN_BACKOFF_MS = [30 * 1000, 60 * 1000, 120 * 1000]

// origin → { failures: number[], backoff, openUntil }
const entries = new Map()

function originOf(url) {
  try {
    const parsed = new URL(String(url))
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined
    return `${parsed.protocol}//${parsed.host}`
  } catch {
    return undefined
  }
}

function entryOf(origin) {
  let entry = entries.get(origin)
  if (!entry) {
    entry = { failures: [], backoff: 0, openUntil: 0 }
    entries.set(origin, entry)
  }
  return entry
}

function prune(entry, now) {
  entry.failures = entry.failures.filter(at => now - at < FAILURE_WINDOW_MS)
}

// 该入口当前是否熔断中
function isOpen(origin, now = Date.now()) {
  const entry = entries.get(origin)
  return !!entry && entry.openUntil > now
}

// 记一次基础设施失败；返回是否因此进入 / 延长熔断
function noteEntryFailure(origin, now = Date.now()) {
  if (!origin) return false
  const entry = entryOf(origin)
  prune(entry, now)
  entry.failures.push(now)
  if (entry.openUntil > now) {
    // 熔断期内再失败：打开期拉到 30 / 60 / 120s（封顶 120s）
    const step = Math.min(entry.backoff, OPEN_BACKOFF_MS.length - 1)
    entry.openUntil = now + OPEN_BACKOFF_MS[step]
    entry.backoff++
    return true
  }
  if (entry.failures.length < FAILURE_THRESHOLD) return false
  entry.openUntil = now + FAILURE_OPEN_MS
  return true
}

// 一次成功即全清：入口恢复后不该背着上次的窗口
function noteEntrySuccess(origin) {
  if (origin) entries.delete(origin)
}

// 基础设施类失败（可换入口的那一类）
function isInfraFailure({ status = 0, transport = false } = {}) {
  if (transport) return true
  return SWITCH_STATUSES.has(Number(status) || 0)
}

// 够不够格计入入口熔断（比 isInfraFailure 窄，见上面 BREAKER_* 的说明）
function isBreakerFailure({ status = 0, transport = false, code = '' } = {}) {
  if (Number(status) > 0) return BREAKER_STATUSES.has(Number(status))
  if (!transport) return false
  return BREAKER_TRANSPORT_CODES.has(String(code || '').toUpperCase())
}

// 上游在正文里明确说「别重试」（官方 retry_policy）时不换入口
function bodyForbidsRetry(body) {
  if (!body || typeof body !== 'string') return false
  let root
  try {
    root = JSON.parse(body)
  } catch {
    return false
  }
  if (!root || typeof root !== 'object') return false
  // 官方口径：依次看顶层 / data / error / error.data / error.error / error.error.data，
  // 取第一个带 retry_policy 键的对象；它不是对象时按「不拦」处理
  const paths = [[], ['data'], ['error'], ['error', 'data'], ['error', 'error'], ['error', 'error', 'data']]
  for (const path of paths) {
    let node = root
    let ok = true
    for (const key of path) {
      const next = node?.[key]
      if (!next || typeof next !== 'object') { ok = false; break }
      node = next
    }
    if (!ok) continue
    if (!('retry_policy' in node)) continue
    const policy = node.retry_policy
    if (!policy || typeof policy !== 'object') return false
    return policy.retry === false
  }
  return false
}

function shouldSwitch({ status = 0, transport = false, body = '', canSwitch = false } = {}) {
  if (!canSwitch) return false
  if (!isInfraFailure({ status, transport })) return false
  return !bodyForbidsRetry(body)
}

// 本次请求的入口计划：first 先打哪个、backup 出错时切到哪、能不能切
function planEntries(chatBase, now = Date.now()) {
  const front = originOf(chatBase)
  if (!front || !CN_FRONT_DOORS.includes(front)) return { enabled: false }
  const backup = CN_BACKUP_ENTRY
  const frontOpen = isOpen(front, now)
  const backupOpen = isOpen(backup, now)
  // 前门熔断中且备用入口可用：直接走备用，不再白撞前门；此时备用再错也不切回去
  if (frontOpen && !backupOpen) {
    return { enabled: true, first: backup, backup: front, canSwitch: false, reason: 'front-open' }
  }
  // 两个入口都熔断：仍先发前门并允许再切一次（官方行为）—— 熔断期一过就该放行，
  // 硬把请求钉死在前门上只会让整条链路跟着前门一起挂
  return { enabled: true, first: front, backup, canSwitch: true, reason: frontOpen ? 'both-open' : undefined }
}

// 诊断用：各入口当前熔断状态
function snapshot(now = Date.now()) {
  const out = {}
  for (const [origin, entry] of entries) {
    out[origin] = {
      open: entry.openUntil > now,
      openUntil: entry.openUntil,
      backoff: entry.backoff,
      failures: entry.failures.length,
    }
  }
  return out
}

function reset() {
  entries.clear()
}

module.exports = {
  CN_FRONT_DOORS,
  CN_BACKUP_ENTRY,
  SWITCH_STATUSES,
  BREAKER_STATUSES,
  BREAKER_TRANSPORT_CODES,
  originOf,
  isOpen,
  noteEntryFailure,
  noteEntrySuccess,
  isInfraFailure,
  isBreakerFailure,
  bodyForbidsRetry,
  shouldSwitch,
  planEntries,
  snapshot,
  reset,
}
