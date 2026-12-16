// 豆包插件的本地缓存目录（会话复用记录等）
//
// 宿主在 create() 时把它指向 channel 的 dataDir；没设时退回系统缓存目录，
// 与参考实现一致，保证单独调用模块时也能工作。

const { homedir } = require('node:os')
const { join } = require('node:path')

let root = ''

function setCacheRoot(dir) {
  root = dir || ''
}

function cacheRoot() {
  if (root) return root
  if (process.env.DOUBAO_WORK_CACHE) return process.env.DOUBAO_WORK_CACHE
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'airoute-doubao')
  }
  return join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'airoute-doubao')
}

module.exports = { cacheRoot, setCacheRoot }
