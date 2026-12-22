<template>
  <nav class="sidebar">
    <div class="sidebar-header">
      <div class="logo">
        <img class="logo-mark" :src="logoUrl" alt="" />
        <span>AiRoute</span>
      </div>
      <StatusBadge :online="isOnline" />
    </div>

    <!-- 一级平铺：入口一共 9 个，再套一层分组只会多一次展开/收起的点击，
         想找哪一页顺着扫一遍就到。顺序按日常使用排：先看状态 → 登录账号 → 管模型 → 查日志 → 进阶 → 帮助 → 系统 -->
    <div class="nav-list">
      <template v-for="item in navItems" :key="item.path || item.action">
        <router-link
          v-if="item.path"
          :to="item.path"
          class="nav-item"
          :class="{ active: isItemActive(item) }"
        >
          <span class="nav-icon"><AppIcon :name="item.icon" /></span>
          <span class="nav-label">{{ item.label }}</span>
        </router-link>
        <!-- 没有路由的动作项（新手引导）：点了直接开全屏引导浮层。
             跳过或走完引导后它仍然留在这里 —— 下次想复习流程不必去设置页找 -->
        <button v-else class="nav-item nav-action" @click="runAction(item.action)">
          <span class="nav-icon"><AppIcon :name="item.icon" /></span>
          <span class="nav-label">{{ item.label }}</span>
        </button>
      </template>
    </div>

    <div class="sidebar-footer">
      <div v-if="showUpdate" class="update-bar" :class="{ busy }" @click="onUpdateClick">
        {{ updateText }}
      </div>
      <!-- 页脚只留主题切换：设置有独立的一级入口，不再藏一个齿轮 -->
      <div class="footer-row">
        <div class="theme-switch" role="group" aria-label="主题">
          <button
            v-for="item in themeOptions"
            :key="item.value"
            class="theme-btn"
            :class="{ active: themeMode === item.value }"
            :title="item.label"
            :aria-pressed="themeMode === item.value"
            @click="setMode(item.value)"
          >
            <AppIcon :name="item.icon" />
          </button>
        </div>
      </div>
    </div>
  </nav>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import StatusBadge from './StatusBadge.vue'
import AppIcon from './AppIcon.vue'
import { getHealth } from '../api.js'
import { useUpdate } from '../composables/useUpdate.js'
import { useTheme } from '../composables/useTheme.js'
import { useOnboarding } from '../composables/useOnboarding.js'
import { assetUrl } from '../utils/assets.js'

// 品牌图在 public/ 下：打包后走 file://，必须按 BASE_URL 解析（见 utils/assets.js）
const logoUrl = assetUrl('favicon.svg')

const isOnline = ref(false)

// 主题切换（唯一入口，设置页不再重复放一份）
const { mode: themeMode, setMode } = useTheme()

// 重新打开引导（首次启动时由 App.vue 自动拉起一次，这里管之后再打开）
const { startOnboarding } = useOnboarding()

// 三种主题模式：图标 + 悬停说明（图标用内联 SVG，Unicode 字形各系统渲染不一）
const themeOptions = [
  { value: 'system', icon: 'themeSystem', label: '跟随系统' },
  { value: 'light', icon: 'themeLight', label: '亮色' },
  { value: 'dark', icon: 'themeDark', label: '暗色' }
]

const navItems = [
  { path: '/dashboard', label: '状态面板', icon: 'dashboard' },
  // /workbuddy 是渠道账号的子页面（back: true），侧栏不单独占一项，
  // 用 alsoActive 让子页面期间「渠道账号」保持高亮
  { path: '/channels', label: '渠道账号', icon: 'channels', alsoActive: ['/workbuddy'] },
  { path: '/providers', label: '模型来源', icon: 'source' },
  // 请求日志 / 用量趋势 / 积分消耗在同一个页面的 tab 里
  { path: '/usage', label: '日志与用量', icon: 'logs' },
  { path: '/routing', label: '路由规则', icon: 'route' },
  { path: '/benchmark', label: '模型测分', icon: 'benchmark' },
  { path: '/tutorial', label: '使用教程', icon: 'tutorial' },
  { action: 'onboarding', label: '新手引导', icon: 'onboarding' },
  { path: '/settings', label: '系统设置', icon: 'settings' }
]

const route = useRoute()

// 一级项除了自身路径，还可能「代表」几个子页面（例如 /workbuddy 挂在渠道账号下）
const isItemActive = item =>
  route.path === item.path || (item.alsoActive || []).includes(route.path)

function runAction(action) {
  if (action === 'onboarding') startOnboarding(0)
}

// 更新功能共享状态（发现新版本时底部显示更新提示条）
const { info, busy, stageText, installError, supported, downloaded, initUpdate, oneClickUpdate } = useUpdate()

// 是否显示更新提示条（仅在发现新版本时可见）
const showUpdate = computed(() => !!info.value?.hasUpdate)
// Windows 安装版：App 内下载覆盖包 + 用户点「立即安装」
const windowsOverlay = computed(() => info.value?.platform === 'win' && info.value?.installKind !== 'portable')

// 提示条文案：升级中显示当前阶段，失败可点击重试；
// 不支持覆盖安装（便携版 / 浏览器模式）时只提示新版本，点击会给出原因与手动下载指引
const updateText = computed(() => {
  if (busy.value) return stageText.value || '更新中…'
  if (installError.value) return '更新失败，点击重试'
  if (!supported.value) return `发现新版本 v${info.value.latest} · 手动下载`
  if (downloaded.value) return `已下载 v${info.value.latest} · 立即安装`
  return `发现新版本 v${info.value.latest} · ${windowsOverlay.value ? '下载更新包' : '一键升级'}`
})

// 点击提示条：Windows 首次下载、已下载则立即安装；macOS 走一键升级
function onUpdateClick() {
  if (busy.value) return
  oneClickUpdate()
}

async function checkHealth() {
  try {
    await getHealth()
    isOnline.value = true
  } catch {
    isOnline.value = false
  }
}

onMounted(() => {
  checkHealth()
  setInterval(checkHealth, 5000)
  initUpdate()
})
</script>

<style scoped>
.sidebar {
  width: var(--sidebar-w);
  min-width: var(--sidebar-w);
  background: var(--bg-card);
  border-right: 1px solid var(--border-1);
  display: flex;
  flex-direction: column;
  height: 100vh;
}

.sidebar-header {
  min-height: 56px;
  padding: 0 16px;
  border-bottom: 1px solid var(--border-1);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.logo {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 17px;
  font-weight: 650;
  color: var(--text-1);
  letter-spacing: -0.035em;
}

.logo-mark {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: block;
}

/* 菜单区自己滚：窗口矮的时候不该把页脚的主题切换顶出屏幕 */
.nav-list {
  flex: 1;
  overflow-y: auto;
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 38px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  color: var(--text-2);
  text-decoration: none;
  font-size: 14px;
  font-weight: 450;
  transition: all 0.15s;
}

.nav-item:hover {
  color: var(--text-1);
  background: var(--bg-hover);
}

.nav-item.active {
  color: var(--text-1);
  background: var(--bg-hover);
  font-weight: 550;
}

.nav-icon {
  width: 20px;
  height: 20px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* 动作按钮与导航项同一套外观。button 默认居中、自带字重与内边距，这里全部对齐链接 */
.nav-action {
  width: 100%;
  background: transparent;
  border: none;
  font-family: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}

.sidebar-footer {
  padding: 12px;
  border-top: 1px solid var(--border-1);
}

.update-bar {
  margin-bottom: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--primary-bg);
  color: var(--primary);
  font-size: var(--fs-xs);
  font-weight: 500;
  text-align: center;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.update-bar:hover {
  background: var(--primary-bg-hover);
}

.update-bar.busy {
  color: var(--text-2);
  background: var(--bg-page);
  cursor: default;
}

.footer-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 主题切换：三格分段按钮（跟随系统 / 亮色 / 暗色） */
.theme-switch {
  flex: 1;
  display: flex;
  gap: 2px;
  padding: 3px;
  background: var(--bg-hover);
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
}

/* 三格分段按钮与 SegmentedTabs 同一套观感：选中项浮起一层卡片色 */
.theme-btn {
  flex: 1;
  height: 24px;
  padding: 0;
  background: transparent;
  color: var(--text-2);
  font-size: var(--fs-small);
  line-height: 1;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.theme-btn:hover {
  color: var(--text-1);
}

/* 主题按钮里的 SVG 图标：固定 14px，AppIcon 默认撑满按钮 */
.theme-btn .app-icon {
  width: 14px;
  height: 14px;
  margin: 0 auto;
}

.theme-btn.active {
  background: var(--bg-card);
  color: var(--text-1);
  border-color: var(--border-1);
  box-shadow: var(--shadow-card);
}
</style>
