import axios from 'axios'

// 浏览器里临时连另一个端口的实例：地址带 ?port=3100 即可（会记住，之后不用再带）。
// 打包后的桌面端地址没有查询串，这段等于不存在。
const urlPort = (() => {
  try {
    const port = Number(new URLSearchParams(window.location.search).get('port'))
    return Number.isInteger(port) && port > 0 && port < 65536 ? String(port) : ''
  } catch {
    return ''
  }
})()
if (urlPort) localStorage.setItem('airoute-server-port', urlPort)

const storedPort = localStorage.getItem('airoute-server-port') || '3000'

const api = axios.create({
  baseURL: `http://localhost:${storedPort}`,
  timeout: 10000
})

export function setServerPort(port) {
  localStorage.setItem('airoute-server-port', String(port))
  api.defaults.baseURL = `http://localhost:${port}`
}

export function getServerPort() {
  return localStorage.getItem('airoute-server-port') || '3000'
}

// 探测指定端口上的 AiRoute 服务是否可用，用于改端口后确认新端口已生效
export async function probeServer(port) {
  try {
    await axios.get(`http://localhost:${port}/api/health`, { timeout: 3000 })
    return true
  } catch {
    return false
  }
}

export function getState() {
  return api.get('/api/state').then(r => r.data)
}

export function setState(current) {
  return api.post('/api/state', { current }).then(r => r.data)
}

export function getProviders() {
  return api.get('/api/providers').then(r => r.data)
}

// Provider 名称可能包含特殊字符，所有按名称寻址的接口都要编码
export function updateProvider(name, config) {
  return api.put(`/api/providers/${encodeURIComponent(name)}`, config).then(r => r.data)
}

export function deleteProvider(name) {
  return api.delete(`/api/providers/${encodeURIComponent(name)}`).then(r => r.data)
}

export function addProvider(name, config) {
  return api.post(`/api/providers/${encodeURIComponent(name)}`, config).then(r => r.data)
}

// options: { limit, model, status, keyword }
export function getLogs(options = {}) {
  const { limit = 50, model = '', status = '', keyword = '' } = options
  return api.get('/api/logs', { params: { limit, model, status, keyword } }).then(r => r.data)
}

// 日志中出现过的模型引用列表，供筛选下拉使用
export function getLogModels() {
  return api.get('/api/logs/models').then(r => r.data)
}

// 日志目录占用（字节数与文件数），供「日志查看」页提示存储体积
export function getLogsSize() {
  return api.get('/api/logs/size').then(r => r.data)
}

export function clearLogs() {
  return api.delete('/api/logs').then(r => r.data)
}

// 系统状态：本地版本与当前监听端口（设置页「系统状态」用）
export function getSystemStatus() {
  return api.get('/api/system/status').then(r => r.data)
}

// 请求统计（今日/累计，含失败数），与 Token 统计同源
export function getStats() {
  return api.get('/api/stats').then(r => r.data)
}

// Token 统计 API
export function getTokenStats() {
  return api.get('/api/token-stats').then(r => r.data)
}

// 渠道 / 账号维度的积分与 token 明细（含 100 积分 ≈ Token 换算比）
export function getTokenScopes() {
  return api.get('/api/token-stats/scopes').then(r => r.data)
}

// 「渠道-账号-模型」三级明细：逐日（今天 / 昨天按小时）token / 缓存 / 积分，用量页用
export function getTokenBreakdown(days = 30, offset = 0) {
  return api.get(`/api/token-stats/breakdown?days=${Number(days) || 30}&offset=${Number(offset) || 0}`).then(r => r.data)
}

// 状态面板四个时间维度（当日 / 本月 / 近三月 / 本年），一次请求取回。
// 月维度由服务端按月汇总桶聚合，前端不再自己把按日明细加起来
export function getTokenStatsRange() {
  return api.get('/api/token-stats/range').then(r => r.data)
}

export function getTokenStatsByModel(modelName) {
  return api.get(`/api/token-stats/model/${encodeURIComponent(modelName)}`).then(r => r.data)
}

// 按时间段获取 Token 统计（days: 1, 3, 7, 15, 30）
export function getTokenStatsByPeriod(days) {
  return api.get(`/api/token-stats/period/${days}`).then(r => r.data)
}

// 获取某一天的按小时统计，date 为 YYYY-MM-DD
export function getTokenStatsHourly(date) {
  return api.get(`/api/token-stats/hourly/${date}`).then(r => r.data)
}

// 按日历边界取用量统计（week / month / quarter / year），带回逐天明细。
// 「本日」走 getTokenStatsHourly：它要按小时画图，粒度与这里不同
export function getTokenStatsCalendar(range) {
  return api.get(`/api/token-stats/calendar/${range}`).then(r => r.data)
}

// 清空全部 Token 统计（不可恢复）
export function clearTokenStats() {
  return api.delete('/api/stats').then(r => r.data)
}

// 获取单个 provider 的完整信息（含明文 apiKey）
export function getProviderFull(name) {
  return api.get(`/api/providers/${encodeURIComponent(name)}/full`).then(r => r.data)
}

export function getRules() {
  return api.get('/api/rules').then(r => r.data)
}

// Auto 策略：auto 请求按哪一档口径挑模型（综合 / 延迟 / 成本 / 并发）
export function getAutoStrategy() {
  return api.get('/api/auto-strategy').then(r => r.data)
}

export function updateAutoStrategy(strategy) {
  return api.put('/api/auto-strategy', { strategy }).then(r => r.data)
}

export function updateRules(rules) {
  return api.put('/api/rules', rules).then(r => r.data)
}

// model 为空时测试该 Provider 的默认模型（WorkBuddy 类型走真实对话，超时放宽）
// 连通性测试。all=true 时服务端逐个测这个源的全部模型，返回 { all, results[] }，
// 每条带上自己的响应时间与生成速度；只传 model 时仍是单模型口径。
// 全量要串行跑完整个源的模型，超时放宽到 10 分钟（逐个 30s 上限 × 多模型）
export function testProvider(name, model = '', signal, all = false) {
  return api
    .post(`/api/providers/${encodeURIComponent(name)}/test`, all ? { all: true } : { model }, {
      timeout: all ? 600000 : 120000,
      signal
    })
    .then(r => r.data)
}

// 用 URL + Key 直接探测上游模型清单（无状态：表单未保存也能用）
// 服务端最多串行探测两个协议端点（各 10s）+ 限时补上限，故超时放宽到 45s
export function fetchProviderModels({ baseURL = '', openaiURL = '', apiKey = '' }) {
  return api
    .post('/api/providers/fetch-models', { baseURL, openaiURL, apiKey }, { timeout: 45000 })
    .then(r => r.data)
}

export function getHealth() {
  return api.get('/api/health').then(r => r.data)
}

export function getServerConfig() {
  return api.get('/api/server-config').then(r => r.data)
}

export function updateServerConfig(config) {
  return api.put('/api/server-config', config).then(r => r.data)
}

export function restartServer() {
  return api.post('/api/restart').then(r => r.data)
}

// 配置备份：导出含明文 apiKey 与账号凭据，导入是覆盖式（服务端先自动快照）
// 导入要重建账号池与渠道 worker，耗时可能到十几秒，单独放宽超时
export function exportConfig() {
  return api.get('/api/config/export', { timeout: 60000 }).then(r => r.data)
}

export function importConfig(payload) {
  return api.post('/api/config/import', payload, { timeout: 120000 }).then(r => r.data)
}

// 清空配置：抹掉模型来源、规则与账号凭据（服务端设置保留），需重建运行时
export function clearConfig() {
  return api.post('/api/config/clear', null, { timeout: 120000 }).then(r => r.data)
}

export function getFallback() {
  return api.get('/api/fallback').then(r => r.data)
}

export function updateFallback(model) {
  return api.put('/api/fallback', { model }).then(r => r.data)
}

// ==================== 模型测分 ====================

// 获取题库（首次调用会自动从内置题库复制一份到数据目录）
export function getQuestions() {
  return api.get('/api/benchmark/questions').then(r => r.data)
}

// 整体保存题库
export function saveQuestions(questions) {
  return api.put('/api/benchmark/questions', { questions }).then(r => r.data)
}

// 导入题库，mode 为 replace（整体替换）或 append（追加）
export function importQuestions(questions, mode = 'replace') {
  return api.post('/api/benchmark/questions/import', { questions, mode }).then(r => r.data)
}

// 恢复为内置题库
export function resetQuestions() {
  return api.post('/api/benchmark/questions/reset').then(r => r.data)
}

// 启动评测，返回 { runId, total }，执行在服务端后台进行
export function startBenchmark(options) {
  return api.post('/api/benchmark/run', options).then(r => r.data)
}

// 查询当前评测进度 { running, runId, total, completed }
export function getBenchmarkStatus() {
  return api.get('/api/benchmark/status').then(r => r.data)
}

// 历史评测列表（不含每题完整回答）
export function listBenchmarkRuns() {
  return api.get('/api/benchmark/runs').then(r => r.data)
}

// 单次评测详情（含每题回答，响应较大故放宽超时）
export function getBenchmarkRun(id) {
  return api.get(`/api/benchmark/runs/${encodeURIComponent(id)}`, { timeout: 30000 }).then(r => r.data)
}

export function deleteBenchmarkRun(id) {
  return api.delete(`/api/benchmark/runs/${encodeURIComponent(id)}`).then(r => r.data)
}

export function clearBenchmarkRuns() {
  return api.delete('/api/benchmark/runs').then(r => r.data)
}

// ==================== WorkBuddy 账号池 ====================

// 发起 OAuth 设备授权，返回 { ok, state, url, realm }
// realm：'cn'（国内版，默认）/ 'global'（国际版）—— 决定用哪套域名与 OAuth 入口
export function wbOauthStart(realm) {
  return api.post('/api/workbuddy/oauth/start', { realm: realm || 'cn' }, { timeout: 30000 }).then(r => r.data)
}

// 轮询 OAuth 结果；data.done 为 true 表示登录完成并已热加载进池
export function wbOauthPoll(state) {
  return api.get('/api/workbuddy/oauth/poll', { params: { state }, timeout: 30000 }).then(r => r.data)
}

// 账号列表（含状态与汇总统计）
export function wbAccounts() {
  return api.get('/api/workbuddy/accounts').then(r => r.data)
}

// 移除账号（删凭证 + 出池）
export function wbRemoveAccount(uid) {
  return api.delete(`/api/workbuddy/accounts/${encodeURIComponent(uid)}`).then(r => r.data)
}

// 单号签到
export function wbCheckin(uid) {
  return api.post(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/checkin`, {}, { timeout: 60000 }).then(r => r.data)
}

// 单号余额刷新
export function wbRefreshBalance(uid) {
  return api.post(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/balance`, {}, { timeout: 60000 }).then(r => r.data)
}

// 单号 token 保活
export function wbKeepalive(uid) {
  return api.post(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/keepalive`, {}, { timeout: 60000 }).then(r => r.data)
}

// 解冻 / 复活账号
export function wbRevive(uid) {
  return api.post(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/revive`, {}).then(r => r.data)
}

// 人工禁用账号（保留凭证与状态，仅退出轮转）
export function wbDisable(uid, reason) {
  return api.post(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/disable`, { reason }).then(r => r.data)
}

// 人工恢复启用（只清禁用，不动冷却/熔断）
export function wbEnable(uid) {
  return api.post(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/enable`, {}).then(r => r.data)
}

// 全量余额刷新
export function wbRefreshAllBalances() {
  return api.post('/api/workbuddy/accounts/refresh-balances', {}, { timeout: 120000 }).then(r => r.data)
}

// 上游模型列表；refresh 为 true 时强制刷新缓存
// region：'cn'（国内版）/ 'global'（国际版）。两地模型清单完全不同
//（国内是 deepseek/glm/hy 等，国际是 default-model/fast-model/o4-mini 等），
// 必须按区域拉取，否则会拿到另一区域的清单并写错槽位
export function wbModels(refresh = false, region = 'cn') {
  const params = { region: region === 'global' ? 'global' : 'cn' }
  if (refresh) params.refresh = 1
  return api.get('/api/workbuddy/models', { params, timeout: 60000 }).then(r => r.data)
}

// 池统计与账号状态
export function wbStatus() {
  return api.get('/api/workbuddy/status').then(r => r.data)
}

// 单账号成长任务列表（含进度与奖励）
export function wbTaskList(uid) {
  return api.get(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/tasks`, { timeout: 60000 }).then(r => r.data)
}

// 一键完成成长任务；taskCode 为空表示跑全部可自动化任务
export function wbTaskRun(uid, taskCode = '') {
  return api
    .post(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/tasks/run`, { taskCode }, { timeout: 600000 })
    .then(r => r.data)
}

// 任务执行进度快照
export function wbTaskProgress() {
  return api.get('/api/workbuddy/tasks/progress').then(r => r.data)
}

// 全账号任务扫描
export function wbTaskScan() {
  return api.get('/api/workbuddy/tasks/scan', { timeout: 120000 }).then(r => r.data)
}

// 全账号任务扫描（POST 变体，返回含 pending_count 汇总）
export function wbTaskScanAll() {
  return api.post('/api/workbuddy/tasks/scan_all', {}, { timeout: 120000 }).then(r => r.data)
}

// 接受任务：taskCodes 为空则接受该账号全部未接受任务
export function wbTaskAccept(uid, taskCodes = []) {
  return api.post('/api/workbuddy/tasks/accept', { uid, taskCodes }, { timeout: 120000 }).then(r => r.data)
}

// 全账号接受全部未接受任务（uids 为空则全部非禁用账号）
export function wbTaskAcceptAll(uids = []) {
  return api.post('/api/workbuddy/tasks/accept_all', { uids }, { timeout: 300000 }).then(r => r.data)
}

// 单独领取某任务奖励
export function wbTaskClaim(uid, taskCode) {
  return api.post('/api/workbuddy/tasks/claim', { uid, taskCode }, { timeout: 60000 }).then(r => r.data)
}

// 启动多账号执行队列（payload: { uids?, taskCodes?, concurrency? }）
export function wbTaskRunQueue(payload = {}) {
  return api.post('/api/workbuddy/tasks/run_queue', payload, { timeout: 600000 }).then(r => r.data)
}

// 队列状态快照（前端轮询）
export function wbTaskQueue() {
  return api.get('/api/workbuddy/tasks/queue').then(r => r.data)
}

// 单账号积分构成明细（批次：名称 / 剩余 / 总额 / 到期时间）
export function wbCreditPackages(uid) {
  return api.get(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/credits`, { timeout: 60000 }).then(r => r.data)
}

// 用量 / 积分消耗统计（hours 默认 72，上限 1440，0 = 全历史；today/yesterday 为本地自然日窗口）
export function wbUsage(hours = 72) {
  return api.get('/api/workbuddy/usage', { params: { hours } }).then(r => r.data)
}

// 立即落盘用量数据
export function wbUsageSave() {
  return api.post('/api/workbuddy/usage/save', {}).then(r => r.data)
}

// 积分变动流水（新的在前；limit 默认 50 上限 1000；uid 精确过滤；offset 翻页）
export function wbCreditHistory({ limit = 50, uid = '', offset = 0 } = {}) {
  return api.get('/api/workbuddy/credit-history', { params: { limit, uid, offset } }).then(r => r.data)
}

// 账号池统一维护的启用模型清单（按区域）
export function wbEnabledModels(region) {
  const params = { region: region === 'global' ? 'global' : 'cn' }
  return api.get('/api/workbuddy/models/enabled', { params }).then(r => r.data)
}

// 保存启用模型清单（按区域写入，并刷新渠道源里 WorkBuddy 的模型目录）
export function wbSaveEnabledModels(models, region) {
  const body = { models, region: region === 'global' ? 'global' : 'cn' }
  return api.post('/api/workbuddy/models/enabled', body, { timeout: 60000 }).then(r => r.data)
}

// WorkBuddy 运行日志（channel: chat / task / system）
export function wbLogs(options = {}) {
  const { channel = '', level = '', keyword = '', limit = 200 } = options
  return api.get('/api/workbuddy/logs', { params: { channel, level, keyword, limit } }).then(r => r.data)
}

// WorkBuddy 运行时配置（提示词模式 / 指纹脱敏开关 / 全局路由开关 / 池参数）
export function wbConfig() {
  return api.get('/api/workbuddy/config').then(r => r.data)
}

// 修改运行时配置（热生效并持久化到 server-config.json）
export function wbUpdateConfig(patch) {
  return api.put('/api/workbuddy/config', patch).then(r => r.data)
}

// 客户端版本号对照（refresh=true 强制刷新，绕过 6 小时缓存）
export function wbVersions(refresh = false) {
  const params = refresh ? { refresh: 1 } : {}
  return api.get('/api/workbuddy/versions', { params, timeout: 60000 }).then(r => r.data)
}

// 应用最新版本号（fields 可选：只应用指定字段）
export function wbApplyVersions(fields) {
  const body = Array.isArray(fields) && fields.length ? { fields } : {}
  return api.post('/api/workbuddy/versions/apply', body, { timeout: 60000 }).then(r => r.data)
}

// 定时任务状态（开关 / 时点 / 最近执行）
export function wbScheduler() {
  return api.get('/api/workbuddy/scheduler').then(r => r.data)
}

// 手动触发单类定时任务（checkin / travel / activity / keepalive / blackcat /
// growth / balance / taskSweep）
export function wbSchedulerRun(task) {
  return api.post('/api/workbuddy/scheduler/run', { task }, { timeout: 600000 }).then(r => r.data)
}

// 修改排程（时点 / 开关 / 余额刷新间隔 / 补领清扫开关与间隔）
export function wbSchedulerUpdate(patch) {
  return api.put('/api/workbuddy/scheduler', patch).then(r => r.data)
}

// 官方补偿活动状态（只读，不领取）。补偿带领取截止日，先查后领才看得见「可领未领」
export function wbCompensation() {
  return api.get('/api/workbuddy/compensation', { timeout: 60000 }).then(r => r.data)
}

// 逐号领取补偿（先查状态 → 待领才领）；返回 summary{claimed,skipped,errored,credit}
export function wbCompensationClaimAll() {
  return api.post('/api/workbuddy/compensation/claim_all', {}, { timeout: 600000 }).then(r => r.data)
}

// 单号领取补偿
export function wbCompensationClaim(uid) {
  return api.post(`/api/workbuddy/accounts/${encodeURIComponent(uid)}/compensation`, {}, { timeout: 120000 }).then(r => r.data)
}

// ==================== 十个账号渠道 ====================

// 渠道运行时状态（ready / failed / unavailable）+ 目录里的模型数
export function channelsStatus() {
  return api.get('/api/channels/status').then(r => r.data)
}

// 重新采集渠道目录并同步进 channels 源（登录成功后调用；平时由服务端排程自动做）
export function channelsRefresh() {
  return api.post('/api/channels/refresh', {}, { timeout: 120000 }).then(r => r.data)
}

// 渠道模型可用性巡检：逐个真实调用已开启的模型，调不通的从模型目录里隐藏（启动时也会自动跑）
export function channelsSweepModels() {
  return api.post('/api/channels/models/sweep', {}, { timeout: 600000 }).then(r => r.data)
}

// 渠道运行参数（首帧上限 / 心跳 / 冷却 / 并发 / 选号）。面板「渠道设置」内页读写它，
// 默认值等于旧版行为，所以读不到也不影响账号页。
export function getChannelSettings() {
  return api.get('/api/channels/settings').then(r => r.data)
}

export function updateChannelSettings(patch) {
  return api.put('/api/channels/settings', patch).then(r => r.data)
}

// 渠道管理 RPC：方法名与 payload 由渠道包自己的方法表定义（后端原样透传），
// 这里只负责剥掉两层 { ok, result: { ok, value } }，并把失败变成可 catch 的 Error
export async function channelsRpc(method, payload = {}, timeout = 120000) {
  let data
  try {
    ({ data } = await api.post('/api/channels/rpc', { method, payload }, { timeout }))
  } catch (err) {
    // 服务端把渠道包的错误翻成 4xx/5xx + { ok:false, error }，优先用它给出的文案
    throw new Error(err.response?.data?.error || err.message)
  }
  if (!data?.ok) throw new Error(data?.error || '渠道接口调用失败')
  const result = data.result
  // 渠道包的响应是 { ok:true, value } / { ok:false, error:{message} }，两层都要判
  if (result?.ok !== true) throw new Error(result?.error?.message || '渠道接口返回失败')
  return result.value
}

// 渠道连通性测试：拿账号池里第一个可用模型发一次真实短对话
// payload: { provider?, model? } —— 都不给时服务端依次试前几个候选模型
// signal：调用方中止（界面「停止」）时同时中止服务端的在途上游调用
export async function channelsTest(payload = {}, signal) {
  try {
    const { data } = await api.post('/api/channels/test', payload, { timeout: 180000, signal })
    return data
  } catch (err) {
    // 主动中止不是测试结果：交给调用方按 abort 处理
    if (signal?.aborted) throw err
    // 「账号池里还没有可用模型」这类失败服务端回 400 + { ok:false, error }，
    // 它是一次测试结果而不是网络异常，交给调用方按结果渲染
    if (err.response && err.response.data) return err.response.data
    throw err
  }
}

// 渠道实时目录（含积分价/协议/档位/限免/订阅等元数据）：
// GET /api/channels/models 返回 { ok, models: [...] }，前端按 id 合并进 Provider 的模型行
export function channelModels() {
  return api.get('/api/channels/models').then(r => r.data)
}

// 只改渠道源里单个模型的推理档位，不整份回写 Provider（避免冲掉 apiKey 等脱敏字段）
export function setChannelModelEffort(model, effort) {
  return api.put('/api/channels/model-effort', { model, effort }).then(r => r.data)
}

// 只改渠道源里单个模型的上下文档位。档位只能取目录声明的值（服务端会校验），
// 传 null 表示清空、回落目录默认值
export function setChannelModelContext(model, maxContext) {
  return api.put('/api/channels/model-context', { model, maxContext }).then(r => r.data)
}

// ==================== 模型失活 ====================

// 失活台账（含原因与连续失败次数）；界面据此在模型上打「失活」标
export function getModelHealth() {
  return api.get('/api/model-health').then(r => r.data)
}

// 各渠道模型探测到的思考档位：{ efforts: { '渠道/模型': [档位] }, fallback: [...] }。
// 档位是模型能力而不是配置 —— 面板只读它决定下拉里给哪些选项
export function getModelEfforts() {
  return api.get('/api/model-efforts').then(r => r.data)
}

// 手动跑一轮余额/账号审计（刚充完值 / 刚启用账号时不用等下一轮定时器）
export function auditModelHealth() {
  return api.post('/api/model-health/audit', {}, { timeout: 120000 }).then(r => r.data)
}

export function reviveModel(ref) {
  return api.post('/api/model-health/revive', { ref }).then(r => r.data)
}

// ==================== 渠道账号停用原因 ====================

// 账号被上游禁用的原话（渠道包的 account.update 只有 enabled，原因存在
// AiRoute 自己的台账里）；界面据此在账号行上打标签
export function getAccountHealth() {
  return api.get('/api/account-health').then(r => r.data)
}

// ==================== 更新检查 ====================

// 查询最新版本；force 为 true 时跳过服务端 30 分钟缓存（手动检查用）
export function checkUpdate(force = false) {
  return api.get('/api/update/check', { params: force ? { force: 1 } : {} }).then(r => r.data)
}

// 启动应用内下载（tag + 保存路径），返回初始下载状态
// savePath 为空表示一键升级：下载到服务端托管目录并校验 SHA-256
export function startUpdateDownload(tag, savePath = '') {
  return api.post('/api/update/download', savePath ? { tag, savePath } : { tag }).then(r => r.data)
}

// 下载进度快照（前端轮询）
export function getUpdateProgress() {
  return api.get('/api/update/download/progress').then(r => r.data)
}
