/**
 * 上游拒绝时的请求体诊断（Issue #8）。
 *
 * 豆包对超大请求会秒拒 400 common invalid param，但 magpie 侧只能看到统计数字，
 * 看不到发给豆包的实际请求体。这里在 400 时把请求体落盘，便于定位是哪个字段出问题。
 *
 * 脱敏原则：只保留结构、字段名和长度；正文（text_block.text）压成「长度 + 前 120 字」，
 * Cookie / token 不进请求体，所以不会落盘。
 */
const {  randomUUID  } = require('node:crypto')
const {  mkdir, readdir, writeFile  } = require('node:fs/promises')
const {  join  } = require('node:path')
const {  cacheRoot  } = require('./paths.js')
/**
 * 文本压成摘要：保留长度，正文只留前 120 字符。
 *
 * **短文本也要过一遍敏感词替换。** 之前 200 字符以内原样保留——
 * 但密码、API key、验证码通常就几十个字符，等于把敏感信息整个写进了
 * 诊断文件。诊断目录是给排障用的，不该顺手泄露凭据。
 */
function redactText(text) {
  if (typeof text !== 'string') return text
  const cleaned = scrubSecrets(text)
  if (cleaned.length <= 200) return cleaned
  return `[${cleaned.length} chars] ${cleaned.slice(0, 120)}…`
}

/**
 * 把常见凭据形态替换成占位符。
 *
 * 不求穷尽（没法穷尽），只盖住最容易出现在请求正文里的几类：
 * 显式赋值的 key/token/password、Bearer 头、常见厂商的 key 前缀。
 */
function scrubSecrets(text) {
  let out = text
  // key=value / "token": "value" 这类显式赋值
  out = out.replace(
    /\b(api[_-]?key|token|secret|password|passwd|pwd|authorization|cookie|sessionid|sessionid_ss)\b(\s*[:=]\s*["']?)([A-Za-z0-9_\-./+=]{12,})/gi,
    (_m, name, sep) => `${name}${sep}[REDACTED]`,
  )
  // Bearer / Basic 认证头
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9_\-./+=]{16,}/gi, '$1 [REDACTED]')
  // 常见厂商 key 前缀
  out = out.replace(/\b(sk|pk|ghp|gho|github_pat)_[A-Za-z0-9_]{16,}/g, '[REDACTED_KEY]')
  out = out.replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]')
  return out
}

/** 把请求体里的正文替换成摘要，其余结构原样保留 */
function redactBody(body) {
  if (!body || typeof body !== 'object') return body
  const out = structuredClone(body)
  for (const message of Array.isArray(out.messages) ? out.messages : []) {
    for (const block of Array.isArray(message.content_block) ? message.content_block : []) {
      const text = block?.content?.text_block?.text
      if (typeof text === 'string') block.content.text_block.text = redactText(text)
      const text2 = block?.content?.attachment_block
      if (text2 && typeof text2 === 'object') {
        for (const a of Array.isArray(text2.attachments) ? text2.attachments : []) {
          if (typeof a?.url === 'string' && a.url.length > 200) a.url = `[${a.url.length} chars]`
        }
      }
    }
  }
  return out
}

/** 统计请求体各部分体积，定位是哪个字段撑大的 */
function bodyStats(body) {
  const blocks = body?.messages?.[0]?.content_block || []
  let textChars = 0
  let attachmentChars = 0
  for (const block of blocks) {
    if (block?.content?.text_block?.text) textChars += String(block.content.text_block.text).length
    if (block?.content?.attachment_block) attachmentChars += JSON.stringify(block.content.attachment_block).length
  }
  return {
    totalChars: JSON.stringify(body).length,
    promptChars: textChars,
    attachmentChars,
    toolCount: body?.option?.tools?.length ?? 0,
  }
}

/** 写诊断文件；失败不该影响主流程 */
async function saveDiagnostic(error, body, prepared, session) {
  try {
    const dir = join(cacheRoot(), 'diagnostics')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const record = {
      at: new Date().toISOString(),
      status: error?.status ?? 0,
      code: error?.code ?? '',
      upstreamCode: error?.upstreamCode ?? undefined,
      // 错误消息也要脱敏：上游有时会把用户输入回显在 message 里
      // （比如「common invalid param: <某个字段值>」），直接落盘等于泄漏。
      message: redactText(String(error?.message ?? '')).slice(0, 500),
      model: prepared?.request?.model,
      promptTruncated: prepared?.promptTruncated ?? false,
      promptChars: prepared?.prompt?.length ?? 0,
      stats: bodyStats(body),
      body: redactBody(body),
      account: session?.uid ? String(session.uid) : undefined,
    }
    const file = join(dir, `${Date.now()}-${randomUUID().slice(0, 8)}.json`)
    await writeFile(file, JSON.stringify(record, null, 2), { mode: 0o600 })
    return file
  } catch { return undefined }
}

/** 保留最近 20 份诊断，避免占满磁盘 */
async function pruneDiagnostics(keep = 20) {
  try {
    const dir = join(cacheRoot(), 'diagnostics')
    const names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort()
    for (const name of names.slice(0, Math.max(0, names.length - keep))) {
      await (await import('node:fs/promises')).unlink(join(dir, name)).catch(() => {})
    }
  } catch { /* 目录不存在 */ }
}

const _internal = { cacheRoot }


module.exports = { redactText, redactBody, bodyStats, saveDiagnostic, pruneDiagnostics, _internal }
