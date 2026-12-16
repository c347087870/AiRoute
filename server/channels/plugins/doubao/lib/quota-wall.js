/**
 * 豆包额度墙识别。
 *
 * 免费额度用完之后，豆包不会报错——它把这句提示当成 **HTTP 200 的正常正文**
 * 下发：「近 7 天免费额度已用完，预计12月11日 19:57 恢复」。
 *
 * 后果很实在：magpie 看到 200 + 一段文字，判定请求成功，于是不休息这个账号、
 * 不换号、不换模型。整个会话反复撞在同一句墙文上，直到有人手动处理。用户看到
 * 的是「模型突然只会说这一句话」。
 *
 * 这里做的事：把这种正文认出来，转成 429 `quota_exhausted`，并解析墙文里的
 * 恢复时间填进 `resets_at`（unix 秒）——那正是 magpie 从错误对象里读的字段，
 * 它据此把这个账号休息到真实恢复点，而不是默认的 15 分钟冷却。
 *
 * 判断刻意保守：**两条同时成立才算墙**——明确的耗尽表达落在正文开头，
 * 且正文开头给出了具体恢复时间点。宁可漏判（用户自己会发现问题），
 * 也不要误判（把正常回答当成错误吞掉，那是更糟的故障）。
 */

/**
 * 明确的额度耗尽表达。
 *
 * 只认「用完/耗尽/使用完」这类确定说法，不认单独的「额度」二字——正常回复
 * 里出现「额度」太常见了（「这个会消耗额度」）。
 *
 * 写法要把几种变体都覆盖住：已用完 / 已使用完 / 已经用完 / 已耗尽。
 * 注意「已用完」是 已+用完，「已使用完」是 已+使用+完，两串不一样长，
 * 所以中间那两个可选前缀后面要跟 `用完|耗尽|完` 而不是 `用完`。
 */
const EXHAUSTED_RE = /(?:近\s*7\s*天\s*)?免费额度已(?:经)?(?:使用)?(?:用完|耗尽|完)|额度已(?:经)?(?:使用)?(?:用完|耗尽|完)/

/**
 * 恢复时间的断言：墙文一定会说「什么时候恢复」。
 *
 * 先试带具体日期时刻的（那种能解析出 resetsAt），再试宽泛的「预计…恢复」——
 * 有些墙文只说「预计下周一恢复」，说不清具体时刻。那种仍然是墙，只是给不出
 * resets_at，由 magpie 用自己的默认额度冷却。
 *
 * 只有耗尽表达、完全不提恢复的（「你额度用完了，明天再来」）不算墙——那更
 * 像模型在解释规则，而不是平台在拦。
 */
const RECOVER_AT_WORD_RE = /预计\s*\d{1,2}\s*月\s*\d{1,2}\s*日|预计\s*\d{1,2}-\d{1,2}|将于\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}:\d{2}\s*(?:恢复|重置)|预计[^。\n]{0,20}?(?:恢复|重置)/

/** 「预计12月11日 19:57 恢复」 */
const RECOVER_AT_RE = /预计\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(?:[T ]\s*)?(\d{1,2}):(\d{2})\s*(?:恢复|重置)/

/** 「预计 12-11 19:57 恢复」 */
const RECOVER_AT_DASH_RE = /预计\s*(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})\s*(?:恢复|重置)/

/**
 * 耗尽表达必须落在正文开头这一段。
 *
 * 墙文是一句固定短提示，永远在正文最前面。正文中间讨论「额度用完」的白皮书
 * 或者模型自己在解释规则，都不该被当成墙。
 */
const HEAD_LIMIT = 40

/** 探测阶段最多攒多少字。超过这个长度还没判定成墙，就再也判不成了。 */
const PROBE_LIMIT = 200

/**
 * 解析墙文里的恢复时间，返回 unix 秒。
 *
 * 墙文是中文、北京时间（UTC+8）。没写年份时取今年，已经过了就取明年
 * （12 月看到「预计 1 月 5 日」就是明年）。
 *
 * 认不出返回 undefined——调用方据此不设 `resets_at`，让 magpie 用它的默认冷却，
 * 而不是给出一个错的恢复时间。
 */
function resetAtOf(text, now = Date.now()) {
  const s = String(text ?? '')
  const m = s.match(RECOVER_AT_RE) || s.match(RECOVER_AT_DASH_RE)
  if (!m) return undefined
  const month = Number(m[1])
  const day = Number(m[2])
  const hour = Number(m[3])
  const minute = Number(m[4])
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return undefined

  // 北京时间减 8 小时就是 UTC。hour 是 0~7 时算出来是负数，Date.UTC 会自己
  // 往前挪一天，正是想要的。
  const at = (year) => Date.UTC(year, month - 1, day, hour - 8, minute, 0, 0)
  const thisYear = new Date(now).getUTCFullYear()
  let utc = at(thisYear)
  if (utc <= now) utc = at(thisYear + 1)
  return Math.floor(utc / 1000)
}

/**
 * 判断一段完整正文是不是额度墙。
 *
 * 命中返回 `{ resetsAt }`（时间点认不出时 `resetsAt` 为 undefined），否则 null。
 */
function detectQuotaWall(text) {
  const s = String(text ?? '')
  if (!EXHAUSTED_RE.test(s.slice(0, HEAD_LIMIT))) return null
  if (!RECOVER_AT_WORD_RE.test(s.slice(0, 120))) return null
  return { resetsAt: resetAtOf(s) }
}

/**
 * 墙文可能的样子（去掉空白标点后比较）。
 *
 * 流式下上游会把墙文拆成很短的增量——第一块可能只有「近」。这些是各条候选
 * 墙文的开头，用来判断「当前前缀还有可能长成墙文吗」。
 */
const WALL_HEADS = [
  '近7天免费额度已用完',
  '近7天免费额度已使用完',
  '近7天免费额度已耗尽',
  '免费额度已用完',
  '免费额度已使用完',
  '免费额度已耗尽',
  '额度已用完',
  '额度已使用完',
  '额度已耗尽',
]

const squeeze = (s) => String(s ?? '').replace(/[\s，,。、：:]/g, '')

/**
 * 流式探测：喂进来的前缀该怎么处理。
 *
 * 返回三种结果：
 *   `{ wall: true, resetsAt }`  认定是墙，调用方抛 429
 *   `{ hold: true }`            还可能是墙，先攒着别发
 *   `{ hold: false }`           确定不是墙，立刻放行
 *
 * 「立刻放行」这一点很重要：如果正常回复里提到「额度」，缓冲到流结束才发
 * 会让首字延迟变成整个生成时长——那是比墙文本身更糟的体验。所以只要前缀
 * 一偏离所有候选墙文的开头，马上放出去。
 */
function probeQuotaWall(text) {
  const wall = detectQuotaWall(text)
  if (wall) return { wall: true, hold: false, ...wall }

  const s = String(text ?? '')
  if (s.length >= PROBE_LIMIT) return { wall: false, hold: false }

  const squeezed = squeeze(s)
  if (!squeezed) return { wall: false, hold: true }  // 才刚开始，等更多字
  const stillPossible = WALL_HEADS.some((head) => squeeze(head).startsWith(squeezed))
  return { wall: false, hold: stillPossible }
}

const _internal = {
  resetAtOf,
  detectQuotaWall,
  probeQuotaWall,
  EXHAUSTED_RE,
  RECOVER_AT_WORD_RE,
  RECOVER_AT_RE,
  HEAD_LIMIT,
  PROBE_LIMIT,
}


module.exports = { resetAtOf, detectQuotaWall, probeQuotaWall, _internal }
