import { createRouter, createWebHashHistory } from 'vue-router'
import Dashboard from './views/Dashboard.vue'
import RoutingRules from './views/RoutingRules.vue'
import Providers from './views/Providers.vue'
import WorkbuddyPool from './views/WorkbuddyPool.vue'
import Channels from './views/Channels.vue'
import Usage from './views/Usage.vue'
import Benchmark from './views/Benchmark.vue'
import Settings from './views/Settings.vue'
import Tutorial from './views/Tutorial.vue'

// 页面标题与返回按钮由布局（App.vue）统一渲染，页面内不再写 <h1>；
// back 表示二级页面，顶部栏左侧显示返回按钮；
// desc 是标题下面那一行说明：写「这页管什么」，不写操作步骤
const routes = [
  { path: '/', redirect: '/dashboard' },
  { path: '/dashboard', name: 'Dashboard', component: Dashboard, meta: { title: '状态面板', desc: '服务状态、当前模型与用量概览' } },
  // 路由规则与模型测分都已是侧边栏一级入口：返回按钮只留给真正的二级页面（/workbuddy）
  { path: '/routing', name: 'RoutingRules', component: RoutingRules, meta: { title: '路由规则', desc: '兜底模型与按模型名分流的规则' } },
  // 模型来源已是一级菜单：放进侧边栏常驻入口后不再需要返回按钮
  { path: '/providers', name: 'Providers', component: Providers, meta: { title: '模型来源', desc: '渠道模型的开关、测试与巡检，以及各来源的模型配置' } },
  { path: '/workbuddy', name: 'WorkbuddyPool', component: WorkbuddyPool, meta: { title: 'WorkBuddy 账号池', back: true, desc: 'WorkBuddy 账号的积分、签到与定时任务' } },
  { path: '/channels', name: 'Channels', component: Channels, meta: { title: '渠道账号', desc: '登录与启停渠道账号；模型开关与测试在「模型来源」' } },
  // 日志与用量合并为一个一级页面，旧地址保留重定向，避免书签/旧入口 404
  { path: '/usage', name: 'Usage', component: Usage, meta: { title: '日志与用量', desc: '请求日志与用量统计' } },
  { path: '/logs', redirect: '/usage?tab=logs' },
  { path: '/token-stats', redirect: '/usage?tab=stats' },
  { path: '/benchmark', name: 'Benchmark', component: Benchmark, meta: { title: '模型测分', desc: '用同一套题目给模型打分，便于横向比较' } },
  { path: '/settings', name: 'Settings', component: Settings, meta: { title: '系统设置', desc: '端口、开机自启、更新与外观' } },
  { path: '/tutorial', name: 'Tutorial', component: Tutorial, meta: { title: '使用教程', desc: '把客户端接到 AiRoute 的地址与 Key' } }
]

const router = createRouter({
  history: createWebHashHistory(),
  routes
})

export default router
