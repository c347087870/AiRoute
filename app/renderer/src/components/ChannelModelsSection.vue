<template>
  <!-- 渠道来源（Trae / Qoder / 豆包 / WorkBuddy 两区）的模型管理。
       三块内容是三个平级的问题，互不包含，所以做成三张同级的卡片：
       策略决定「怎么挑」，已开启模型是「现在能调到什么」，全量目录是「有哪些可选」。
       页面用标签页把它们分开看（section 传哪块就只画哪块），不传就三块全画。 -->
  <div class="cm-root">
    <!-- 整张卡按「有没有选项」决定在不在：留着空卡片会被当成页面坏了 -->
    <div v-if="show('strategy') && strategyTabs.length" class="card ch-strategy-card">
      <div class="ch-strategy-bar">
        <span class="ch-strategy-title">Auto 策略</span>
        <SegmentedTabs
          :model-value="strategy"
          :options="strategyTabs"
          label="Auto 策略切换"
          size="sm"
          :disabled="strategySaving"
          @update:model-value="pickStrategy"
        />
      </div>
      <div class="ch-strategy-note">
        激活了具体模型时，Auto 会先试它，挂了再按策略挑；想完全交给策略，把激活模型切回 Auto
      </div>
    </div>
    <div v-else-if="show('strategy')" class="ch-strategy-empty">
      策略选项读取失败：当前运行的服务可能是旧版本，重启 AiRoute 后再试
    </div>

    <div v-if="show('enabled') && modelGroups.length" class="card ch-enabled-card">
      <!-- 已开启模型：跨渠道拍平的可调用清单。下面的分组是**全量目录**
           （cline 一家就 493 条，绝大多数是灰的），而用户真正要回答的问题只有一个：
           我的客户端现在能选到哪些模型 -->
      <div class="ch-enabled-block">
        <div class="ch-model-group-head">
          <span class="ch-name">已开启模型</span>
          <span class="text-muted ch-group-counts">共 <span class="ch-ok">{{ enabledModels.length }}</span> 个</span>
          <!-- 这块自己的测试入口：只打这里列出的模型，也就是客户端现在真能调到的那些 -->
          <span class="ch-group-actions">
            <!-- 测试中这个按钮变成「停止」：同一个位置点两次就是开始 / 取消 -->
            <AppButton
              variant="secondary"
              :disabled="(!!testRun && !isTestRunning('enabled')) || !!busyKey || !enabledModels.length"
              :title="isTestRunning('enabled') ? `停止当前测试（已测 ${testRun.done}/${testRun.total}），在途的那次会立刻断开，不计失败` : `逐个真实调用这里列出的 ${enabledModels.length} 个已开启模型（渠道之间并发，同一渠道内串行 + 间隔，避免触发上游风控）；关闭的与已失效 / 已失活的本来就不在这张清单里`"
              @click="toggleModelTests('enabled')"
            >
              {{ isTestRunning('enabled') ? `停止 ${testRun.done}/${testRun.total}` : '测试' }}
            </AppButton>
            <AppButton variant="secondary" :disabled="!!busyKey || !enabledModels.length" @click="closeAllEnabled">全部关闭</AppButton>
          </span>
        </div>
        <div v-if="enabledModels.length" class="ch-models">
          <button
            v-for="row in enabledModels"
            :key="row.provider + '/' + row.model.id"
            class="ch-model"
            :title="modelTitle(row.provider, row.model)"
            @click="toggleModel(row.provider, row.model)"
          >
            <span class="ch-model-src">{{ row.providerName || row.provider }}</span>
            <span class="ch-model-name">{{ row.model.name || row.model.id }}</span>
            <span
              v-if="modelTestResults[row.provider + '/' + row.model.id]"
              class="ch-dot"
              :class="modelTestResults[row.provider + '/' + row.model.id].ok ? 'ok' : 'bad'"
            ></span>
            <!-- 测试耗时直接写在方块里：速度在前（最想看的），响应时间与总耗时随后 -->
            <span
              v-if="modelTestResults[row.provider + '/' + row.model.id]?.ok"
              class="ch-speed"
            >{{ testTimingInline(modelTestResults[row.provider + '/' + row.model.id]) }}</span>
            <span v-if="row.model.isFree" class="ch-tag free">免费</span>
            <span v-if="row.model.needSubscription" class="ch-tag" title="该模型需要付费订阅身份，免费账号调用会被上游冷却">订阅</span>
            <span v-if="row.model.limitedFree" class="ch-tag free" title="上游限时免费活动中">限免</span>
            <span v-if="Number.isFinite(row.model.creditRate)" class="ch-tag" title="积分价签（仅为相对价格，实际消耗从账号余额差出）">×{{ row.model.creditRate }}</span>
            <span v-if="row.model.protocol" class="ch-tag" title="上游 API 协议通道">{{ row.model.protocol }}</span>
          </button>
        </div>
        <div v-else class="text-muted ch-enabled-empty">
          当前没有任何模型处于开启状态 —— 用「渠道目录」里各渠道的「全部打开」把模型加回来。
        </div>
      </div>
    </div>
    <!-- 单独看「已开启模型」这一页时，目录没读到也要有话说：空标签页会被当成页面坏了 -->
    <div v-else-if="show('enabled') && modelsLoading" class="card empty">
      正在读取渠道模型目录…
    </div>
    <div v-else-if="show('enabled')" class="card empty">
      没有读到任何渠道模型目录 —— 先在「渠道账号」页登录账号，再到「渠道目录」里打开模型。
    </div>

    <div v-if="show('catalog')" class="card ch-models-card">
      <div class="ch-toolbar">
        <AppButton variant="secondary" :disabled="modelSweepBusy" title="逐个真实调用已开启的渠道模型，调不通的从模型目录里隐藏；服务启动时也会自动跑一次" @click="sweepChannelModels">
          {{ modelSweepBusy ? '巡检中…' : '刷新可用模型' }}
        </AppButton>
        <span v-if="modelSweepSummary" class="text-muted">{{ modelSweepSummary }}</span>
        <span class="text-muted cm-count">
          渠道目录 <b>{{ modelTotal }}</b> 个<template v-if="modelFilterActive">，匹配 <b>{{ filteredModelTotal }}</b> 个</template>
        </span>
      </div>

      <!-- 按钮移除后没有别的读取中指示，这里补一句：否则空目录时会先闪一段「没读到」再出现列表 -->
      <div v-if="modelsLoading && !modelGroups.length" class="empty">
        正在读取渠道模型目录…
      </div>
      <div v-else-if="!modelGroups.length" class="empty">
        没有读到任何渠道模型目录 —— 刷新页面会自动重新读取；长期为空说明渠道账号还没登录，或渠道运行时没起来。
      </div>

      <div v-for="group in filteredModelGroups" :key="group.id" class="ch-model-group">
        <div class="ch-model-group-head">
          <span class="ch-name">{{ group.name }}</span>
          <span class="text-muted ch-group-counts">
            {{ group.models.length }} 个，已开启 <span class="ch-ok">{{ group.enabledCount }}</span>，已关闭 {{ group.disabledCount }}<template
              v-if="group.deadCount"
            >，已失效 {{ group.deadCount }}</template><template
              v-if="group.unavailableCount"
            >，不可用 <span class="ch-bad">{{ group.unavailableCount }}</span></template><template
              v-if="group.offlineCount"
            >，已失活 <span class="ch-bad">{{ group.offlineCount }}</span></template>
          </span>
          <router-link
            v-if="group.id === 'doubao' && group.unavailableCount"
            to="/channels"
            class="cm-verify-link"
            title="豆包模型不可用常因上游要求人工验证；去渠道账号打开同一会话的验证窗口"
          >去渠道账号验证 →</router-link>
          <span class="ch-group-actions">
            <AppButton
              variant="secondary"
              :disabled="(!!testRun && !isTestRunning(group.id)) || !!busyKey"
              :title="isTestRunning(group.id) ? `停止当前测试（已测 ${testRun.done}/${testRun.total}），在途的那次会立刻断开，不计失败` : modelFilterActive ? `只测本渠道里匹配当前过滤、且已启动的模型，通过的标绿点（串行 + 间隔，避免触发上游风控）` : `逐个真实调用这个渠道里已启动的模型，通过的标绿点（串行 + 间隔，避免触发上游风控）`"
              @click="toggleModelTests(group.id)"
            >
              {{ isTestRunning(group.id) ? `停止 ${testRun.done}/${testRun.total}` : '测试' }}
            </AppButton>
            <AppButton variant="secondary" :disabled="!!busyKey" @click="setAllModels(group.id, false)">全部打开</AppButton>
            <AppButton variant="secondary" :disabled="!!busyKey" @click="setAllModels(group.id, true)">全部关闭</AppButton>
          </span>
        </div>
        <div class="ch-models">
          <button
            v-for="m in group.models"
            :key="m.id"
            class="ch-model"
            :class="{ off: m.disabled, dead: m.dead, offline: isOfflineModel(group.id, m) }"
            :title="modelTitle(group.id, m)"
            @click="toggleModel(group.id, m)"
          >
            <span class="ch-model-name">{{ m.name || m.id }}</span>
            <!-- 测试结论：绿点=通过、红点=失败；细节（延迟/速度/错误）在按钮的 title 里 -->
            <span
              v-if="modelTestResults[group.id + '/' + m.id]"
              class="ch-dot"
              :class="modelTestResults[group.id + '/' + m.id].ok ? 'ok' : 'bad'"
            ></span>
            <span
              v-if="modelTestResults[group.id + '/' + m.id]?.ok"
              class="ch-speed"
            >{{ testTimingInline(modelTestResults[group.id + '/' + m.id]) }}</span>
            <span v-if="m.isFree" class="ch-tag free">免费</span>
            <span v-if="m.needSubscription" class="ch-tag" title="该模型需要付费订阅身份，免费账号调用会被上游冷却">订阅</span>
            <span v-if="m.limitedFree" class="ch-tag free" title="上游限时免费活动中">限免</span>
            <span v-if="Number.isFinite(m.creditRate)" class="ch-tag" title="积分价签（仅为相对价格，实际消耗从账号余额差出）">×{{ m.creditRate }}</span>
            <span v-if="m.protocol" class="ch-tag" title="上游 API 协议通道">{{ m.protocol }}</span>
            <span v-if="m.dead" class="ch-tag bad">已失效</span>
            <span v-if="m.unavailable" class="ch-tag bad" :title="`可用性巡检时真实调用失败：${m.unavailableReason || '未知原因'}`">不可用</span>
            <!-- 失活：点标签恢复（外层按钮的点击是开关模型，必须 stop） -->
            <span
              v-if="isOfflineModel(group.id, m)"
              class="ch-tag bad ch-tag-action"
              :title="`已失活：${healthOf(group.id, m)?.detail || healthOf(group.id, m)?.reason}；点击恢复`"
              @click.stop="reviveHealth(group.id, m)"
            >失活</span>
          </button>
        </div>
      </div>

      <!-- 过滤没有命中任何模型：分组区会整块消失，不给一句话就成了白屏 -->
      <div v-if="modelGroups.length && modelFilterActive && !filteredModelGroups.length" class="empty">
        没有匹配「{{ modelFilter.trim() }}」的渠道模型（渠道目录共 {{ modelTotal }} 个）。
        <AppButton variant="secondary" @click="clearModelFilter">清除过滤</AppButton>
      </div>
    </div>
  </div>
</template>

<script setup>
// 渠道模型目录的展示层：逻辑全在 useChannelModels，本文件只负责画。
// 搜索框由页面统一提供（渠道模型与通用 Provider 模型共用一个），通过 keyword 传进来。
import { onActivated, onMounted, watch } from 'vue'
import AppButton from './AppButton.vue'
import SegmentedTabs from './SegmentedTabs.vue'
import { useChannelModels } from '../composables/useChannelModels.js'

const props = defineProps({
  keyword: { type: String, default: '' },
  // 只画其中一块（页面用标签页分模块时传）：strategy / enabled / catalog；
  // 不传或传 'all' 就三块全画
  section: { type: String, default: 'all' }
})

// 页面按标签页只显示一个模块；不传 section 时保持「三块都在」的旧行为
const show = name => props.section === 'all' || props.section === name

const {
  modelGroups,
  enabledModels,
  filteredModelGroups,
  filteredModelTotal,
  modelTotal,
  modelsLoading,
  modelSweepBusy,
  modelSweepSummary,
  busyKey,
  testRun,
  modelTestResults,
  modelFilter,
  modelFilterActive,
  strategy,
  strategySaving,
  strategyTabs,
  loadAll,
  sweepChannelModels,
  pickStrategy,
  healthOf,
  isOfflineModel,
  reviveHealth,
  toggleModel,
  setAllModels,
  closeAllEnabled,
  toggleModelTests,
  isTestRunning,
  clearModelFilter,
  modelTitle,
  testTimingInline
} = useChannelModels()

// 页面搜索框是唯一入口：这里只跟着它走，不自己再存一份
watch(() => props.keyword, value => { modelFilter.value = value || '' }, { immediate: true })

// 目录由本组件自己负责加载，不靠父页面拿 ref 调：
// 页面走 keep-alive，父页的 ref 在缓存/重建两种情况下都未必拿得到，
// 拿不到就静默不读 —— 表现为切回来一片空白。放在自己身上最稳。
onMounted(loadAll)

// 首次挂载时 onActivated 紧跟 onMounted 触发，用标志位跳过，避免开页发两遍同样的请求；
// 之后每次切回本页都重读：在「渠道账号」里登录、启停模型后回来看到的是最新目录。
let activatedOnce = false
onActivated(() => {
  if (!activatedOnce) {
    activatedOnce = true
    return
  }
  loadAll()
})
</script>

<style scoped>
/* 从「渠道账号」页原样搬过来的样式，类名沿用 ch- 前缀：
   这套模型方块的视觉语言已经用了很久，搬页面不该顺手改它的长相 */
.cm-root {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ch-strategy-card {
  margin-bottom: 0;
}

.ch-strategy-bar {
  display: flex;
  align-items: center;
  gap: 12px;
}

.ch-strategy-note {
  margin-top: 8px;
  font-size: var(--fs-xs);
  color: var(--text-3);
}

.cm-verify-link {
  font-size: var(--fs-mini);
  color: var(--warn-text);
  text-decoration: none;
  white-space: nowrap;
}

.cm-verify-link:hover {
  text-decoration: underline;
}

.ch-strategy-title {
  font-size: var(--fs-base);
  font-weight: 600;
  color: var(--text-1);
  white-space: nowrap;
}

/* 读不到策略档位时的说明行：说清「为什么空着」和「怎么办」 */
.ch-strategy-empty {
  font-size: var(--fs-small);
  color: var(--text-3);
}

.ch-enabled-card {
  margin-bottom: 0;
}

.ch-models-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ch-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  font-size: var(--fs-xs);
}

.cm-count b {
  color: var(--text-1);
}

.ch-model-group {
  padding-top: 12px;
  border-top: 1px solid var(--border-2);
}

.ch-enabled-block {
  padding: 0;
}

.ch-enabled-empty {
  font-size: var(--fs-xs);
}

/* 板块里的模型来自不同渠道，必须带来源前缀 —— 全量目录里那是分组标题，
   拍平之后就没了，不标的话 `GLM-5.3-Flash` 有三四个同名同姓的 */
.ch-model-src {
  padding-right: 6px;
  margin-right: 1px;
  border-right: 1px solid var(--border-2);
  font-size: var(--fs-mini);
  color: var(--text-3);
}

.ch-model-group-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  margin-bottom: 8px;
  font-size: var(--fs-xs);
}

/* 渠道名不参与压缩：窄窗口下宁可让计数换到下一行，也不要把「WorkBuddy 国内版」折成两行 */
.ch-name {
  flex: none;
  white-space: nowrap;
  font-size: var(--fs-base);
  font-weight: 600;
  color: var(--text-1);
}

/* 计数自己换行，不去挤渠道名与按钮 */
.ch-group-counts {
  flex: 1 1 220px;
  min-width: 0;
}

.ch-group-actions {
  flex: none;
  margin-left: auto;
  display: flex;
  gap: 6px;
}

.ch-models {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* 开启中的模型是这张清单的主角：实心底 + 实线边框 + 加重字重，
   和「关闭」（透明底 + 虚线 + 灰字）拉开一档，一眼能数出开着几个 */
.ch-model {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text-1);
  background: var(--primary-bg-hover);
  border: 1px solid var(--border-3);
  border-radius: var(--radius-pill);
  cursor: pointer;
}

.ch-model:hover {
  border-color: var(--primary);
}

/* 关闭态：透明底 + 虚线 + 灰字 —— 看起来「不在列表里」 */
.ch-model.off {
  font-weight: 400;
  color: var(--text-4);
  background: transparent;
  border-color: var(--border-2);
  border-style: dashed;
}

.ch-model.dead {
  color: var(--text-4);
  text-decoration: line-through;
}

/* 失活：网关不再把请求派给它（余额/账号/连续失败）。用描边区分于「关闭」的虚线 */
.ch-model.offline {
  border-color: var(--bad-text);
}

.ch-tag {
  padding: 0 5px;
  font-size: var(--fs-mini);
  border-radius: var(--radius-xs);
  color: var(--text-2);
  background: var(--bg-chip);
  white-space: nowrap;
}

.ch-tag.bad {
  color: var(--bad-text);
  background: var(--bad-bg);
}

.ch-tag.free {
  color: var(--ok-text);
  background: var(--ok-bg);
}

.ch-tag-action {
  cursor: pointer;
}

.ch-tag-action:hover {
  text-decoration: underline;
}

.ch-ok {
  color: var(--ok-text);
}

.ch-bad {
  color: var(--bad-text);
}

/* 测试结论的小圆点：绿=通过、红=失败 */
.ch-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bad-text);
}

.ch-dot.ok {
  background: var(--ok-text);
}

/* 测试耗时（速度 + 响应时间 + 总耗时）：贴着绿点显示 */
.ch-speed {
  flex: none;
  font-size: var(--fs-mini);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
