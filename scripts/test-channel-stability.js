// 渠道账号「认证永久失效」的处置回归（离线：不联网、不需要真实账号）
//
//     node scripts/test-channel-stability.js
//
// 覆盖同一类稳定性缺陷在三个渠道上的两种表现：
//   · 死号一直留在候选池里 —— 每个请求白撞一次 401 + 一次续期，还看不出是哪个号坏了；
//   · 反过来把瞬时抖动当成永久失效 —— 好号被永久停用，得人工去面板启用。
// 判据只有一条：**上游明确拒绝令牌**才允许停用账号。
//
//   Trae  续期被明确拒绝 → 停用并写明原因；瞬时失败只记熔断；传输层失败换号。
//   Qoder 补全里续期瞬时失败 → 只冷却不停用；明确拒绝 → 停用。
//   豆包  上游错误分类不再被压成 502；登录态失效 → 停用并写明原因。

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// 本文件断言的是旧 SOLO 协议（llm_utils_chat）的错误处置：线上已全量切到 chat_v3
// 的 agent-v3 通道（旧端点被上游整族封锁），这里显式切回旧协议再验一遍回归。
process.env.AIROUTE_TRAE_LEGACY_PROTOCOL = '1'

const root = path.join(__dirname, '..')
const { createPluginContext } = require(path.join(root, 'server', 'channels', 'plugin-api'))
const accounts = require(path.join(root, 'server', 'channels', 'shared', 'accounts'))
const traeProtocol = require(path.join(root, 'server', 'channels', 'plugins', 'trae', 'protocol'))
const { createTrae } = require(path.join(root, 'server', 'channels', 'plugins', 'trae', 'provider'))
const qoderProtocol = require(path.join(root, 'server', 'channels', 'plugins', 'qoder', 'protocol'))
const { createQoder } = require(path.join(root, 'server', 'channels', 'plugins', 'qoder', 'provider'))
const { createDoubao } = require(path.join(root, 'server', 'channels', 'plugins', 'doubao', 'provider'))

const silent = { info() {}, warn() {}, error() {} }

let passed = 0
let failed = 0

async function test(name, fn) {
  try {
    await fn()
    passed++
    console.log(`ok   ${name}`)
  } catch (error) {
    failed++
    console.log(`FAIL ${name}`)
    console.log(`     ${error.message}`)
  }
}

function freshDir(name) {
  const dir = path.join(os.tmpdir(), `airoute-stability-${name}-${process.pid}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

// 全局 fetch 打桩：插件内部用的是 globalThis.fetch，用完必须还原
async function withFetch(stub, fn) {
  const original = globalThis.fetch
  globalThis.fetch = stub
  try {
    return await fn()
  } finally {
    globalThis.fetch = original
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

// ── Trae ──

function traeBackend(dir) {
  const ctx = createPluginContext({ dataDir: dir, logger: silent })
  return createTrae({
    dataDir: ctx.dataDir,
    logger: ctx.logger,
    credentials: ctx.credentials,
    // 测试不发起登录：登录回调服务只在 start() 时才占端口
    login: { start: async () => { throw new Error('测试不登录') } },
    settings: ctx.settings,
    versions: ctx.versions,
  })
}

function seedTrae(dir, uid, { expired = true, deviceKeys = null } = {}) {
  accounts.setCredential(dir, 'trae', uid, {
    uid,
    // 过期（默认）：续期失败会直接抛，不会「沿用现有令牌」再白打一次对话
    access_token: expired ? '' : `AT-${uid}`,
    refresh_token: `RT-${uid}`,
    device_id: '1234567890123456',
    machine_id: 'a'.repeat(32),
    expires_at: String(Math.floor((Date.now() + (expired ? -3600 : 3600) * 1000) / 1000)),
    ...(deviceKeys ? { device_public_key: deviceKeys.publicKey, device_private_key: deviceKeys.privateKey } : {}),
  })
}

const traeAsk = { model: 'claude-sonnet-4.5', openAi: { messages: [{ role: 'user', content: 'hi' }] } }

// v1 续期端点只有一个；v3 的三个镜像里有一个与它同路径不同主机，只能按整条 URL 区分
const TRAE_V1_URL = `${traeProtocol.OAUTH_HOST}${traeProtocol.EXCHANGE_PATH}`
const isTraeV1 = url => String(url) === TRAE_V1_URL

function traeAccount(backend, uid) {
  return backend.listAccounts().find(row => row.uid === uid)
}

// ── Qoder ──

function qoderBackend(dir) {
  const ctx = createPluginContext({ dataDir: dir, logger: silent })
  return createQoder(ctx)
}

function seedQoder(dir, provider, uid) {
  accounts.setCredential(dir, provider, uid, {
    uid,
    access_token: '', // 没有访问令牌 → 一定走续期
    refresh_token: `RT-${uid}`,
    machine_id: 'm'.repeat(32),
  })
}

function qoderAccount(backend, provider, uid) {
  return backend.listAccounts(provider).find(row => row.uid === uid)
}

// ── 豆包 ──

function doubaoBackend(dir) {
  const ctx = createPluginContext({ dataDir: dir, logger: silent })
  return createDoubao(ctx)
}

function seedDoubao(dir, uid) {
  accounts.setCredential(dir, 'doubao', uid, {
    version: 1,
    uid,
    name: `豆包-${uid}`,
    bot: '',
    profile: 'browser-login',
    cookies: [],
    clientInfo: {},
    clientVersion: '',
  })
}

const doubaoAsk = { model: 'doubao-pro', openAi: { messages: [{ role: 'user', content: 'hi' }] } }

// ── WorkBuddy 入口故障切换 / Trae 调度加固 ──

const axios = require('axios')
const { Readable } = require('node:stream')
const entryFailover = require(path.join(root, 'server', 'workbuddy', 'entry-failover'))

const TRAE_CHAT_URL = `${traeProtocol.AGENT_HOST}${traeProtocol.CHAT_PATH}`
const TRAE_OK_SSE = 'event: output\ndata: {"response":"hi"}\n\nevent: done\ndata: {"finish_reason":"stop"}\n\n'
const TRAE_4011_SSE = 'event: error\ndata: {"code":4011,"message":"rate limited"}\n\n'

// 聊天请求体里的 user_id 就是被派发的账号
function traeChatUid(options) {
  const payload = typeof options?.body === 'string' ? JSON.parse(options.body) : options?.body
  return payload?.user_id
}

// 冻结时间：选号让位（100ms 内刚派发过）这类判据读 Date.now()，不控时间会偶发失败
async function withFrozenNow(fn) {
  const real = Date.now
  const fixed = real()
  Date.now = () => fixed
  try {
    return await fn()
  } finally {
    Date.now = real
  }
}

// 拨快时间：熔断窗口、半开探测不用真等 30 分钟
async function withNowOffset(fn, offsetMs) {
  const real = Date.now
  Date.now = () => real() + offsetMs
  try {
    return await fn()
  } finally {
    Date.now = real
  }
}

// axios 打桩：WorkBuddy 走 axios，adapter 换掉就不会碰网络
async function withAxiosAdapter(adapter, fn) {
  const original = axios.defaults.adapter
  axios.defaults.adapter = adapter
  try {
    return await fn()
  } finally {
    axios.defaults.adapter = original
  }
}

function wbResponse(status, text) {
  return { status, statusText: '', data: Readable.from([text]), headers: {}, config: {}, request: {} }
}

async function main() {
  // ── 判据本身 ──

  await test('Trae 续期判据：只有上游明确拒绝令牌才算死号', () => {
    assert.equal(traeProtocol.isRefreshRejected(401, ''), true)
    assert.equal(traeProtocol.isRefreshRejected(403, ''), true)
    assert.equal(traeProtocol.isRefreshRejected(400, '{"error":"invalid_grant"}'), true)
    assert.equal(traeProtocol.isRefreshRejected(400, 'refresh token expired'), true)
    assert.equal(traeProtocol.isRefreshRejected(400, '令牌已失效，请重新登录'), true)
    // 参数错误、限流、网关故障都不是「令牌死了」
    assert.equal(traeProtocol.isRefreshRejected(400, '{"error":"missing token"}'), false)
    assert.equal(traeProtocol.isRefreshRejected(429, 'rate limited'), false)
    assert.equal(traeProtocol.isRefreshRejected(500, 'bad gateway'), false)
    assert.equal(traeProtocol.isRefreshRejected(503, ''), false)
  })

  // ── Trae ──

  await test('Trae：v1 续期被明确拒绝（401）→ 停用并写明原因，且不白打对话端点', async () => {
    const dir = freshDir('trae-v1-rejected')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1')
    const calls = []
    await withFetch(async url => {
      calls.push(String(url))
      return json({ error: 'invalid_grant' }, 401)
    }, async () => {
      await assert.rejects(
        () => backend.complete(traeAsk, () => {}, undefined),
        error => {
          assert.equal(error.code, 'AUTH')
          assert.equal(error.authDead, true, '应标记为令牌已死')
          return true
        },
      )
    })
    const entry = traeAccount(backend, 'u1')
    assert.equal(entry.enabled, false, '被明确拒绝的号必须停用')
    assert.match(String(entry.disabledReason), /重新登录/)
    assert.ok(calls.every(url => !url.includes(traeProtocol.CHAT_PATH)), `不该打对话端点：${calls.join(' | ')}`)
  })

  await test('Trae：v1 续期瞬时失败（503）→ 不停用，只当作这一轮不可用', async () => {
    const dir = freshDir('trae-v1-transient')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1')
    await withFetch(async () => json({ error: 'bad gateway' }, 503), async () => {
      await assert.rejects(
        () => backend.complete(traeAsk, () => {}, undefined),
        error => {
          assert.equal(error.code, 'AUTH')
          assert.equal(error.authDead, false, '瞬时失败不能判死')
          assert.equal(error.statusCode, 502)
          return true
        },
      )
    })
    const entry = traeAccount(backend, 'u1')
    assert.notEqual(entry.enabled, false, '瞬时失败不能停用账号')
  })

  await test('Trae：v3 续期全部被明确拒绝 → 停用', async () => {
    const dir = freshDir('trae-v3-rejected')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1', { deviceKeys: traeProtocol.generateDeviceKeys() })
    const calls = []
    await withFetch(async url => {
      calls.push(String(url))
      return json({ error: 'invalid_token' }, 401)
    }, async () => {
      await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined), error => error.authDead === true)
    })
    assert.ok(calls.some(url => url.includes('/v3/oauth/ExchangeToken')), '应真的走到 v3')
    assert.equal(traeAccount(backend, 'u1').enabled, false)
  })

  await test('Trae：v1 被拒但 v3 只是 503 → 不停用（v1 会拒掉仍然有效的令牌）', async () => {
    const dir = freshDir('trae-v3-transient')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1', { deviceKeys: traeProtocol.generateDeviceKeys() })
    await withFetch(async url => {
      // v1 明确拒绝，v3 全部瞬时失败：结论是「说不清」，不能停号
      return isTraeV1(url) ? json({ error: 'invalid_grant' }, 401) : json({ error: 'busy' }, 503)
    }, async () => {
      await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined), error => error.authDead === false)
    })
    assert.notEqual(traeAccount(backend, 'u1').enabled, false)
  })

  await test('Trae：v1 抖动但 v3 明确拒绝 → 停用（v3 是权威结论）', async () => {
    const dir = freshDir('trae-v1-transient-v3-rejected')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1', { deviceKeys: traeProtocol.generateDeviceKeys() })
    await withFetch(async url => {
      return isTraeV1(url) ? json({ error: 'bad gateway' }, 502) : json({ error: 'invalid_token' }, 401)
    }, async () => {
      await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined), error => error.authDead === true)
    })
    assert.equal(traeAccount(backend, 'u1').enabled, false)
  })

  await test('Trae：v3 有一个镜像 503、其余明确拒绝 → 仍然停用（坏镜像不能挡住结论）', async () => {
    const dir = freshDir('trae-v3-mixed')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1', { deviceKeys: traeProtocol.generateDeviceKeys() })
    await withFetch(async url => {
      if (isTraeV1(url)) return json({ error: 'invalid_grant' }, 401)
      // 一个镜像常年挂掉：不能因为它就把「其余镜像都明确拒绝」的结论抹掉
      if (String(url) === 'https://api.trae.com.cn/trae/api/v3/oauth/ExchangeToken') return json({ error: 'busy' }, 503)
      return json({ error: 'invalid_token' }, 401)
    }, async () => {
      await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined), error => error.authDead === true)
    })
    assert.equal(traeAccount(backend, 'u1').enabled, false)
  })

  await test('Trae：停用后的号不再进候选（第二次直接报没有可用账号）', async () => {
    const dir = freshDir('trae-disabled-pool')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1')
    await withFetch(async () => json({ error: 'invalid_grant' }, 401), async () => {
      await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined))
      await assert.rejects(
        () => backend.complete(traeAsk, () => {}, undefined),
        error => {
          assert.equal(error.statusCode, 401)
          assert.match(error.message, /没有可用账号/)
          return true
        },
      )
    })
  })

  await test('Trae：对话端点传输层失败 → 换号继续，而不是把整次请求打挂', async () => {
    const dir = freshDir('trae-transport')
    const backend = traeBackend(dir)
    // 令牌有效：不触发续期，只测对话端点的传输层失败
    seedTrae(dir, 'u1', { expired: false })
    seedTrae(dir, 'u2', { expired: false })
    const tried = new Set()
    await withFetch(async (url, options) => {
      assert.ok(String(url).includes(traeProtocol.CHAT_PATH), `不该打别的端点：${url}`)
      tried.add(JSON.parse(options.body).user_id)
      throw new TypeError('fetch failed: ECONNRESET')
    }, async () => {
      await assert.rejects(
        () => backend.complete(traeAsk, () => {}, undefined),
        error => {
          assert.equal(error.code, 'NETWORK', '应包装成渠道错误而不是原始 fetch 异常')
          assert.equal(error.statusCode, 502)
          return true
        },
      )
    })
    assert.deepEqual([...tried].sort(), ['u1', 'u2'], '两个号都应被试过')
  })

  // ── Qoder ──

  await test('Qoder：补全里续期瞬时失败（502）→ 只冷却，不停用', async () => {
    const dir = freshDir('qoder-transient')
    const backend = qoderBackend(dir)
    const provider = 'qoder'
    const model = qoderProtocol.PRODUCTS[provider].models[0].id
    seedQoder(dir, provider, 'u1')
    await withFetch(async () => json({ message: 'bad gateway' }, 502), async () => {
      await assert.rejects(
        () => backend.complete({ provider, model, openAi: { messages: [{ role: 'user', content: 'hi' }] } }, () => {}, undefined),
        error => {
          assert.equal(error.statusCode, 502, '瞬时失败应保留 502，不是 401')
          return true
        },
      )
    })
    assert.notEqual(qoderAccount(backend, provider, 'u1').enabled, false, '瞬时失败不能停用账号')
  })

  await test('Qoder：补全里续期被明确拒绝（401）→ 停用', async () => {
    const dir = freshDir('qoder-rejected')
    const backend = qoderBackend(dir)
    const provider = 'qoder'
    const model = qoderProtocol.PRODUCTS[provider].models[0].id
    seedQoder(dir, provider, 'u1')
    await withFetch(async () => json({ message: 'token expired' }, 401), async () => {
      await assert.rejects(
        () => backend.complete({ provider, model, openAi: { messages: [{ role: 'user', content: 'hi' }] } }, () => {}, undefined),
        error => error.statusCode === 401,
      )
    })
    assert.equal(qoderAccount(backend, provider, 'u1').enabled, false)
  })

  // ── 豆包 ──

  await test('豆包：登录态失效 → 保留 401 分类（不再压成 502）并停用账号', async () => {
    const dir = freshDir('doubao-signin')
    const backend = doubaoBackend(dir)
    seedDoubao(dir, 'u1')
    const calls = []
    await withFetch(async url => {
      calls.push(String(url))
      // passport 的会话过期信封（error_code 13）
      return json({ message: 'error', data: { error_code: 13, description: '会话过期，请重新登录' } })
    }, async () => {
      await assert.rejects(
        () => backend.complete(doubaoAsk, () => {}, undefined),
        error => {
          assert.equal(error.status, 401, '登录过期必须是 401，不能被压成 502')
          assert.equal(error.code, 'sign_in_expired')
          assert.equal(error.signIn, 'expired')
          return true
        },
      )
    })
    const entry = backend.listAccounts().find(row => row.uid === 'u1')
    assert.equal(entry.enabled, false, '登录态失效的号必须停用')
    assert.match(String(entry.disabledReason), /重新登录/)
  })

  await test('豆包：停用后的号不再进候选（第二次直接报没有登录账号）', async () => {
    const dir = freshDir('doubao-signin-pool')
    const backend = doubaoBackend(dir)
    seedDoubao(dir, 'u1')
    await withFetch(async () => json({ message: 'error', data: { error_code: 13, description: '会话过期' } }), async () => {
      await assert.rejects(() => backend.complete(doubaoAsk, () => {}, undefined))
      await assert.rejects(
        () => backend.complete(doubaoAsk, () => {}, undefined),
        error => {
          assert.equal(error.status, 401)
          assert.equal(error.code, 'sign_in_required')
          return true
        },
      )
    })
  })

  await test('豆包：网络抖动 → 502 且不停用账号', async () => {
    const dir = freshDir('doubao-network')
    const backend = doubaoBackend(dir)
    seedDoubao(dir, 'u1')
    await withFetch(async () => { throw new TypeError('fetch failed') }, async () => {
      await assert.rejects(
        () => backend.complete(doubaoAsk, () => {}, undefined),
        error => {
          assert.equal(error.status, 502)
          return true
        },
      )
    })
    assert.notEqual(backend.listAccounts().find(row => row.uid === 'u1').enabled, false)
  })

  await test('豆包：重新登录会重新启用账号（源码级断言）', () => {
    const src = fs.readFileSync(path.join(root, 'server', 'channels', 'plugins', 'doubao', 'provider.js'), 'utf8')
    assert.ok(
      /updateAccount\(binding\.uid, \{[^}]*enabled: true/.test(src),
      'saveBinding 必须把账号重新启用，否则用户重新导入 Cookie 后账号仍是停用状态',
    )
  })

  // ── WorkBuddy 入口故障切换（对齐官方桌面端 NetworkFailover）──

  await test('WorkBuddy 入口切换：只对国内前门生效，判据与官方一致', () => {
    entryFailover.reset()
    // 国际版 / 私有化端点不参与：换过去也不是同一个网关，只会多打一次上游
    assert.deepEqual(entryFailover.planEntries('https://workbuddy.ai'), { enabled: false })
    assert.deepEqual(entryFailover.planEntries('https://copilot.internal.example.com'), { enabled: false })
    const plan = entryFailover.planEntries('https://copilot.tencent.com')
    assert.equal(plan.enabled, true)
    assert.equal(plan.first, 'https://copilot.tencent.com')
    assert.equal(plan.backup, 'https://wb.tencentbuddy.com')
    assert.equal(plan.canSwitch, true)
    // 基础设施类才换：408/502/503/504 + 没有状态码的传输层失败
    for (const status of [408, 502, 503, 504]) {
      assert.equal(entryFailover.shouldSwitch({ status, canSwitch: true }), true, `${status} 应换入口`)
    }
    assert.equal(entryFailover.shouldSwitch({ transport: true, canSwitch: true }), true)
    // 500 是应用侧错误、401/429 是账号侧结论：换入口改不了结论，只会白打一次
    for (const status of [400, 401, 403, 429, 500]) {
      assert.equal(entryFailover.shouldSwitch({ status, canSwitch: true }), false, `${status} 不该换入口`)
    }
    // 上游明说别重试（官方 retry_policy）就不换；嵌套在 data / error 里同样算数
    assert.equal(entryFailover.shouldSwitch({ status: 503, canSwitch: true, body: '{"retry_policy":{"retry":false}}' }), false)
    assert.equal(entryFailover.shouldSwitch({ status: 503, canSwitch: true, body: '{"error":{"retry_policy":{"retry":false}}}' }), false)
    assert.equal(entryFailover.shouldSwitch({ status: 503, canSwitch: true, body: '{"data":{"retry_policy":{"retry":false}}}' }), false)
    assert.equal(entryFailover.shouldSwitch({ status: 503, canSwitch: true, body: '{"retry_policy":{"retry":true}}' }), true)
    assert.equal(entryFailover.shouldSwitch({ status: 503, canSwitch: true, body: 'not json' }), true)
    // 备用入口也熔断时不再切
    assert.equal(entryFailover.shouldSwitch({ status: 503, canSwitch: false }), false)
    entryFailover.reset()
  })

  await test('WorkBuddy 入口熔断：计入熔断的判据比「可换入口」更窄', () => {
    // 408 会换入口，但不足以证明入口坏了，不计入熔断
    assert.equal(entryFailover.isBreakerFailure({ status: 408 }), false)
    assert.equal(entryFailover.isBreakerFailure({ status: 502 }), true)
    assert.equal(entryFailover.isBreakerFailure({ status: 503 }), true)
    assert.equal(entryFailover.isBreakerFailure({ status: 504 }), true)
    assert.equal(entryFailover.isBreakerFailure({ status: 500 }), false)
    // 传输层只认 DNS / 连接被重置 / 被拒 / 超时；TLS 证书、EOF 这类本机问题不算
    assert.equal(entryFailover.isBreakerFailure({ transport: true, code: 'ECONNRESET' }), true)
    assert.equal(entryFailover.isBreakerFailure({ transport: true, code: 'ENOTFOUND' }), true)
    assert.equal(entryFailover.isBreakerFailure({ transport: true, code: 'ETIMEDOUT' }), true)
    assert.equal(entryFailover.isBreakerFailure({ transport: true, code: 'CERT_HAS_EXPIRED' }), false)
    assert.equal(entryFailover.isBreakerFailure({ transport: true, code: '' }), false)
    // 但换入口的判据更宽：任何没有状态码的传输层失败都可以换一次
    assert.equal(entryFailover.shouldSwitch({ transport: true, canSwitch: true }), true)
  })

  await test('WorkBuddy 入口熔断：60s 窗内 3 次 → 15s，熔断期再失败逐级拉长，成功全清', () => {
    entryFailover.reset()
    const front = 'https://copilot.tencent.com'
    const t0 = Date.parse('2026-12-22T10:00:00Z')
    assert.equal(entryFailover.noteEntryFailure(front, t0), false)
    assert.equal(entryFailover.noteEntryFailure(front, t0 + 1000), false)
    assert.equal(entryFailover.isOpen(front, t0 + 1000), false)
    assert.equal(entryFailover.noteEntryFailure(front, t0 + 2000), true, '第 3 次应触发熔断')
    assert.equal(entryFailover.isOpen(front, t0 + 2000), true)
    assert.equal(entryFailover.snapshot(t0 + 2000)[front].openUntil, t0 + 2000 + 15000)
    // 熔断期内再失败 → 打开期依次拉到 30 / 60 / 120s（封顶 120s）
    assert.equal(entryFailover.noteEntryFailure(front, t0 + 3000), true)
    assert.equal(entryFailover.snapshot(t0 + 3000)[front].openUntil, t0 + 3000 + 30000)
    assert.equal(entryFailover.noteEntryFailure(front, t0 + 4000), true)
    assert.equal(entryFailover.snapshot(t0 + 4000)[front].openUntil, t0 + 4000 + 60000)
    assert.equal(entryFailover.noteEntryFailure(front, t0 + 5000), true)
    assert.equal(entryFailover.snapshot(t0 + 5000)[front].openUntil, t0 + 5000 + 120000)
    assert.equal(entryFailover.noteEntryFailure(front, t0 + 6000), true)
    assert.equal(entryFailover.snapshot(t0 + 6000)[front].openUntil, t0 + 6000 + 120000, '封顶 120s')
    // 一次成功全清：入口恢复后不该背着上次的窗口
    entryFailover.noteEntrySuccess(front)
    assert.equal(entryFailover.snapshot(t0 + 6000)[front], undefined)
    assert.equal(entryFailover.isOpen(front, t0 + 6000), false)
    // 熔断期过后重新凑够 3 次：从 15s 重新起算（退避档只在熔断期内累加）
    for (let i = 0; i < 3; i++) entryFailover.noteEntryFailure(front, t0 + 10 * 60 * 1000 + i)
    assert.equal(entryFailover.snapshot(t0 + 10 * 60 * 1000 + 2)[front].openUntil, t0 + 10 * 60 * 1000 + 2 + 15000)
    entryFailover.reset()
  })

  await test('WorkBuddy 入口熔断：前门熔断期间直接走备用入口，两个都熔断时仍允许再切一次', () => {
    entryFailover.reset()
    const front = 'https://copilot.tencent.com'
    const backup = entryFailover.CN_BACKUP_ENTRY
    const now = Date.parse('2026-12-22T11:00:00Z')
    for (let i = 0; i < 3; i++) entryFailover.noteEntryFailure(front, now)
    const plan = entryFailover.planEntries(front, now)
    assert.equal(plan.enabled, true)
    assert.equal(plan.first, backup, '前门熔断期间应直接走备用入口')
    assert.equal(plan.canSwitch, false, '此时备用再错也不该切回前门')
    for (let i = 0; i < 3; i++) entryFailover.noteEntryFailure(backup, now)
    const both = entryFailover.planEntries(front, now)
    assert.equal(both.first, front, '两个入口都熔断时仍先发前门（官方行为）')
    assert.equal(both.canSwitch, true, '并允许再切一次：熔断期一过就该放行')
    entryFailover.reset()
  })

  await test('WorkBuddy：前门 503 → 同一请求换备用入口重发成功', async () => {
    const client = require(path.join(root, 'server', 'workbuddy', 'client'))
    entryFailover.reset()
    const urls = []
    const res = await withAxiosAdapter(async config => {
      urls.push(String(config.url))
      if (String(config.url).startsWith('https://www.workbuddy.cn')) return wbResponse(503, '{"error":"bad gateway"}')
      return wbResponse(200, 'data: {}\n\n')
    }, () => client.chatStream({ uid: 'u1', accessToken: 'AT' }, { model: 'x' }, {}))
    assert.equal(urls.length, 2, '应只重发一次')
    assert.ok(urls[0].startsWith('https://www.workbuddy.cn'))
    assert.ok(urls[1].startsWith('https://wb.tencentbuddy.com'))
    assert.equal(res.status, 200)
    assert.deepEqual(res.entrySwitched, { from: 'https://www.workbuddy.cn', to: 'https://wb.tencentbuddy.com' })
    res.stream?.destroy?.()
    entryFailover.reset()
  })

  await test('WorkBuddy：前门建连失败（传输层）→ 换备用入口', async () => {
    const client = require(path.join(root, 'server', 'workbuddy', 'client'))
    entryFailover.reset()
    const urls = []
    const res = await withAxiosAdapter(async config => {
      urls.push(String(config.url))
      if (String(config.url).startsWith('https://www.workbuddy.cn')) {
        const error = new Error('socket hang up')
        error.code = 'ECONNRESET'
        throw error
      }
      return wbResponse(200, 'data: {}\n\n')
    }, () => client.chatStream({ uid: 'u1', accessToken: 'AT' }, { model: 'x' }, {}))
    assert.equal(urls.length, 2)
    assert.equal(res.status, 200)
    // 连接被重置属于「入口坏了」，要记进熔断账本
    assert.equal(entryFailover.snapshot()['https://www.workbuddy.cn'].failures, 1)
    res.stream?.destroy?.()
    entryFailover.reset()
  })

  await test('WorkBuddy：备用入口给出上游真实结论（401）时以备用为准', async () => {
    const client = require(path.join(root, 'server', 'workbuddy', 'client'))
    entryFailover.reset()
    await withAxiosAdapter(async config => {
      if (String(config.url).startsWith('https://www.workbuddy.cn')) return wbResponse(503, '{"error":"bad gateway"}')
      return wbResponse(401, '{"error":{"code":"invalid_token"}}')
    }, async () => {
      await assert.rejects(
        () => client.chatStream({ uid: 'u1', accessToken: 'AT' }, { model: 'x' }, {}),
        error => {
          assert.equal(error.status, 401, '应抛备用入口的上游结论，而不是前门的 503')
          assert.match(String(error.body), /invalid_token/)
          assert.deepEqual(error.entrySwitched, { from: 'https://www.workbuddy.cn', to: 'https://wb.tencentbuddy.com' })
          return true
        },
      )
    })
    // 前门的失败要记在入口账本上（下次直接走备用）
    assert.equal(entryFailover.snapshot()['https://www.workbuddy.cn'].failures, 1)
    entryFailover.reset()
  })

  await test('WorkBuddy：正文 retry_policy.retry=false → 不换入口', async () => {
    const client = require(path.join(root, 'server', 'workbuddy', 'client'))
    entryFailover.reset()
    const urls = []
    await withAxiosAdapter(async config => {
      urls.push(String(config.url))
      return wbResponse(503, '{"error":"bad gateway","retry_policy":{"retry":false}}')
    }, async () => {
      await assert.rejects(
        () => client.chatStream({ uid: 'u1', accessToken: 'AT' }, { model: 'x' }, {}),
        error => error.status === 503,
      )
    })
    assert.equal(urls.length, 1, '上游明说别重试就不该换入口')
    entryFailover.reset()
  })

  // ── Trae 调度加固 ──

  await test('Trae 限流冷却分级：60s → 2m → 5m → 15m → 1h，Retry-After 夹在 [60s, 6h]', () => {
    assert.equal(traeProtocol.rateLimitWindowMs(1), 60 * 1000)
    assert.equal(traeProtocol.rateLimitWindowMs(2), 2 * 60 * 1000)
    assert.equal(traeProtocol.rateLimitWindowMs(3), 5 * 60 * 1000)
    assert.equal(traeProtocol.rateLimitWindowMs(4), 15 * 60 * 1000)
    assert.equal(traeProtocol.rateLimitWindowMs(5), 60 * 60 * 1000)
    assert.equal(traeProtocol.rateLimitWindowMs(99), 60 * 60 * 1000, '封顶 1 小时')
    // 上游给了 Retry-After 就按它来，但不短于 60s、不长于 6h
    assert.equal(traeProtocol.rateLimitWindowMs(1, 5 * 1000), 60 * 1000)
    assert.equal(traeProtocol.rateLimitWindowMs(1, 5 * 60 * 1000), 5 * 60 * 1000)
    assert.equal(traeProtocol.rateLimitWindowMs(1, 24 * 3600 * 1000), 6 * 3600 * 1000)
  })

  await test('Trae：429 只锁这个号的这个模型（60s 起步），下一请求直接换号', async () => {
    const dir = freshDir('trae-429-tier')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1', { expired: false })
    seedTrae(dir, 'u2', { expired: false })
    const first = []
    const second = []
    let round = 1
    await withFetch(async (url, options) => {
      if (String(url) !== TRAE_CHAT_URL) return json({}, 404)
      const uid = traeChatUid(options)
      ;(round === 1 ? first : second).push(uid)
      if (uid === 'u1') return json({ error: 'rate limited' }, 429)
      return new Response(TRAE_OK_SSE, { status: 200 })
    }, async () => {
      round = 1
      await backend.complete({ model: 'claude-sonnet-4.5', openAi: { messages: [{ role: 'user', content: 'a' }] } }, () => {}, undefined)
      round = 2
      await backend.complete({ model: 'claude-sonnet-4.5', openAi: { messages: [{ role: 'user', content: 'b' }] } }, () => {}, undefined)
    })
    // 第一轮：429 先在同号上重试 3 次再换号（以前一律锁 1 小时）
    assert.equal(first.filter(uid => uid === 'u1').length, 4)
    assert.equal(first.filter(uid => uid === 'u2').length, 1)
    // 第二轮：u1 处于模型级限流冷却，不该再被打到
    assert.deepEqual(second, ['u2'])
    await backend.shutdown()
  })

  await test('Trae：4011 按账号级限流冷却 60s，同号只打一次并换号', async () => {
    const dir = freshDir('trae-4011-tier')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1', { expired: false })
    seedTrae(dir, 'u2', { expired: false })
    const first = []
    const second = []
    let round = 1
    await withFetch(async (url, options) => {
      if (String(url) !== TRAE_CHAT_URL) return json({}, 404)
      const uid = traeChatUid(options)
      ;(round === 1 ? first : second).push(uid)
      if (uid === 'u1') return new Response(TRAE_4011_SSE, { status: 200 })
      return new Response(TRAE_OK_SSE, { status: 200 })
    }, async () => {
      round = 1
      await backend.complete({ model: 'claude-sonnet-4.5', openAi: { messages: [{ role: 'user', content: 'a' }] } }, () => {}, undefined)
      round = 2
      await backend.complete({ model: 'claude-sonnet-4.5', openAi: { messages: [{ role: 'user', content: 'b' }] } }, () => {}, undefined)
    })
    assert.deepEqual(first, ['u1', 'u2'], '4011 不换设备号重试：u1 只打一次后立即换 u2')
    assert.deepEqual(second, ['u2'], 'u1 处于账号级限流冷却，第二次请求不应再打到 u1')
    await backend.shutdown()
  })

  await test('Trae：默认 order 策略下连续两请求不再惊群压同一个号', async () => {
    const dir = freshDir('trae-stampede')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1', { expired: false })
    seedTrae(dir, 'u2', { expired: false })
    const served = []
    await withFrozenNow(async () => {
      await withFetch(async (url, options) => {
        if (String(url) !== TRAE_CHAT_URL) return json({}, 404)
        served.push(traeChatUid(options))
        return new Response(TRAE_OK_SSE, { status: 200 })
      }, async () => {
        // 两段不同的对话（粘性键不同），否则粘性会盖掉让位逻辑
        await backend.complete({ model: 'claude-sonnet-4.5', openAi: { messages: [{ role: 'user', content: 'a' }] } }, () => {}, undefined)
        await backend.complete({ model: 'claude-sonnet-4.5', openAi: { messages: [{ role: 'user', content: 'b' }] } }, () => {}, undefined)
      })
    })
    assert.deepEqual(served, ['u1', 'u2'], '100ms 内刚派发过的号应让位')
    await backend.shutdown()
  })

  await test('Trae：熔断到期只放一个探测，探测失败立即按下一档重开', async () => {
    const dir = freshDir('trae-half-open')
    const backend = traeBackend(dir)
    seedTrae(dir, 'u1', { expired: false })
    let chatCalls = 0
    const stub = async url => {
      if (String(url) !== TRAE_CHAT_URL) return json({}, 404)
      chatCalls++
      return json({ error: 'boom' }, 500)
    }
    await withFetch(stub, async () => {
      for (let i = 0; i < 3; i++) {
        await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined))
      }
    })
    assert.equal(chatCalls, 3, '连续 3 次失败后进入熔断')
    await withFetch(stub, async () => {
      await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined))
    })
    assert.equal(chatCalls, 3, '熔断期内不应再打上游')
    // 拨到熔断结束之后：只放一个探测，探测失败立即重开（不必再凑 3 次）
    await withNowOffset(async () => {
      await withFetch(stub, async () => {
        await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined))
      })
      assert.equal(chatCalls, 4, '到期后应只放一个探测')
      await withFetch(stub, async () => {
        await assert.rejects(() => backend.complete(traeAsk, () => {}, undefined))
      })
      assert.equal(chatCalls, 4, '探测失败后应立即重开熔断')
    }, 31 * 60 * 1000)
    await backend.shutdown()
  })

  await test('Trae：成功率改 EMA（早期抖动不再永久降权）', () => {
    const src = fs.readFileSync(path.join(root, 'server', 'channels', 'plugins', 'trae', 'provider.js'), 'utf8')
    assert.ok(/SUCCESS_RATE_ALPHA\s*=\s*0\.2/.test(src), '应保留 EMA 系数')
    assert.ok(/entry\.rate\s*=/.test(src), '成功率应走滑动平均')
    assert.ok(!/successRate:\s*0\b/.test(src), '新账号不应再从终身累计的 0 成功率起步')
  })

  // ── 豆包选号 / 冷却 ──

  await test('豆包：选号改「最闲优先 + 闲置打散」，冷却只延不缩（源码级断言）', () => {
    const src = fs.readFileSync(path.join(root, 'server', 'channels', 'plugins', 'doubao', 'provider.js'), 'utf8')
    assert.ok(/inflight\.get\(a\.uid\)/.test(src) && /lastUsedAt\.get\(a\.uid\)/.test(src), '应按在途数 + 最近派发时间排序')
    assert.ok(/head\.slice\(0, 5\)|ordered\.slice\(0, 5\)/.test(src), '同档应取前 5 个随机打散')
    assert.ok(/Math\.max\(blockedUntil\.get\(row\.uid\) \|\| 0, until/.test(src), '冷却只延不缩')
    assert.ok(/inflight\.clear\(\)/.test(src) && /lastUsedAt\.clear\(\)/.test(src), 'shutdown 应清理内存账本')
  })

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exitCode = 1
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
