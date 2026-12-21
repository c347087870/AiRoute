// 本地服务与安装版账号池隔离的离线测试：只碰临时目录，不启动服务、不联网
//
//     node scripts/test-dev-data-guard.js
//
// 覆盖：
//   1. 本地源码运行默认数据目录是仓库下的 .dev-data（不再默认 server/）；
//   2. 账号标识从 WorkBuddy 凭据文件名与渠道凭据 key 里汇总；
//   3. 与安装版有共用账号（或同一目录）时，启动前直接退出并给出提示；
//   4. 打包版 / 显式允许共用时放行。

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('fs-extra')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const guard = require(path.join(ROOT, 'server', 'dev-data-guard.js'))
const paths = require(path.join(ROOT, 'server', 'paths.js'))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'airoute-dev-guard-'))

let passed = 0
let failed = 0
const failures = []

function test(name, fn) {
  try {
    fn()
    passed++
    console.log(`  \x1b[32m✓\x1b[0m ${name}`)
  } catch (err) {
    failed++
    failures.push({ name, err })
    console.log(`  \x1b[31m✗\x1b[0m ${name}`)
    console.log(`      ${err.message}`)
  }
}

function seed(dir, { workbuddy = [], channels = [], extra = [] } = {}) {
  fs.ensureDirSync(path.join(dir, 'workbuddy-auths'))
  for (const uid of workbuddy) {
    fs.writeJsonSync(path.join(dir, 'workbuddy-auths', `workbuddy-${uid}.json`), {})
  }
  for (const name of extra) {
    fs.writeJsonSync(path.join(dir, 'workbuddy-auths', name), {})
  }
  if (channels.length) {
    fs.ensureDirSync(path.join(dir, 'channels-data'))
    fs.writeJsonSync(path.join(dir, 'channels-data', 'channel-credentials.json'),
      Object.fromEntries(channels.map(k => [k, {}])))
  }
  return dir
}

function runGuard(env) {
  const script = [
    `const paths = require(${JSON.stringify(path.join(ROOT, 'server', 'paths.js'))})`,
    'paths.getInstalledDataDir = () => process.env.TEST_INSTALLED_DIR',
    `process.env.AIROUTE_DATA_DIR = ${JSON.stringify(tmp + '/local-child')}`,
    `require(${JSON.stringify(path.join(ROOT, 'server', 'dev-data-guard.js'))}).assertLocalDataDirIsolated()`,
    "process.stdout.write('CONTINUED')"
  ].join('; ')
  return spawnSync(process.execPath, ['-e', script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      AIROUTE_DATA_DIR: path.join(tmp, 'local-child'),
      AIROUTE_INSTALL_KIND: '',
      AIROUTE_ALLOW_SHARED_ACCOUNTS: '',
      ...env
    }
  })
}

// 1. 默认数据目录与安装版分开
test('未设 AIROUTE_DATA_DIR 时，默认数据目录是仓库下的 .dev-data', () => {
  const saved = process.env.AIROUTE_DATA_DIR
  delete process.env.AIROUTE_DATA_DIR
  try {
    assert.equal(paths.getDataDir(), path.join(ROOT, '.dev-data'))
  } finally {
    if (saved === undefined) delete process.env.AIROUTE_DATA_DIR
    else process.env.AIROUTE_DATA_DIR = saved
  }
})

// 2. 账号标识汇总
test('accountKeys 汇总 WorkBuddy 文件名里的 uid 与渠道凭据 key，忽略无关文件', () => {
  const dir = seed(path.join(tmp, 'keys'), {
    workbuddy: ['uid-a', 'uid-b'],
    channels: ['TRAE_ACCOUNT_1', 'DOUBAO_ACCOUNT_2'],
    extra: ['not-workbuddy.json', 'workbuddy-broken.txt']
  })
  assert.deepEqual([...guard.accountKeys(dir)].sort(), [
    'channel:DOUBAO_ACCOUNT_2',
    'channel:TRAE_ACCOUNT_1',
    'workbuddy:uid-a',
    'workbuddy:uid-b'
  ])
})

// 3. 冲突检测
test('账号完全不同时不报冲突', () => {
  const local = seed(path.join(tmp, 'local-clean'), { workbuddy: ['uid-a'], channels: ['TRAE_ACCOUNT_1'] })
  const installed = seed(path.join(tmp, 'installed-clean'), { workbuddy: ['uid-b'], channels: ['TRAE_ACCOUNT_2'] })
  assert.equal(guard.findLocalDataDirConflict(local, installed), null)
})

test('共用 WorkBuddy 账号时能检出', () => {
  const local = seed(path.join(tmp, 'local-wb'), { workbuddy: ['uid-a', 'uid-c'] })
  const installed = seed(path.join(tmp, 'installed-wb'), { workbuddy: ['uid-a'] })
  const conflict = guard.findLocalDataDirConflict(local, installed)
  assert.deepEqual(conflict.shared, ['workbuddy:uid-a'])
  assert.equal(conflict.sameDir, false)
})

test('共用渠道凭据 key 时能检出并排序', () => {
  const local = seed(path.join(tmp, 'local-ch'), { channels: ['TRAE_ACCOUNT_1', 'QODER_ACCOUNT_2'] })
  const installed = seed(path.join(tmp, 'installed-ch'), { channels: ['TRAE_ACCOUNT_1', 'QODER_ACCOUNT_2', 'DOUBAO_ACCOUNT_3'] })
  const conflict = guard.findLocalDataDirConflict(local, installed)
  assert.deepEqual(conflict.shared, ['channel:QODER_ACCOUNT_2', 'channel:TRAE_ACCOUNT_1'])
})

test('数据目录就是安装版目录时标记 sameDir', () => {
  const dir = seed(path.join(tmp, 'same'), { workbuddy: ['uid-a'] })
  const conflict = guard.findLocalDataDirConflict(dir, dir)
  assert.equal(conflict.sameDir, true)
  assert.match(guard.formatConflict(conflict), /当前数据目录就是安装版数据目录/)
})

test('安装版没有数据目录时不报冲突', () => {
  const local = seed(path.join(tmp, 'local-noinst'), { workbuddy: ['uid-a'] })
  assert.equal(guard.findLocalDataDirConflict(local, path.join(tmp, 'no-such-installed')), null)
})

test('冲突提示写明共用账号与本地目录用法', () => {
  const local = seed(path.join(tmp, 'local-msg'), { workbuddy: ['uid-a'], channels: ['TRAE_ACCOUNT_1'] })
  const installed = seed(path.join(tmp, 'installed-msg'), { workbuddy: ['uid-a'], channels: ['TRAE_ACCOUNT_1'] })
  const text = guard.formatConflict(guard.findLocalDataDirConflict(local, installed))
  assert.match(text, /共用账号：/)
  assert.match(text, /workbuddy:uid-a/)
  assert.match(text, /channel:TRAE_ACCOUNT_1/)
  assert.match(text, /AIROUTE_DATA_DIR=\.dev-data/)
  assert.match(text, /AIROUTE_ALLOW_SHARED_ACCOUNTS=1/)
})

// 4. 启动守卫：冲突退出，打包版 / 允许时放行
const sharedLocal = seed(path.join(tmp, 'local-child'), { workbuddy: ['uid-a'] })
const sharedInstalled = seed(path.join(tmp, 'installed-child'), { workbuddy: ['uid-a'] })

test('本地启动发现共用账号：退出码 1，输出原因，不继续启动', () => {
  const r = runGuard({ TEST_INSTALLED_DIR: sharedInstalled })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /本地服务启动已取消/)
  assert.match(r.stderr, /共用账号：workbuddy:uid-a/)
  assert.equal(r.stdout.includes('CONTINUED'), false)
})

test('同一个目录启动：退出码 1', () => {
  const r = runGuard({ TEST_INSTALLED_DIR: sharedLocal })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /当前数据目录就是安装版数据目录/)
})

test('设了 AIROUTE_ALLOW_SHARED_ACCOUNTS=1 时放行', () => {
  const r = runGuard({ TEST_INSTALLED_DIR: sharedInstalled, AIROUTE_ALLOW_SHARED_ACCOUNTS: '1' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout.includes('CONTINUED'), true)
})

test('打包版（AIROUTE_INSTALL_KIND）即使目录相同也放行', () => {
  const r = runGuard({ TEST_INSTALLED_DIR: sharedInstalled, AIROUTE_INSTALL_KIND: 'installer' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout.includes('CONTINUED'), true)
})

test('没有共用账号时放行', () => {
  const r = runGuard({ TEST_INSTALLED_DIR: path.join(tmp, 'no-such-child') })
  assert.equal(r.status, 0)
  assert.equal(r.stdout.includes('CONTINUED'), true)
})

fs.removeSync(tmp)

console.log(`\n${passed}/${passed + failed} 项通过`)
if (failed) {
  for (const { name, err } of failures) console.log(`\n${name}\n${err.stack}`)
  process.exit(1)
}
