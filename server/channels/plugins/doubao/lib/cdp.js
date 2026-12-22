/**
 * 通过浏览器远程调试端口读豆包 Cookie。
 *
 * 为什么要走这条路：浏览器运行时会用独占锁占住 Cookies 数据库，任何文件级
 * 复制（copyFile / 流式读 / esentutl / robocopy 备份模式）都会 EBUSY。VSS
 * 快照能做，但要管理员权限。而浏览器自己开着调试端口时，可以直接问它要
 * Cookie——不用碰文件，也没有锁的问题。
 *
 * 只需浏览器带 --remote-debugging-port 启动。插件不主动改用户的浏览器配置，
 * 只在端口已经可用时使用。
 */
const DEFAULT_PORTS = [9222, 9223, 9224, 9225]

/** 试探哪些端口在跑调试服务 */
async function findDebugPorts(ports = DEFAULT_PORTS) {
  const found = []
  for (const port of ports) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1_200),
      })
      if (!response.ok) continue
      const info = await response.json()
      if (info?.webSocketDebuggerUrl) found.push({ port, info })
    } catch { /* 这个端口没开 */ }
  }
  return found
}

/** 极简 CDP 会话：只用到 Network.getCookies 这一条 */
function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    const pending = new Map()
    let nextId = 1

    const timer = setTimeout(() => {
      try { socket.close() } catch { /* ignore */ }
      reject(new Error('连浏览器调试端口超时。'))
    }, 8_000)

    socket.addEventListener('open', () => {
      clearTimeout(timer)
      resolve({
        send(method, params) {
          const id = nextId++
          return new Promise((resolveCall, rejectCall) => {
            pending.set(id, { resolve: resolveCall, reject: rejectCall })
            socket.send(JSON.stringify({ id, method, params }))
            setTimeout(() => {
              if (!pending.has(id)) return
              pending.delete(id)
              rejectCall(new Error(`${method} 超时。`))
            }, 10_000)
          })
        },
        close() { try { socket.close() } catch { /* ignore */ } },
      })
    })

    socket.addEventListener('message', (event) => {
      let message
      try { message = JSON.parse(String(event.data)) } catch { return }
      const slot = message.id ? pending.get(message.id) : undefined
      if (!slot) return
      pending.delete(message.id)
      if (message.error) slot.reject(new Error(message.error.message || 'CDP 调用失败。'))
      else slot.resolve(message.result)
    })

    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('连不上浏览器调试端口。'))
    })
  })
}

/**
 * 用调试端口读一个站点的 Cookie。
 *
 * requireSession 只影响「读到什么算登录成功」这一步：默认要求出现 passport 的
 * sessionid；关掉之后只负责原样搬 Cookie，由调用方拿真实会话接口判定。
 * 关掉是必要的——走飞书（Lark）SSO 登录的账号不落 sessionid，只落
 * user_token / LARK_SUITE_ACCESS_TOKEN，按 cookie 名判断会永远等不到。
 */
async function readViaDebugPort(debugUrl, domain = 'doubao.com', httpBase, { requireSession = true } = {}) {
  // Network.getCookies 是页面级命令，必须先挂到一个 page target 上
  let pageUrl = debugUrl
  if (httpBase) {
    try {
      const list = await fetch(`${httpBase}/json/list`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.json())
      const page = Array.isArray(list) ? list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) : undefined
      if (page) pageUrl = page.webSocketDebuggerUrl
    } catch { /* 用浏览器级连接兜底 */ }
  }

  const session = await connect(pageUrl)
  try {
    const result = await session.send('Network.getCookies', { urls: [`https://${domain}/`, `https://www.${domain}/`] })
    const list = Array.isArray(result?.cookies) ? result.cookies : []
    if (!list.length) throw new Error(`浏览器里没有 ${domain} 的 Cookie，请先在该浏览器登录豆包。`)
    const cookies = list.map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: String(cookie.domain || domain).replace(/^\./, ''),
      path: cookie.path || '/',
      // CDP 用 -1 表示会话 Cookie，归一成 0（与 cookie-import 的约定一致）
      expires: Number(cookie.expires) > 0 ? Math.floor(Number(cookie.expires)) : 0,
      secure: Boolean(cookie.secure),
      httpOnly: Boolean(cookie.httpOnly),
    }))
    if (requireSession && !cookies.some((c) => (c.name === 'sessionid' || c.name === 'sessionid_ss') && c.value)) {
      throw new Error(`这个浏览器里没有登录豆包（找不到 sessionid）。`)
    }
    return cookies
  } finally {
    session.close()
  }
}

/** 连到调试端口上的页面 target（用于写入 Cookie / 导航） */
async function cdpForPort(port) {
  const list = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.json())
  const page = Array.isArray(list) ? list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) : undefined
  if (!page) throw new Error('浏览器页面还没准备好')
  return connect(page.webSocketDebuggerUrl)
}

/** 一步到位：找端口 → 读 Cookie。给了 port 就只试那一个 */
async function cookiesFromDebugPort(domain = 'doubao.com', port, options) {
  const targets = await findDebugPorts(port ? [port] : DEFAULT_PORTS)
  if (!targets.length) {
    throw new Error(
      '没找到开着调试端口的浏览器。可以先用「用浏览器登录豆包」这个方式——插件会自动开一个窗口。',
    )
  }
  const errors = []
  for (const target of targets) {
    try {
      const cookies = await readViaDebugPort(
        target.info.webSocketDebuggerUrl,
        domain,
        `http://127.0.0.1:${target.port}`,
        options,
      )
      return { cookies, port: target.port, browser: target.info.Browser || '' }
    } catch (error) {
      errors.push(`端口 ${target.port}: ${String(error.message || error).slice(0, 100)}`)
    }
  }
  throw new Error(errors.join('；') || '调试端口读不到豆包 Cookie。')
}

/** 各平台浏览器的可执行文件候选 */
function browserCandidates() {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || ''
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files'
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
    return [
      { name: 'Chrome', path: `${pf}\\Google\\Chrome\\Application\\chrome.exe` },
      { name: 'Chrome', path: `${pf86}\\Google\\Chrome\\Application\\chrome.exe` },
      { name: 'Chrome', path: `${local}\\Google\\Chrome\\Application\\chrome.exe` },
      { name: 'Edge', path: `${pf86}\\Microsoft\\Edge\\Application\\msedge.exe` },
      { name: 'Edge', path: `${pf}\\Microsoft\\Edge\\Application\\msedge.exe` },
    ]
  }
  if (process.platform === 'darwin') {
    return [
      { name: 'Chrome', path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
      { name: 'Edge', path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' },
    ]
  }
  return [
    { name: 'Chrome', path: '/usr/bin/google-chrome' },
    { name: 'Chromium', path: '/usr/bin/chromium' },
    { name: 'Edge', path: '/usr/bin/microsoft-edge' },
  ]
}

/**
 * 挑一个空闲端口。
 *
 * 为什么不用 port=0 让浏览器自己分配：Windows 上的 Chrome / Edge 不把
 * 「DevTools listening on ...」打到 stderr，读不到实际端口。
 * 所以自己先占一个空闲端口探出来再释放，交给浏览器用。
 */
async function freePort() {
  const { createServer } = await import('node:net')
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

/**
 * 开一个带调试端口的浏览器窗口，让用户在里面登录豆包。
 *
 * 几个刻意的选择：
 *  - **随机端口**：固定 9222 会和用户机器上其他工具撞车，而且那是一个任何人都能
 *    连上来读 Cookie 的入口。每次现挑一个空闲端口，用完随窗口一起消失。
 *  - **临时目录**：每次登录用一个全新的临时 profile，登录完就删。不持久保存
 *    浏览器登录态——Cookie 已经存进保管库了，留着这个目录只是多一份风险。
 *  - **只监听本机**：加 --remote-debugging-address=127.0.0.1，不暴露到局域网。
 *  - **用完即关**：登录成功或失败都会杀掉这个浏览器进程，不留后台窗口。
 *
 * @returns {{ name: string, port: number, pid?: number, close: () => Promise<void> }}
 */
async function launchDebugBrowser({ port, profileDir, url = 'https://www.doubao.com/chat/' } = {}) {
  const { existsSync, mkdirSync, rmSync } = await import('node:fs')
  const { spawn } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { randomBytes } = await import('node:crypto')

  const browser = browserCandidates().find((candidate) => {
    try { return existsSync(candidate.path) } catch { return false }
  })
  if (!browser) throw new Error('没找到 Chrome 或 Edge，请先装一个，或改用「粘贴豆包 Cookie」。')

  const actual = port ?? await freePort()
  // 每次一个独立临时目录，带随机后缀，避免和上一次的残留撞上
  const dir = profileDir || join(tmpdir(), `doubao-login-${randomBytes(6).toString('hex')}`)
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }) } catch { /* 已存在 */ }

  // detached: true 让浏览器独立于插件进程存活。
  //
  // 这一点直接关系到 issue #19 的「浏览器莫名其妙自动关闭」：magpie 重载插件、
  // 重启、或者这个模块被卸载时，detached: false 的子进程会被一起杀掉，
  // 用户正输着验证码窗口就没了。设成 true 之后浏览器自己活自己的，
  // 生命周期由 close() 或用户手动关窗口决定。
  //
  // 附带的代价：如果插件进程崩了、没来得及调 close()，浏览器会残留。
  // 那个目录带随机后缀、下次启动不会撞上，用户可以自己关掉窗口。
  const child = spawn(browser.path, [
    `--remote-debugging-port=${actual}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${dir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    url,
  ], { detached: true, stdio: 'ignore' })
  // 分离之后要 unref，否则父进程会等它退出才肯结束
  child.unref()

  /** 关掉浏览器并清掉临时目录 */
  const close = async () => {
    // detached 之后 child.kill() 只能杀掉启动的那个进程，
    // Chrome 会再 fork 出一堆渲染进程，Windows 上要连进程树一起杀。
    if (process.platform === 'win32' && child.pid) {
      try {
        const { execFile } = await import('node:child_process')
        await new Promise((resolve) => {
          execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => resolve())
        })
      } catch { /* 进程可能已经退了 */ }
    }
    try { child.kill() } catch { /* 已退出 */ }
    await new Promise((resolve) => setTimeout(resolve, 600))
    try { child.kill('SIGKILL') } catch { /* 已退出 */ }
    for (let i = 0; i < 8; i++) {
      try {
        rmSync(dir, { recursive: true, force: true })
        break
      } catch {
        // Windows 上进程刚退时文件可能还被占着，等一会儿再删
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
    }
  }

  // 等调试端点真正可用。
  //
  // 分两种情况报错，否则用户只会看到笼统的「端口没响应」（issue #19 里
  // 「刚打开就自动关闭」就是这个）：
  //  - 进程已经退出 → 立刻报，说清最可能的原因
  //  - 进程活着但端口没起来 → 继续等，最后报超时
  const startedAt = Date.now()
  let exited = false
  child.once('exit', () => { exited = true })
  for (let i = 0; i < 60; i++) {
    const targets = await findDebugPorts([actual])
    if (targets.length) return { name: browser.name, port: actual, pid: child.pid, close }
    if (exited) {
      await close()
      throw new Error(
        `登录窗口刚打开就关掉了。\n\n` +
        `多半是你电脑上已经开着 ${browser.name}，新窗口被它接管、调试端口没起来。\n\n` +
        `可以这样做：\n` +
        `  1. 把 ${browser.name} 完全退出（任务栏右键 → 退出，或任务管理器里结束进程），再试一次；\n` +
        `  2. 或者直接改用「粘贴豆包 Cookie」，不用开浏览器更稳。`,
      )
    }
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  await close()
  throw new Error(
    `登录窗口打开了，但等了 ${Math.round((Date.now() - startedAt) / 1000)} 秒还连不上它。\n\n` +
    `可能是安全软件拦了本地调试端口，或者电脑当前太卡。\n\n` +
    `建议改用「粘贴豆包 Cookie」：浏览器里登录 doubao.com，从开发者工具复制 Cookie 粘进来，一样能用。`,
  )
}



module.exports = { findDebugPorts, readViaDebugPort, cdpForPort, cookiesFromDebugPort, browserCandidates, launchDebugBrowser }
