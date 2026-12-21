const fs = require('fs-extra')
const path = require('path')
const paths = require('./paths')

// 本地源码运行（未设 AIROUTE_INSTALL_KIND）时，数据目录可能和安装版共用同一批账号。
// 同一账号被两个进程同时使用，上游会把其中一边的登录态顶掉（401），拖垮生产账号池。
// 这里只在启动前自检，不改动任何数据。

function accountKeys(dataDir) {
  const keys = new Set()
  try {
    for (const file of fs.readdirSync(path.join(dataDir, 'workbuddy-auths'))) {
      if (file.startsWith('workbuddy-') && file.endsWith('.json')) {
        keys.add('workbuddy:' + file.slice('workbuddy-'.length, -'.json'.length))
      }
    }
  } catch {}
  try {
    const creds = fs.readJsonSync(path.join(dataDir, 'channels-data', 'channel-credentials.json'))
    for (const key of Object.keys(creds || {})) keys.add('channel:' + key)
  } catch {}
  return keys
}

function normalize(dir) {
  const resolved = path.resolve(dir)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function findLocalDataDirConflict(dataDir = paths.getDataDir(), installedDir = paths.getInstalledDataDir()) {
  if (!dataDir || !installedDir || !fs.existsSync(dataDir)) return null
  const resolvedDataDir = path.resolve(dataDir)
  const resolvedInstalledDir = path.resolve(installedDir)
  const conflict = {
    dataDir: resolvedDataDir,
    installedDir: resolvedInstalledDir,
    sameDir: normalize(dataDir) === normalize(installedDir),
    shared: []
  }
  if (!conflict.sameDir) {
    const installed = accountKeys(installedDir)
    for (const key of accountKeys(dataDir)) {
      if (installed.has(key)) conflict.shared.push(key)
    }
    conflict.shared.sort()
    if (!conflict.shared.length) return null
  }
  return conflict
}

function formatConflict(conflict) {
  const lines = [
    '[aiRoute] 本地服务启动已取消：当前数据目录与安装版 AiRoute 共用账号，两个进程会互相顶掉登录态（上游 401），让生产账号池失效。',
    `  当前数据目录：${conflict.dataDir}`,
    `  安装版数据目录：${conflict.installedDir}`,
    conflict.sameDir
      ? '  原因：当前数据目录就是安装版数据目录'
      : `  共用账号：${conflict.shared.slice(0, 5).join(', ')}${conflict.shared.length > 5 ? ` 等 ${conflict.shared.length} 个` : ''}`,
    '本地开发请用独立数据目录：直接运行 node server/router.js（默认用仓库下 .dev-data），或 AIROUTE_DATA_DIR=.dev-data node server/router.js',
    '确实要共用账号时，设置环境变量 AIROUTE_ALLOW_SHARED_ACCOUNTS=1'
  ]
  return lines.join('\n')
}

function assertLocalDataDirIsolated() {
  if (process.env.AIROUTE_INSTALL_KIND) return
  if (process.env.AIROUTE_ALLOW_SHARED_ACCOUNTS === '1') return
  const conflict = findLocalDataDirConflict()
  if (!conflict) return
  console.error(formatConflict(conflict))
  process.exit(1)
}

module.exports = {
  accountKeys,
  findLocalDataDirConflict,
  formatConflict,
  assertLocalDataDirIsolated
}
