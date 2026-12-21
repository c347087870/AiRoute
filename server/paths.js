const fs = require('fs-extra')
const os = require('os')
const path = require('path')

// 本地源码运行的数据目录：独立于安装版（%APPDATA%\aiRoute\data），
// 避免本地测试服与打包后的生产账号池共用账号、互相顶掉登录态
const DEV_DATA_DIR = path.join(__dirname, '..', '.dev-data')

// 数据目录：生产模式由 Electron 主进程注入 AIROUTE_DATA_DIR，开发模式用 .dev-data
function getDataDir() {
  return process.env.AIROUTE_DATA_DIR || DEV_DATA_DIR
}

// 安装版的数据目录（与 app/main/main.js 的 app.getPath('userData')/data 对应），只读取存在的那一个
function getInstalledDataDir() {
  const home = os.homedir()
  const base = process.platform === 'win32'
    ? (process.env.APPDATA || path.join(home, 'AppData', 'Roaming'))
    : process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support')
      : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'))
  for (const name of ['aiRoute', 'AiRoute']) {
    const dir = path.join(base, name, 'data')
    if (fs.existsSync(dir)) return dir
  }
  return null
}

function getConfigPath() {
  return path.join(getDataDir(), 'models.json')
}

function getStatePath() {
  return path.join(getDataDir(), 'state.json')
}

function getFallbackPath() {
  return path.join(getDataDir(), 'fallback.json')
}

function getRulesPath() {
  return path.join(getDataDir(), 'rules.json')
}

function getServerConfigPath() {
  return path.join(getDataDir(), 'server-config.json')
}

function getLogDir() {
  return path.join(getDataDir(), 'logs')
}

// 模型失活台账：连续失败 / 余额不足 / 账号全禁用 的判定结果
function getModelHealthPath() {
  return path.join(getDataDir(), 'model-health.json')
}

// 账号被上游禁用（40302 之类）的停用原因台账
function getAccountHealthPath() {
  return path.join(getDataDir(), 'account-health.json')
}

// 读取服务端口，供 Electron 主进程与托盘在没有启动 server 的情况下使用
function getServerPort() {
  try {
    const configPath = getServerConfigPath()
    if (fs.existsSync(configPath)) {
      return fs.readJsonSync(configPath).port || 3000
    }
  } catch {
    // 配置损坏时回落到默认端口
  }
  return 3000
}

module.exports = {
  getDataDir,
  getInstalledDataDir,
  getConfigPath,
  getStatePath,
  getFallbackPath,
  getRulesPath,
  getServerConfigPath,
  getLogDir,
  getModelHealthPath,
  getAccountHealthPath,
  getServerPort
}
