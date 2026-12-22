// 渠道模型目录（Trae / Qoder / 豆包 / WorkBuddy 两区）的读取、开关、测试与健康标记。
//
// 从「渠道账号」页的「模型」Tab 整体搬过来：账号页只管账号，模型统一在「模型来源」页
// 管理。这里做成 composable 而不是塞进某个页面，是因为模型目录本身与页面布局无关 ——
// 页面只负责把它画出来，逻辑只有一份，不会再出现「两个页面各存一份开关状态」。

import { ref, computed } from 'vue'
import { showToast } from './useToast.js'
import {
  channelsStatus,
  channelsRpc,
  channelsSweepModels,
  channelsTest,
  getModelHealth,
  reviveModel,
  getAutoStrategy,
  updateAutoStrategy,
  wbModels as wbUpstreamModels,
  wbEnabledModels,
  wbSaveEnabledModels
} from '../api.js'

// 渠道包自带的四家（server/channels/plugins/*）。WorkBuddy 两区不走渠道包，单独一组。
export const CHANNEL_PROVIDERS = [
  { id: 'trae', name: 'Trae', region: '' },
  { id: 'qoder', name: 'Qoder 国际版', region: '' },
  { id: 'qodercn', name: 'Qoder 国内版', region: '' },
  { id: 'doubao', name: '豆包工作', region: '' }
]

export const WB_MODEL_PROVIDERS = [
  { id: 'workbuddy', name: 'WorkBuddy 国内版', region: 'cn' },
  { id: 'workbuddy-global', name: 'WorkBuddy 国际版', region: 'global' }
]

// 目录分组顺序：WorkBuddy 两区在前（与账号卡片顺序一致），其余按渠道包
export const MODEL_GROUP_PROVIDERS = [...WB_MODEL_PROVIDERS, ...CHANNEL_PROVIDERS]

const WB_REGION_OF = Object.fromEntries(WB_MODEL_PROVIDERS.map(item => [item.id, item.region]))

// ── 测试结论的落盘（本机 localStorage）──
// 键沿用旧值：搬页面前测出来的绿点不该因为换了个页面就消失
const TEST_RESULTS_KEY = 'airoute.channels-model-tests'
// 上游错误文案可能很长（带整段响应体），存下来只为悬停时看原因，没必要全文
const TEST_ERROR_MAX = 200

// 读取时逐项校验：这份数据在 localStorage 里能被手工改坏，也能是旧格式。
// 一条坏记录就整份丢弃太粗暴，这里只跳过坏的那几条。
function readTestResults() {
  try {
    const raw = JSON.parse(localStorage.getItem(TEST_RESULTS_KEY) || '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out = {}
    for (const [key, value] of Object.entries(raw)) {
      if (!value || typeof value !== 'object' || typeof value.ok !== 'boolean') continue
      out[key] = {
        ok: value.ok,
        latency: Number.isFinite(value.latency) ? value.latency : null,
        error: typeof value.error === 'string' ? value.error : '',
        at: Number.isFinite(value.at) ? value.at : 0
      }
    }
    return out
  } catch {
    return {}
  }
}

// ── 测试节奏（风控约束，见 runModelTests 的注释）──
const TEST_GAP_MS = 400
const TEST_JITTER_MS = 300
const TEST_BACKOFF_MS = 8000
const TEST_MAX_THROTTLE_STREAK = 3
const TEST_THROTTLE_RE = /(429|rate.?limit|too.?many|限流|请求过[于快]|频繁|风控|流控|no healthy account|账号池中|冷却)/i

export function useChannelModels() {
  // ── 状态 ──
  const runtimeState = ref('ready')
  const runtimeError = ref('')
  const modelCount = ref(0)
  // provider id → { models:{total,disabled}, accounts:{total,enabled}, closed }
  const statuses = ref({})
  const modelsByProvider = ref({}) // provider → RpcModelListEntry[]
  // WorkBuddy 的模型行与「上游全量」分开存：行用于渲染（和渠道包同结构），
  // 上游全量用于保存启用清单时补齐 displayName / maxContext 等字段
  const wbModelRows = ref({})
  const wbUpstreamByRegion = ref({})
  const modelsLoading = ref(false)
  const modelSweepBusy = ref(false)
  const modelSweepSummary = ref('')
  const busyKey = ref('') // 行内/卡内按钮的互斥键，形如 `${id}:${action}`

  // 模型测试：testRun 非空即「正在跑」，null 表示空闲
  //   { scope: 'all' | providerId, done, total }
  const testRun = ref(null)
  const testAbort = ref(false) // 「中止」标记：循环里只决定「还要不要开始下一个」
  // 在途请求的中止句柄：「中止」除了不再开始下一个，还要真的断开当前这一次 ——
  // 否则卡在上游的那一次要拖到 180s 超时才结束
  const testController = ref(null)
  // 键是 `provider/modelId` → { ok, latency, error, at }
  // 落本机 localStorage：跑通过一次就一直绿（直到下一次失败），刷新/重启都还在。
  const modelTestResults = ref(readTestResults())

  // 失活台账：键是模型 id（gemini/gemini-2.5-pro）→ { ref, offline, reason, detail }
  const modelHealthMap = ref({})

  // 全量目录动辄几百条（cline 一家 493 条），靠肉眼在里头找模型不现实。
  // 只做不区分大小写的纯子串匹配（id / 显示名 / 渠道 id 都算）。
  const modelFilter = ref('')
  const modelFilterActive = computed(() => modelFilter.value.trim() !== '')

  // Auto 策略：全局一档，客户端只填 `auto` 时按哪一档口径挑模型
  const strategies = ref([])
  const strategy = ref('balanced')
  const strategySaving = ref(false)
  const strategyTabs = computed(() =>
    strategies.value.map(item => ({ value: item.id, label: item.label, title: item.note })))

  // ── 健康（失活）──

  // 读失败就当没有失活：这只是展示层，不能因为它挡住目录的渲染
  async function loadModelHealth() {
    try {
      const data = await getModelHealth()
      const map = {}
      for (const item of data.models || []) {
        if (item.modelId) map[item.modelId] = item
      }
      modelHealthMap.value = map
    } catch {
      /* 保留上一份：一次读取失败不该让「失活」标的显示跳变 */
    }
  }

  function healthOf(providerId, m) {
    return modelHealthMap.value[`${providerId}/${m.id}`] || null
  }

  function isOfflineModel(providerId, m) {
    return !!healthOf(providerId, m)?.offline
  }

  // 点「失活」标签恢复：只清台账标记，不动配置与开关
  async function reviveHealth(providerId, m) {
    const record = healthOf(providerId, m)
    if (!record?.ref) return
    try {
      await reviveModel(record.ref)
      await loadModelHealth()
      showToast(`已恢复 ${m.name || m.id}`)
    } catch (err) {
      showToast('恢复失败：' + err.message, 'error', 6000)
    }
  }

  // ── Auto 策略 ──

  async function loadStrategy() {
    try {
      const data = await getAutoStrategy()
      strategies.value = data.strategies || []
      strategy.value = data.strategy || 'balanced'
    } catch {
      /* 读不到就按默认档显示，不挡住模型清单的渲染 */
    }
  }

  async function pickStrategy(id) {
    if (id === strategy.value || strategySaving.value) return
    strategySaving.value = true
    const previous = strategy.value
    strategy.value = id // 先切：界面立刻反映选择，服务端失败再回滚
    try {
      const data = await updateAutoStrategy(id)
      strategy.value = data.strategy || id
      showToast('Auto 策略已切换')
    } catch (err) {
      strategy.value = previous
      showToast('切换策略失败：' + err.message, 'error', 6000)
    } finally {
      strategySaving.value = false
    }
  }

  // ── 读取 ──

  async function loadStatus() {
    const status = await channelsStatus()
    runtimeState.value = status.state || 'unavailable'
    runtimeError.value = status.error || ''
    modelCount.value = status.models || 0
    // provider.status 只读账号池的进程内副本，不联网，10 个渠道一次拿全
    const { statuses: list } = await channelsRpc('provider.status', {
      providers: CHANNEL_PROVIDERS.map(p => p.id)
    })
    statuses.value = list || {}
  }

  async function loadModels() {
    modelsLoading.value = true
    try {
      // 只为「目录里有模型」的渠道读明细：provider.status 的 models.total 是内存计数，
      // 未登录的渠道恒为 0，读它只会白等一次远端目录采集
      const targets = CHANNEL_PROVIDERS.filter(p => (statuses.value[p.id]?.models?.total || 0) > 0)
      const failed = []
      const entries = await Promise.all(targets.map(async p => {
        try {
          // model.list 的 value 就是模型数组本身（不是 { models }）
          const models = await channelsRpc('model.list', { provider: p.id })
          return [p.id, Array.isArray(models) ? models : []]
        } catch {
          failed.push(p.id)
          return [p.id, []]
        }
      }))
      modelsByProvider.value = Object.fromEntries(entries)
      if (failed.length) showToast(`部分渠道模型目录读取失败：${failed.join('、')}`, 'error', 6000)
      // WorkBuddy 不在渠道包目录里，要单独拉一次再并进来
      await loadWorkbuddyModels()
      modelsByProvider.value = { ...modelsByProvider.value, ...wbModelRows.value }
    } finally {
      modelsLoading.value = false
    }
  }

  // 拉 WorkBuddy 两个区域的模型：上游全量（有哪些可选）+ 启用清单（现在开着哪些），
  // 相减得到 disabled。没有账号的区域后端回 503 —— 那种「这个源还不存在」的情况
  // 不占一个空组，直接不显示。
  async function loadWorkbuddyModels() {
    const rows = {}
    const upstream = {}
    await Promise.all(WB_MODEL_PROVIDERS.map(async ({ id, region }) => {
      try {
        const enabledReply = await wbEnabledModels(region)
        const enabledIds = new Set((enabledReply.models || []).map(m => m.id))
        let all = []
        try {
          all = (await wbUpstreamModels(false, region)).models || []
        } catch {
          // 上游拉取失败（该区域没账号 / 网络）：只能列出已启用的那部分
        }
        // 两份清单合并：上游漏掉的（静态兜底表与上游有出入）也补进来，
        // 否则一个正在启用的模型会在列表里凭空消失
        const byId = new Map(all.map(model => [model.id, model]))
        for (const model of enabledReply.models || []) {
          if (!byId.has(model.id)) byId.set(model.id, model)
        }
        const list = [...byId.values()]
        if (!list.length) {
          // 启用清单被清空、上游又拉不到（该区域没账号）：界面上没有任何可列的模型。
          // 不弹 toast —— 每次进页面都会响一次，代价比收益大
          console.warn(`[models] ${region} 区域读不到 WorkBuddy 模型清单（无可用账号？）`)
          return
        }
        upstream[region] = list
        rows[id] = list.map(model => ({
          id: model.id,
          name: model.displayName || model.name || model.id,
          disabled: !enabledIds.has(model.id),
          dead: false,
          // 上游促销限免标记（/api/workbuddy/models 的模型条目直接携带）
          ...(model.limitedFree === true ? { limitedFree: true } : {}),
          // 档位与上下文档位：只用于 title 展示，切换入口在本页的模型配置里
          ...(Array.isArray(model.efforts) && model.efforts.length > 0
            ? { efforts: model.efforts, defaultEffort: model.defaultEffort || '' }
            : {}),
          ...(Array.isArray(model.contextOptions) && model.contextOptions.length > 0
            ? { contextOptions: model.contextOptions }
            : {})
        }))
      } catch {
        /* 该区域没有账号：不显示这个组 */
      }
    }))
    wbUpstreamByRegion.value = upstream
    wbModelRows.value = rows
  }

  // 可用性巡检：逐个真实调用已开启的模型，调不通的服务端会从模型目录里隐藏
  async function sweepChannelModels() {
    if (modelSweepBusy.value) return
    modelSweepBusy.value = true
    try {
      const result = await channelsSweepModels()
      modelSweepSummary.value = `已检查 ${result.checked} 个，可用 ${result.available} 个`
      await loadModels()
      await loadStatus()
      if (result.failed?.length) showToast(`可用性巡检完成：${result.checked} 个中 ${result.failed.length} 个调不通已隐藏`, 'info', 6000)
      else showToast(`可用性巡检完成：${result.checked} 个模型全部可用`)
    } catch (err) {
      showToast('可用性巡检失败：' + err.message, 'error', 6000)
    } finally {
      modelSweepBusy.value = false
    }
  }

  // 一次性把页面需要的都读回来（目录 + 策略 + 健康）
  async function loadAll() {
    try {
      await loadStatus()
    } catch (err) {
      showToast('读取渠道状态失败：' + err.message, 'error', 6000)
    }
    await loadStrategy()
    await loadModelHealth()
    await loadModels()
  }

  // ── 分组与计数 ──

  // 分组计数。抽成函数是因为过滤后要按**命中的那部分模型**重算一遍：
  // 筛出 3 条却显示「共 493 个，已开启 0」会让人以为筛错了。
  function groupCounts(providerId, models) {
    return {
      enabledCount: models.filter(m => !m.disabled && !m.dead && !m.unavailable && !isOfflineModel(providerId, m)).length,
      disabledCount: models.filter(m => m.disabled && !m.dead).length,
      deadCount: models.filter(m => m.dead).length,
      unavailableCount: models.filter(m => m.unavailable && !m.dead).length,
      offlineCount: models.filter(m => isOfflineModel(providerId, m)).length
    }
  }

  const modelGroups = computed(() => MODEL_GROUP_PROVIDERS
    .map(p => {
      const models = modelsByProvider.value[p.id] || []
      return { id: p.id, name: p.name, region: p.region, models, ...groupCounts(p.id, models) }
    })
    .filter(group => group.models.length > 0))

  // 「已开启模型」板块的数据源：跨渠道拍平，只留 !disabled && !dead && !失活。
  // 判据与 /v1/models 的过滤完全一致，否则这块会和客户端里能选到的列表对不上。
  const enabledModels = computed(() => modelGroups.value.flatMap(group =>
    group.models
      .filter(m => !m.disabled && !m.dead && !m.unavailable && !isOfflineModel(group.id, m))
      .map(m => ({ provider: group.id, providerName: group.name, model: m }))))

  function matchModelFilter(m, providerId = '') {
    const keyword = modelFilter.value.trim().toLowerCase()
    if (!keyword) return true
    return String(m.id || '').toLowerCase().includes(keyword)
      || String(m.name || '').toLowerCase().includes(keyword)
      || String(providerId || '').toLowerCase().includes(keyword)
  }

  // 过滤后的分组：计数按命中的模型重算，空组直接不显示
  const filteredModelGroups = computed(() => {
    if (!modelFilterActive.value) return modelGroups.value
    return modelGroups.value
      .map(group => {
        const models = group.models.filter(m => matchModelFilter(m, group.id))
        return { ...group, models, ...groupCounts(group.id, models) }
      })
      .filter(group => group.models.length > 0)
  })

  const filteredModelTotal = computed(() =>
    filteredModelGroups.value.reduce((sum, group) => sum + group.models.length, 0))

  const modelTotal = computed(() =>
    modelGroups.value.reduce((sum, group) => sum + group.models.length, 0))

  // 动作（测试 / 全部打开 / 全部关闭）作用于哪些模型：
  // 过滤生效时只碰命中的那些 —— 筛出 3 条再点「全部关闭」，用户要的是关掉这 3 条。
  function actionModelsOf(providerId) {
    const group = filteredModelGroups.value.find(item => item.id === providerId)
    return group ? group.models : []
  }

  function clearModelFilter() {
    modelFilter.value = ''
  }

  // ── 测试结论 ──

  function saveTestResults() {
    try {
      localStorage.setItem(TEST_RESULTS_KEY, JSON.stringify(modelTestResults.value))
    } catch {
      // 隐私模式/配额满：标记丢了下一次重测就是，不能让整个页面跟着报错
    }
  }

  function recordTestResult(key, result) {
    modelTestResults.value[key] = {
      ...result,
      error: (result.error || '').slice(0, TEST_ERROR_MAX),
      at: Date.now()
    }
    saveTestResults()
  }

  // 绿点要长期挂着，就得让人看出来「这是多久以前的结论」
  function testedAtText(at) {
    if (!at) return ''
    const minutes = Math.round((Date.now() - at) / 60000)
    if (minutes < 1) return '刚刚'
    if (minutes < 60) return `${minutes} 分钟前`
    const hours = Math.round(minutes / 60)
    if (hours < 24) return `${hours} 小时前`
    return `${Math.round(hours / 24)} 天前`
  }

  // 毫秒 → 人话：一律给秒（两位小数）
  function formatMs(ms) {
    const n = Number(ms)
    if (!Number.isFinite(n)) return '-'
    return `${(n / 1000).toFixed(2)}s`
  }

  // 方块内的一行式耗时：速度 → 响应时间 → 总耗时。
  // 速度拿不到（WorkBuddy / 通用源是非流式聚合）时只写两个时间，不编假数字；
  // 两个时间几乎相同时（同样来自聚合链路）只写一个，避免重复。
  function testTimingInline(result) {
    if (!result) return ''
    const parts = []
    if (Number.isFinite(result.tps)) parts.push(`${result.tps} tok/s`)
    const ttfb = Number.isFinite(result.latency) ? result.latency : null
    const total = Number.isFinite(result.totalMs) ? result.totalMs : null
    if (ttfb !== null) parts.push(`响应 ${formatMs(ttfb)}`)
    if (total !== null && ttfb !== null && total - ttfb >= 10) parts.push(`总 ${formatMs(total)}`)
    else if (total !== null && ttfb === null) parts.push(`总 ${formatMs(total)}`)
    return parts.join(' · ')
  }

  // 测试结论的耗时文案：首字节与总耗时分开写，有 token 数时再给出生成速度
  function testTimingText(result) {
    if (!result) return ''
    const ttfb = Number.isFinite(result.latency) ? result.latency : null
    const total = Number.isFinite(result.totalMs) ? result.totalMs : null
    const parts = []
    if (ttfb !== null) parts.push(`响应 ${formatMs(ttfb)}`)
    if (total !== null && ttfb !== null && total - ttfb >= 10) parts.push(`总耗时 ${formatMs(total)}`)
    else if (total !== null && ttfb === null) parts.push(`总耗时 ${formatMs(total)}`)
    if (Number.isFinite(result.tps)) parts.push(`${result.tps} tok/s`)
    return parts.join('，')
  }

  function modelTitle(providerId, m) {
    const result = modelTestResults.value[providerId + '/' + m.id]
    // 延迟/错误只放在 title 里：模型方块就那么点宽，塞进去会把名字挤成省略号
    let tested = ''
    if (result) {
      const age = testedAtText(result.at)
      const timing = testTimingText(result)
      tested = result.ok
        ? `｜测试通过（${timing || '-'}${age ? `，${age}` : ''}）`
        : `｜测试失败（${result.error || '未知原因'}${timing ? `，${timing}` : ''}${age ? `，${age}` : ''}）`
    }
    // 失活优先说明：它此刻不参与路由，比「开关/上游失效」更影响用户判断
    const health = healthOf(providerId, m)
    if (health?.offline) return `已失活：${health.detail || health.reason || '原因未知'}（点「失活」标签恢复）${tested}`
    if (m.dead) return `已判定为上游下线（${m.id}），点击让它重新显示${tested}`
    const action = m.disabled ? '点击打开' : '点击关闭'
    // 渠道详情：积分价只是价签（逐请求实扣从账号余额差出来）、协议、推理档位
    let detail = ''
    if (Number.isFinite(m.creditRate)) {
      detail += `｜积分 ×${m.creditRate}`
      if (Number.isFinite(m.creditRateBase) && m.creditRateBase !== m.creditRate) detail += `（原 ×${m.creditRateBase}）`
    }
    if (m.protocol) detail += `｜协议 ${m.protocol}`
    const effort = (m.efforts?.length && m.defaultEffort) ? m.defaultEffort : ''
    if (effort) detail += `｜默认档位 ${effort}`
    if (Array.isArray(m.contextOptions) && m.contextOptions.length > 1) {
      detail += `｜上下文档位 ${m.contextOptions.join(' / ')}`
    }
    return `${action}｜配置引用：channels/${providerId}/${m.id}${detail}${tested}`
  }

  // ── 开关 ──

  // 统一的模型开关写入口：两个渠道体系的存储语义不同。
  //   · 渠道包：每个 provider 一份「禁用 id 集合」，有 model.setDisabledMany
  //     （一次调用一次落盘一次广播；逐模型调 setDisabled 会写 N 次文档、广播 N 次）
  //   · WorkBuddy：存的是一份「启用清单」，没有 disabled 字段，只能整份提交，
  //     所以「禁用这几个 id」得翻译成「新的启用清单」再保存
  async function setModelsDisabled(provider, modelIds, disabled) {
    if (!modelIds.length) return
    const region = WB_REGION_OF[provider]
    if (!region) {
      return channelsRpc('model.setDisabledMany', { provider, modelIds, disabled })
    }
    const enabled = new Set(
      (wbModelRows.value[provider] || []).filter(model => !model.disabled).map(model => model.id)
    )
    for (const id of modelIds) {
      if (disabled) enabled.delete(id)
      else enabled.add(id)
    }
    const upstream = wbUpstreamByRegion.value[region] || []
    const byId = new Map(upstream.map(model => [model.id, model]))
    // 保存时要带上游的 displayName / 上下文长度，所以「打开」必须能查到上游定义。
    // 上游清单没拉到（该区域没账号、网络失败）时 byId 是空的，照原样保存会把这些
    // 模型的元信息一起写丢 —— 宁可报错让人先把目录拉回来
    const missing = [...enabled].filter(id => !byId.has(id))
    if (missing.length) {
      throw new Error(`拿不到 ${missing.join('、')} 的上游定义（该区域的账号未登录或目录没拉到），刷新页面会自动重新读取`)
    }
    // 空清单是合法的：全部关闭就是这个结果
    const picked = upstream
      .filter(model => enabled.has(model.id))
      .map(model => ({
        id: model.id,
        displayName: model.displayName || model.name || model.id,
        maxContext: model.maxContext,
        maxOutput: model.maxOutput
      }))
    await wbSaveEnabledModels(picked, region)
  }

  async function toggleModel(providerId, m) {
    busyKey.value = providerId + ':model'
    try {
      if (m.dead) {
        // 失效模型的唯一自愈路径：清掉 dead 记录让它回到目录（上游真下线的话请求仍会 404）
        await channelsRpc('model.clearDead', { provider: providerId, modelId: m.id })
        showToast(`已重新显示 ${m.id}`)
      } else {
        await setModelsDisabled(providerId, [m.id], !m.disabled)
      }
      await loadModels()
      await loadStatus()
    } catch (err) {
      showToast('模型开关失败：' + err.message, 'error', 6000)
    } finally {
      busyKey.value = ''
    }
  }

  // 关掉「已开启模型」清单里的全部模型：清单本身就是范围，逐个关掉即可
  async function closeAllEnabled() {
    const targets = enabledModels.value
    const count = targets.length
    busyKey.value = 'enabled:models'
    try {
      for (const row of targets) {
        await setModelsDisabled(row.provider, [row.model.id], true)
      }
      showToast(`已关闭 ${count} 个模型`)
      await loadModels()
      await loadStatus()
    } catch (err) {
      showToast('批量关闭失败：' + err.message, 'error', 6000)
    } finally {
      busyKey.value = ''
    }
  }

  // 某个渠道自己的「全部打开 / 全部关闭」。过滤生效时只作用于命中的模型
  async function setAllModels(providerId, disabled) {
    const models = actionModelsOf(providerId)
    if (!models.length) {
      showToast('这个渠道里没有匹配当前过滤的模型', 'error', 5000)
      return
    }
    busyKey.value = providerId + ':models'
    try {
      const ids = models.map(m => m.id)
      await setModelsDisabled(providerId, ids, disabled)
      showToast(modelFilterActive.value
        ? `已${disabled ? '关闭' : '打开'}匹配的 ${ids.length} 个模型`
        : `已${disabled ? '关闭' : '打开'}该渠道全部模型`)
      await loadModels()
      await loadStatus()
    } catch (err) {
      showToast('批量开关失败：' + err.message, 'error', 6000)
    } finally {
      busyKey.value = ''
    }
  }

  // ── 模型测试（逐个真实调用，通过的标绿点）──
  //
  // 风控是这段代码的主要约束：每一条测试都是真实打到上游的请求，同一个账号短时间内
  // 连着几十次调用，轻则限流冷却、重则把渠道账号打进风控（要等几小时）。
  // 但风控是按上游/按账号池算的：A 家被打爆不影响 B 家。所以节奏按渠道分组，而非全局一刀切：
  //   · 组间并发：各渠道同时测，互不等待（一家在退避 8s，别家照常推进）；
  //   · 组内串行：同一渠道并发恒为 1，绝不同时打两个请求；
  //   · 组内每个之间留 400ms 基础间隔 + 0~300ms 随机抖动 —— 固定节奏本身就是特征；
  //   · 组内命中限流/风控文案后退避 8s 再继续；「池中无号 / 账号冷却」按同一类处理；
  //   · 组内连续 3 次命中就停下这个渠道，别的渠道继续跑：宁可漏测，也不为了跑完把账号打爆。

  // 只测「已启动」的模型：关闭的本来就没在跑；标「已失效」的是上游下线判定，
  // 打过去必然失败，一排红点只会把真正的坏消息淹掉。
  function testTargetsOf(providerIds) {
    const targets = []
    for (const group of filteredModelGroups.value) {
      if (providerIds && !providerIds.includes(group.id)) continue
      for (const m of group.models) {
        if (m.disabled || m.dead) continue
        targets.push({ provider: group.id, key: group.id + '/' + m.id })
      }
    }
    return targets
  }

  // 「已开启模型」那块的测试范围：清单本身就是范围
  function testTargetsOfEnabled() {
    return enabledModels.value.map(row =>
      ({ provider: row.provider, key: row.provider + '/' + row.model.id }))
  }

  // 可被「中止」打断的等待：切成 100ms 一跳，否则点中止后还要干等满退避时间
  function testSleep(ms) {
    return new Promise(resolve => {
      const startedAt = Date.now()
      const tick = () => {
        if (testAbort.value || Date.now() - startedAt >= ms) resolve()
        else setTimeout(tick, 100)
      }
      setTimeout(tick, 100)
    })
  }

  // 「中止」：既让循环不再开始下一个，也断开当前在途请求
  function stopModelTests() {
    testAbort.value = true
    testController.value?.abort()
  }

  // 某一份范围是不是正在跑。测试中的按钮就地变成「停止」，所以要知道点的是自己还是别人
  function isTestRunning(scope) {
    return !!testRun.value && testRun.value.scope === scope
  }

  // 测试中的按钮自己就是停止键：不用再去工具栏另一端找「中止」
  function toggleModelTests(scope) {
    if (isTestRunning(scope)) stopModelTests()
    else runModelTests(scope)
  }

  // scope：'all' = 所有渠道；'enabled' = 「已开启模型」那张清单；否则是单个 provider id
  async function runModelTests(scope) {
    if (testRun.value) return
    const targets = scope === 'enabled'
      ? testTargetsOfEnabled()
      : testTargetsOf(scope === 'all' ? null : [scope])
    if (!targets.length) {
      showToast(scope === 'enabled'
        ? '没有可测的模型：当前没有任何已开启的模型'
        : modelFilterActive.value
          ? '没有可测的模型：匹配的模型里没有已启动的（关掉的与已失效的都不测）'
          : '没有可测的模型：这个范围里已启动的模型是空的', 'error', 5000)
      return
    }

    testAbort.value = false
    testRun.value = { scope, done: 0, total: targets.length }
    // 本轮的在途请求句柄：每轮一个，上一轮的 abort 不该影响这一轮
    const controller = new AbortController()
    testController.value = controller
    // 本次真正测到的 key。历史绿点不算进这一轮的汇总
    const tested = []
    // 被限流打断的渠道（每家各自判定，互不牵连）
    const throttled = []
    let userAborted = false

    // 按渠道分组后并发跑：每组内部是严格的串行循环，退避/间隔/连续命中断路都在组内算
    const byProvider = new Map()
    for (const target of targets) {
      if (!byProvider.has(target.provider)) byProvider.set(target.provider, [])
      byProvider.get(target.provider).push(target)
    }

    try {
      await Promise.all([...byProvider].map(async ([provider, list]) => {
        let throttleStreak = 0
        for (const target of list) {
          if (testAbort.value) { userAborted = true; return }
          let res
          try {
            res = await channelsTest({ model: target.key }, controller.signal)
          } catch (err) {
            // 用户点了中止：这次不算模型的失败，也不写测试标记
            if (controller.signal.aborted) { userAborted = true; return }
            res = { ok: false, error: err.message }
          }
          // 只覆盖这个模型自己的旧结论，不动别的渠道/别的模型的绿点。
          // 耗时字段一并存下：绿点要长期挂着，用户事后点开要看的不只是「通没通」
          recordTestResult(target.key, {
            ok: res.ok === true,
            latency: res.latency,
            ttfbMs: res.ttfbMs,
            totalMs: res.totalMs,
            genMs: res.genMs,
            tps: res.tps,
            error: res.ok === true ? '' : (res.error || '未知原因')
          })
          tested.push(target.key)
          testRun.value = { ...testRun.value, done: testRun.value.done + 1 }

          if (res.ok !== true && TEST_THROTTLE_RE.test(res.error || '')) {
            throttleStreak += 1
            if (throttleStreak >= TEST_MAX_THROTTLE_STREAK) { throttled.push(provider); return }
            await testSleep(TEST_BACKOFF_MS)
            continue
          }
          throttleStreak = 0
          await testSleep(TEST_GAP_MS + Math.random() * TEST_JITTER_MS)
        }
      }))
    } finally {
      testRun.value = null
      testAbort.value = false
      testController.value = null
    }

    // 测试通过会让服务端清掉「连续失败」的失活标记与「不可用」标记，
    // 这里把模型目录一起重读，否则界面上还挂着旧的「不可用」标签
    await loadModelHealth()
    await loadModels()

    const passed = tested.filter(key => modelTestResults.value[key]?.ok).length
    const failed = tested.length - passed
    if (userAborted) {
      showToast(`已中止：测了 ${tested.length}/${targets.length}，通过 ${passed}，失败 ${failed}`, 'error', 8000)
    } else if (throttled.length) {
      showToast(
        `${throttled.join('、')} 连续 ${TEST_MAX_THROTTLE_STREAK} 次被限流，已停下这些渠道`
        + `（已测 ${tested.length}/${targets.length}，通过 ${passed}）；等一会儿再测，别继续硬打`,
        'error', 12000
      )
    } else if (failed === 0) {
      showToast(`全部通过：${passed} 个模型`, 'success', 6000)
    } else {
      // 部分通过不是全错：标黄（warn），别用红色吓人一跳
      showToast(`测完 ${tested.length} 个：通过 ${passed}，失败 ${failed}（红点上看原因）`, 'warn', 10000)
    }
  }

  return {
    // 常量
    CHANNEL_PROVIDERS,
    WB_MODEL_PROVIDERS,
    MODEL_GROUP_PROVIDERS,
    // 状态
    runtimeState,
    runtimeError,
    modelCount,
    statuses,
    modelsByProvider,
    modelsLoading,
    modelSweepBusy,
    modelSweepSummary,
    busyKey,
    testRun,
    modelTestResults,
    modelHealthMap,
    modelFilter,
    modelFilterActive,
    strategies,
    strategy,
    strategySaving,
    strategyTabs,
    // 计算
    modelGroups,
    enabledModels,
    filteredModelGroups,
    filteredModelTotal,
    modelTotal,
    // 动作
    loadAll,
    loadStatus,
    loadModels,
    loadStrategy,
    loadModelHealth,
    sweepChannelModels,
    pickStrategy,
    healthOf,
    isOfflineModel,
    reviveHealth,
    toggleModel,
    setAllModels,
    closeAllEnabled,
    runModelTests,
    toggleModelTests,
    stopModelTests,
    isTestRunning,
    clearModelFilter,
    // 展示
    modelTitle,
    testTimingInline,
    testedAtText
  }
}
