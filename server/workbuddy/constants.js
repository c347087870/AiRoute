// WorkBuddy（腾讯 CodeBuddy）上游协议常量
// 全部取值为逐条实测、与上游协议对齐的固定值，勿凭经验增删

// ===== 域名 =====
const CHAT_BASE_CN = 'https://www.workbuddy.cn' // CN 聊天域（官方桌面端主入口；copilot.tencent.com 仅作故障切换备选）
const BILLING_BASE_CN = 'https://www.codebuddy.cn' // CN 计费域
const WEB_BASE_CN = 'https://www.workbuddy.cn' // CN 官网域

// ===== 国际版（Global，workbuddy.ai）=====
// 形态与 CN 不同：国际版 chat / billing / web **同域**（单个 base 兜住全部），
// 不像 CN 拆成三域。取值来自对国际版客户端的实测对齐。
const GLOBAL_BASE = 'https://www.workbuddy.ai'
const GLOBAL_CHAT_BASE = GLOBAL_BASE
const GLOBAL_BILLING_BASE = GLOBAL_BASE
const GLOBAL_WEB_BASE = GLOBAL_BASE
// 国际版 chat 出站必须显式声明的域（写死，不回退登录返回的 domain）
const GLOBAL_DOMAIN_HEADER = 'www.workbuddy.ai'
// 国际版 UA 的平台段：官方国际版 productName。送成 CN 的 `WorkBuddy`
// 可能触发上游 403 code 11140（request illegal）
const GLOBAL_UA_PLATFORM = 'WorkBuddy AI'
// 国际版默认语言
const GLOBAL_ACCEPT_LANGUAGE = 'en-US'

// 国际版计费域路径：无 /v2 前缀优先，404 时回落带 /v2 形态
// （与 CN 只认 /v2 不同，顺序写反会常态失败）
const BILLING_METER_PATH_GLOBAL = '/billing/meter/get-user-resource'
const BILLING_METER_PATH_GLOBAL_V2 = '/v2/billing/meter/get-user-resource'
const DAILY_CHECKIN_PATH_GLOBAL = '/billing/meter/daily-checkin'
const DAILY_CHECKIN_PATH_GLOBAL_V2 = '/v2/billing/meter/daily-checkin'

// ===== 出站 Origin / Referer =====
const ORIGIN_REFERER_CN = 'https://www.codebuddy.cn' // 出站 Origin/Referer 基础域
const ORIGIN_REFERER_GLOBAL = GLOBAL_BASE // 国际版 Origin/Referer 基础域

// ===== 版本号（可被配置覆盖）=====
// 2026-12-22：跟随当前分发包版本段 5.13.1 / 2.185.0（此前 5.11.3 / 2.137.1）。
// UA / X-IDE-Version / X-Client-Version 同源，落后版本会与真实客户端形态不符。
const DEFAULT_CLIENT_VERSION = '5.13.1' // UA 的 WorkBuddy/<ver>、X-IDE-Version 与 X-Client-Version
const DEFAULT_CLI_VERSION = '2.185.0' // UA 的 CLI/<ver> 段
const DEFAULT_IDE_VERSION = '4.12.0' // 使用端身份 codebuddy 的 UA 版本段（CodeBuddyIDE/<ver> 与 CodeBuddy/<ver>）
const DEFAULT_DESKTOP_VERSION = '5.13.1' // 桌面端事件链版本段（官方 ideVersion = appVersion）
const CODEBUDDY_CLI_UA = 'CLI/2.63.2 CodeBuddy/2.63.2' // OAuth 设备授权流程 UA

// ===== 签到业务码（官方 5.11.3 mapCheckinStatus，按 code 判而非文案）=====
// 官方：switch(code){1001→AlreadyClaimed, 1002→NotEligible, 1003→EventEnded, default→UnknownBizError}
const CHECKIN_CODE_ALREADY_CLAIMED = 1001 // 今日已领（幂等，不算失败）
const CHECKIN_CODE_NOT_ELIGIBLE = 1002 // 该账号不参与签到活动
const CHECKIN_CODE_EVENT_ENDED = 1003 // 活动已结束

// ===== 第一方 API origin 的客户端身份头（官方 main/client-identity.js）=====
// 官方把这三个头注入到「第一方 origin」（product.json 的 endpoint）的所有请求上：
//   X-Client-Version = electron.app.getVersion()
//   X-Client-Platform = windows / macos / linux（由 process.platform 归一）
//   X-Client-Product  = product.json 的 applicationName
const CLIENT_IDENTITY_PRODUCT = 'WorkBuddy'
const CLIENT_IDENTITY_PRODUCT_GLOBAL = 'WorkBuddy-AI' // 国际版 productName；官方 toSafeHeaderValue 把空格归一成 '-'

// ===== 路径 =====
const CHAT_COMPLETIONS_PATH = '/v2/chat/completions' // 聊天唯一出站路径
const TOKEN_REFRESH_PATH = '/v2/plugin/auth/token/refresh' // access token 刷新
const REPORT_PATH = '/v2/report' // 活跃上报 / 桌面端事件上报
const MODELS_ENTERPRISE_PATH = '/console/enterprises/personal/models' // 企业模型目录（探路首选）
const MODELS_ENTERPRISE_PATH_GLOBAL = '/v2/enterprises/personal/models' // 国际版企业模型目录（实测 /v2 优先且更全；/console 为兜底）
const V3_CONFIG_PATH = '/v3/config' // 官方 IDE 配置目录（模型 + 促销）
const DASHBOARD_MODELS_PATH = '/v2/dashboard/models' // 模型探测路径（探测路之二）

// 计费域路径
const BILLING_METER_PATH_V2 = '/v2/billing/meter/get-user-resource'
const DAILY_CHECKIN_PATH_V2 = '/v2/billing/meter/daily-checkin'

// growth 域路径（挂 chatBase，无 /v2 前缀）
const BUDDY_STATUS_PATH = '/activity/growth/buddy/travel/status'
const BUDDY_DEPART_PATH = '/activity/growth/buddy/travel/depart'
const BUDDY_CLAIM_PATH = '/activity/growth/buddy/travel/claim'
const BUDDY_INFO_PATH = '/activity/growth/buddy/info'
const BUDDY_FIRST_PATH = '/activity/growth/buddy/first'
const BUDDY_AGREEMENT_PATH = '/activity/growth/buddy/agreement'
const GROWTH_STREAK_PATH = '/activity/growth/streak'
const GROWTH_REDEEM_PATH = '/activity/growth/redeem'
const LOTTERY_SUMMARY_PATH = '/activity/growth/lottery/summary'
const LOTTERY_DRAW_PATH = '/activity/growth/lottery/draw'
const GROWTH_TASKS_PATH = '/v2/activity/growth/tasks'
const GROWTH_TASKS_ACCEPT_PATH = '/v2/activity/growth/tasks/accept'
const GROWTH_TASKS_CLAIM_PATH = '/v2/activity/growth/tasks/reward/claim'
const APPEARANCE_SET_PATH = '/v2/user-asset/appearance/set'

// OAuth 路径（挂 chatBase）
// 取授权 URL。注意它挂在国内版「官网域」而不是 chatBase：上游返回的 authUrl
// 主机跟着**请求主机**走，挂 copilot.tencent.com 拿到的是 copilot.tencent.com/login，
// 再 301 到 www.codebuddy.cn/login（用户看到的是 CodeBuddy 品牌页）；
// 挂 www.workbuddy.cn 才拿到 www.workbuddy.cn/login。
// 已实测两者返回的 state 在两条域名族上都能取 token，因此只是入口品牌不同。
const OAUTH_STATE_HOST_CN = WEB_BASE_CN
const OAUTH_STATE_PATH = '/v2/plugin/auth/state' // 取授权 URL
const OAUTH_TOKEN_PATH = '/v2/plugin/auth/token' // 轮询取 token
const OAUTH_ACCOUNT_PATH = '/v2/plugin/login/account' // 取账号信息

// ===== 超时（毫秒）=====
const TIMEOUT_DEFAULTS = {
  timeoutMs: 120000, // 短 RPC 总时长上限
  headerTimeoutMs: 120000, // 聊天首字节前上限（超时后不再换号：同请求换号多半再撞慢上游）
  idleTimeoutMs: 300000, // 聊天流中空闲上限
  refreshTimeoutMs: 30000 // token 刷新 I/O 上限
}

// ===== 冷却与池参数默认值 =====
const POOL_DEFAULTS = {
  softRateMs: 600000, // 软冷却基数 600s
  softRateMaxMs: 7200000, // 软冷却指数退避封顶 2h
  notFoundCooldownMs: 60000, // 404 固定短冷却 60s
  breakerThreshold: 3, // 连续失败触发熔断阈值
  breakerCooldownMs: 1800000, // 熔断基础退避 30m
  breakerCooldownMaxMs: 21600000, // 熔断退避封顶 6h
  degradeThreshold: 5, // 连败降权阈值
  degradeCooldownMs: 600000, // 连败降权时长 10m
  degradeCooldownMaxMs: 7200000, // 连败降权封顶 2h
  maxInFlight: 3, // 单账号最大在途请求数（0=不限）
  maxInFlightGlobal: 2, // 国际版单账号最大在途请求数（国际版 WAF 风控更紧，压低并发）
  minPickGapMs: 100, // 防惊群：同账号最短重选间隔
  idleWeightPerHour: 0.5, // 闲置补偿：每小时未使用权重增量
  idleWeightMax: 5.0, // 闲置补偿权重封顶
  expiringSoonMs: 168 * 3600000, // 快过期路由窗口 168h
  sessionStickyTtlMs: 1800000, // 会话绑定 TTL 30m
  sessionStickyGcMs: 300000, // 会话绑定 GC 周期 5m
  costExploreMs: 30 * 60 * 1000 // 成本探索间隔 30 分钟（0=关停）
}

// ===== 定时任务默认排程（本地时区整点）=====
const SCHEDULE_DEFAULTS = {
  checkinHours: [9, 21], // 签到 + 余额查询
  travelHours: [9, 21], // 猫猫旅行
  activityHours: [10], // 活跃上报
  keepaliveHours: [22], // token 保活
  blackcatHours: [23], // 夜猫子补足
  growthHours: [1], // 成长任务队列（Sequential 族每日零点解锁一环，01:00 扫描+执行）
  checkinEnabled: true,
  travelEnabled: true,
  activityEnabled: true,
  keepaliveEnabled: true,
  blackcatEnabled: true,
  growthEnabled: true,
  balanceRefreshMinutes: 5, // 余额后台刷新周期（分钟）
  // 任务补领清扫：分钟级、幂等、只做 accept/claim（不跑任何行为链路）。
  // 与成长队列（小时制、跑真实对话）职责分离：队列负责「点亮」，清扫负责「把
  // 已达标的奖领掉」——后者是长期缺失的一环（积分卡在达标未领）。
  taskSweepEnabled: true,
  taskSweepMinutes: 15
}

// ===== 会话失效阈值 =====
const SESSION_DEAD_THRESHOLD = 3 // 12153 连续 N 次才永久禁用
const MAX_ROTATE = 3 // 单请求最多换号次数

// ===== 轮转退避 =====
const ROTATE_BACKOFF = {
  baseMs: 500, // 轮转退避基数（首次换号前等待）
  capMs: 8000, // 退避封顶 8s
  jitterFraction: 0.25 // ±25% 均匀抖动（打散同相位重试）
}

// ===== 连接层参数 =====
const TRANSPORT_DEFAULTS = {
  keepAliveMsecs: 15000, // TCP keepalive 探测周期 15s
  maxSockets: 64, // 单主机最大并发连接
  maxFreeSockets: 20 // 空闲连接池保留数
}

// ===== 设备令牌文件 =====
const DEVICE_TOKEN_FILE = {
  cacheTtlMs: 5 * 60 * 1000, // 文件读取缓存 5 分钟
  maxLen: 1024 // 超过 1KB 视为异常，忽略不注入
}

// ===== WAF IP 级 fail-fast =====
const WAF_IP = {
  windowMs: 60 * 1000, // 判定滑动窗 + 激活时长 60s
  threshold: 2 // 窗内不同账号命中 WAF 403 达阈值即判 IP 级拦截
}

// 网关 401（AT 被边缘网关拒绝）fail-fast 门：口径同 WAF_IP——短窗内 ≥2 个**不同**账号
// 接连被网关拒，多半是网关/边缘级拦截而非逐号失效，继续轮转只会把请求放大成 N 次 401。
const GATEWAY_401 = {
  windowMs: 60 * 1000,
  threshold: 2
}

// ===== 上下文压缩 =====
const CONTEXT_COMPRESS = {
  ratio: 0.8, // 触发压缩的占用比例：估算 token 超过模型上下文窗口 × 该比例即裁历史
  bytesPerToken: 4, // 估算口径：约 4 字节 ≈ 1 token（只用于判定是否超限，不求精确）
  minKeepTurns: 1, // 压缩下限：无论超限多少，最新一轮（当前提问）永不裁剪
  aggressiveRatio: 0.5, // 收到「上下文过长」错误后重试时的激进裁剪比例
  imageTokens: 1600 // 单张图片按固定 token 计入（避免 base64 文本被按字节高估）
}

// ===== 截断（finish_reason=length）重试 =====
const TRUNCATION_RETRY = {
  maxAttempts: 1 // 检测到「只有思考、无最终回答」后额外换号重试次数（不降档）
}

// ===== 派发地点 =====
const TRAVEL_LOCATION_ID = 4 // 古镇客栈（4 个地点收益/时长相同，无最优解）

// ===== 模型目录兜底链（catalog.js / modelsdev.js）=====
const MODELS_DEV_URL = 'https://models.dev/api.json' // models.dev 聚合目录端点（兜底第 4 级）
const MODEL_CATALOG_FILE = 'model.json' // 模型能力缓存文件名（置于数据目录，读失败静默降级）

// ===== 用量 / 积分消耗统计（usage.js）=====
const USAGE_HOURLY_KEEP_HOURS = 90 * 24 // 小时桶保留上限（90 天），超出折叠为日桶且永久保留
const USAGE_MAX_BUCKETS = 400000 // 桶数硬上限，超出时优先折叠最旧小时桶
const USAGE_FLUSH_MS = 30 * 1000 // 防抖自动落盘间隔 30s
const USAGE_HOURS_DEFAULT = 72 // 用量窗口默认 72 小时
const USAGE_HOURS_MAX = 1440 // 用量窗口上限 1440 小时（60 天）；0 表示全部历史

module.exports = {
  CHAT_BASE_CN,
  BILLING_BASE_CN,
  WEB_BASE_CN,
  ORIGIN_REFERER_CN,
  // 国际版
  GLOBAL_BASE,
  GLOBAL_CHAT_BASE,
  GLOBAL_BILLING_BASE,
  GLOBAL_WEB_BASE,
  GLOBAL_DOMAIN_HEADER,
  GLOBAL_UA_PLATFORM,
  GLOBAL_ACCEPT_LANGUAGE,
  BILLING_METER_PATH_GLOBAL,
  BILLING_METER_PATH_GLOBAL_V2,
  DAILY_CHECKIN_PATH_GLOBAL,
  DAILY_CHECKIN_PATH_GLOBAL_V2,
  ORIGIN_REFERER_GLOBAL,
  DEFAULT_CLIENT_VERSION,
  DEFAULT_CLI_VERSION,
  DEFAULT_IDE_VERSION,
  DEFAULT_DESKTOP_VERSION,
  CODEBUDDY_CLI_UA,
  CHECKIN_CODE_ALREADY_CLAIMED,
  CHECKIN_CODE_NOT_ELIGIBLE,
  CHECKIN_CODE_EVENT_ENDED,
  CLIENT_IDENTITY_PRODUCT,
  CLIENT_IDENTITY_PRODUCT_GLOBAL,
  CHAT_COMPLETIONS_PATH,
  TOKEN_REFRESH_PATH,
  REPORT_PATH,
  MODELS_ENTERPRISE_PATH,
  MODELS_ENTERPRISE_PATH_GLOBAL,
  V3_CONFIG_PATH,
  DASHBOARD_MODELS_PATH,
  BILLING_METER_PATH_V2,
  DAILY_CHECKIN_PATH_V2,
  BUDDY_STATUS_PATH,
  BUDDY_DEPART_PATH,
  BUDDY_CLAIM_PATH,
  BUDDY_INFO_PATH,
  BUDDY_FIRST_PATH,
  BUDDY_AGREEMENT_PATH,
  GROWTH_STREAK_PATH,
  GROWTH_REDEEM_PATH,
  LOTTERY_SUMMARY_PATH,
  LOTTERY_DRAW_PATH,
  GROWTH_TASKS_PATH,
  GROWTH_TASKS_ACCEPT_PATH,
  GROWTH_TASKS_CLAIM_PATH,
  APPEARANCE_SET_PATH,
  OAUTH_STATE_HOST_CN,
  OAUTH_STATE_PATH,
  OAUTH_TOKEN_PATH,
  OAUTH_ACCOUNT_PATH,
  TIMEOUT_DEFAULTS,
  POOL_DEFAULTS,
  SCHEDULE_DEFAULTS,
  SESSION_DEAD_THRESHOLD,
  MAX_ROTATE,
  TRAVEL_LOCATION_ID,
  ROTATE_BACKOFF,
  TRANSPORT_DEFAULTS,
  DEVICE_TOKEN_FILE,
  WAF_IP,
  GATEWAY_401,
  CONTEXT_COMPRESS,
  TRUNCATION_RETRY,
  MODELS_DEV_URL,
  MODEL_CATALOG_FILE,
  USAGE_HOURLY_KEEP_HOURS,
  USAGE_MAX_BUCKETS,
  USAGE_FLUSH_MS,
  USAGE_HOURS_DEFAULT,
  USAGE_HOURS_MAX
}