/**
 * 半自动过验证。
 *
 * 风控被触发时，插件没法自己解——豆包要的是真人在网页上做一次操作。
 * 但用户也不该自己去翻网址、找账号、再回来重试。
 *
 * 这里做的事：拿这个账号已有的 Cookie 开一个浏览器窗口，直接停在聊天页，
 * 用户发一句话就完成验证。窗口开着的同时插件在背后探测，
 * 一旦服务端放行就通知调用方，不用等满 5 分钟冷却。
 *
 * **默认不自动开窗。** 这是 0.5.2 改的，起因是 issue #24：
 * 0.5.1 会在一遇到风控就拉窗口，而 agent 在后台跑时用户往往不在电脑前，
 * 结果就是「用着用着本机突然弹出一个浏览器，里面是豆包官网」。
 * 更糟的是用户关掉窗口后，60 秒冷却一到又弹一次。
 *
 * 所以现在分两个入口：
 *   - verifyHint()         只生成一句提示，附上手动触发的方式（默认）
 *   - openVerifyWindow()   真正开窗，只由用户主动调用
 *
 * 想恢复自动开窗，设环境变量 DOUBAO_VERIFY_WINDOW=auto。
 *
 * 不做的事：不模拟点击、不自动发消息、不碰验证码。
 * 那些是把风控当对手，只会让账号被封得更久。
 */
const { cdpForPort, launchDebugBrowser } = require('./cdp.js')
const CHAT_URL = 'https://www.doubao.com/chat/'

/** 自动开窗是否开启。默认关，只有显式设了 auto 才开。 */
function autoWindowEnabled() {
  const flag = String(process.env.DOUBAO_VERIFY_WINDOW ?? '').toLowerCase()
  return flag === 'auto' || flag === '1' || flag === 'true'
}

/** 正在开的窗口，按账号记。同一个账号不重复开。 */
const openWindows = new Map()

/** 上次尝试开窗口的时间，按账号记。防止一个反复失败的重试把窗口弹爆。 */
const lastAttempt = new Map()

/**
 * 用户主动关掉的账号。关掉之后这一轮冷却里不再自动重开——
 * issue #24 里用户反馈的就是「关掉后每分钟又弹一次」。
 */
const userClosed = new Map()

/** 同一个账号两次尝试开窗口至少隔这么久 */
const ATTEMPT_COOLDOWN = 60_000

/**
 * 给这个账号开一个过验证窗口。
 *
 * @param {object} session DesktopSession
 * @param {object} [options]
 * @param {boolean} [options.userInitiated] 用户主动点的。主动触发时忽略所有拦阻条件。
 * @returns {Promise<{ opened: boolean, reason?: string }>}
 */
async function openVerifyWindow(session, { userInitiated = false } = {}) {
  const uid = session.binding?.uid
  if (!uid) return { opened: false, reason: '这个账号没有 uid，无法定位' }

  const existing = openWindows.get(uid)
  if (existing) {
    // 已经开着就不重复开：用户可能正在里面操作，再开一个只会让他更困惑
    return { opened: false, reason: '验证窗口已经开着' }
  }

  if (!userInitiated) {
    // 用户主动关过，就别再自作主张开
    if (userClosed.has(uid)) {
      return { opened: false, reason: '用户关掉了窗口' }
    }
    // 一个请求失败后 magpie 会换账号重试，同账号也可能被连着打几次。
    // 不节流的话每次失败都会弹一个新窗口出来。
    const last = lastAttempt.get(uid) ?? 0
    if (Date.now() - last < ATTEMPT_COOLDOWN) {
      return { opened: false, reason: '刚刚已经尝试过了' }
    }
  }
  lastAttempt.set(uid, Date.now())
  userClosed.delete(uid)

  // 把账号的 Cookie 写成浏览器能读的形式。
  // Chrome 的 --user-data-dir 是空目录，不灌 Cookie 打开就是未登录状态，
  // 用户还得再登一次——那就失去"省事"的意义了。
  // session.jar 只有 initialize() 之后才存在；验证窗口常常在首次 ready 之前打开，
  // 这时直接回退到凭据里保存的 cookies。
  const jarCookies = [...(session.jar?.cookies?.values?.() ?? [])]
  const cookies = jarCookies.length ? jarCookies : (session.binding?.cookies || [])
  if (!cookies.length) return { opened: false, reason: '没有可用的 Cookie' }

  let browser
  try {
    // 先开空白页，灌完同一会话的 Cookie 再导航，避免未登录首屏先生成新的
    // s_v_web_id / ttwid，把真要验证的那套指纹顶掉。
    browser = await launchDebugBrowser({ url: 'about:blank' })
  } catch (error) {
    return { opened: false, reason: error.message }
  }

  try {
    await writeCookies(browser.port, cookies)
  } catch {
    // 灌 Cookie 失败也还能用：用户手动登录即可，窗口已经开了
  }

  openWindows.set(uid, browser)
  return { opened: true, port: browser.port }
}

/** 通过 CDP 把 Cookie 灌进刚开的浏览器 */
async function writeCookies(port, cookies) {
  const list = cookies
    .filter((c) => c?.name && c?.domain)
    .map((c) => {
      const host = String(c.domain).replace(/^\./, '')
      const domain = host === 'doubao.com' ? '.doubao.com' : host
      const rawSame = String(c.sameSite || '').toLowerCase()
      const sameSite = rawSame === 'none' || rawSame === 'no_restriction'
        ? 'None'
        : rawSame === 'strict' ? 'Strict' : 'Lax'
      const item = {
        name: c.name,
        value: c.value ?? '',
        domain,
        path: c.path || '/',
        secure: c.secure ?? true,
        httpOnly: c.httpOnly ?? false,
        sameSite,
      }
      if (Number(c.expires) > 0) item.expires = Number(c.expires)
      return item
    })
  if (!list.length) throw new Error('没有可用的 Cookie')
  let session
  for (let i = 0; i < 40; i++) {
    try {
      session = await cdpForPort(port)
      if (session) break
    } catch { /* 页面还没好，再等等 */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!session) throw new Error('浏览器启动超时')
  try {
    await session.send('Network.enable', {})
    await session.send('Network.setCookies', { cookies: list })
    await session.send('Page.enable', {})
    await session.send('Page.navigate', { url: CHAT_URL })
  } finally {
    session.close()
  }
}

/**
 * 关掉这个账号的验证窗口。
 *
 * @param {object} session
 * @param {object} [options]
 * @param {boolean} [options.byUser] 是用户关的。记下来，这一轮冷却里别自动重开。
 */
async function closeVerifyWindow(session, { byUser = false } = {}) {
  const uid = session.binding?.uid
  const browser = uid ? openWindows.get(uid) : undefined
  if (!browser) return false
  openWindows.delete(uid)
  // 关掉之后允许立刻重开：用户可能是点错了或想换个方式
  lastAttempt.delete(uid)
  // 用户明确关掉了，就不要再自作主张弹出来（issue #24）
  if (byUser && uid) userClosed.set(uid, Date.now())
  try { await browser.close() } catch { /* 已经关了 */ }
  return true
}

/** 有没有开着的窗口 */
function hasVerifyWindow(session) {
  return openWindows.has(session.binding?.uid)
}

/**
 * 风控时给用户的提示。
 *
 * 默认只给文字 + 手动触发方式，不自动开窗（issue #24）。
 * 设了 DOUBAO_VERIFY_WINDOW=auto 才会在调用方那边自动开。
 */
function verifyHint(session) {
  const enabled = autoWindowEnabled()
  if (enabled) {
    return '已尝试为你打开验证窗口；如果没弹出来，手动打开 https://www.doubao.com/chat/ 发一句话即可。'
  }
  return '点豆包账号行的「去验证」打开验证窗口，在里面发一句话完成验证；普通浏览器里验证不会同步到 AirRoute 的会话。'
}

const _internal = { openWindows, userClosed }


module.exports = { autoWindowEnabled, openVerifyWindow, closeVerifyWindow, hasVerifyWindow, verifyHint, _internal }
