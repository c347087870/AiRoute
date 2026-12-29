<template>
  <div class="providers">
    <!-- 模块切换：四块内容互不包含（渠道目录 / 已开启模型 / Auto 策略 / 来源配置），
         堆在一页里要滚很久才找得到，用标签页各看各的 -->
    <div class="pv-tabs">
      <SegmentedTabs v-model="tab" :options="tabs" label="模型来源模块" />
    </div>

    <!-- 搜索只对「按名字找模型」的两个模块有意义（渠道目录、来源配置）；
         另外两个模块只有一张卡，摆个搜不了的框只会让人以为坏了 -->
    <div v-if="tab === 'catalog' || tab === 'sources'" class="page-toolbar">
      <!-- 模型搜索：一个来源下面几个到几十个模型，先在顶部筛一遍，
           再也不用逐行扫。命中的模型自动展开，不命中的来源整块收起 -->
      <div class="model-search">
        <input
          v-model="modelKeyword"
          type="search"
          class="model-search-input"
          :placeholder="`搜索模型（名称 / id / 来源）`"
          aria-label="按名称、id 或来源搜索模型"
          @keydown.esc="modelKeyword = ''"
        />
        <button
          v-if="modelKeyword.trim()"
          type="button"
          class="model-search-clear"
          title="清除搜索（Esc）"
          @click="modelKeyword = ''"
        >×</button>
      </div>
      <div class="header-actions">
        <AppButton v-if="tab === 'sources'" variant="primary" @click="openAddModal()">+ 通用 Provider</AppButton>
      </div>
    </div>

    <p v-if="tab === 'catalog'" class="pv-note">来自已登录的渠道账号（Trae / Qoder / 豆包 / WorkBuddy）：开关模型、批量开关、逐个测试与可用性巡检</p>

    <!-- 渠道模型的三个模块共用一个组件：切标签页只换 section，组件不重建，
         目录与测试结论都还在；去「来源配置」再回来才整个重读一遍 -->
    <ChannelModelsSection v-if="tab !== 'sources'" :keyword="modelKeyword" :section="tab" />

    <section v-if="tab === 'sources'">
      <p class="pv-note">通用 Provider 与渠道源的模型配置：显示名、推理档位、上下文档位、切换当前模型与单测</p>

      <div v-if="!providerCount" class="card empty">
        还没有配置任何通用 Provider，点击右上角「+ 通用 Provider」开始。
        免费账号（含 WorkBuddy）由「渠道账号」页登录后，模型会出现在「渠道目录」标签页里。
      <!-- 第一次启动就摸到这里的人多半是跳过了引导：给一条回到引导的路，
           比让他读两句说明再自己猜「渠道源」在哪要好 -->
      <div class="empty-actions">
        <AppButton variant="secondary" @click="startOnboarding(1)">用新手引导一步步配置</AppButton>
      </div>
    </div>

    <div v-else class="provider-list">
      <div
        v-for="(provider, name) in providers"
        :key="name"
        v-show="!modelKeywordActive || (provider.models || []).some(model => matchModelKeyword(model, name))"
        class="provider-row"
        :class="{ active: isCurrentProvider(name) }"
      >
        <div class="row-main">
          <div class="row-head">
            <span class="row-name">{{ provider.displayName || name }}</span>
            <span class="row-id">{{ name }}</span>
            <span v-if="provider.type === 'channel'" class="badge-type">渠道</span>
            <span v-if="isCurrentProvider(name)" class="badge-current">当前</span>
            <span class="row-count">{{ provider.models?.length || 0 }} 个模型</span>
            <!-- 行操作跟标题同一行靠右：以前它是 .row-main 的兄弟节点（flex 第二列），
                 等于把模型列表挤到左边一条窄柱里，长一点的模型名只能显示成省略号 -->
            <div class="row-actions">
              <!-- 这一行有测试在跑（整源或单模型）就显示「停止」，别让用户以为按钮失灵 -->
              <AppButton variant="secondary" v-if="testingName === name" @click="stopTest">
                {{ testProgress?.name === name ? `停止（${testProgress.total} 个模型）` : '停止' }}
              </AppButton>
              <AppButton variant="secondary" v-else @click="runTest(name)" :disabled="!!testingName">
                测试全部 {{ provider.models?.length || 0 }} 个模型
              </AppButton>
              <AppButton variant="secondary" @click="editProvider(name, provider)">编辑</AppButton>
              <AppButton variant="primary" @click="setAsCurrent(name)">设为当前</AppButton>
              <AppButton variant="danger" @click="removeProvider(name)">删除</AppButton>
              <!-- 渠道源的模型默认收起：「渠道目录」标签页已经完整列过一遍，
                   这里只放配置项，两处并排会让人分不清该在哪改 -->
              <AppButton v-if="provider.type === 'channel'" variant="ghost" @click="toggleExpand(name)">
                {{ expanded.has(name) ? '收起模型配置' : '展开模型配置' }}
              </AppButton>
            </div>
          </div>

          <div class="row-meta">
            <template v-if="provider.type === 'channel'">
              <span class="meta-item">
                <span class="meta-label">来源</span>
                <span class="meta-value meta-prose">账号渠道（Trae / Qoder 国内版 / Qoder 国际版 / WorkBuddy 国内版 / WorkBuddy 国际版 / 豆包工作）</span>
              </span>
              <span class="meta-item">
                <span class="meta-label">账号</span>
                <span class="meta-value meta-prose">在「渠道账号」页登录与管理</span>
              </span>
              <span class="meta-item">
                <span class="meta-label">模型</span>
                <span class="meta-value meta-prose">开关 / 测试 / 巡检在「渠道目录」标签页，这里只改配置</span>
              </span>
            </template>
            <template v-else>
              <span class="meta-item">
                <span class="meta-label">Anthropic</span>
                <span class="meta-value" :title="provider.baseURL || ''">{{ provider.baseURL || '未配置' }}</span>
              </span>
              <span class="meta-item">
                <span class="meta-label">OpenAI</span>
                <span class="meta-value" :title="provider.openaiURL || ''">{{ provider.openaiURL || '未配置' }}</span>
              </span>
              <span class="meta-item">
                <span class="meta-label">Key</span>
                <span class="meta-value">{{ provider.apiKey || '未配置' }}</span>
              </span>
            </template>
          </div>

          <div class="row-models">
            <!-- 渠道源默认收起（见行操作的「展开模型配置」）；搜索时自动展开，搜到什么看什么 -->
            <button
              v-if="provider.type === 'channel' && !expanded.has(name) && !modelKeywordActive"
              class="chip-more"
              @click="toggleExpand(name)"
            >
              展开 {{ provider.models?.length || 0 }} 个模型的配置（显示名 / 档位 / 上下文 / 切换当前模型）
            </button>
            <template v-else-if="provider.models?.length">
              <!-- 渠道源按上游渠道分组（trae / qodercn / workbuddy…）：分组标签已经说明
                   是哪一家，chip 上就只留模型自己的名字，不再重复「trae ·」前缀 -->
              <template v-for="entry in modelEntries(name, provider)" :key="entry.key">
                <div v-if="entry.group" class="chip-group-head">
                  <span class="chip-group-name">{{ entry.group.label }}</span>
                  <span class="chip-group-count">{{ entry.group.models.length }} 个</span>
                </div>
                <button
                  v-else-if="entry.more"
                  class="chip-more"
                  @click="toggleExpand(entry.more.key)"
                >
                  {{ expanded.has(entry.more.key) ? '收起' : `+${entry.more.models.length - MODEL_COLLAPSE_LIMIT}` }}
                </button>
                <span
                  v-else
                  class="model-chip"
                  :class="{ current: currentModel === `${name}/${entry.model.id}`, offline: !!healthOf(name, entry.model)?.offline }"
                  :title="chipTitle(name, provider, entry.model)"
                >
                  <span class="chip-name">
                    {{ baseModelName(provider, entry.model) }}
                    <!-- 渠道模型的轻量标签：积分价 / 协议 / 需订阅 / 限免（详情另见 title） -->
                    <template v-if="provider.type === 'channel' && metaOf(entry.model)">
                      <span v-if="creditRateText(entry.model)" class="chip-tag chip-tag-rate" :title="creditRateTitle()">{{ creditRateText(entry.model) }}</span>
                      <span v-else-if="measuredRateText(entry.model)" class="chip-tag chip-tag-rate" :title="measuredRateTitle(entry.model)">{{ measuredRateText(entry.model) }}</span>
                      <span v-if="metaOf(entry.model).protocol" class="chip-tag chip-tag-proto" :title="protocolTitle(metaOf(entry.model).protocol)">{{ metaOf(entry.model).protocol }}</span>
                      <span v-if="metaOf(entry.model).needSubscription" class="chip-tag chip-tag-sub" title="需要订阅账号：免费身份调用会被上游拒（11140/1005），还会把这个账号打进冷却">订阅</span>
                      <span v-if="metaOf(entry.model).limitedFree" class="chip-tag chip-tag-free" title="限时免费：上游促销活动期内的免费额度">限免</span>
                    </template>
                  </span>
                  <span class="chip-meta">
                    <!-- 渠道模型：上下文档位下拉（只列上游声明的档）；通用源仍显示两个上限 -->
                    <span
                      v-if="provider.type === 'channel' && contextOptionsOf(entry.model).length > 1"
                      class="chip-field"
                      :title="`上下文窗口：${entry.model.maxContext ? formatLimit(entry.model.maxContext) : '目录默认'}`"
                    >
                      <span class="chip-field-label">上下文</span>
                      <select
                        class="chip-effort chip-context"
                        :value="contextSelectValue(entry.model, contextOptionsOf(entry.model))"
                        @click.stop
                        @change="onChipContext(name, entry.model, $event.target.value)"
                      >
                        <option value="">默认 {{ formatLimit(metaOf(entry.model)?.contextOptions?.[0]) }}</option>
                        <option v-for="c in contextOptionsOf(entry.model)" :key="c" :value="c">{{ formatLimit(c) }}</option>
                      </select>
                    </span>
                    <span v-else class="chip-limits">{{ formatLimit(entry.model.maxContext) }} / {{ formatLimit(entry.model.maxOutput) }}</span>
                    <!-- 渠道模型档位快切：只改单个模型的档位，不整份提交 Provider -->
                    <span
                      v-if="provider.type === 'channel' && metaOf(entry.model)?.efforts?.length"
                      class="chip-field"
                      :title="`推理档位${effortText(entry.model) ? `：${effortText(entry.model)}` : '（默认）'}${effortsIgnored(entry.model) ? '；该渠道上游不认这个字段，切了也不生效' : ''}`"
                    >
                      <span class="chip-field-label">档位</span>
                      <select
                        class="chip-effort"
                        :value="effortSelectValue(entry.model, metaOf(entry.model).efforts)"
                        @click.stop
                        @change="onChipEffort(name, entry.model, $event.target.value)"
                      >
                        <option value="">默认档</option>
                        <option v-for="e in metaOf(entry.model).efforts" :key="e" :value="e">{{ e }}</option>
                      </select>
                    </span>
                  </span>
                  <!-- 测试结果固定在状态列：有没有结果、有没有失活都占同一格宽度，
                       右边的「测 / 切换」才不会随内容左右跳 -->
                  <span class="chip-state">
                    <span
                      v-if="modelTestOf(name, entry.model.id)"
                      class="ch-dot"
                      :class="modelTestOf(name, entry.model.id).ok ? 'ok' : 'bad'"
                    ></span>
                    <span
                      v-if="modelTestOf(name, entry.model.id)?.ok"
                      class="chip-latency"
                      :title="testResultText(name, modelTestOf(name, entry.model.id))"
                    >{{ formatMs(responseMsOf(modelTestOf(name, entry.model.id))) }}</span>
                    <span
                      v-else-if="modelTestOf(name, entry.model.id)"
                      class="chip-latency chip-latency-fail"
                      :title="testResultText(name, modelTestOf(name, entry.model.id))"
                    >失败</span>
                    <!-- 失活：网关不再把请求派给它；点标签恢复（不动配置） -->
                    <span
                      v-if="healthOf(name, entry.model)?.offline"
                      class="chip-offline"
                      :title="`已失活：${healthOf(name, entry.model).detail || healthOf(name, entry.model).reason || '原因未知'}；点击恢复`"
                      @click.stop="reviveHealth(name, entry.model)"
                    >失活</span>
                  </span>
                  <!-- 单模型测试：只打这一个模型，不跑整个源。
                       整源的「测试全部」在行操作区，两者不抢同一个入口 -->
                  <button
                    class="chip-test"
                    :class="{ testing: isModelTesting(name, entry.model.id) }"
                    :disabled="!!testingName && !isModelTesting(name, entry.model.id)"
                    :title="isModelTesting(name, entry.model.id) ? '停止这个模型的测试' : `只测 ${entry.model.id} 这一个模型`"
                    @click.stop="isModelTesting(name, entry.model.id) ? stopTest() : runSingleTest(name, entry.model.id)"
                  >
                    {{ isModelTesting(name, entry.model.id) ? '停止' : '测' }}
                  </button>
                  <button
                    class="chip-use"
                    :class="{ 'is-current': currentModel === `${name}/${entry.model.id}` }"
                    @click="useModelRef(`${name}/${entry.model.id}`)"
                  >
                    {{ currentModel === `${name}/${entry.model.id}` ? '使用中' : '切换' }}
                  </button>
                </span>
              </template>
            </template>
            <span v-else class="model-empty">未配置模型</span>
          </div>

          <!-- 只有整组都没测成（请求本身失败，一个模型都没拿到结果）时才在这里说一句：
               单个模型的结论已经跟在各自后面了，不再另起一块列表 -->
          <div
            v-if="testResults[name] && !(testResults[name].results || []).length"
            class="row-test test-fail"
          >✗ {{ testResults[name].error || '测试失败' }}</div>
        </div>
      </div>
    </div>

    </section>

    <div v-if="showAdd || editingName" class="modal-overlay">
      <div class="card modal">
        <div class="modal-header">
          <h2>{{ modalTitle }}</h2>
          <AppButton variant="ghost" iconOnly class="modal-close" @click="closeModal">×</AppButton>
        </div>
        <div class="form">
          <label>
            名称 (ID)
            <input v-model="form.name" :disabled="!!editingName" placeholder="如: glm" />
          </label>
          <label>
            显示名称
            <input v-model="form.displayName" placeholder="如: 智谱 GLM" />
          </label>
          <!-- 类型由新增入口决定，编辑时只读展示 -->
          <div v-if="editingName" class="form-type-line">
            类型：{{ form.type === 'channel' ? '账号渠道' : '通用端点（OpenAI / Anthropic）' }}
          </div>

          <template v-if="form.type !== 'channel'">
          <label>
            Anthropic URL
            <input v-model="form.baseURL" placeholder="https://api.example.com/anthropic" />
          </label>
          <label>
            OpenAI URL
            <input v-model="form.openaiURL" placeholder="https://api.example.com/v1" />
          </label>
          <label>
            API Key
            <div class="key-input-wrap">
              <input v-model="form.apiKey" :type="showKey ? 'text' : 'password'" placeholder="sk-..." />
              <AppButton variant="secondary" iconOnly class="key-eye-btn" @click="showKey = !showKey" :title="showKey ? '隐藏' : '显示'">
                {{ showKey ? '🙈' : '👁' }}
              </AppButton>
              <AppButton variant="secondary" iconOnly class="key-copy-btn" @click="copyKey" title="复制">📋</AppButton>
            </div>
          </label>
          </template>

          <div class="model-editor">
            <div class="model-editor-header">
              <span class="model-editor-title">模型列表</span>
              <div v-if="form.type !== 'channel'" class="model-editor-actions">
                <AppButton variant="secondary" :disabled="picker.loading" title="用上面的 URL 与 API Key 向上游查询 /models 接口" @click="openModelPicker">
                  {{ picker.loading ? '拉取中…' : '从接口拉取模型' }}
                </AppButton>
                <AppButton variant="secondary" @click="addModelRow">+ 添加模型</AppButton>
              </div>
            </div>
            <div class="model-editor-hint">
              <template v-if="form.type === 'channel'">
                渠道模型的清单按各渠道上游目录自动同步（登录/退出账号、账号池改启用清单后立即跟上）。
                这里改<strong>显示名</strong>、<strong>推理档位</strong>与<strong>上下文档位</strong>会在下次同步时保留；
                上下文档位只能从上游声明的档里选（没有档位的模型不给选）。
                模型 ID 与输出上限以目录为准，改了会被刷新覆盖。
              </template>
              <template v-else>
                第一个模型为默认模型。最大上下文与最大输出不填即为空，填写后会在请求未指定 max_tokens 时自动注入。
                推理档位逐模型配置（渠道模型按上游探测到的档位列出，探测不到时给 low / high / max / xhigh，也可输入自定义值），选「默认」表示不干预客户端请求。
                填好 URL 与 Key 后点「从接口拉取模型」，可一次带出上游全部模型。
              </template>
            </div>

            <div v-for="(model, index) in form.models" :key="index" class="model-edit-row">
              <div class="model-edit-line">
                <input v-model="model.id" class="model-id-input" placeholder="模型 ID，如 glm-4.6" />
                <input v-model="model.displayName" class="model-name-input" placeholder="显示名称（可选）" />
                <AppButton variant="ghost" iconOnly class="model-remove-btn" @click="removeModelRow(index)" title="移除该模型">×</AppButton>
              </div>
              <div class="model-edit-line">
                <div class="limit-field">
                  <span class="limit-label">最大上下文</span>
                  <!-- 渠道模型的档位由上游声明，只能从里面挑；通用源才允许手填数字 -->
                  <select
                    v-if="form.type === 'channel' && contextOptionsOf(model).length"
                    class="effort-select-sm"
                    :value="contextSelectValue(model, contextOptionsOf(model))"
                    @change="onContextSelect(model, $event.target.value)"
                  >
                    <option value="">目录默认</option>
                    <option v-for="c in contextOptionsOf(model)" :key="c" :value="c">{{ formatNumber(c) }}</option>
                  </select>
                  <input v-else v-model="model.maxContext" type="number" min="1" placeholder="留空" />
                </div>
                <div class="limit-field">
                  <span class="limit-label">最大输出</span>
                  <input v-model="model.maxOutput" type="number" min="1" placeholder="留空" />
                </div>
              </div>
              <div class="model-edit-line model-edit-effort">
                <span class="limit-label">推理档位</span>
                <select
                  class="effort-select-sm"
                  :value="effortSelectValue(model, effortsOf(model))"
                  @change="onEffortSelect(model, $event.target.value)"
                >
                  <option value="">默认（不干预）</option>
                  <option v-for="e in effortsOf(model)" :key="e" :value="e">{{ e }}</option>
                  <option value="__custom">自定义…</option>
                </select>
                <input v-model="model.reasoningEffort" class="effort-input" placeholder="或输入自定义值" />
              </div>
            </div>

            <div v-if="!form.models.length" class="model-editor-empty">至少需要一个模型</div>
          </div>

          <div class="form-actions">
            <AppButton variant="secondary" @click="closeModal">取消</AppButton>
            <AppButton variant="primary" @click="saveProvider">保存</AppButton>
          </div>
        </div>
      </div>
    </div>

    <!-- 模型清单选择层：放在 Provider 弹窗之外，避免被 .form 的输入框/label 样式影响 -->
    <div v-if="picker.open" class="modal-overlay picker-overlay">
      <div class="card modal picker-modal">
        <div class="modal-header">
          <h2>从接口拉取模型</h2>
          <AppButton variant="ghost" iconOnly class="modal-close" @click="closePicker">×</AppButton>
        </div>

        <div v-if="picker.loading" class="picker-state">正在向上游查询模型列表…</div>
        <div v-else-if="picker.error" class="picker-state picker-error">
          <div>{{ picker.error }}</div>
          <AppButton variant="secondary" @click="openModelPicker">重试</AppButton>
        </div>
        <template v-else>
          <div class="picker-meta">
            来源 {{ picker.sources.map(sourceLabel).join(' + ') || '未知' }} · 共
            {{ picker.all.length }} 个模型 · 已选 {{ picker.selected.size }} 个。
            应用后合并进表单：已存在的模型保留原有上限与推理档位，新模型自动带出命中的上下文/输出上限。
          </div>
          <div class="picker-toolbar">
            <input v-model="picker.keyword" class="picker-search" placeholder="搜索模型 ID" />
            <label class="picker-toggle">
              <input v-model="picker.showAll" type="checkbox" />
              显示全部（含 embedding / 语音 / 图像）
            </label>
            <AppButton variant="secondary" @click="selectAllVisible">全选</AppButton>
            <AppButton variant="secondary" @click="clearSelection">清空</AppButton>
          </div>
          <div class="picker-list">
            <label v-for="m in visiblePickerModels" :key="m.id" class="picker-row">
              <input type="checkbox" :checked="picker.selected.has(m.id)" @change="togglePick(m.id)" />
              <span class="picker-id">{{ m.id }}</span>
              <span v-if="!m.chat" class="picker-tag">非对话</span>
              <span v-if="m.maxContext" class="picker-limit">ctx {{ formatNumber(m.maxContext) }}</span>
              <span v-if="m.displayName" class="picker-name">{{ m.displayName }}</span>
            </label>
            <div v-if="!visiblePickerModels.length" class="picker-empty">没有匹配的模型</div>
          </div>
        </template>

        <div class="form-actions">
          <AppButton variant="secondary" @click="closePicker">取消</AppButton>
          <AppButton variant="primary" :disabled="picker.loading || !picker.selected.size" @click="applyPickedModels">
            应用（{{ picker.selected.size }}）
          </AppButton>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onActivated, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useModel } from '../composables/useModel.js'
import { useOnboarding } from '../composables/useOnboarding.js'
import { showToast } from '../composables/useToast.js'
import { useEscClose } from '../composables/useEscClose.js'
import {
  getProviderFull,
  addProvider,
  updateProvider,
  deleteProvider,
  testProvider,
  fetchProviderModels,
  getModelHealth,
  getModelEfforts,
  reviveModel,
  channelModels,
  setChannelModelEffort,
  setChannelModelContext,
  getTokenBreakdown
} from '../api.js'
import { formatNumber } from '../utils/format.js'

import AppButton from '../components/AppButton.vue'
import SegmentedTabs from '../components/SegmentedTabs.vue'
// 渠道模型目录（开关 / 批量 / 测试 / 巡检 / Auto 策略）整体挂在这一页
import ChannelModelsSection from '../components/ChannelModelsSection.vue'
const route = useRoute()
const router = useRouter()
const { startOnboarding } = useOnboarding()

// 模块标签页：四块内容互不包含，堆在一页里要滚很久才找得到。
// 「来源配置」排第一：它是这一页的入口 —— 先有来源（通用 Provider 或渠道源），才有模型可管
const tabs = [
  { value: 'sources', label: '来源配置' },
  { value: 'catalog', label: '渠道目录' },
  { value: 'enabled', label: '已开启模型' },
  { value: 'strategy', label: 'Auto 策略' }
]
const DEFAULT_TAB = 'sources'
const validTabs = new Set(tabs.map(item => item.value))
const tab = ref(validTabs.has(String(route.query.tab || '')) ? String(route.query.tab) : DEFAULT_TAB)

// 标签页写进地址：刷新 / 收藏 / 前进后退都停在同一块（与「日志与用量」同一套做法）
watch(tab, value => {
  if (String(route.query.tab || '') === value) return
  router.replace({ path: route.path, query: { ...route.query, tab: value } })
})
watch(() => route.query.tab, value => {
  const next = validTabs.has(String(value || '')) ? String(value) : DEFAULT_TAB
  if (next !== tab.value) tab.value = next
})

// 模型 chip 超过该数量时折叠，点击 +N 展开
const MODEL_COLLAPSE_LIMIT = 3

const { currentModel, providers, loadModelData, switchModel, notifyTray } = useModel()
const showAdd = ref(false) // 是否显示新增弹窗
const testingName = ref('') // 正在测试中的 provider 名
const testingModelId = ref('') // 正在单测的模型 id（空 = 整源测试中）
const testResults = ref({}) // 连通性测试结果（按源的逐模型结果表）
// 全量测试的进度（逐个模型串行跑，要让用户看到「测到第几个」）
const testProgress = ref(null)
// 「停止」用的中止句柄：只置标志的话，卡在上游的测试还要拖到超时才结束
const testController = ref(null)
// 失活台账：键是引用（provider/model）→ { ref, offline, reason, detail }
const modelHealth = ref({})
const editingName = ref('') // 正在编辑的 provider 名
const showKey = ref(false) // API Key 密码/明文切换
const expanded = ref(new Set()) // 已展开全部模型的 provider 名
const form = ref(emptyForm()) // 编辑表单数据

// 上游模型探测结果（选择层）：只存在于表单内，不落盘
// all：探测到的全部模型（含 chat 标记与命中的上下限）；selected：勾选的模型 ID
const picker = ref({
  open: false, // 选择层是否可见
  loading: false, // 正在探测上游
  error: '', // 探测失败文案
  sources: [], // 命中的协议来源（openai / anthropic）
  all: [], // 探测到的模型
  selected: new Set(), // 已勾选的模型 ID
  keyword: '', // 搜索关键字
  showAll: false // 是否显示非对话模型
})

const providerCount = computed(() => Object.keys(providers.value).length)

// 全部模型总数（各来源相加）：搜索框的占位文案用它
const totalModelCount = computed(() =>
  Object.values(providers.value).reduce((sum, p) => sum + (p.models?.length || 0), 0))

// 选择层当前可见的模型：默认隐藏非对话模型，关键字按 ID 与展示名匹配
const visiblePickerModels = computed(() => {
  const keyword = picker.value.keyword.trim().toLowerCase()
  return picker.value.all.filter(m => {
    if (!picker.value.showAll && !m.chat) return false
    if (!keyword) return true
    const name = (m.displayName || '').toLowerCase()
    return m.id.toLowerCase().includes(keyword) || name.includes(keyword)
  })
})

// 弹窗标题：编辑态显示「编辑 Provider」，新增态只有通用端点一种
const modalTitle = computed(() => (editingName.value ? '编辑 Provider' : '新增通用 Provider'))

// 生成一份空白表单
function emptyForm() {
  return {
    name: '', // Provider ID
    displayName: '', // 显示名称
    type: '', // Provider 类型（空=通用端点；channel=账号渠道，只读由渠道包维护）
    baseURL: '', // Anthropic 端点 URL
    openaiURL: '', // OpenAI 端点 URL
    apiKey: '', // API Key
    models: [emptyModel()] // 模型列表
  }
}

// 通用 Provider 的档位候选（探测不到该模型支持哪些档位时用它兜底）
const EFFORT_PRESETS = ['low', 'high', 'max', 'xhigh']

// 渠道模型探测到的档位：键是「渠道/模型」（与 channels 源的模型 id 同形）。
// 由服务端从已采集的渠道目录里给出，面板只读不推断 —— 档位是模型能力，写死一份必然过期
const detectedEfforts = ref({})

// 渠道实时目录的元数据（按模型 id 索引）：积分价 / 协议 / 档位 / 限免 / 订阅。
// 这些信息只在渠道目录里有，Provider 配置的 sanitizeModels 不会保留，所以单独拉一份合并展示。
const channelMeta = ref({})
// 实测汇率：「渠道/模型」→ { credits, tokens, perMillion }
const measuredRates = ref({})

// 某个模型可选的档位：优先用探测结果，探测不到（通用 Provider / 目录还没采到）回落固定四档。
// 渠道源里模型 id 自带渠道前缀（workbuddy/glm-5.3），直接按 id 查即可
function effortsOf(model) {
  const detected = detectedEfforts.value[model.id]
  if (Array.isArray(detected) && detected.length) return detected
  return EFFORT_PRESETS
}

// 档位下拉的当前显示值：空 = 默认（不干预）；命中候选档位原样返回；其余归入自定义
function effortSelectValue(model, efforts) {
  const v = (model.reasoningEffort || '').trim()
  if (!v) return ''
  const list = Array.isArray(model.efforts) && model.efforts.length ? model.efforts : efforts || []
  return list.includes(v) ? v : '__custom'
}

// 档位下拉变更：选候选档位即写入；选「默认」清空；选「自定义」进入手填
function onEffortSelect(model, value) {
  if (value === '__custom') {
    model.custom = true
    return
  }
  model.custom = false
  model.reasoningEffort = value
}

// 渠道源的模型 chip 上直接快切档位（不进编辑弹窗、不整份提交 Provider）。
// name 为 Provider 名，只有渠道源才走这条专用接口。
async function onChipEffort(name, model, value) {
  const old = model.reasoningEffort || ''
  if (value === '__custom') {
    // 自定义档位需要手填，交给编辑弹窗，这里不擅自写入
    showToast('自定义档位请在「编辑」里填写')
    return
  }
  model.reasoningEffort = value
  if (name !== 'channels') return // 通用源沿用整份保存，这里先只改界面值
  try {
    const res = await setChannelModelEffort(model.id, value)
    if (!res?.ok) throw new Error(res?.error || '保存失败')
    showToast(value ? `已将 ${model.displayName || model.id} 档位设为 ${value}` : '已恢复默认档位')
  } catch (err) {
    model.reasoningEffort = old // 失败回滚
    showToast('档位保存失败：' + err.message, 'error', 6000)
  }
}

// 渠道目录里某个模型的元数据（meta 行 id 已带渠道前缀，如 trae/glm-5.4）
function metaOf(model) {
  return channelMeta.value[model.id] || null
}

// 积分价文案：折后价与原价不同时一起显示；倍率只是价签，不代表逐请求实扣积分
function creditRateText(model) {
  const meta = metaOf(model)
  if (!meta || !Number.isFinite(meta.creditRate)) return ''
  const cur = `积分 ×${meta.creditRate}`
  if (Number.isFinite(meta.creditRateBase) && meta.creditRateBase !== meta.creditRate) {
    return `${cur}（原 ×${meta.creditRateBase}）`
  }
  return cur
}

// 上游没有价目表的渠道（Qoder 只有逐请求实扣、没有模型倍率）改用实测汇率：
// 近 30 天该模型实际扣掉的积分 ÷ token。它是「量出来的」不是「标价的」，
// 所以文案与提示都跟倍率分开写，不让两者被当成同一个口径。
function measuredRateText(model) {
  if (creditRateText(model)) return '' // 有官方价签就不显示实测值，避免两个数字打架
  const row = measuredRates.value[model.id]
  if (!row) return ''
  return `实测 ${row.perMillion} 积分/百万`
}

function measuredRateTitle(model) {
  const row = measuredRates.value[model.id]
  if (!row) return ''
  return `实测汇率：近 30 天 ${formatNumber(row.tokens)} token 共扣 ${row.credits} 积分，折算每百万 token ${row.perMillion} 积分（上游未提供模型价目表）`
}

// 档位当前值文案：显示模型实际使用的档位（配置了就用配置，否则用目录默认档）
function effortText(model) {
  const configured = (model.reasoningEffort || '').trim()
  if (configured) return configured
  const meta = metaOf(model)
  return meta?.defaultEffort || ''
}

// 某模型可选的上下文档位：只认上游目录声明的那些（Trae 的 dev/max、WorkBuddy 的
// supportedLengths）。目录没声明就返回空 —— 空表示不给选，绝不用预设值凑数，
// 因为上游只接受它自己声明过的窗口，填别的直接被拒。
function contextOptionsOf(model) {
  const meta = metaOf(model)
  return Array.isArray(meta?.contextOptions) ? meta.contextOptions : []
}

// 上下文下拉的当前显示值：留空 = 跟随目录默认；否则按数值匹配（'600000' 与 600000 视为同档）
function contextSelectValue(model, options) {
  if (model.maxContext === null || model.maxContext === undefined || model.maxContext === '') return ''
  const value = Number(model.maxContext)
  if (!Number.isFinite(value)) return ''
  return options.some(each => Number(each) === value) ? String(value) : ''
}

// 编辑弹窗里的上下文档位选择：写入 model.maxContext，保存时随整份 models 提交
function onContextSelect(model, value) {
  model.maxContext = value === '' ? null : Number(value)
}

// 渠道源模型 chip 上直接快切上下文档位（不进编辑弹窗、不整份提交 Provider）
async function onChipContext(name, model, value) {
  const old = model.maxContext
  model.maxContext = value === '' ? null : Number(value)
  if (name !== 'channels') return // 通用源沿用整份保存，这里先只改界面值
  try {
    const res = await setChannelModelContext(model.id, model.maxContext)
    if (!res?.ok) throw new Error(res?.error || '保存失败')
    const text = model.maxContext ? formatNumber(model.maxContext) : '目录默认'
    showToast(`已将 ${model.displayName || model.id} 上下文设为 ${text}`)
  } catch (err) {
    model.maxContext = old // 失败回滚
    showToast('上下文保存失败：' + err.message, 'error', 6000)
  }
}

// 拉渠道实时目录元数据，按模型 id 建索引。
// /api/channels/models 用的是 snake_case（credit_rate / need_subscription / ...），
// 档位则在嵌套的 reasoning 里；这里统一归一成 camelCase 供 chip 读取。
async function loadChannelMeta() {
  try {
    const data = await channelModels()
    const map = {}
    for (const row of data?.models || []) {
      if (!row || typeof row.id !== 'string') continue
      map[row.id] = {
        ...row,
        creditRate: Number.isFinite(row.credit_rate) ? row.credit_rate : row.creditRate,
        creditRateBase: Number.isFinite(row.credit_rate_base) ? row.credit_rate_base : row.creditRateBase,
        needSubscription: row.need_subscription ?? row.needSubscription,
        limitedFree: row.limited_free ?? row.limitedFree,
        efforts: row.reasoning?.efforts || row.efforts || [],
        defaultEffort: row.reasoning?.defaultEffort || row.defaultEffort || '',
        contextOptions: Array.isArray(row.context_options) ? row.context_options : []
      }
    }
    channelMeta.value = map
  } catch {
    /* 目录取不到时标签与档位回落：不影响其余功能 */
  }
}

// 没有上游价目表的渠道用实测汇率兜底：近 30 天「渠道-账号-模型」明细里的
// 实扣积分 ÷ token。只在模型确实有积分消耗时才算，避免 0 除以 0 造出假的 0。
async function loadMeasuredRates() {
  try {
    const data = await getTokenBreakdown(30, 0)
    const acc = {}
    for (const entry of data?.entries || []) {
      const channel = entry.channel
      const model = entry.model
      if (!channel || !model) continue
      const id = `${channel}/${model}`
      const totals = entry.totals || {}
      const credits = Number(totals.creditsUsed)
      const tokens = Number(totals.total)
      if (!Number.isFinite(credits) || !Number.isFinite(tokens) || credits <= 0 || tokens <= 0) continue
      if (!acc[id]) acc[id] = { credits: 0, tokens: 0 }
      acc[id].credits += credits
      acc[id].tokens += tokens
    }
    const map = {}
    for (const [id, row] of Object.entries(acc)) {
      map[id] = {
        credits: Math.round(row.credits * 100) / 100,
        tokens: row.tokens,
        perMillion: Math.round((row.credits / row.tokens) * 1e6 * 100) / 100
      }
    }
    measuredRates.value = map
  } catch {
    /* 明细取不到就没有实测汇率：不显示，不猜 */
  }
}

// 生成一行空白模型配置
function emptyModel() {
  return { id: '', displayName: '', maxContext: null, maxOutput: null, reasoningEffort: '' }
}

// 当前激活的 Provider 名（currentModel 形如 provider/model）
function isCurrentProvider(name) {
  return currentModel.value === name || currentModel.value.startsWith(`${name}/`)
}

// 限制值展示：未配置显示短横线
function formatLimit(value) {
  if (value === null || value === undefined || value === '') return '-'
  return formatNumber(value)
}

// 展开状态下显示全部模型，否则只显示前 N 个
// 模型搜索：按「名称 / id / 来源 id」子串匹配（不区分大小写）。
// 命中的来源自动展开（搜出来还折叠等于没搜到），不命中的来源整块收起；
// 清空关键词后恢复原来的折叠状态
const modelKeyword = ref('')

const modelKeywordActive = computed(() => modelKeyword.value.trim() !== '')

function matchModelKeyword(model, providerId) {
  const keyword = modelKeyword.value.trim().toLowerCase()
  if (!keyword) return true
  return String(model.id || '').toLowerCase().includes(keyword)
    || String(model.displayName || model.name || '').toLowerCase().includes(keyword)
    || String(providerId || '').toLowerCase().includes(keyword)
}

function searchVisibleModels(provider, name) {
  const models = provider.models || []
  if (!modelKeywordActive.value) return models
  return models.filter(model => matchModelKeyword(model, name))
}

// 渠道 id → 展示名。Providers 页只在这里用到，所以不跟 Channels.vue 共享常量：
// 共享就得为一个字符串把两个页面耦合起来，改名时反而更容易漏。
const CHANNEL_GROUP_LABELS = {
  trae: 'Trae',
  qoder: 'Qoder 国际版',
  qodercn: 'Qoder 国内版',
  workbuddy: 'WorkBuddy 国内版',
  'workbuddy-global': 'WorkBuddy 国际版'
}

// 渠道 id（模型 id 里「/」前那一段）
function channelOfModel(model) {
  const id = String(model?.id || '')
  const idx = id.indexOf('/')
  return idx === -1 ? '' : id.slice(0, idx)
}

// chip 上只显示模型自己的名字：分组标题已经写着是哪一家，再带「trae · 」是重复。
// 只对渠道源剥掉渠道前缀 —— 普通源（OpenRouter 之类）的 id 本身就可能带「/」，
// 那是模型名的一部分，不能动。
function baseModelName(provider, model) {
  const pretty = model?.displayName || model?.name
  if (pretty) return pretty
  const id = String(model?.id || '')
  if (provider?.type !== 'channel') return id
  const idx = id.indexOf('/')
  return idx === -1 ? id : id.slice(idx + 1)
}

// 上游协议名 → 人话。Trae 的通道名来自目录的 function 字段，
// 客户端里没有静态文案（服务端下发），所以按功能族归纳；未收录的原样显示。
const PROTOCOL_MEANINGS = {
  chat_v3: '普通聊天通道，多轮对话',
  chat: '普通聊天通道',
  inline_chat: '编辑器内联对话',
  solo_agent: 'SOLO 智能体：代理模式，可自动跨文件改动',
  solo_agent_remote: 'SOLO 智能体（远端执行）',
  solo_agent_lite: 'SOLO 智能体（轻量档）',
  solo_coder: 'SOLO 代码模式：只改代码',
  solo_work_lite: '轻量工作模式：单轮任务，不做深度思考',
  solo_work_remote: '轻量工作模式（远端执行）',
  solo_builder: 'SOLO 项目构建',
  builder: '项目构建',
  builder_v3: '项目构建（v3）',
  ui_builder_v2: '界面构建（v2）',
  solo_design_lite: '设计稿生成（轻量档）',
  solo_design_remote: '设计稿生成（远端执行）',
  git_ai: '生成 Git 提交信息',
  code_reviewer: '代码审查',
  code_review_summary: '代码审查摘要',
  multimodal: '多模态（图片/视频理解）',
  system_diagnosis: '系统诊断',
  custom_agent_generation: '自定义智能体生成',
  utils: '通用工具调用'
}

function protocolTitle(proto) {
  if (!proto) return ''
  const meaning = PROTOCOL_MEANINGS[proto]
  return meaning ? `上游协议 ${proto}：${meaning}` : `上游协议 ${proto}（该通道没有中文说明）`
}

function creditRateTitle() {
  return '积分倍率：同量 token 花费的积分相对基准价的倍数；上游不回报逐请求积分，实际消耗按账号余额差出'
}

// Trae 上游不消费 reasoning_effort（各档实测无差异、非法值也照常返回），
// 档位下拉对它只是记录，切了不生效 —— 这一点必须写在提示里，不能让用户以为生效了
function effortsIgnored(model) {
  return channelOfModel(model) === 'trae'
}

// chip 的悬停详情：把标签里省略的信息一次说清
function chipTitle(name, provider, model) {
  const parts = [`${name}/${model.id}`, `上下文 ${formatLimit(model.maxContext)}`, `输出 ${formatLimit(model.maxOutput)}`]
  if (provider?.type === 'channel' && metaOf(model)) {
    const rate = creditRateText(model) || measuredRateText(model)
    if (rate) parts.push(rate)
    if (metaOf(model).protocol) parts.push(protocolTitle(metaOf(model).protocol))
    if (metaOf(model).needSubscription) parts.push('需订阅账号')
    if (metaOf(model).limitedFree) parts.push('限时免费')
    if (effortText(model)) parts.push(`档位 ${effortText(model)}`)
    if (effortsIgnored(model) && metaOf(model).efforts?.length) parts.push('该渠道上游不认档位字段，切了也不生效')
  }
  return parts.join('｜')
}

// 模型列表渲染结构：渠道源按上游渠道分组（一组一个标题），普通源仍是一条平铺列表。
// 每组各自折叠，折叠状态的 key 是「源/分组」，与整源的 key 区分开。
function modelEntries(name, provider) {
  const models = searchVisibleModels(provider, name)
  if (provider?.type !== 'channel') {
    const own = expanded.value.has(name)
    const shown = modelKeywordActive.value || own ? models : models.slice(0, MODEL_COLLAPSE_LIMIT)
    const rows = shown.map(model => ({ key: `${name}/${model.id}`, model }))
    if (!modelKeywordActive.value && !own && models.length > MODEL_COLLAPSE_LIMIT) {
      rows.push({ key: `${name}#more`, more: { key: name, models } })
    }
    return rows
  }
  // 按 id 前缀分组，顺序跟随目录（目录已按渠道排好）。
  // 渠道源里每组只有几个模型（就是各渠道已启用的那些），不再逐组折叠 ——
  // 折了反而要多点一次才能看全，还把分组标题挤成一串。
  const groups = new Map()
  for (const model of models) {
    const channel = channelOfModel(model) || name
    if (!groups.has(channel)) groups.set(channel, [])
    groups.get(channel).push(model)
  }
  const rows = []
  for (const [channel, list] of groups) {
    rows.push({ key: `${name}/${channel}#head`, group: { key: `${name}/${channel}`, label: CHANNEL_GROUP_LABELS[channel] || channel, models: list } })
    for (const model of list) rows.push({ key: `${name}/${channel}/${model.id}`, model })
  }
  return rows
}

// 切换某个 Provider（或其中某个渠道分组）的模型展开状态
function toggleExpand(name) {
  const next = new Set(expanded.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  expanded.value = next
}

// 重置表单
function resetForm() {
  form.value = emptyForm()
  showKey.value = false
  resetPicker()
}

// 关闭弹窗
function closeModal() {
  showAdd.value = false
  editingName.value = ''
  showKey.value = false
  resetForm()
}

// 新增与编辑共用同一个弹窗，Esc 关闭走 closeModal（含表单重置）
useEscClose(() => showAdd.value || !!editingName.value, closeModal)

function addModelRow() {
  form.value.models.push(emptyModel())
}

function removeModelRow(index) {
  form.value.models.splice(index, 1)
}

// 探测来源的展示文案
function sourceLabel(protocol) {
  if (protocol === 'openai') return 'OpenAI /models'
  if (protocol === 'anthropic') return 'Anthropic /v1/models'
  return protocol
}

// 清空选择层状态（关闭时调用，避免下次打开闪出上次的结果）
function resetPicker() {
  picker.value = {
    open: false,
    loading: false,
    error: '',
    sources: [],
    all: [],
    selected: new Set(),
    keyword: '',
    showAll: false
  }
}

// 关闭选择层
function closePicker() {
  resetPicker()
}

// 用表单当前的 URL 与 Key 探测上游模型清单
async function openModelPicker() {
  const baseURL = form.value.baseURL.trim()
  const openaiURL = form.value.openaiURL.trim()
  const apiKey = form.value.apiKey.trim()
  if (!baseURL && !openaiURL) {
    showToast('请先填写 Anthropic 或 OpenAI 端点 URL', 'error')
    return
  }
  if (!apiKey) {
    showToast('请先填写 API Key', 'error')
    return
  }

  picker.value.open = true
  picker.value.loading = true
  picker.value.error = ''
  picker.value.keyword = ''
  try {
    const res = await fetchProviderModels({ baseURL, openaiURL, apiKey })
    if (!res || !res.ok) {
      picker.value.error = (res && res.error) || '拉取失败'
      picker.value.all = []
      picker.value.sources = []
      picker.value.selected = new Set()
      return
    }
    picker.value.all = Array.isArray(res.models) ? res.models : []
    picker.value.sources = Array.isArray(res.sources) ? res.sources : []
    // 默认勾选：表单里已有的模型必选（保住手填配置），其余对话模型一并带上；
    // 非对话模型不默认勾选，需要切到「显示全部」再手动选
    const existing = new Set(form.value.models.map(m => (m.id || '').trim()).filter(Boolean))
    picker.value.selected = new Set(
      picker.value.all.filter(m => existing.has(m.id) || m.chat).map(m => m.id)
    )
  } catch (err) {
    picker.value.error = err?.response?.data?.error || err?.message || '无法连接本地服务'
  } finally {
    picker.value.loading = false
  }
}

// 勾选/取消单个模型（替换 Set 实例以触发响应式更新）
function togglePick(id) {
  const next = new Set(picker.value.selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  picker.value.selected = next
}

// 全选当前可见（受搜索与「显示全部」过滤）的模型
function selectAllVisible() {
  const next = new Set(picker.value.selected)
  for (const m of visiblePickerModels.value) next.add(m.id)
  picker.value.selected = next
}

// 清空勾选
function clearSelection() {
  picker.value.selected = new Set()
}

// 把勾选的模型合并进表单：
// 已存在的行保留原对象（上限/档位/顺序都不动）；上游有但被取消勾选的移除；上游没返回的手填模型保留；
// 新勾选的模型追加在后（上下限命中 models.dev 时已预填）
function applyPickedModels() {
  const selectedIds = picker.value.selected
  if (!selectedIds.size) {
    showToast('请至少勾选一个模型', 'error')
    return
  }

  const existing = new Map()
  for (const row of form.value.models) {
    const id = (row.id || '').trim()
    if (id && !existing.has(id)) existing.set(id, row)
  }

  const next = []
  const fetched = new Set(picker.value.all.map(m => m.id))
  for (const [id, row] of existing) {
    // 上游列表里有的按勾选结果决定去留；上游没返回的（手填模型）原样保留，避免被静默删掉
    if (fetched.has(id) && !selectedIds.has(id)) continue
    next.push(row)
  }

  for (const m of picker.value.all) {
    if (!selectedIds.has(m.id) || existing.has(m.id)) continue
    next.push({
      id: m.id,
      displayName: m.displayName || '',
      maxContext: m.maxContext ?? null,
      maxOutput: m.maxOutput ?? null,
      reasoningEffort: ''
    })
  }

  if (!next.length) {
    showToast('至少需要一个模型，且模型 ID 不能为空', 'error')
    return
  }

  const added = next.filter(row => !existing.has(row.id)).length
  form.value.models = next
  closePicker()
  showToast(added ? `已合并 ${next.length} 个模型（新增 ${added} 个）` : `已同步 ${next.length} 个模型`)
}

// 打开编辑弹窗，加载完整的 apiKey
async function editProvider(name, provider) {
  editingName.value = name
  resetPicker()
  form.value = {
    name,
    displayName: provider.displayName || '',
    type: provider.type || '',
    baseURL: provider.baseURL || '',
    openaiURL: provider.openaiURL || '',
    apiKey: '', // 先置空，下面异步回填
    models: (provider.models || []).length
      ? provider.models.map(m => ({
          id: m.id || '',
          displayName: m.displayName || '',
          maxContext: m.maxContext ?? null,
          maxOutput: m.maxOutput ?? null,
          // 必须回填：否则保存时以空值覆盖，用户配过的档位会静默丢失
          reasoningEffort: m.reasoningEffort || ''
        }))
      : [emptyModel()]
  }
  showKey.value = false
  try {
    const full = await getProviderFull(name)
    form.value.apiKey = full.apiKey || ''
  } catch {}
}

// 打开新增弹窗：只有通用端点一种入口（账号渠道由渠道包自动建，不在这里加）
function openAddModal() {
  resetForm()
  showAdd.value = true
}

// 复制 apiKey 到剪贴板
async function copyKey() {
  try {
    await navigator.clipboard.writeText(form.value.apiKey)
  } catch {
    // 降级方案
    const el = document.createElement('textarea')
    el.value = form.value.apiKey
    document.body.appendChild(el)
    el.select()
    document.execCommand('copy')
    document.body.removeChild(el)
  }
}

// 空值与非法值统一转成 null，未配置即不写入
function toLimitOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null
}

// 保存 provider
async function saveProvider() {
  const models = form.value.models
    .map(m => ({
      id: (m.id || '').trim(),
      displayName: (m.displayName || '').trim(),
      maxContext: toLimitOrNull(m.maxContext),
      maxOutput: toLimitOrNull(m.maxOutput),
      reasoningEffort: (m.reasoningEffort || '').trim()
    }))
    .filter(m => m.id)

  if (!form.value.name.trim()) {
    showToast('请填写 Provider 名称', 'error')
    return
  }
  if (!models.length) {
    showToast('至少需要一个模型，且模型 ID 不能为空', 'error')
    return
  }

  const data = {
    displayName: form.value.displayName.trim(),
    type: form.value.type,
    baseURL: form.value.baseURL.trim(),
    openaiURL: form.value.openaiURL.trim(),
    apiKey: form.value.apiKey,
    models
  }

  try {
    if (editingName.value) {
      await updateProvider(editingName.value, data)
      showToast(`已保存 Provider「${editingName.value}」`)
    } else {
      await addProvider(form.value.name.trim(), data)
      showToast(`已新增 Provider「${form.value.name.trim()}」`)
    }
    closeModal()
    await loadModelData()
    notifyTray() // 模型列表可能变化，刷新托盘菜单
  } catch (err) {
    showToast('保存失败: ' + (err?.response?.data?.error || err?.message || '无法连接服务'), 'error', 4000)
  }
}

// 删除 provider，服务端会同步清理相关引用
async function removeProvider(name) {
  const p = providers.value[name]
  const label = (p && p.displayName) || name
  if (!window.confirm(`确定删除 Provider「${label}」吗？\n指向它的路由规则、兜底配置和当前模型引用会一并清理。`)) {
    return
  }
  try {
    const result = await deleteProvider(name)
    await loadModelData()
    notifyTray() // 模型列表与当前选中可能变化，刷新托盘菜单
    const cleaned = result?.cleaned || []
    showToast(cleaned.length ? `已删除「${label}」，并清理了 ${cleaned.length} 处引用` : `已删除「${label}」`)
  } catch (err) {
    showToast('删除失败: ' + (err?.response?.data?.error || err?.message || '无法连接服务'), 'error', 4000)
  }
}

// 切换到指定模型引用
async function useModelRef(ref) {
  if (currentModel.value === ref) return
  const ok = await switchModel(ref)
  showToast(ok ? `已切换到 ${ref}` : '切换失败，请检查服务是否在线', ok ? 'success' : 'error')
}

// 设为当前：使用该 Provider 的默认模型
async function setAsCurrent(name) {
  const first = providers.value[name]?.models?.[0]
  if (!first) {
    showToast('该 Provider 还没有配置模型', 'error')
    return
  }
  await useModelRef(`${name}/${first.id}`)
}

// 失活台账只是展示层：读不到就按健康显示，不影响设置本身
async function loadModelHealth() {
  try {
    const data = await getModelHealth()
    const map = {}
    for (const item of data.models || []) {
      if (item.ref) map[item.ref] = item
    }
    modelHealth.value = map
  } catch {
    /* 保留上一份 */
  }
}

function healthOf(name, model) {
  return modelHealth.value[`${name}/${model.id}`] || null
}

// 拉一次渠道模型的档位表。失败保持空表：下拉退回固定四档，不影响保存
async function loadModelEfforts() {
  try {
    const data = await getModelEfforts()
    detectedEfforts.value = data?.efforts && typeof data.efforts === 'object' ? data.efforts : {}
  } catch {
    /* 保留上一份 */
  }
}

async function reviveHealth(name, model) {
  const record = healthOf(name, model)
  if (!record) return
  try {
    await reviveModel(record.ref)
    await loadModelHealth()
    showToast(`已恢复 ${model.displayName || model.id}`)
  } catch (err) {
    showToast('恢复失败：' + err.message, 'error', 6000)
  }
}

// 测试节奏：与「渠道账号 → 已开启模型」的测试完全同一套参数。
// 同一账号连打几个模型必然被上游限流（表现为「测试全部全失败、单测却成功」），
// 所以模型之间必须留间隔；被限流时退避更久，连续命中就停下这一组。
const TEST_GAP_MS = 400
const TEST_JITTER_MS = 300
const TEST_BACKOFF_MS = 8000
const TEST_MAX_THROTTLE_STREAK = 3
const TEST_THROTTLE_RE = /(429|rate.?limit|too.?many|限流|请求过[于快]|频繁|风控|流控|no healthy account|账号池中|冷却)/i

// 测试全部：**逐个模型发一次请求**，而不是让服务端一口气循环。
// 这是渠道页验证过的做法 —— 一次只打一个模型、中间留间隔，才不会因为
// 连续打同一账号被限流而整组失败；而且每测完一个就能立刻把它的耗时显示出来。
async function runTest(name) {
  if (testingName.value) return
  const list = providers.value[name]?.models || []
  if (!list.length) return
  const controller = new AbortController()
  testController.value = controller
  testingName.value = name
  testingModelId.value = ''
  testResults.value[name] = null
  testProgress.value = { name, done: 0, total: list.length }

  let throttleStreak = 0
  let aborted = false
  try {
    for (const model of list) {
      if (controller.signal.aborted) { aborted = true; break }
      const result = await testOneModel(name, model.id, controller.signal)
      // 每测完一个就写进表里：界面立刻显示这一个的耗时，不必等整组跑完
      mergeModelTest(name, model.id, { model: model.id, ...result })
      testProgress.value = { name, done: testProgress.value.done + 1, total: list.length }

      if (!result.ok && TEST_THROTTLE_RE.test(result.error || '')) {
        throttleStreak += 1
        if (throttleStreak >= TEST_MAX_THROTTLE_STREAK) {
          showToast(`${name} 连续 ${TEST_MAX_THROTTLE_STREAK} 次被限流，已停下；等一会儿再测`, 'error', 8000)
          break
        }
        await testSleep(TEST_BACKOFF_MS, controller.signal)
        continue
      }
      throttleStreak = 0
      // 模型之间的间隔：不退避也别贴着打
      await testSleep(TEST_GAP_MS + Math.random() * TEST_JITTER_MS, controller.signal)
    }
    const anyOk = (testResults.value[name]?.results || []).some(each => each.ok)
    if (anyOk) await loadModelHealth()
  } catch (err) {
    if (!controller.signal.aborted) showToast('测试失败：' + err.message, 'error', 6000)
  } finally {
    if (aborted || controller.signal.aborted) showToast('已停止测试')
    testingName.value = ''
    testingModelId.value = ''
    testController.value = null
    testProgress.value = null
  }
}

// 测一个模型：一次请求，任何异常都折成 { ok:false, error }，不让循环中断
async function testOneModel(name, modelId, signal) {
  try {
    return await testProvider(name, modelId, signal)
  } catch (err) {
    if (signal.aborted) throw err // 用户点了停止：交给上层跳出
    return { ok: false, error: err.message || '请求失败' }
  }
}

// 可被「停止」打断的等待：切成 100ms 一跳，否则点了停止还要干等满退避
function testSleep(ms, signal) {
  return new Promise(resolve => {
    const startedAt = Date.now()
    const tick = () => {
      if (signal.aborted || Date.now() - startedAt >= ms) resolve()
      else setTimeout(tick, 100)
    }
    setTimeout(tick, 100)
  })
}

// 单个模型的测试：只打这一个，不跑整个源。
// 结果合并进该源已有的逐模型结果表里（不动同源的其它模型结论）
async function runSingleTest(name, modelId) {
  if (testingName.value) return
  const controller = new AbortController()
  testController.value = controller
  testingName.value = name
  testingModelId.value = modelId
  try {
    const result = await testOneModel(name, modelId, controller.signal)
    mergeModelTest(name, modelId, { model: modelId, ...result })
    if (result?.ok) await loadModelHealth()
  } catch (err) {
    if (controller.signal.aborted) {
      // 单测被停止：只清这一个模型的结论，不动同源其它模型
      removeModelTest(name, modelId)
      showToast('已停止测试')
    } else {
      mergeModelTest(name, modelId, { model: modelId, ok: false, error: err.message || '请求失败' })
    }
  } finally {
    testingName.value = ''
    testingModelId.value = ''
    testController.value = null
  }
}

// 把一条模型结果并进该源的逐模型结果表。
// 界面按这张表在**每个模型自己后面**显示结论，所以单测只需要更新那一条，
// 同源其它模型的结论原样保留（它们各自跟在自己后面，不会串）
function mergeModelTest(name, modelId, item) {
  const prev = testResults.value[name]
  const list = Array.isArray(prev?.results) ? prev.results.slice() : []
  const index = list.findIndex(each => each.model === modelId)
  if (index >= 0) list[index] = item
  else list.push(item)
  const passed = list.filter(each => each.ok).length
  testResults.value[name] = {
    ok: passed > 0,
    model: modelId,
    ...item,
    total: list.length,
    passed,
    failed: list.length - passed,
    results: list
  }
}

// 删掉某个模型的结论（单测被中止时）
function removeModelTest(name, modelId) {
  const prev = testResults.value[name]
  const list = Array.isArray(prev?.results) ? prev.results.filter(each => each.model !== modelId) : []
  if (!list.length) {
    testResults.value[name] = null
    return
  }
  const passed = list.filter(each => each.ok).length
  testResults.value[name] = {
    ok: passed > 0,
    model: modelId,
    total: list.length,
    passed,
    failed: list.length - passed,
    results: list
  }
}

// 某个模型是不是正在测（按钮文案要变「停止」）
function isModelTesting(name, modelId) {
  return testingModelId.value === modelId && testingName.value === name
}

// 单个模型的测试结果（按模型 id 查）：行内芯片上要显示它自己的耗时
function modelTestOf(name, modelId) {
  const results = testResults.value[name]?.results
  if (!Array.isArray(results)) return null
  return results.find(item => item.model === modelId) || null
}

// 一条测试结果里「响应时间」取哪个字段。
// 与「渠道账号 → 已开启模型」同一口径：优先 latency（服务端一直都有这个字段），
// 再退 ttfbMs / totalMs。以前只读 ttfbMs，遇到不返回该字段的链路就退化成 "-"，
// 而渠道页读 latency 从来没这个毛病。
function responseMsOf(item) {
  if (!item) return NaN
  for (const key of ['latency', 'ttfbMs', 'totalMs']) {
    // null / undefined / 空串必须跳过：Number(null) 是 0，会被当成「0 毫秒」这个
    // 合法值收下，结果反而盖住了后面真正有数的字段
    const raw = item[key]
    if (raw === null || raw === undefined || raw === '') continue
    const value = Number(raw)
    if (Number.isFinite(value) && value >= 0) return value
  }
  return NaN
}

// 毫秒 → 秒（两位小数），与渠道页同口径
function formatMs(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n)) return '-'
  return `${(n / 1000).toFixed(2)}s`
}

// 一条测试结果的完整文案：`<模型引用> 连接成功 · 1.80s · 本次用量 N tokens`
function testResultText(name, item) {
  if (!item) return ''
  const ref = testModelRef(name, item.model)
  const seconds = formatMs(responseMsOf(item))
  if (!item.ok) return `${ref} 连接失败 · ${seconds} · ${item.error || '未知原因'}`
  const tokens = formatNumber(item.totalTokens ?? item.outputTokens ?? 0)
  return `${ref} 连接成功 · ${seconds} · 本次用量 ${tokens} tokens`
}

// 结果里那串「模型引用」怎么写：
//   · 渠道源（channels）的模型 id 自带渠道前缀（workbuddy/glm-5.3），本身就是完整引用，
//     再拼一层 Provider 名会变成 channels/workbuddy/glm-5.3 —— 用户要的是 workbuddy/glm-5.3
//   · 其余源（WorkBuddy 账号池、通用 Provider）的模型 id 是裸的，必须补上 Provider 名
function testModelRef(name, modelId) {
  const id = String(modelId || '')
  if (!id) return name
  return id.includes('/') ? id : `${name}/${id}`
}

// 「停止」：断开在途请求，而不是等它自己超时
function stopTest() {
  testController.value?.abort()
}

onMounted(() => {
  loadModelData()
  loadModelHealth()
  loadModelEfforts()
  loadChannelMeta()
  loadMeasuredRates()
  openForOnboarding()
})

// 页面被 keep-alive 缓存后切走不卸载，onMounted 只跑一次。
// 这一页没有轮询（配置类数据不该周期性打服务端），所以必须在切回来时主动补一次 ——
// 否则在「渠道账号」里登录了新账号、启用/关闭了模型，回到这里看到的还是旧列表。
// 首次挂载时 onActivated 紧跟 onMounted 触发，用标志位跳过，避免开页发两遍同样的请求。
let activatedOnce = false
onActivated(() => {
  if (!activatedOnce) {
    activatedOnce = true
    return
  }
  loadModelData()
  loadModelHealth()
  loadModelEfforts()
  loadChannelMeta()
  loadMeasuredRates()
})

// 启动引导的「添加模型来源」直接落到新增弹窗上（?onboarding=add）。
// 参数用完就 replace 掉：刷新页面不该又弹出一个空表单
function openForOnboarding() {
  if (route.query.onboarding !== 'add') return
  // 引导的「添加模型来源」落在「来源配置」标签页：新增弹窗哪个标签页都能开，
  // 但关掉之后停在这一页才接得上「刚加完源」
  router.replace({ path: route.path, query: { tab: 'sources' } })
  openAddModal()
}
</script>

<style scoped>

/* 模块标签页：四个模块各占一页，标签条与下面的工具条 / 内容留一点间距 */
.pv-tabs {
  margin-bottom: 12px;
}

/* 每个模块顶上的一句话说明：只说这一块管什么，不重复标签页上的名字 */
.pv-note {
  margin: 0 0 10px;
  font-size: var(--fs-xs);
  color: var(--text-3);
}

/* 模型搜索：占位用的是 input[type=search]，浏览器自带清除按钮，
   再叠一个自己的 × 会在角上叠两枚 —— 这里关掉原生那枚 */
.model-search {
  position: relative;
  display: inline-flex;
  align-items: center;
  margin-right: auto;
}

.model-search-input {
  width: 280px;
  height: var(--btn-h);
  padding: 0 28px 0 10px;
  font-size: var(--fs-small);
  background: var(--bg-card);
  border: 1px solid var(--border-2);
  border-radius: var(--radius-sm);
  color: var(--text-1);
  outline: none;
  transition: border-color 0.15s;
}

.model-search-input:focus {
  border-color: var(--primary);
}

.model-search-input::-webkit-search-cancel-button {
  -webkit-appearance: none;
}

/* 有关键词时边框提亮：和渠道账号页的过滤框同一信号语言 */
.model-search-input:not(:placeholder-shown) {
  border-color: var(--primary);
}

.model-search-clear {
  position: absolute;
  right: 6px;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: var(--bg-hover);
  color: var(--text-2);
  border-radius: 50%;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.model-search-clear:hover {
  color: var(--text-1);
}

/* 空态里的引导入口：跟说明文字隔开一行，别和正文挤成一段 */
.empty-actions {
  margin-top: 14px;
}


/* 右上角新增入口按钮组（通用 Provider / WorkBuddy 账号池） */

/* 编辑弹窗中的只读类型行 */
.form-type-line {
  font-size: var(--fs-xs);
  color: var(--text-3);
  padding: 2px 0;
}


/* 每行一个 Provider */
.provider-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.provider-row {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  background: var(--bg-card);
  border: 1px solid var(--border-1);
  border-left: 3px solid transparent;
  border-radius: var(--radius-lg);
  padding: 14px 18px;
  transition: box-shadow 0.15s, border-color 0.15s, background 0.15s;
}

.provider-row:hover {
  border-color: var(--border-3);
  box-shadow: var(--shadow-hover);
}

.provider-row.active {
  border-left-color: var(--primary);
  background: var(--bg-subtle);
}

.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.row-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  /* 行操作按钮在标题行右侧；窗口窄时整组换到下一行，不挤掉标题 */
  row-gap: 8px;
}

.row-name {
  font-size: var(--fs-section);
  font-weight: 600;
  color: var(--text-1);
}

.row-id {
  font-size: var(--fs-mini);
  color: var(--text-3);
  background: var(--bg-page);
  border-radius: var(--radius-xs);
  padding: 2px 7px;
  font-family: var(--font-mono);
}

.badge-current {
  font-size: var(--fs-mini);
  background: var(--tint-success);
  color: var(--success);
  padding: 2px 8px;
  border-radius: var(--radius-md);
  font-weight: 500;
}

/* WorkBuddy 账号池类型徽标 */
.badge-type {
  font-size: var(--fs-mini);
  background: var(--tint-primary-soft);
  color: var(--primary-text);
  padding: 2px 8px;
  border-radius: var(--radius-md);
  font-weight: 500;
}

/* 推理档位快捷选择（与右侧自定义输入框配合使用） */
.effort-select-sm {
  width: 130px;
  font-size: var(--field-fs);
  padding: 0 24px 0 8px;
  background-position: right 7px center;
  border: 1px solid var(--border-1);
  border-radius: var(--radius-xs);
  background: var(--bg-card);
  color: var(--text-1);
  cursor: pointer;
}

.effort-select-sm:focus {
  outline: none;
  border-color: var(--primary);
}

/* 推理档位自定义输入框 */
.effort-input {
  width: 130px;
  font-size: var(--fs-xs);
  padding: 0 6px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius-xs);
  background: var(--bg-card);
  color: var(--text-1);
}

.effort-input:focus {
  outline: none;
  border-color: var(--primary);
}

.row-count {
  font-size: var(--fs-xs);
  color: var(--text-weak);
}

/* 端点信息：等宽字体 + 超长截断，避免撑破行 */
.row-meta {
  display: flex;
  gap: 18px;
  flex-wrap: wrap;
}

.meta-item {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.meta-label {
  font-size: var(--fs-mini);
  color: var(--text-weak);
  flex-shrink: 0;
}

.meta-value {
  font-size: var(--fs-xs);
  color: var(--text-strong);
  font-family: var(--font-mono);
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 渠道行的三段说明是整句（不是 URL / Key）：截断成省略号会把「这里只改配置」
   这半句吃掉，所以允许换行、不限宽 */
.meta-value.meta-prose {
  max-width: none;
  white-space: normal;
  font-family: inherit;
}

/* 模型 chip */
.row-models {
  display: grid;
  /* 一行一个模型：定宽列才对得齐。两列会把名字挤成省略号，
     而这里最需要看清的恰恰是模型名 */
  grid-template-columns: 1fr;
  align-items: center;
  gap: 6px;
}

/* 每个模型一行定宽网格：名字（伸缩，可换行）｜上下文/输出（右对齐）｜状态｜测｜切换。
   以前是内容撑宽的 inline-flex 芯片，名字长短不同就会一列一列地错开 */
.model-chip {
  display: grid;
  /* 定宽四列 + 名字吃掉剩余宽度：所有模型块长得一样，右边缘也对得齐。
     meta 列给 auto —— 渠道模型那里是两个带标签的下拉并排，写死宽度会把它们挤成
     上下两行、每行撑到 90px 高（改版前就是这个毛病） */
  grid-template-columns: minmax(0, 1fr) auto 84px 72px 72px;
  align-items: center;
  gap: 10px;
  width: 100%;
  /* 名字换行时不比单行矮：整列高度一致，宁可高一点也不要省略号 */
  min-height: 40px;
  background: var(--bg-hover);
  border: 1px solid var(--border-2);
  border-radius: var(--radius-sm);
  padding: 5px 6px 5px 12px;
  font-size: var(--fs-xs);
}

.model-chip.current {
  border-color: var(--success);
  background: var(--tint-success-soft);
}

/* 失活：网关判定它此刻不能用（余额/账号/连续失败）。只改描边，不用灰度——
   它可能仍是「当前模型」，用户需要一眼看出「当前选中的这个已经调不通了」 */
.model-chip.offline {
  border-color: var(--bad-text);
}

.chip-offline {
  flex: none;
  padding: 0 5px;
  font-size: var(--fs-mini);
  color: var(--bad-text);
  background: var(--bad-bg);
  border-radius: var(--radius-xs);
  cursor: pointer;
  white-space: nowrap;
}

.chip-offline:hover {
  text-decoration: underline;
}

.chip-name {
  color: var(--text-1);
  font-weight: 500;
  min-width: 0;
  /* 允许换行：模型名宁可占两行，也不要「workbuddy · Deepsee…」这种省略 */
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.35;
}

.chip-meta {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: flex-end;
  /* 窗口窄时两个下拉退到第二行，而不是把模型名压成省略号 */
  flex-wrap: wrap;
  gap: 6px 8px;
  color: var(--text-weak);
  font-size: var(--fs-mini);
  white-space: nowrap;
  flex-shrink: 0;
  text-align: right;
  /* 数字等宽：上下文/输出一列的逗号与斜杠对得齐 */
  font-variant-numeric: tabular-nums;
}

/* 通用源（非渠道）这里只有「上下文 / 输出」一行文字 */
.chip-limits {
  margin-left: auto;
}

/* 带小标题的下拉组：标签在上、控件在下的堆叠会把行撑高，
   改成「标签 + 控件」同一行、标签只是弱化前缀 */
.chip-field {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.chip-field-label {
  font-size: var(--fs-mini);
  color: var(--text-faint);
}

/* 模型 chip 里的轻量详情标签（积分倍率 / 协议 / 订阅 / 限免） */
.chip-tag {
  display: inline-block;
  padding: 0 4px;
  margin-left: 4px;
  font-size: var(--fs-mini);
  font-weight: 400;
  color: var(--text-weak);
  background: var(--bg-card);
  border: 1px solid var(--border-2);
  border-radius: var(--radius-xs);
  white-space: nowrap;
  vertical-align: middle;
}

.chip-tag-rate {
  color: var(--primary);
}

.chip-tag-sub {
  color: var(--warn-text, var(--text-2));
}

.chip-tag-free {
  color: var(--success);
  border-color: var(--success);
}

/* 协议标签只是通道名，别用主色抢积分价的注意力 */
.chip-tag-proto {
  color: var(--text-faint);
}

/* 渠道分组标题：一行小字 + 数量，比给每个 chip 都加「trae · 」前缀干净得多 */
.chip-group-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 6px;
  padding: 0 2px 0 4px;
}

.row-models > .chip-group-head:first-child {
  margin-top: 0;
}

.chip-group-name {
  font-size: var(--fs-mini);
  font-weight: 600;
  color: var(--text-2);
  letter-spacing: 0.02em;
}

.chip-group-count {
  font-size: var(--fs-mini);
  color: var(--text-faint);
}

/* 渠道模型 chip 上的档位快切 */
.chip-effort {
  max-width: 116px;
  height: 22px;
  padding: 0 4px;
  font-size: var(--fs-mini);
  color: var(--text-2);
  background: var(--bg-card);
  border: 1px solid var(--border-2);
  border-radius: var(--radius-xs);
  cursor: pointer;
}

/* 上下文档位的文案更长（1,000,000），单独放宽一点 */
.chip-context {
  max-width: 132px;
  font-variant-numeric: tabular-nums;
}

.chip-effort:focus {
  outline: none;
  border-color: var(--primary);
}

/* 状态格：响应耗时 / 失败 / 失活都放这一格，右对齐，宽度固定不跳动 */
.chip-state {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
}

/* 嵌在模型标签里的动作按钮：高度仍走全站小号按钮，只把左右内边距收窄，
   免得一个「切换」按钮把标签撑到 320px 以外 */
.chip-use {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: var(--btn-h);
  padding: 0 8px;
  background: var(--bg-card);
  border: 1px solid var(--border-3);
  color: var(--text-2);
  font-size: var(--btn-fs);
  border-radius: var(--radius-sm);
  flex-shrink: 0;
  transition: all 0.15s;
}

.chip-use:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.chip-use.is-current {
  background: var(--tint-success);
  border-color: var(--success);
  color: var(--success);
}

.chip-more {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  height: var(--btn-h);
  padding: 0 10px;
  background: transparent;
  border: 1px dashed var(--border-3);
  color: var(--text-2);
  font-size: var(--btn-fs);
  border-radius: var(--radius-sm);
}

.chip-more:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.model-empty {
  font-size: var(--fs-xs);
  color: var(--text-faint);
}

/* 测试结果内联展示：只有「整组都没测成」这一句会用到这里 */
.row-test {
  font-size: var(--fs-xs);
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  align-self: flex-start;
  max-width: 100%;
  word-break: break-all;
}

/* 模型芯片上的测试结论：状态点 + 耗时。
   与「渠道账号 → 已开启模型」同一套观感，两处看到的是同一种东西 */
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

.chip-latency {
  font-size: var(--fs-mini);
  font-variant-numeric: tabular-nums;
  color: var(--ok-text);
  white-space: nowrap;
}

.chip-latency-fail {
  color: var(--bad-text);
}

/* 芯片上的单模型测试按钮：与「切换」同一套小按钮观感，
   默认低调（它比切换低频），悬停才提亮 —— 免得一排「测」抢走注意力。
   尺寸与旁边「切换」完全一致（同高、同宽、同字号、同圆角），只是配色更淡 */
.chip-test {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: var(--btn-h);
  padding: 0 8px;
  font-size: var(--btn-fs);
  line-height: 1;
  text-align: center;
  color: var(--text-3);
  background: transparent;
  border: 1px solid var(--border-2);
  border-radius: var(--radius-sm);
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s;
}

.chip-test:hover:not(:disabled) {
  color: var(--text-1);
  border-color: var(--primary);
}

.chip-test:disabled {
  opacity: 0.4;
  cursor: default;
}

/* 正在测这个模型：主色描边，与旁边「停止」文案一起表明「点了会中止」 */
.chip-test.testing {
  color: var(--primary-text);
  border-color: var(--primary);
  background: var(--primary-bg);
}

.test-ok {
  background: var(--tint-success);
  color: var(--success);
}

.test-fail {
  background: var(--tint-danger);
  color: var(--danger);
}

.row-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
  /* 现在它是 .row-head 的最后一个子元素：靠右对齐，标题与按钮同一行 */
  margin-left: auto;
}

/* 窄屏时操作按钮换行到下方 */
@media (max-width: 1000px) {
  .provider-row {
    flex-direction: column;
  }

  .row-actions {
    width: 100%;
    justify-content: flex-end;
    padding-top: 4px;
    border-top: 1px solid var(--bg-page);
  }

  .meta-value {
    max-width: 220px;
  }
}

/* 窄窗口下模型行的五列放不下：上下文数字 + 状态 + 两个按钮会把模型名挤成一字一行。
   改成两行 —— 名字独占第一行，其余四格在第二行 */
@media (max-width: 820px) {
  .model-chip {
    grid-template-columns: minmax(0, 1fr) auto 72px 72px;
    grid-template-areas: 'name name name name' 'meta state test use';
    row-gap: 6px;
  }

  .chip-name { grid-area: name; }
  .chip-meta { grid-area: meta; }
  .chip-state { grid-area: state; }
  .chip-test { grid-area: test; }
  .chip-use { grid-area: use; }
}







.form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--fs-small);
  color: var(--text-2);
}

.form input {
  width: 100%;
}

/* API Key 输入框 + 小眼睛 + 复制按钮 */
.key-input-wrap {
  display: flex;
  gap: 4px;
  align-items: center;
}

.key-input-wrap input {
  flex: 1;
}

.key-eye-btn,
.key-copy-btn {
  flex-shrink: 0;
  font-size: var(--fs-base);
}

.model-editor {
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
  padding: 12px;
  background: var(--bg-hover);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.model-editor-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.model-editor-title {
  font-size: var(--fs-small);
  font-weight: 600;
  color: var(--text-1);
}

.model-editor-hint {
  font-size: var(--fs-mini);
  color: var(--text-3);
  line-height: 1.5;
}

.model-edit-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--bg-card);
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
  padding: 10px;
}

.model-edit-line {
  display: flex;
  gap: 6px;
  align-items: center;
}

.model-id-input {
  flex: 2;
}

.model-name-input {
  flex: 1.4;
}

/* 尺寸由 AppButton 的 sm 图标按钮统一提供，这里只管悬停时的危险色 */
.model-remove-btn {
  flex-shrink: 0;
  font-size: var(--fs-section);
}

.model-remove-btn:hover {
  color: var(--danger);
}

.limit-field {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
}

.limit-label {
  font-size: var(--fs-xs);
  color: var(--text-3);
  white-space: nowrap;
}

.limit-field input {
  flex: 1;
  min-width: 0;
  padding: 0 10px;
  font-size: var(--fs-small);
}

/* 推理档位行：下拉固定宽，自定义输入占满剩余空间，与上下限输入同高 */
.model-edit-effort .effort-select-sm {
  width: 140px;
  flex-shrink: 0;
}

.model-edit-effort .effort-input {
  flex: 1;
  width: auto;
  min-width: 0;
}

.model-edit-row .effort-select-sm,
.model-edit-row .effort-input {
  padding: 0 10px;
  font-size: var(--fs-small);
}

.model-editor-empty {
  font-size: var(--fs-xs);
  color: var(--text-weak);
}

/* 模型编辑区标题栏右侧的操作按钮组（拉取 / 添加） */
.model-editor-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ===== 模型拉取选择层 ===== */

/* 叠在 Provider 弹窗之上 */
.picker-overlay {
  z-index: 200;
}

.modal.picker-modal {
  width: 680px;
}

.picker-state {
  padding: 28px 12px;
  text-align: center;
  font-size: var(--fs-small);
  color: var(--text-3);
}

.picker-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  color: var(--danger);
}

.picker-meta {
  font-size: var(--fs-xs);
  color: var(--text-3);
  line-height: 1.6;
  margin-bottom: 10px;
}

.picker-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}

.picker-search {
  flex: 1;
  min-width: 160px;
  padding: 0 10px;
  font-size: var(--fs-small);
}

/* 复选框统一小而紧凑：覆盖全局 input 的大内边距 */
.picker-toolbar input[type='checkbox'],
.picker-row input[type='checkbox'] {
  width: auto;
  flex-shrink: 0;
  padding: 0;
  margin: 0;
  accent-color: var(--primary);
}

.picker-toggle {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-xs);
  color: var(--text-3);
  white-space: nowrap;
}

.picker-list {
  max-height: 46vh;
  overflow-y: auto;
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
  background: var(--bg-card);
}

.picker-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  font-size: var(--fs-small);
  cursor: pointer;
  border-bottom: 1px solid var(--bg-page);
}

.picker-row:last-child {
  border-bottom: none;
}

.picker-row:hover {
  background: var(--bg-hover);
}

.picker-id {
  color: var(--text-1);
  flex: 1;
  min-width: 0;
  word-break: break-all;
}

.picker-name {
  font-size: var(--fs-mini);
  color: var(--text-3);
  max-width: 38%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-limit {
  font-size: var(--fs-mini);
  color: var(--text-3);
  white-space: nowrap;
}

.picker-tag {
  font-size: var(--fs-mini);
  padding: 1px 5px;
  border-radius: var(--radius-xs);
  background: var(--bg-page);
  color: var(--text-3);
  white-space: nowrap;
}

.picker-empty {
  padding: 22px 12px;
  text-align: center;
  font-size: var(--fs-xs);
  color: var(--text-weak);
}

/* 未勾选任何模型时「应用」按钮置灰，避免看起来可点 */
.picker-modal .btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
</style>

