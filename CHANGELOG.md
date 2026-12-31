# 更新日志

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [2.5.1] - 2027-01-01

安全清理：旧版渠道打包产物中的微信开放平台 AppID 已不在当前源码与发布产物中，GitHub 密钥扫描告警已关闭。

### 安全

- **关闭 GitHub 密钥扫描告警**：`Tencent WeChat API App ID` 来自 2.4 之前旧打包文件 `server/channels/business.mjs` 的历史提交；该文件已在渠道插件化重构中删除，当前 `main` 源码与发布产物都不含该 AppID。该值只是微信扫码登录的公开应用标识，不是私密密钥，告警已按误报关闭
- **保留旧渠道包移除校验**：`verify-channels.js` 继续拦截 `server/channels/business.mjs` 等旧产物回流

## [2.5.0] - 2026-12-29

渠道稳定性与工具调用专项：Trae 全量切到 chat_v3 智能体通道并补齐工具调用，豆包工作修复测试残留会话、人工验证误触发与 Cookie 轮换丢失，WorkBuddy 修好登录终局失败卡「等待中」与死号不提示重登；README 与界面文案补上豆包渠道说明。

### 新增

- **Trae 工具调用**：chat_v3 的 `create_agent_task` 不把 `mcp_tool_list` 交给模型，改为提示桥接——把工具清单和 `<opencode_tool_call>{"name":..,"input":..}</opencode_tool_call>` 格式写进系统提示，响应侧从流式文本中拆出桥接块还原成标准 `tool_calls`（支持 `tool_choice`、`parallel_tool_calls=false`，半截标签缓冲，坏块原样当文本）；模型写代码 + `execute_code` 工具调用 + 回传结果三轮验证通过
- **豆包渠道说明**：README 简介、应用内教程、模型来源页与仓库简介补充豆包工作的登录方式、桌面端请求形态、多号轮转 / 并发闸门、人工验证窗口与测试不残留会话等说明

### 修复

- **Trae 全模型统一切 chat_v3**：旧 SOLO 端点 `llm_utils_chat` 被上游整族封锁（`4011 access_rejected`，与账号无关），`kimi-k3.2-flash` 等全部模型改走 `create_agent_task`（`agent_type/function=chat_v3`、`mode_type=0`、`is_solo_mode=false`、`session_type=chat`）；`history` 收尾正文与 `thought` 增量按已发内容对齐，不再重复吐同一段回答
- **Trae access_rejected 不再误判账号限流**：接口族级 4011 只换号、不冷却账号、不记熔断、不标模型不可用，并给出「接口族被拒，与账号限流无关」的准确报错；`4001 config item is empty` 只记该模型不可用，不动账号状态
- **WorkBuddy 登录不再卡「等待中」**：OAuth 轮询遇到终局失败（state 过期、uid 非法、企业空间令牌被拒）返回 `done:true, ok:false` 与原因，渠道账号页、账号池页与引导页直接显示失败原因并停止等待
- **WorkBuddy 企业空间会话**：`token_source=enterprise_switch` 的令牌落盘前用最小 chat 请求实测，确认 `401 invalid_token` 就拒收并提示先退出企业空间再重新登录；已落盘的死号在停用原因里写明企业空间成因
- **WorkBuddy 边缘 HTML 401 分型处置**：带 `invalid_token` 声明的 401 是鉴权层否决令牌，走 refresh 求证，refresh 确认吊销就禁用账号并提示重新登录；不带 `invalid_token` 的仍按请求形态风控短退避 30 秒
- **豆包测试残留会话**：渠道测试 / 启动巡检标记 `ephemeral`，不进会话复用登记、结束即删上游会话；复用会话覆盖或出错时连带删除旧的豆包服务端会话，侧边栏不再堆重复的「ping测试」
- **豆包人工验证误触发**：请求 `fp` 改为与 Cookie 里的 `s_v_web_id` 严格一致、查询参数补随机 `web_tab_id`、chat 请求头补 `Accept` / `Agw-Js-Conv: str, str` / `last-event-id` / `x-flow-trace`；默认最小请求间隔 1.5 秒（`DOUBAO_MIN_GAP_MS` 可调）；`ready()` 与模型目录缓存从 60 秒延长到 10 分钟，减少重复握手
- **豆包 Cookie 轮换与登录态失效**：`Set-Cookie` 轮换的 Cookie 回写凭据文件；Cookie 归一化去前导点、同名轮换只保留最新一份，避免拼出两条同名 Cookie；登录态失效停用时顺手清掉「需验证」标记，账号全停用给出明确原因

### 文档

- README 简介与「账号渠道」章节加入豆包工作；修正快速开始、连通性测试与 Auto 策略里仍写「渠道账号 → 模型」等旧入口路径；常见问题新增豆包「去验证」处理
- 应用内「使用教程」与「模型来源 → 来源配置」渠道清单补上豆包工作；`AGENTS.md` 目录说明与 `package.json` 描述同步

### 测试

- `npm test` 全部套件通过，`npm run test:e2e` 60 / 60 通过
- 7 个渠道模型（workbuddy / workbuddy-global / trae ×2 / doubao ×3）写代码 + 工具调用联合检测 35 / 35 通过

## [2.4.1] - 2026-12-22

全渠道稳定性专项：Trae、WorkBuddy（国内版/国际版）、Qoder（国际版/国内版）、豆包工作逐一加固，重点修复风控误判、会话吊销、限流分级与人工验证误触发，并统一补齐界面验证入口与模型状态刷新。

### 全渠道优化

- **豆包工作**：请求身份对齐豆包桌面客户端 2.41.16（`aid=582478`、桌面平台参数、`pc_version` / `runtime_version`、`SamanthaDoubao` UA、`verify_<device_id>` 指纹、本地权限声明与完整 `option/ext`），并自动读取本机客户端版本，解决模型测试一测就触发人工验证的问题；验证窗口改为复用账号保存的同一会话 Cookie 同步；单号并发设置在请求链路真正生效；人工验证状态持久化，渠道账号页与模型来源页都提供明确验证入口
- **Trae**：新增新版 agent-v3（`create_agent_task`）通道，修复新登录凭据走旧 SOLO 接口必回 4011 的问题，`deepseek-v4.1-flash-1214` 恢复可用；4011 明确按账号级限流分级冷却并换号，不再轮换设备号反复撞上游；登录与聊天统一使用本机真实设备指纹，客户端版本对齐官方 0.1.61
- **WorkBuddy 国内版**：OAuth、换证、账号查询和聊天全链路对齐官方 5.13.1 桌面端请求形态——OAuth 改用桌面端 RPC 头族并补齐授权链接 `platform` / `version` / `loginSessionId`，CN chat 收紧为官方极简头集，默认聊天域名切回 `www.workbuddy.cn`；修复首轮 200 后会话被吊销、边缘网关 HTML 401 误伤健康账号、11133 偶发参数错误
- **WorkBuddy 国际版**：保持既有 CommonHeaders 形态，补齐 `X-No-Enterprise-Id` 与固定 `X-Domain` 声明，继续走入口故障切换
- **Qoder 国际版/国内版**：订阅或余额不足的业务帧（带 `pricingUrl`）改为可读的 429 `QUOTA` 错误，记账号冷却并自动换号，不再被误报成 502 网关故障
- **渠道通用**：模型测试成功后同步清理「不可用」标记并重新加载模型目录；渠道设置改为弹窗即时保存；补齐豆包验证状态提示与窄屏适配

### 修复

- **豆包模型测试必触发人工验证**：旧请求使用网页端 `aid=497858`、`web_platform=browser` 且缺少桌面端版本/运行时参数，被上游风控判定为非客户端请求；现与豆包 APP 实际请求参数、请求头、请求体保持一致
- **Trae 4011 误判设备限流**：聊天设备号固定使用登录时登记的 `device_id`，避免头体不一致；账号级限流按 60 秒起分级冷却并换号
- **WorkBuddy 会话吊销与误禁号**：国内版不再发送官方桌面端不发的头；HTML 401 只判软限流，不再把健康账号打成失效
- **Qoder 额度不足被当网关错误**：现在返回明确配额错误并换号，不污染模型健康状态

### 测试

- `npm test` 全部套件通过，`npm run test:e2e` 60 / 60 通过
- 豆包 `deepseek-v4-1-flash` 与 `minimax-m4` 各连续 10 次模型测试全部通过，验证标记自动清除
- Trae、WorkBuddy、Qoder 渠道回归用例同步更新并通过

## [2.4.0] - 2026-12-22

界面重构（模型管理并入「模型来源」、侧边栏一级平铺、窄屏适配），并补上 WorkBuddy 入口故障切换与 Trae / 豆包的限流分级与选号调度。

### 新增

- **WorkBuddy 入口故障切换**（`server/workbuddy/entry-failover.js`）：国内版前门 `www.workbuddy.cn` / `copilot.tencent.com` 出现基础设施类错误（DNS / 建连失败、408 / 502 / 503 / 504）时，同一请求换备用入口 `wb.tencentbuddy.com` 重发一次。每个入口独立熔断：60 秒内 3 次失败熔断 15 秒，熔断期内每次失败拉到 30 / 60 / 120 秒，一次成功全部清零。鉴权、额度、参数类错误不换入口；正文 `retry_policy.retry=false` 不换；首字节超时不换（那多半是上游慢，不是入口坏）
- **Trae 限流冷却分级**：429 / 4011 从「一律锁 1 小时」改为 60 秒 → 2 分钟 → 5 分钟 → 15 分钟 → 1 小时封顶，10 分钟内再命中算连续、成功一次清零；有 `Retry-After` 就按它来并夹在 60 秒到 6 小时之间；冷却只延不缩
- **Trae 熔断半开**：熔断到期后只放一个探测（60 秒占位），其余并发仍按熔断处理；探测失败立即按下一档重开，成功清零
- **Trae 防惊群与续期退避**：默认 `order` 策略下，100 毫秒内刚派发过的号先让位，全都用过才退化为「最久没派发」；续期失败按 60 秒起逐级加倍退避（封顶 10 分钟），退避期内沿用旧令牌
- **Trae 成功率改指数滑动平均**：早期抖动过的号不再被永久降权
- **豆包选号与冷却**：候选按在途数、再按最近派发时间排序，取前 5 随机打散；冷却只延不缩

### 调整

- **模型管理从「渠道账号」搬到「模型来源」**：「模型来源」拆成四个标签页 —— 来源配置（默认）/ 渠道目录 / 已开启模型 / Auto 策略，标签页写进地址，可深链、可前进后退；「渠道账号」只管账号，留一个「管理模型」入口
- **侧边栏改一级平铺**：9 个入口排成一条，去掉分组折叠；顶栏每页加一句话说明；一级页面不再显示返回箭头（只留给二级页面）
- **窄屏适配**：配置行、规则行、账号行、模型行在窄窗口下放不下就换行，不再溢出卡片；状态面板「最近请求」五列一屏放得下；提示条改贴内容区底部，不再遮挡顶部标签页与工具条
- **测试实例开关**：`AIROUTE_DISABLE_STARTUP_SWEEP=1` 时跳过启动巡检；网页版地址带 `?port=` 时记住端口（桌面端不受影响）

### 修复

- **渠道源行说明被截断**：来源配置里「开关 / 测试 / 巡检在『渠道目录』标签页」这类整句说明不再被省略号吃掉
- **窄屏模型名竖排**：模型行五列放不下时，模型名不再被挤成一字一行
- **切回「模型来源」目录空白**：渠道模型组件改为自管加载（`onMounted` / `onActivated`），不再依赖父页 ref
- **离开「渠道账号」页报错**：清掉删除模型 Tab 时残留的 `stopModelTests()` 调用

### 测试

- 新增 `test-channel-stability`（30 项）：入口切换判据与熔断档位、Trae 分级窗口与 `Retry-After` 夹紧、429 冷却后换号、4011 用尽后锁模型、熔断半开、成功率 EMA、豆包选号与冷却
- `npm test` 全绿；`npm run test:e2e` 60 / 60

## [2.3.1] - 2026-12-21

WorkBuddy 国内版聊天请求头对齐官方桌面端真机形态，修复多带头导致的会话吊销；补齐边缘 401 与 11133 偶发参数错误的容错。

### 修复

- **CN chat 头对齐官方真机**：国内版 `/v2/chat/completions` 不再发送 `Origin` / `Referer` / `Accept-Language` / `X-Machine-ID` / `X-Session-ID` 五个官方桌面端不发的头（依据 workbuddy2api-panel 5.9.3/5.11.3 真机抓包与 TraeWorkAssistant 018e99b 真机复现）。此前多带这些头会被上游判为「非真实客户端」，首次 200 后整个会话被吊销（`invalid_token` / `Session has been revoked`）、刷新令牌连带作废。国际版头集不动。
- **边缘网关 HTML 401 不再误伤账号**：APISIX / openresty 返回的 HTML 401 是请求形态被风控拒绝，不是凭证失效，改判软限流（换号重试），不再判为会话失效把健康账号打成终态。
- **11133 模型参数被拒同号重试一次**：这是上游偶发错误（稍后重放即成功），此前按请求级错误直接抛出。现在同账号重试一次（保住账号级前缀缓存），仍失败才按请求级错误返回；全程不罚号、不换号。

### 调整

- **本地源码运行数据目录隔离**：`dev` / `dev:isolated` 改用仓库下 `.dev-data/`，与安装版 `%APPDATA%\aiRoute\data` 分开，避免本地测试服与安装版共用同一批账号、互相顶掉登录态。启动前自检，检测到共用即退出；确需共用设 `AIROUTE_ALLOW_SHARED_ACCOUNTS=1`。打包版不受影响。

### 测试

- `test-workbuddy` 302 → **305** 项：新增 CN chat 头集、边缘 HTML 401 分类、11133 同号重试用例。
- `test-channels` 13 → **14** 项；新增 `test-dev-data-guard`（数据目录隔离自检）；全套 16 套件与 e2e 冒烟通过。

## [2.3.0] - 2026-12-17

渠道模型列表只保留此刻真能调通的模型；Trae 的 4011 假限流会自动换设备号恢复，不再把账号冷却到第二天。

### 新增

- **渠道模型可用性巡检**：启动后自动对所有已开启的渠道模型逐个发一次真实短对话，只有调用成功的才留在 `/v1/models` 和渠道源 `models.json`；调不通的记入 `unavailableModels` 并从模型目录隐藏，下次巡检成功自动放回。手动关闭的模型不参与，也不改任何开关
- **「刷新可用模型」按钮**：渠道「模型」页可手动立即巡检（`POST /api/channels/models/sweep`），显示已检查 / 可用数量；失败模型带「不可用」标签与原因，分组计数也会标出

### 修复

- **Trae 4011「账号都在某模型上受限」**：这是上游按 `X-Device-Id` 判的假限流，不是账号或模型真的没额度。现在收到 4011 会在同账号内自动换随机 16 位设备号重试，最多 20 次；成功通过的设备号写入凭据 `chat_device_id` 并复用，登录用的 `device_id` 保持不动
- **4011 / 429 不再打死整个账号**：改为按账号×模型记软限流（1 小时），同一账号换别的模型仍可用；429 不再计入账号熔断。1005 / 4008 的额度冷却仍到次日 04:00

### 测试

- `test-channels` 13 → **14** 项：新增模型可用性巡检用例（成功保留、失败隐藏、手动关闭的模型不参与、成功后恢复）
- `test-trae-relay` 22 → **23** 项：新增「4011 自动换设备号：轮换成功才落盘，下次沿用同一设备号」异步用例
- 全部套件通过：`test-workbuddy`、`test-update`、`test-channels`、`test-channel-plugins`、`test-channel-auto-tasks`、`test-qoder-optimizations`、`test-trae-credits`、`test-trae-relay` 23、`test-version-sync`、`test-auto-strategy`、`test-model-health`、`test-failure-class`、`test-account-health`、`test-config-io`、`test-token-breakdown`、`verify-channels`，e2e 冒烟 60/60

## [2.2.7] - 2026-12-16

新增「豆包工作」内置账号渠道，并在面板里把登录窗口的行为讲清楚：豆包由插件自己拉起专用 Chrome 窗口完成登录，不再把用户送去系统默认浏览器。

### 新增

- **豆包工作渠道插件**（`doubao`，展示名「豆包工作」）：完整实现登录、模型目录、对话流式/非流式、图片输入、额度与每日签到，通过浏览器登录窗口抓取 Cookie（独立 Chrome 配置 + 调试端口），与其它渠道一样作为内置插件随应用分发
- **渠道登记**：插件清单、渠道设置、自动签到任务、CLI 登录与面板渠道列表都纳入 `doubao`

### 修复

- **豆包登录后一直显示等待授权**：登录窗口开在专用 Chrome 里，前端却又用系统默认浏览器打开了同一个链接，两边 Cookie 不互通，用户永远停在访客态。现在不再打开系统浏览器，提示改为「在专用 Chrome 窗口里完成登录」
- **专用窗口启动失败/超时无反馈**：`startLogin` 现在会返回 `error` / `timeout` 阶段与原因，面板直接显示，不再无声等到 5 分钟

### 测试

- `verify-channels` 与 `test-channel-plugins` 纳入 doubao：插件清单、面板渠道、CLI 登录与签到能力断言

## [2.2.6] - 2026-12-10

对齐上游两个反代项目的风控与渲染修复：账单请求补上和对话请求一致的设备身份，流式输出剪掉上游残留的 DSML 闭标签乱码。

### 修复

- **账单请求缺设备身份头**：`billingHeaders()` 原来是 `httpClient` 里唯一不带 `X-Machine-ID` / `X-Session-ID` 的第一方请求。同一个 token 在对话链路带设备身份、在账单链路却是「无设备身份」，上游会把这种不一致当成账号异常。现在和 `commonHeaders()` 用同一套 `deriveAccountStableID(uid, kind)` 按账号派生，无 uid 时不臆造（参照 workbuddy-manager 的账单设备头补丁）
- **流式输出残留 DSML 闭标签**：上游吞掉包裹头后，正文里偶尔只剩一行孤立的 `</...DSML...>`，客户端会空转或显示两行乱码。现在在流式 repair 层逐行剪掉「整行只有 DSML 闭标签」的残片；正文里引述闭标签（如「收尾写成 ... 就行」）逐字节保留；末行疑半截闭标签先 hold 到收尾再判，避免跨 chunk 切断正文（参照 workbuddy2api-panel #346）

### 测试

- test-workbuddy 293 → 300 项：新增账单设备头 2 项（同账号同值 / 无 uid 不臆造）与 DSML 残片 5 项（整行剪除 / 真实形态 / 正文引述保留 / 完整块仍还原 tool_calls / Feed+Flush 计数）

## [2.2.5] - 2026-12-04

渠道模型看得清了：用量里能看到 Trae 的积分（从账号余额差出来），模型列表按渠道分组，每个模型标出积分价签、上游协议、订阅与限免，上下文档位和推理档位可以直接在面板切，切的是真的会下发给上游的那一档。

### 新增

- **渠道模型按渠道分组展示**：「模型来源」页的模型列表按 `trae/` `qodercn/` `workbuddy/` 这些 id 前缀分组，组标题写渠道名与数量；模型行只写模型名，不再带「trae · 」前缀（同名模型靠分组区分）
- **积分价签与实测汇率**：有上游价目表的渠道（Trae、WorkBuddy 两区）显示目录里的 `consumption_rate` 倍率，活动价生效时同时标出原价；Qoder 上游没有任何模型价目表，改用近 30 天「实扣积分 ÷ token」的实测汇率，两种口径在文案上分开写，不混成一个数
- **上游协议说明**：模型行标出它挂的上游通道（`solo_agent` / `chat_v3` / `builder_v3` 等），鼠标悬停给出中文含义
- **上下文档位快选**：从上游声明的档位里选（Trae 读 `context_window_tokens` 的 dev / max，WorkBuddy 读 `contextWindow.supportedLengths`，Qoder 声明单档），选中后真的发给上游。Trae 选 max 档会发 `is_max_mode` / `context_window_size` / `prompt_max_tokens` 三件套，已用抓包核对
- **推理档位快选**：「模型来源」页每个模型一个下拉，选中即写渠道源并持久化，不再需要打开编辑弹窗改整份模型清单
- **单模型档位接口**：`PUT /api/channels/model-effort` 与 `PUT /api/channels/model-context` 只改渠道源里那一个模型，不走整份 `PUT /api/providers`，避免把脱敏字段回写或覆盖并发改动；越界档位直接 400 并回带可选值

### 修复

- **Trae 缓存与积分字段读错**：Trae 的 `token_usage` 用的是 Anthropic 口径（`cache_read_input_tokens` / `cache_creation_input_tokens`），原来读 OpenAI 的 `prompt_tokens_details.cached_tokens`，永远取到 0。现在两个口径都认。上游本来就不回报逐请求积分与缓存命中，所以日志里 `credits` 仍为空、缓存仍为 0——这是真实值，不是漏接
- **Trae 的积分改为余额分摊**：积分唯一可靠来源是账号余额差分（`balanceCredits`），现在把渠道级当日积分按 token 占比摊到各模型行，用量页的模型维度能看到估算消耗，各模型合计与账号级余额差一致
- **Qoder 上下文从不进请求**：`buildAsk` 一直没设 `contextWindow`，`wasm.js` 里那行 `parameters.context_length` 永远不生效。补上并按上游声明档位归一，未声明的档位不发
- **WorkBuddy 上下文档位写入不生效**：它读的是启用清单（`server-config.json` 的 `workbuddy.enabledModels`）而不是 `models.json`，改档位后要同步启用清单才生效
- **选中的档位被目录同步覆盖**：`syncChannelProvider` 合并旧配置时原来只保留显示名与推理档位，现在把用户选中的 `maxContext` 一起保留，否则每次刷新都被目录值冲掉
- **连通性测试测的不是选中的档**：`/api/channels/test` 原来不带 `maxContext`，现在带上渠道源里选中的值
- **WorkBuddy 积分倍率传不出来**：`normalizeModelRate` 返回的是字符串，`Number.isFinite` 判恒假，WorkBuddy 的价签一直是空。改为先转数字再判

### 调整

- **「模型来源」页排版**：模型行改成单行网格（模型名 + 标签 + 「上下文」「档位」两个带标签的下拉 + 测试 / 切换），下拉不再竖排堆叠把行高撑到两倍
- **Trae 的推理档位下拉标注不生效**：Trae 上游实测忽略 `reasoning_effort`（各档 reasoning_tokens 无差异、非法值也照常 200），下拉保留但悬停写明「该渠道上游不认档位字段，切了也不生效」
- **文档与文案跟着渠道现状走**：README、应用内「使用教程」、`channels` 技能文档里「渠道包 / 十家免费账号 / LobsterAI」的表述统一改成现在的五家账号渠道（Trae、Qoder 国内版 / 国际版、WorkBuddy 国内版 / 国际版）；教程页新增「渠道账号」「模型来源」两节与两个常见问题

### 测试

- `test-channels` 11 → **13** 项：上下文档位只收上游声明的档（越界回绝并回带可选值）、连通性测试带上渠道源选中的档位
- `test-qoder-optimizations` 11 → **13** 项：档位表里声明几档就列几档、上下文窗口进 wire（未声明的档不发 `context_length`）
- `test-trae-relay` 20 → **21** 项：目录解析带出 `contextOptions`
- `test-workbuddy` 292 → **293** 项：`contextOptionsOf` 按 `CONTEXT_SAFE_CAP` 钳制
- 全部套件通过：`test-workbuddy` 293、`test-update` 46、`test-channels` 13、`test-channel-plugins` 13、`test-channel-auto-tasks` 12、`test-qoder-optimizations` 13、`test-trae-credits` 20、`test-trae-relay` 21、`test-version-sync` 9、`test-auto-strategy` 21、`test-model-health` 15、`test-failure-class` 12、`test-account-health` 14、`test-config-io` 7、`test-token-breakdown` 8、`verify-channels` 8，e2e 冒烟 60/60

## [2.2.4] - 2026-12-01

移除收款码：README 与应用内「使用教程」页不再展示打赏二维码，仓库里的图片文件一并删除。已发布版本的安装包内容不变（git 历史与旧 Release 均保留原样）。

### 调整

- **移除打赏二维码**：删掉 `assets/donate.jpg` 与 `app/renderer/src/assets/donate.jpg`，`README.md` 打赏段落与「使用教程」页顶部的打赏区域、样式与图片引用一并清理

## [2.2.3] - 2026-12-01

模型面板标出「需订阅」与「限时免费」：Trae 目录按 `identity_list` 判断哪些模型把免费身份排除在外，WorkBuddy 按 `/v3/config` 的 `modelPromotions` 判断当期免费活动，不再靠积分估猜。另修复客户端版本同步的三处旧问题（Qoder 读错安装目录、定时器实际不重刷、兜底版本号落后十几个版本）。

### 新增

- **Trae 模型「订阅」标记**：目录响应的 `display_contact_config.access.data.identity_list` 是官方模型级身份白名单，值域与客户端枚举 `Free=0 / Pro=1 / ProPlus=2 / Ultra=3 / Trial=4 / Lite=5 / Express=100` 完全对应。`glm-5.4`、`kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`qwen4-max` 的白名单是 `[5,1,2,3,100]`——**没有 Free**，免费账号调用会被上游判异常并冷却；其余 34 个模型含 0。面板与分析接口据此打「订阅」标签（`need_subscription` / `needSubscription`），免费账号不再靠试错发现用不了
- **WorkBuddy 模型「限免」标记**：国内版 `/v3/config` 的 `data.modelPromotions` 里 `hy4flash-free` 有当期活动（`badge.label="限时免费"`、`discount.factor=0`）。此前 `fetchV3ConfigModels` 直接丢弃这段，面板自然看不到。现在解析促销并按 `schedule`（日期窗 + `daily` 时段窗，东八区）判断**当前是否生效**再打标（`limited_free` / `limitedFree`）。只看 `enabled` 不够——`space-bunny` 的活动 10 月就过期了，`enabled` 仍是 true

### 修复

- **Qoder 本机版本读错目录**：`readQoderLocalVersion` 读的是 `%LOCALAPPDATA%\Qoder\Qoder Launcher\state.ini`（老残留，`targetVersion=0.4.11`），真实安装是 `Qoder CN\Qoder CN Launcher\state.ini`（`0.5.17`）。两个文件并存，所以症状是「能读到值但是假的」——`latest.yml` 拉取失败时会假装本机是 0.4.11。改为双候选、新装优先
- **版本同步定时器实际不重刷**：`start()` 里 `setInterval(refresh, 24h)` 与 `refresh` 内部的 `lastAt` 闸门错开几秒（`lastAt` 是刷新完成时刻，晚于 `start()`），到点必早退且不更新 `lastAt`，实际变成每 48 小时刷一次。定时器改为 `refresh({ force: true })`
- **兜底版本号落后**：`3.4.9 / 2.3.97430`（Trae）与 `0.4.11 / 0.5.3`（Qoder）都是几个月前的值。读不到本机 `product.json` 又拉不到官网时，登录链接会带上一个不存在的版本号——这是明显的非官方客户端特征。现升到 `3.4.28 / 2.3.110868` 与 `0.5.21`
- **月初必红的测试采样点**：`test-workbuddy` 的「状态面板五档口径」用例把采样时间写死在本月 2 号 12:00，每月 1~2 号该时刻在未来、按日桶只累加 `<= now` 的请求，算出 0 而期望 2。改用「当前时刻」取点

### 调整

- **面板标签统一走渠道出口**：插件渠道的 `need_subscription` / `limited_free` 与 WorkBuddy 的 `limited_free` 都从 `publicModelRows` 与 RPC `model.list` 输出，面板 `Channels.vue` 两处（已开启模型 / 全量目录）复用同一对标签样式，不各写一套判据

### 测试

- `test-workbuddy` 288 → **292** 项：`promoScheduleActive` 日期窗 / 跨零点时段窗 / 非上海时区 / 无日程 4 项，`limitedFreeMapOf` 只收 `factor=0` 且在期（过期 `space-bunny`、折价 `glm-5.2`、禁用、非 discount 类型均排除），`fetchV3ConfigModels` 本地 HTTP 端到端打标，`getEnabledModelsWithEfforts` 透传
- `test-version-sync` 7 → **9** 项：Qoder 新装目录优先于老残留（造两份 `state.ini` 断言取 `0.5.17` 且 `latest.yml` 失败时回落本机真实版本）、`refresh({ force })` 绕过 24h 缓存闸门
- `test-trae-relay` 断言随兜底版本同步（`plugin_version=2.3.110868`、`x_app_version=3.4.28`）
- 全部套件通过：`test-workbuddy` 292、`test-update` 46、`test-channels` 11、`test-channel-plugins` 13、`test-channel-auto-tasks` 12、`test-qoder-optimizations` 11、`test-trae-credits` 20、`test-trae-relay` 20、`test-version-sync` 9、`test-auto-strategy` 21、`test-model-health` 15、`test-failure-class` 12、`test-account-health` 14、`test-config-io` 7、`test-token-breakdown` 8、`verify-channels` 8，e2e 冒烟 60/60

## [2.2.2] - 2026-11-17

签到按官方业务码判定、出站请求补齐官方客户端身份头：WorkBuddy 签到现在读业务码而不是猜文案，上游换个说法不再误报失败；发往第一方域的所有请求补上 `X-Client-Version` / `X-Client-Platform` / `X-Client-Product`，客户端版本号从 5.5.4 对齐到已安装的 5.11.3。Trae 签到补 `req_source` 与官方错误码分类。

### 修复

- **WorkBuddy 签到只认文案**：原来匹配 `msg` 里的「已签到 / already」，上游换个说法就报 `code=1001 msg=...` 失败。改为按官方 `mapCheckinStatus` 的码判——1001 今日已领（幂等，不算失败）、1002 该账号不参与、1003 活动已结束，文案只作兜底
- **没有 `code` 字段被当失败**：官方是 `code && code!==0` 才进错误分支，响应里没有 `code` 算成功；此前 AiRoute 会把它报成失败
- **Trae 漏认官方鉴权码**：原来只认 `1001`，官方 IDE 3.4.20 的分类表里 `1002` 同样是鉴权失败，漏了就不会提示「重新登录」而只报「签到失败」。现在 1001 / 1002 归一到同一处置（1001 有真机抓包为证，两个都保留），另补 `9090` 活动不可用、`9102` 未签到、`4001` 参数异常，`9090` 归到「未开通」而不是报错

### 调整

- **补第一方域身份头**：官方 `main/client-identity.js` 把 `X-Client-Version`（应用版本）、`X-Client-Platform`（windows / macos / linux）、`X-Client-Product`（国内 `WorkBuddy`、国际 `WorkBuddy-AI`）注入到第一方 origin 的**所有**请求上。后两个是 5.11 才新增的，缺了就是明显的旧客户端特征。chat / refresh 走 `commonHeaders`、签到与余额走 `billingHeaders`，两处都接上；产品名按国内 / 国际分别取值，渠道派发与账号选择逻辑未动
- **客户端版本 5.5.4 → 5.11.3**：UA 的 `WorkBuddy/<ver>`、`X-IDE-Version`、`X-Client-Version` 同源，落后 5 个小版本会造出「UA 旧、头新」这种真实客户端不存在的组合，比不加更显眼。桌面事件链版本（`DEFAULT_DESKTOP_VERSION`、`tasks.js`）同步到 5.11.3（官方 `ideVersion = appVersion`）
- **Trae 领取请求补 `req_source`**：官方 `mb()` 对 status 与 claim 都发 `{req_source:1}`，此前 claim 发 `{}`

### 测试

- `test-workbuddy` 280 → **288** 项：签到分类 3 项（按码幂等、不参与、活动结束，含「无 code 也算成功」）、身份头 5 项（国内 / 国际产品名、平台归一、版本跟随）
- `test-trae-credits` 18 → **20** 项：1002 鉴权别名、官方码常量
- 全部套件通过：`test-workbuddy` 288、`test-trae-credits` 20、`test-update` 46、`test-channels` 11、`test-version-sync` 7、`test-channel-plugins` 13、`test-trae-relay` 20、`test-qoder-optimizations` 11、`verify-channels` 8，e2e 冒烟全过

## [2.2.1] - 2026-11-13

请求失败自动换模型、用量页重做：一个渠道连不上就换同渠道其它模型、再换下一个渠道，不用手动切换；用量统计合并概览，可按「渠道 · 账号 · 模型」看逐日 Token / 缓存命中 / 积分 / 100 积分≈Token，折线图悬停给出具体数值。

### 修复

- **概览整页为 0**：概览调用了不存在的 `getTokenStatsScopes`（导出名是 `getTokenScopes`），异常被空的 `catch` 吞掉，三个请求一个都没发出去，页面永远显示空数据。合并页面后这条调用链已删除
- **渠道名大小写**：老日志里的 `WorkBuddy/xxx` 与新版 `channels/workbuddy/xxx` 归一到同一渠道，同一个账号的历史不再被拆成两条线
- **折线把「没有数据」画成 0**：`Number(null) === 0`，缺数据的日期会掉到基线；现在按断点断开（今天 / 昨天这种小时粒度尤其明显）
- **模型失活后不再整个请求报错**：失活的模型从候选里剔除，请求继续用下一个模型；只有在所有候选都失活时才返回「已失活」提示

### 新增

- **失败自动切换**：一条请求按「当前模型 → 同渠道其它模型 → 其它渠道（按策略分）→ 兜底模型」依次尝试，连接失败 / 超时 / 被限流都自动换下一个，不再整个请求失败等人工切换；同渠道全挂才换渠道，换模型总耗时超过 120 秒才放弃
- **概览 + 用量统计合并**：`/usage` 只剩「用量统计 / 请求日志」两个 Tab，`/logs`、`/token-stats` 仍自动重定向
- **渠道·账号·模型三级明细**：新增 `byEntry` 维度，逐日记录 Token / 输入 / 缓存读 / 缓存写 / 请求数 / 积分；`/api/token-stats/breakdown?days=N` 一次返回最近 N 天
- **历史回填**：升级后首次启动从请求日志回填近 30 天三级明细（只回填一次，标记存进统计文件），不用等新数据累积
- **四张可悬停折线图**：每日 Token、缓存命中率、积分消耗、每 100 积分≈Token；鼠标移动给出竖线与每条序列在该时间点的具体数值，渠道 → 账号 → 模型逐级下钻
- **明细表**：当前时间范围下每组「渠道·账号·模型」的请求数、Token、输入、缓存读/写、命中率、积分与换算比，带合计行

### 调整

- **Auto 优先用激活模型**：客户端发 `auto` 时，尝试链的第一位就是「模型来源」里激活的模型，挂了再按策略往下走；激活模型本身是 `auto` 时保持原来的纯策略行为（此前 auto 完全无视激活模型，切换了也不生效）
- **时间维度扩容**：今天 / 昨天 / 近 3 天 / 近 7 天 / 近 30 天，时间维度单独占一行；今天与昨天按小时出 24 个点（三级明细新增按小时桶，只保留最近两天），其余按天
- **筛选条上移**：时间范围与渠道 / 账号 / 模型筛选放到汇总卡上方单独成条，清空按钮与提示文字重排
- **四张折线图带数字**：卡片右上角给区间合计（缓存命中率是加权值、换算比是综合值），图例上每条线后面直接跟该线的区间合计，图表照旧保留
- **账号显示真名**：日志与用量两张页面的账号列显示账号昵称（手机号 / 邮箱），不再显示 uid 前 8 位 —— 原因是取 WorkBuddy 昵称时调了运行时实例上并不存在的 `listAccounts`，异常被吞掉后一直走 uid 兜底；Trae / Qoder 的账号名走同一条解析路径

### 测试

- 新增 `scripts/test-token-breakdown.js` 8 项（回填去重、渠道归一、空账号档、逐日对齐、按小时出点、清空后不复活）
- `test-auto-strategy` 增至 21 项（激活模型优先、失败切换的渠道顺序与每渠道配额）
- e2e 增至 60 项：新增「主模型连不上 → 不配兜底也能自动换下一个模型」「切到某模型后 auto 请求落到该模型」
- headless Chrome 实测：首屏渲染、悬停提示、三级下钻、时间维度切换、请求日志 Tab 均正常，无控制台报错
- 450 个「渠道·账号·模型·天」格子与原始请求日志逐格比对，Token / 积分 / 请求数 0 不一致
- 本地 `build --win` + 版本自检通过（x64 / arm64 的 asar 与 exe 元数据均为 2.2.1）

## [2.2.0] - 2026-11-12

渠道账号的积分与 Token 全面可观测：新增渠道/账号维度的积分记账、多时间窗口明细、100 积分≈Token 换算比，日志与用量合并为一个一级页面；同时修复 Trae 版本号被页面 SVG 数据污染的 P0 问题。

### 新增

- **日志与用量一级页面**（`/usage`）：「概览 / 用量统计 / 请求日志」三个 Tab；旧地址 `/logs`、`/token-stats` 自动重定向
- **概览页**：本月 Token / 积分 / 请求 / 缓存命中率 / 100 积分≈Token 汇总卡，近 30 天 Token 与积分消耗趋势，各渠道 / 各账号的每日积分消耗与换算比折线图和逐日数据表
- **用量统计**：各渠道总积分、总 Token、100 积分≈Token、当前维度积分/Token 与占比；各账号的当日 / 近三天 / 本周 / 本月 / 近三月 / 本年积分消耗；积分消耗趋势图
- **渠道账号今日消耗**：账号行显示「今日 -X 积分」；「刷新积分」同时刷新所有渠道的剩余积分与今日消耗
- **请求日志渠道筛选**：模型 / 渠道 / 状态 / 条数一行排布，Token 数字压缩为万 / 亿单位

### 修复

- **P0：Trae 版本号被 SVG 数据污染**：`docs.trae.cn` 更新日志先剥掉 HTML 标签再匹配版本号，SVG path 的贝塞尔坐标 `-4.855.75-8.834` 不再被抓成 `4.855.75`；Trae 版本改为本机 `product.json` 优先、docs 仅兜底（实测 3.4.18）
- **积分记账口径**：Qoder / WorkBuddy 用上游逐请求 credits；Trae 逐请求无积分字段，用余额累计已用（Σ packages[].used）的日差分补齐；WorkBuddy 的 uid / credits 进入 Token 统计

### 测试

- `test-version-sync` 7 项（新增 SVG 污染回归）、`test-update` 45 项、`test-channel-plugins` 13 项、`test-channel-auto-tasks` 12 项
- `npm test` / `npm run test:e2e` 全绿；本地 `build --win` + `verify-release` 通过
- beta.1 → beta.7 七个测试版本验证了 NSIS 向导更新链路

## [2.2.0-beta.7] - 2026-11-12

本地测试版（未发布）：渠道账号增加「今日消耗积分」，用量统计增加渠道 / 账号维度的积分与 Token 明细、多时间窗口和「100 积分≈Token」换算比。

### 新增

- **日志与用量合并为一级页面**：`/usage` 下分「概览 / 用量统计 / 请求日志」三个 Tab；日志保留模型、渠道、状态筛选
- **概览折线图**：近 30 天 Token 趋势、近 30 天积分消耗趋势；汇总卡显示本月 Token、积分、请求、缓存命中率、100 积分≈Token
- **渠道账号今日消耗**：账号行显示今日已消耗积分；「刷新积分」会刷新所有渠道的剩余积分与今日消耗
- **用量统计 · 渠道维度**：每个渠道的总积分、总 Token、100 积分≈Token、当前时间维度积分/Token、积分与 Token 占比
- **用量统计 · 账号维度**：每个账号的当日 / 近三天 / 本周 / 本月 / 近三月 / 本年积分消耗、总积分、总 Token、占比
- **积分记账**：Qoder / WorkBuddy 用上游逐请求 credits；Trae 逐请求没有积分字段，用余额累计已用的日差分补齐；WorkBuddy 的 credits / uid 也进入 Token 统计
- **P0：Trae 版本号被 SVG 污染修复**：`docs.trae.cn` 的更新日志先剥掉 HTML 标签再匹配版本号，避免把 SVG path 的贝塞尔坐标 `-4.855.75-8.834` 抓成 `4.855.75`；Trae 版本改为**本机 `product.json` 优先**，docs 仅作未安装时的兜底（实测本机/文档均为 3.4.18）

### 说明

- 这是本地测试构建，未打 tag、未发布 Release；启动后先检查渠道账号行和「用量统计」页
- 账号名在统计页按渠道账号清单映射；映射不到时显示 uid 前 8 位

## [2.2.0-beta.6] - 2026-11-12

beta.5 的更新目标：代码相同，仅版本号 +1。用于验证 `beta.5 → beta.6` 的「检查更新 → 下载 setup.exe → 立即安装 → NSIS 安装向导」完整链路。

### 测试

- 安装 2.2.0-beta.5 后，设置页点「检查更新」应看到 `v2.2.0-beta.6`
- 点「下载更新包」，完成后点「立即安装」
- 应用退出，出现标准 NSIS 安装向导；按向导完成安装
- 完成页勾选「运行 AiRoute」，启动后设置页版本应为 `v2.2.0-beta.6`

## [2.2.0-beta.5] - 2026-11-12

Windows 更新改为方案 1：下载 `-setup.exe` 后，用户点「立即安装」直接打开 **NSIS 安装向导**，不再出现 cmd / PowerShell 窗口。这是新的测试基准版本。

### 变更

- **安装走 NSIS 安装向导**：点「立即安装」→ 主进程 detached 启动 `-setup.exe`（不带 `/S`）→ 应用退出 → 标准安装向导出现 → 用户按向导完成安装，完成页可勾选「运行 AiRoute」
- **不再弹 cmd**：正常路径完全不经过 cmd / PowerShell；zip 只在 setup 下载失败时作为隐藏兜底
- **下载优先 `-setup.exe`**：`installAssetCandidates` 改为 setup 优先、zip 兜底；安装目录通过 `/D=<当前安装目录>` 传给 NSIS，避免装到默认目录
- 安装向导取消/未完成时，下次启动按 journal 提示「安装向导未完成（可能已取消）」

### 测试

- `test-update` 增加 `spawnInteractiveSetup` 用例（45 项）
- `npm test` / `npm run test:e2e` 全绿（本机一次 oauth 网络用例受网络影响，重跑/CI 为准）
- 本地 `npm run build -- --win` + `verify-release`

## [2.2.0-beta.4] - 2026-11-12

beta.3 的更新测试目标：代码相同，仅版本号 +1。用于验证 `beta.3 → beta.4` 的检查更新、App 内下载、立即安装（zip / exe 两条路径）、自动覆盖安装并重启。

### 测试

- 安装 2.2.0-beta.3 后，在设置页点「检查更新」应看到 `v2.2.0-beta.4`
- 点「下载更新包」，下载完成后点「立即安装」
- 应用退出、控制台脚本覆盖安装、自动启动 beta.4
- 重启后设置页版本应显示 `v2.2.0-beta.4`

## [2.2.0-beta.3] - 2026-11-12

修复 beta.2 下载兜底到 `-setup.exe` 时，「立即安装」报「覆盖安装需要 zip 更新包」的问题。beta.3 是修复后的测试基准版本。

### 修复

- **立即安装支持 exe 安装包**：`prepareManualArtifacts` 接受 `.zip` 与 `-setup.exe`；exe 走 NSIS 静默安装（`/S --updated /D=<安装目录>`），由 detached cmd 拉起，等主进程退出后安装、回读 FileVersion 并启动应用
- **安装结果可判定**：exe 安装脚本把安装器退出码写到 `install-exit.txt`，新版本启动后按退出码提示（0 / -1 / 8 / 9 / 其它）
- **下载兜底不再报错**：zip 下载失败时服务端会回落到 `-setup.exe`，现在这条路径也能完成安装

### 测试

- `test-update` 增加 setup 脚本生成用例（44 项）
- `npm test` / `npm run test:e2e` 全绿

### 说明

- beta.1 / beta.2 这对测试版本暴露了 exe 兜底 bug；建议手动安装 beta.3 作为基准，再测试 beta.3 → beta.4
- beta.4 只改版本号，用于验证应用内检查更新、下载、立即安装的完整链路

## [2.2.0-beta.2] - 2026-11-12

第二个更新测试版本：代码与 2.2.0-beta.1 相同，仅版本号 +1，用于验证 `beta.1 → beta.2` 的应用内更新流程（检查更新 → App 内下载 → 立即安装 → 自动覆盖安装并重启）。

### 测试

- 安装 2.2.0-beta.1 后，在设置页点「检查更新」应看到 `v2.2.0-beta.2`
- 下载完成后再点「立即安装」，应用退出，控制台脚本覆盖安装并自动启动 beta.2
- 重启后设置页版本应显示 `v2.2.0-beta.2`

## [2.2.0-beta.1] - 2026-11-12

Windows 应用内更新改成「App 内下载 → 用户点立即安装 → detached cmd 覆盖安装」；同时给设置页补上手动「检查更新」。这是 2.2.0 的第一个测试版本。

### 新增

- **手动检查更新**：设置页版本行新增「检查更新」按钮，强制跳过 30 分钟缓存；自动检查仍保持每分钟静默轮询
- **Windows App 内下载 + 立即安装**：点「下载更新包」后 App 内下载并校验 zip，完成后进入「已下载」状态，用户点「立即安装」才进入安装；下载和安装彻底分离
- **detached 覆盖安装**：主进程生成 `install-update-auto.cmd`，以 detached `cmd.exe` 拉起；应用退出后脚本解压 zip → `robocopy` 覆盖 → 回读 FileVersion → 同步「应用和功能」版本 → 启动新版本。不跑 NSIS 安装器、不碰卸载器、不需要 UAC
- 安装失败时控制台保留错误信息并写 `install-update.log`；新版本启动后根据 journal 提示升级成功或失败

### 测试

- `test-update` 增加 auto cmd / detached spawn 用例（43 项）
- `npm test` / `npm run test:e2e` 全绿

### 说明

- 这是 beta 版本，只走 beta 更新线路；安装后可以检查到后续 `2.2.0-beta.2`
- 首次从 2.0.6 等旧版本升级仍需手动覆盖安装（旧版本没有新的更新链路）

## [2.1.1] - 2026-11-11

Windows 更新改成「下载覆盖包 + 双击 install-update.cmd」：不再依赖应用退出后自动启动的安装器，这是 2.1.0 一键升级在部分机器上「下载完成后什么都没发生、重启仍是旧版」的根治方案。

### 修复

- **Windows 一键升级不可靠**：应用退出后由主进程启动的 PowerShell 启动器，在部分机器 / 安全软件环境下会被回收，表现为更新包下载完成但安装目录没有变化。现改为下载 zip 覆盖包 → 生成 `install-update.cmd`，用户退出 AiRoute 后双击执行
- **覆盖安装脚本**：先等 AiRoute 进程退出（最多 3 分钟），再解压 → `robocopy` 覆盖安装目录 → 回读 `AiRoute.exe` 的 FileVersion → 启动应用；不跑 NSIS 安装器、不碰卸载器、不写 HKLM、不需要 UAC。失败时保留 `install-update.log` 和更新包
- **应用和功能信息同步**：覆盖完成后同步 `DisplayName` / `DisplayVersion` / `InstallLocation`，避免「程序已经是新版、应用和功能还显示旧版」
- **下载兜底**：应用内下载失败时，可用「Release 页面」用浏览器下载 `AiRoute-<版本>-<架构>.zip`，再把它拖到 `install-update.cmd` 上；脚本会核对 zip 里的版本
- macOS 一键升级（备份 / 原子替换 / 回滚）不变

### 测试

- `test-update` 增加 `manualPs1` / `manualCmd` / `writeManualUpdater` 用例（41 项）
- 沙箱实测：复制 2.0.6 安装目录 + 2.1.0 zip，运行生成的脚本，约 5 秒覆盖完成，FileVersion 从 2.0.6 → 2.1.0
- `npm test` / `npm run test:e2e` 全绿

### 升级说明

2.0.6 及更早版本的旧更新链路可能仍会失败一次：请手动下载 `AiRoute-2.1.1-x64.zip`，退出 AiRoute（托盘图标 → 退出）后解压，把解压出的文件覆盖到原安装目录（例如 `D:\软件\airoute`）再启动；不方便覆盖时也可运行 `AiRoute-2.1.1-x64-setup.exe` 并在安装界面选择原安装目录。从 2.1.1 起，后续更新使用 `install-update.cmd`，不再走旧的一键安装链路。

## [2.1.0] - 2026-11-11

渠道账号支持自动签到与积分余额刷新，并修好 Qoder 国内版「签到后仍显示未签到」的状态同步。

### 新增

- **Trae / Qoder 国内版自动签到**：`server/channels/auto-tasks.js` 每天 10:05（可在渠道卡的「设置」里改时点）自动执行一次签到；进程晚于时点启动会补签，失败 30 分钟后重试、最多 3 次，当日去重落盘 `channel-auto-tasks.json`，重启不会重复签
- **积分余额刷新**：工具栏新增「刷新积分」，后台按「积分刷新」间隔（默认 30 分钟，0=关）刷新所有有余额端点的渠道账号；签到后自动强制刷新一次，不等 5 分钟节流。积分快照写回账号注册表，行上先显示上次读数
- 渠道设置新增「自动签到 / 签到时点 / 积分刷新」三项，按渠道独立配置

### 修复

- **Qoder 国内版签到后仍显示未签到**：`provider.checkin()` 拿到 `claimed` / `done` 后没有落盘 `lastCheckinDay`，账号清单也从不返回 `checkinDone`，面板按钮永远显示「签到」；现在四条「已领」路径都写状态，账号行按活动窗口日（UTC+8 10:00）判定「今天是否已领」
- **活动列表误判**：只把 CREDITS 活动算签到，`VIEW_DETAILS` 的运营活动（如「首次订阅福利」）不再被当成「今天已领」；旧签到端点返回 `DISABLED` 时也不再触发 claim
- **Trae 签到跨天口径**：`localDay()` 改按 UTC+8（对齐客户端 `beijingDayKey`），改过系统时区的机器不会提前/延后一天

### 测试

- 新增 `scripts/test-channel-auto-tasks.js`（12 项）：到点 / 补签 / 当日去重 / 失败重试 / 积分刷新间隔 / UTC+8 活动窗口
- `test-channel-plugins` 增加 Qoder 签到状态与落盘用例（11 → 13 项）
- `npm test` / `npm run test:e2e` 全绿（e2e 59/59）

## [2.0.6] - 2026-11-07

Windows 一键升级改走「下载更新包 → 覆盖安装目录」：不再调用 NSIS 安装器，装不上、装一半、装完不重启三类问题一起消掉。

### 修复

- **一键升级提示成功、应用关闭后再没起来**：上一版把 `-setup.exe` 交给 NSIS 安装器静默执行，安装器在升级路径上要先跑旧卸载器（逐文件把 `$INSTDIR` 搬进 `%TEMP%` 再删），用户机上实测出现过「退出码 2」和「安装器跑完但安装目录一个文件都没换」两种结果；后一种情况下启动器紧接着去拉应用，路径上已经没有可执行文件，于是窗口再也不出现
- **改成本地覆盖安装**：CI 额外产出 `AiRoute-<版本>-<架构>.zip`（win-unpacked 整目录），应用下载校验 SHA-256 后由 PowerShell 启动器解压 → `robocopy /E` 覆盖安装目录 → **回读 `AiRoute.exe` 的 FileVersion 必须等于目标版本** → 拉起应用。全程不跑 NSIS、不写注册表、不需要 UAC，失败点只剩「解压」和「覆盖」两处且都可回读验证
- **旧版本仍能升级**：目标版本没有 zip 资产时回落到 `-setup.exe`，这次补上 `/D=<安装目录>`——注册表没有 `InstallLocation` 时（本机就是空的）安装器会装到默认目录，表现为「升级成功但版本没变」
- **失败文案对应到具体原因**：`-1` 等待应用退出超时、`8` 解压后找不到 `AiRoute.exe`（载荷损坏/架构不对）、`9` 覆盖完回读版本不符、其它为 `robocopy` 失败码

### 变更

- `electron-builder.json` 的 `win.target` 增加 `zip`（`AiRoute-${version}-${arch}.zip`），CI 收集产物与 `SHA256SUMS.txt` 自动带上
- `server/update.js` 的一键升级候选改为 `zip → -setup.exe`（便携包仍不参与）
- `scripts/verify-release.js` 跳过 zip 的 exe 元数据校验（只查存在性/大小/SHA）

### 测试

- `test-update` 覆盖：zip 覆盖脚本内容（tar 解压、robocopy 参数、版本回读）、setup 回落的 `/D=`、超时守卫顺序、载荷类型判定、退出码文案四态，共 38 项

## [2.0.5] - 2026-11-06

Trae 设备画像改为跟随真实运行环境，消除「Windows 上自称 macOS」的自相矛盾。

### 修复

- **Trae 请求固定发送 macOS 设备指纹（P0）**：`soloHeaders` 里把 `X-Device-Type` / `X-OS-Version` / `X-Device-Brand` 写死成 `macos` / `macOS 15.7.4` / `Apple`，而同一份代码的 `checkinHeaders` 又发 `X-Lscbd-Platform: windows` —— 一次请求里出现两个互相矛盾的身份声明。官方客户端是从 `systeminformation` 采集真实值（`osName` / `osVersion` / `deviceModel`）后逐项填进这三个头的。现新增 `deviceProfile()`，按真实平台返回：Windows → `windows` + 系统版本 + `Microsoft`；macOS → `macos` + 系统版本 + `Apple`；其余 → `linux`。实测本机（Windows 11 Home China）现在发 `X-Device-Type: windows`、`X-OS-Version: Windows 11 Home China`、`X-Device-Brand: Microsoft`
- **两处平台口径统一**：`checkinHeaders` 的 `X-Lscbd-Platform` 原来写死 `windows`，现与 `soloHeaders` 共用同一个 `deviceProfile()`，不再可能打架

> 说明：写死成「另一台机器」比缺失更糟 —— 真实用户不会在 Windows 上发 macOS 指纹。
> 登录页那几个 `LOGIN_*` 常量本来取自真实 Windows 机器，与当前环境一致，未改动。

### 测试

- `test-trae-relay` 新增 1 条用例（19 → 20 项）：断言 `X-Device-Type` 与 `X-Lscbd-Platform` 都必须等于真实平台、两者必须一致；非 macOS 机器上出现 `macos` 或 `macOS` 字样即失败
- 全量回归：`test-workbuddy` 280 项、`test-channels` 11/11、`test-channel-plugins` 11 项、`test-qoder-optimizations` 11 项、`test-version-sync` 6/6、`test-trae-credits` 18/18，全部通过

## [2.0.4] - 2026-11-05

修复 2.0.2 引入的回归：Qoder 客户端版本取错了数据源。

### 修复

- **Qoder 签名版本号取自错误的版本体系（2.0.2 回归，P0）**：2.0.2 把签名版本从写死 `1.0.0` 改为读 `version-sync`，方向对但**数据源错了**。`version-sync` 从 `qoder.com/changelog` 筛 `type:'ide'` 拿到的是 **IDE 内核线 `1.38.0`**，而桌面客户端是 **`0.5.3`** —— 两个完全不同的版本体系。生产环境实测 `channel-versions.json` 里 `qoder.appVersion = 1.38.0`，即实际发送 `Cosy-Version: 1.38.0`，比修之前的 `1.0.0` 更容易被判异常。现改用官方 updater 元数据 `https://static.qoder.com.cn/qoder-app/releases/latest.yml` 的 `version` 字段（客户端自己就用它判断更新，是产品版本的权威来源）。实测 `Cosy-Version` 与 `X-Version` 均回到 `0.5.3`
- **Qoder 版本取值不再「取最大」**：原逻辑把 `changelog` 值与本机 launcher 版本取最大值，跨体系比较必然选中错误的 1.x。现改为固定优先级：`latest.yml`（权威）> 本机 launcher > 内置兜底。`changelog` 降级为仅记录、不参与取值
- **兜底常量同步更新**：`version-sync.FALLBACK.qoder` `0.4.11` → `0.5.3`，`protocol.DESKTOP_CLIENT_VERSION` `0.4.8` → `0.5.3`。两处都是「所有网络源都失败」时的最后防线，此前落后 3 个版本

### 测试

- `test-qoder-optimizations` 新增 1 条用例（10 → 11 项）：断言 `FALLBACK.qoder` 与 `DESKTOP_CLIENT_VERSION` 必须落在 `0.x` 客户端体系，防止再次混入 changelog 的 1.x 内核线
- 全量回归：`test-workbuddy` 280 项、`test-channels` 11/11、`test-channel-plugins` 11 项，全部通过

## [2.0.3] - 2026-11-03

Windows 安装版一键升级修到可用：换成不落在安装目录里的启动器，半升级与退出码 2 都消掉。

### 修复

- **一键升级在 Windows 上必然失败（`安装程序退出码 2`）**：旧实现用 `AiRoute.exe` 以 `ELECTRON_RUN_AS_NODE` 跑「安装助手」，而 electron-builder 的 NSIS 安装器启动时会 kill 掉 `$INSTDIR` 下所有 `AiRoute.exe`（`allowOnlyOneInstallerInstance.nsh` 的 `CHECK_APP_RUNNING` 按安装目录路径前缀匹配）——助手既写不成 journal，也让安装器的卸载旧版本一步拿不到结果，最终以退出码 2 收场。实测还会留下「`AiRoute.exe` 仍是旧版本、其余文件已是新版」的半升级状态。现改为 `powershell.exe` 启动器（系统目录，不在 `$INSTDIR` 内）：等主进程 PID 消失后再跑 `安装包 /S --updated`，并把安装器退出码写进 `updates/install-exit.txt`
- **升级失败后应用不会自动回来**：助手拉起应用时把 `ELECTRON_RUN_AS_NODE=1` 一起继承了，主进程启动即 `process.exit(1)`（`app/main/main.js` 的纯 Node 模式兜底），用户面前一个窗口都没有。新启动器不写这个变量，安装成功/失败都会拉起应用（静默安装不执行 `runAfterFinish`，不拉就是升级完窗口没了）
- **失败提示谎称「已回滚到 vX」**：Windows 没有备份与回滚，但 `journal.rolledBack` 未定义被当成 `true`，界面照搬成回滚文案。现在 Windows 一律按「未回滚」处理，并在有退出码时直接给出 `安装程序退出码 N，请手动下载安装包重试`
- **等待超时不应继续安装**：应用 60 秒内没退出就只写 `-1` 并放弃安装包，避免安装器把还在写盘的应用杀掉（表现为数据文件半写）

### 变更

- 删除 `app/main/win-update-helper.js`，新增 `app/main/win-update-launcher.js`（`psQuote` / `powershellPath` / `buildScript` / `writeScript` / `spawnLauncher`），退出码到文案的映射抽成 `updater-core.describeInstallExit` 便于离线断言。启动脚本落到 `updates/install-update.ps1`（UTF-8 BOM）再 `-File` 执行：长命令行经 spawn 传参会被 Windows 转义吃掉，`-Command` 传整段脚本实测 PowerShell 直接退 0、一句都没执行；`detached` 也会让 PowerShell 5.1 无控制台时不执行，故改为普通子进程 + `unref()`
- 主进程退出后启动器再等 2 秒才开始装：给渲染/GPU 子进程收句柄留时间。卸载器要逐文件把 `$INSTDIR` 搬进 `%TEMP%`，任一文件被占用就整轮 `Abort`

### 测试

- `test-update` 重写 Windows 段：启动器脚本内容（等 PID → `/S --updated` → 写退出码 → 拉起应用）、超时守卫顺序、`spawnLauncher` 的 detached/windowsHide、退出码文案三态，共 32 项

## [2.0.2] - 2026-11-03

Qoder 请求形态与官方桌面端对齐：签名版本号不再写死，补齐官方那组 `X-*` 请求头。

### 修复

- **Qoder 签名版本号写死 `1.0.0`（P0）**：签名载荷里带客户端版本，原实现只在环境变量 `AIROUTE_QODER_CLIENT_VERSION` 存在时才用它，否则一律回落到常量 `1.0.0`。官方抬版本后这个值会被判成「非官方客户端」而返回 430 —— 项目里 `version-sync.js` 的注释与 `desktopHeaders` 早就按「版本过旧会被判非官方」处理，只有签名这条路径没接上。现改为「环境变量 > `version-sync` 每日同步的官网版本 > 内置兜底」三级取值，与 `desktopHeaders` 同源。实测未传时 `Cosy-Version=1.0.0`，传 `0.5.2` 后与官方一致
- **Qoder 缺官方桌面端的 `X-*` 请求头（P0）**：官方客户端（`electronMain` 的 `W70`）在 `Cosy-*` 之外还会发 `X-Request-Id` / `X-IDE-Platform` / `X-Version` / `X-Machine-OS` / `X-Machine-Id` / `X-Machine-Type` / `X-Machine-Code`，而 WASM 只产出 `Cosy-*`，这组全缺 → 请求形态与官方不一致。现补齐其中**能确定性获取**的三项：`X-Machine-Id`（同 `credential.machine_id`）、`X-Version`（同 `Cosy-Version`）、`X-Machine-Code`（官方无值时就是空串）
- **平台类字段刻意不补**：`X-IDE-Platform` / `X-Machine-OS` / `X-Machine-Type` 在官方取自混淆常量表 + 系统采集，静态还原不出确切字面量。宁可缺失也不臆造 —— 猜错（如官方发 `win32` 而这里发 `windows`）比缺失更容易触发异常判定。等抓包拿到真实值再补

### 测试

- `test-qoder-optimizations` 新增 1 条用例（9 → 10 项）：断言 `X-Version` 必须跟随 `clientVersion`、`X-Machine-Id` 必须与传入一致、且未确认的 `X-IDE-Platform` 不得出现
- 全量回归：`test-workbuddy` 280 项、`test-channels` 11/11、`test-channel-plugins` 11 项，全部通过

## [2.0.1] - 2026-10-29

渠道插件与上游对齐的一轮：Trae 登录按客户端实测参数重写、渠道设置拆到每家、WorkBuddy 错误分诊与状态落盘修完，另加官网版本号自动同步。

### 修复

- **Trae 账号登录彻底不可用（P0）**：登录页按客户端形态校验，`auth_from` / `client_id` / 版本号三组值必须成套。我们发的是 SOLO 应用参数（`auth_from=solo`、`client_id=en1oxy7wnw8j9n`、`x_app_version=0.1.61`），而账号是 Trae 桌面客户端的，登录页因此不给授权码。现按客户端实测链接逐参数对齐：`auth_from=trae`、`client_id=ono9krqynydwx5`、`x_app_type=stable`、`x_env` 空值、`channel_name=common`、`machine_id` 64 位 hex
- **Trae 登录缺 PKCE**：上游已切到 PKCE，我们还在用「直接回传 refreshToken」的老流程。现每轮生成 `code_verifier`（48 字节 base64url，`S256`），授权码换证走 `POST /trae/api/v3/oauth/ExchangeToken`，带 `CodeVerifier` 与 `DeviceInfo`（含 EC P-256 公钥 PEM —— 空值会被判 `20405` 设备绑定拒绝）；私钥随凭据落盘
- **`auth_callback_url` 被 URL 编码**：官方页面对它做正则匹配，编码成 `http%3A%2F%2F…` 后拿不到回调地址（页面停在「认证中 / 网络错误」）。改为原样拼接；回调地址也不再带 `?state=`（与官方客户端同形），回调端支持无 state 匹配
- **一次登录成功后回调端口被关掉**：之后每次登录都指向死端口，表现为「网络错误」。改为共用监听常驻，缓存端口失效时自动重建
- **渠道账号「删除」不生效**：面板传展示 id（`qoder-5876b00e`），插件要的是凭据 uid，旧实现直接把 id 当 uid —— 接口回 ok、账号还在，还在注册表里留下幽灵条目。`account.delete` / `update` / `refresh` 统一先按 id→uid 解析
- **WorkBuddy 上游错误分诊缺三类**：`6020`（queue.waiting）被当成账号级软冷却（单次即冻整号 10 分钟）、`6000`（带「切换其他模型」文案）与 `14003`（模型繁忙）同样按账号级处理 → 整号冷却 600s 起、翻倍到 2h，实测 4 个号 8 次命中就能让整池停 10 分钟。现按上游语义分流为 `upstream_busy` / 模型级冷却，并新增模型繁忙短窗口（60s 起翻倍、封顶 3m）
- **模型级冷却被 `softRateMax` 截断**：上游说 19:25 恢复、网关 19:14 就去重试。模型级改走独立函数对齐上游墙钟，账号级封顶语义不变
- **refresh 失效被当成账号死**：AT 未过期时上游 chat 照常可用，旧逻辑按 session dead 连续计数把号永久禁用。现用 `atStillValid` 判定：AT 有效则保留账号并清零历史计数
- **`clearSessionDead` 清零不落盘**：重启后旧计数复活，刚被 refresh 证明存活的号下次失败直接撞阈值被禁用。补 `dirty = true`（0→0 不置脏，避免高频调用制造写盘）
- **出站请求体带项目自证标识**：`prompt_cache_key` 曾是 `wb2a-<uid 前 8 位>-<hash>`，另有 23 处 `wb2api-*` 会话/请求 id。全部改为随机 UUID / 纯 32 hex —— 缓存键唯一性由 hash 本身保证，uid 明文不再出网
- **流式首帧漏判 `200 + {code,msg}`**：只认 `{error}` 形态，上游内嵌业务错误帧被当正常帧透传，本可换号的失败变成「200 + 错误帧」。现两种形态都判，业务码非 0 标记为不合格帧交给换号逻辑
- **Trae 签到 / 余额 / 用户信息的请求体与客户端不一致**：签到补 `req_source: 1`（IDE 口径，原为空 body）、余额 `req_source` 由 2 改为 1、`GetUserInfo` 的 `IDEVersion` 改用客户端版本（原来取聊天头的 `0.1.52`）
- **模型级限流时诊断代码崩溃**：`runtime.js` 取「模型级限流重置时间」时把 `pool.status()`（单号查询，无参返回 `null`）当全量列表用，`Object.values(null)` 直接抛 `Cannot convert undefined or null to object`。表现是「某个模型被上游限流 → 测试秒失败并显示这句天书」，真实原因全被盖住。改用 `pool.list()`；现在返回「模型 X 在国内版账号池中不可用（模型级限流中，HH:MM 重置），请切换其他模型（账号诊断：总 N / 可用 0 / 模型受限 1）」

### 变更

- **渠道运行参数改为「每家一份」**：`channel-settings.json` 从单一平面结构改为「顶层默认 + `providers.<id>` 覆盖」，Trae / Qoder 国际版 / Qoder 国内版各存一份，改一家不再影响另一家。传输参数（首帧上限 / 先发响应头 / 空闲心跳）也从页面底部的全局卡搬进每张渠道卡的「设置」里
- **Trae 中转对齐上游行为**：请求体补 `model_name`（`<配置名>__dev`）、会话信封（`conversation_id` / `session_id` / `project_id` / `workspace_id` / `mode` / `package_type` / `ide_version` 等）；Max 模式真正接上（`is_max_mode` + `prompt_max_tokens=168000`，只有目录声明了 max 档的模型才带）；首字 10 秒无字节就换号；分级重试表（429 按 `Retry-After`、503/529 指数、`thinking.signature` 重试一次、积分耗尽换号）；六种选号策略（默认仍是清单顺序）；会话粘性 30 分钟；连续 3 错熔断；单号在途上限；11140 自动停号
- **Trae 形态清洗与工具名别名**：出站前把别家 CLI 的身份句改写成中性句、剥掉 `cc_*` 与 `x-anthropic-*` 键值（默认开，可关）；工具名别名表默认空，配了请求侧改名、响应侧回改
- **Trae 续期加 v3 兜底**：v1（`ClientSecret: '-'`）失败后自动尝试 v3（带 `DeviceInfo` + `DeviceProof` 私钥签名），救回「v1 端点拒了但设备绑定仍有效」的号
- **Qoder 国际版出现「排队中」= 官方禁用该号**：`10605` 排队不再等 30 秒×2 白跑，直接给账号打 `officialDisabled` 标记、从选号里剔除，面板显示红色「官方禁用」；勾选启用即可清除标记
- **Qoder 活动平台 `cosy-version` 改为跟随官网同步的 IDE 版本**（原先写死 `0.4.8`）
- **「模型来源」的模型行改成定宽网格**：名字｜上下文/输出（右对齐）｜状态｜测｜切换 五列固定，不再按内容宽度参差；状态列（耗时 / 失败 / 失活）固定宽度，右侧按钮不再左右跳
- **「模型来源」每行的操作按钮移进标题行**：`测试全部 / 编辑 / 设为当前 / 删除` 原来是 `.row-main` 的兄弟节点，占着卡片右侧一列，把模型列表挤成左侧窄柱 —— 长模型名只能显示成省略号。现在按钮靠右跟在标题行，模型列表用满整卡宽度
- **模型行的「测」与「切换」尺寸统一**：同高（`--btn-h`）、同宽（72px 列）、同字号、同圆角，只保留配色上的主次差异

### 新增

- **「模型来源」页加模型搜索框**：按模型 id / 显示名 / 来源 id 子串匹配，命中的来源自动展开全部命中项，无命中的来源整块隐藏；Esc 清空。占位文案带总数（「共 N 个」）
- **官网版本号自动同步（`server/channels/version-sync.js`）**：启动即拉、之后每 24 小时一次，双源取最大 —— Trae 用 `docs.trae.cn/ide_changelog` + 本机安装的 `product.json`（`appVersion` / `tronBuildVersion`），Qoder 用 `qoder.com/changelog` 的 `type=ide` 最新 `tag_name` + 本机 Launcher `state.ini`。结果落盘 `channels-data/channel-versions.json`，拉取失败静默沿用旧值；Trae 登录链接的 `plugin_version` / `x_app_version`、换证的 `IDEVersion`、Qoder 的 `cosy-version` 全部跟随
- **`account.checkLogin`**：Trae 令牌主动校验（`CheckLogin`，不消耗积分），能力位 `capabilities.checkLogin` 随插件申报
- **Trae 设备密钥与 `auth_client_id` 随凭据落盘**：重建凭据时保住设备绑定关系
- 回归用例：新增 `scripts/test-version-sync.js`（6 项）与 `scripts/test-trae-relay.js`（19 项），`test-workbuddy` 276 → 280 项（含一条走真实 flusher 的落盘用例，已用变异测试确认能测出缺陷）

### 已知限制

- **Qoder 国际版被官方放队列的账号不会自愈**：标记为「官方禁用」后需要换号或等上游解除，勾选「启用」只会再试一次
- **Trae 工具名别名默认不生效**：别名表默认空（不猜测哪些工具名敏感），需要时在 `channel-settings.json` 的 `traeToolAlias` 里配
- **调度抖动只做了时间抖动与夜猫子 Top-N**：余额刷新遍历仍是固定 800ms 账号间隔，没有逐号随机偏移

## [2.0.0] - 2026-10-28

首个正式版。相对 `2.0.0-beta.4` 的改动如下。

### 修复

- **出站脱敏此前实际上完全没生效（P0）**：`SANITIZE_FEATURES` 里写的预检特征是 `prefixed with @`，而 DSH 原文是 `References starting with @` —— 预检永不命中，整条净化被直接跳过，文本逐字原样发出，上游照旧按「连续原文」判成非授权渠道报 `400 11-128`。同时修正了几处让这个缺陷藏住的测试：断言查的是原文里根本不存在的串（`prefixed with @` / `workspace root`）、以及自相矛盾的「既要求含 `code=11-128` 又要求不含 `11-128`」。现在用例逐条核对「原文特征是否真的被消除」，并要求输出必须真的被改写
- **脱敏的反探测方向写反了**：特征与改写串都成了 `11-128`，导致输入侧裸错误码 `11128` 不再触发预处理。特征与 `find` 恢复为输入侧形态 `11128`，替换侧才是 `11-128`
- **脱敏后 `11128` 类的相邻错误码会被误伤**：改写按整词边界处理，`11148` / `11101` 不受影响
- **打包后品牌图全部裂图**：模板里写死的 `/brand-workbuddy.svg` 在 `file://` 下会被解析成磁盘根目录（`C:\brand-workbuddy.svg`）。新增 `utils/assets.js` 按 `import.meta.env.BASE_URL` 解析，覆盖新手引导的渠道 Tab、渠道账号页的卡片与添加菜单、侧边栏 logo、站点图标
- **`npm run dev` 在继承 `ELECTRON_RUN_AS_NODE` 的环境里根本无法启动**：该变量只要存在（哪怕值为空），Electron 就以纯 Node 模式启动，`require('electron')` 退化成 exe 路径字符串，主进程在 `updater.js` 第一行解构 `app` 时抛 `Cannot read properties of undefined`。`cross-env ELECTRON_RUN_AS_NODE=` 清不掉它（实测仍是 Node 模式）。新增 `scripts/start-electron.js` 在 spawn 前真正 `delete` 该变量；`main.js` 另加人话兜底，从别的入口误启动时直接说明原因而不是抛 TypeError
- **渠道模型的思考档位选了不生效**：`handleChannelRequest` 从未把模型级 `reasoningEffort` 注入请求。现按 WorkBuddy 同口径注入 `openAi.reasoning_effort`（配置即覆盖、`off` 删字段、未配置不干预）
- **`/api/providers/:name/test` 的失败分支缺 `totalMs`**：界面拿到 `undefined` 就显示成 `-`。抽出 `failedTestResult()` 统一产出，所有失败分支都带全 `ttfbMs / totalMs / genMs / tps`
- **响应时间读不到字段就显示 `-`**：旧实现只读 `ttfbMs`，而服务端一直都有 `latency`。新增 `responseMsOf()` 依次尝试 `latency → ttfbMs → totalMs`，并跳过 `null`（`Number(null)` 是 `0`，会被当成「0 毫秒」这个合法值收下，反而盖住后面真正有数的字段）
- **「测试全部」整组失败、单个测却成功**：服务端一口气循环 N 个模型、中间零间隔，同一账号必然被上游限流。改为前端逐个发请求，模型之间留 `400ms + 随机抖动`，命中限流退避 8 秒、连续 3 次自动停下

### 变更

- **页面切换不再重载**：`router-view` 套 `keep-alive`，表单、筛选、已拉到的数据、滚动位置都保留。配套处理了保活带来的副作用 —— 轮询页在 `deactivated` 停表、切回立刻补一次；页面级定时器与 `document` 监听从 `onUnmounted` 迁到 `activated/deactivated`；`useEscClose` 只对当前页生效；不轮询的配置页（模型来源、路由规则、设置、使用教程）在切回时主动重读一次
- **「模型来源」提升为一级菜单**：位置在「渠道账号」之后、「使用教程」之前；它已是一级常驻入口，去掉返回按钮，路由标题由「Provider 管理」改为「模型来源」
- **托盘菜单每个模型标注来源**：`GLM-5.3-Flash — WorkBuddy 国内版`。渠道源一个 Provider 装好几家，来源从模型 id 前缀取；其余源整组同一家，直接用 Provider 显示名。`displayName` 与 Provider ID 相同（没改过名）时用固定的中文来源名，避免托盘里显示 `workbuddy` 这种内部 ID
- **测试结果改成「跟在每个模型后面」显示**：模型芯片上直接给状态点 + 耗时（`● 1.80s` / `红点 失败`），不再另起一块结果列表；只有一个模型时不再显示「2/2 个连接成功」这类汇总
- **测试结果文案统一**：`workbuddy/glm-5.3-flash 连接成功 · 1.80s · 本次用量 136 tokens`，耗时一律按秒（两位小数）。渠道页的 `formatMs` 同步改成秒口径
- **模型来源每个模型新增「测」按钮**：只测那一个，结果合并进该源的逐模型结果表，不动同源其它模型结论；行操作区的「测试全部 N 个模型」保留

### 新增

- **思考档位可达性打通**：渠道目录把上游 `reasoning.efforts` 带进 `publicModelRows` / `model.list`；新增 `GET /api/model-efforts` 供弹窗渲染档位下拉；`/v1/models` 的 `auto` 条目声明 `reasoning_supported_efforts`（已开启模型档位的并集，探测不到则不声明）。「模型来源」的档位下拉改为按该模型**真实支持**的档位渲染，探测不到回落 `low / high / max / xhigh`
- **连通性测试记录完整计时**：返回 `ttfbMs`（首字节，即用户感知的响应时间）、`totalMs`（整次调用）、`genMs`（纯生成）、`tps`（生成速度）。`genMs < 50ms` 或拿不到 token 数时 `tps` 给 `null`，不硬除出假的 tok/s
- **`scripts/start-electron.js`**：dev 启动垫片，见上方修复说明
- **`app/renderer/src/utils/assets.js`**：按 `BASE_URL` 解析静态资源路径
- 回归用例：`test-workbuddy.js` 补 DSH `@` 段与段外 `@` 不误伤；`test-auto-strategy.js` 补 `unionEfforts` 与 `/v1/models` 档位声明（有则声明、无则不声明、不与内部状态共享引用）

### 已知限制

- **Trae 渠道的思考档位不会发给上游**：Trae 插件的 `buildBody` 会删除 `reasoning_effort`，其 SOLO 协议里没有可核对的档位字段。面板上可选，但不生效。Qoder（wasm 读 `reasoning_effort`）与 WorkBuddy 链路是真实生效的
- **WorkBuddy 与通用 Provider 的 `tps` 为 `null`**：它们走非流式聚合，拿不到逐帧时刻，`ttfbMs` 等于整次耗时。真实速度数字目前只有渠道模型（Trae / Qoder）能给

## [2.0.0-beta.4] - 2026-10-28

### 变更

- **`/v1/models` 不再播报真实模型与别名，只返回 `auto`**：客户端永远只需填 `auto`，实际用哪个模型由服务端按当前策略决定，切换策略 / 模型不再需要改客户端配置。这也顺手消掉了「客户端把列表第一项当默认值选中某个真实模型」的歧义。客户端之前写死的真实模型名（如 `claude-sonnet-4-…` 别名）要改成 `auto` 才走自动路由
- **新手引导改为步骤内阻塞**：第 1 步未登录渠道账号、第 2 步未启用任何模型时，点「下一步」弹轻提示并停留当前步（「请先登录一个渠道账号」/「请先启用至少一个模型」），不再放行到没有内容的下一步；按钮不禁用，提示只说该做的动作。「跳过引导」保留。原先进入引导会把所有模型置为关闭的逻辑改为**按安装只做一次**（原实现每次打开引导都会重跑，把用户已启用的模型清空再逼着重选一遍）
- **auto 伪模型只剩一个，策略改在「渠道账号 → 模型」页选**：原先 `/v1/models` 播报四个伪模型（`auto` / `auto-fast` / `auto-cheap` / `auto-least-conn`），靠客户端写哪个 id 来选挑模型的口径 —— 但客户端往往只有一个模型名可填（写在 json / toml / yaml 里），改一次配置就多一次出错机会，四档同时出现在列表里还会让某些客户端把第一项当默认值。四档策略（综合 / 延迟优先 / 成本优先 / 并发优先）改成「渠道账号 → 模型」页顶部的一排按钮，全局一档，存在服务端 `server-config.json`（导入导出自动带上），由 `GET|PUT /api/auto-strategy` 读写。旧的三个 id 彻底移除：客户端若仍写 `auto-fast` 等，会被当作普通模型名忽略（走激活模型），不再有对应行为
- **应用内更新分两条线路，beta 与正式互不可见**：客户端按**自己的版本号**判定线路 —— 带 `beta` / `rc` / `alpha` / `next` / `dev` 标识的构建走 **beta 线**，其余走**正式线**。正式线只查正式发布（`/releases/latest` 的口径，天然不含 pre-release），beta 线只查 pre-release（自己拉 `/releases` 列表挑），两边永远拿不到对方的版本号。线路判定写在 `server/update.js` 的 `releaseLine`：只认那几个「试跑标识」，`v1.6.1-macos.1` 这类当年按正式版发的制品标记仍算正式线。`AIROUTE_UPDATE_LINE=beta|stable` 可强制覆盖，仅供排障
- **版本比较改成完整 semver**：原来的 `compareVersion` 砍掉预发布后缀再比，`2.0.0-beta.2` 与 `2.0.0-beta.3` 会被判成同一个版本 —— beta 线因此永远发现不了更新。现在用 `compareSemver`（数字段 + 预发布标识按 semver 规则排序，`2.0.0-beta.10 > 2.0.0-beta.2`，正式版高于同号预发布）
- **beta 版直接发布为 pre-release，不再建草稿**：草稿对匿名调用完全不可见（`/releases` 列表不出现、资产下载一律 404），beta 客户端根本查不到它。`release.yml` 改为：正式版仍是草稿 + 人工 Publish，带 `-` 后缀的 beta 版直接 `gh release create --prerelease`。beta 客户端因此在 CI 跑完后立刻能收到新包，不必等人去网页点 Publish
- **beta 线排除草稿 Release**：草稿的 tag 页虽然能打开（200），但它的 dmg / exe / `SHA256SUMS.txt` 下载全是 404 —— 选中它等于让用户看到「有新版本」却永远下不动。`pickRelease` 硬性排除 `draft`，并优先挑确实带资产的版本
- **「关于与更新」显示当前线路**：版本行多一枚徽标，beta 线显示「beta 线」（黄色），正式线显示「正式线」（绿色）。线路由服务端 `/api/system/status` 与 `/api/update/check` 一并返回，判定只有服务端一处说了算

- **渠道账号页移除「设置个人中心链接」齿轮**：三张卡操作行右端那枚齿轮连同一整套链接编辑能力一起删掉 —— 齿轮是 `ChannelLinkEditor` 的唯一入口，只删按钮会留下一段再也没有入口的死代码。链接改为**只读内置默认值**（`utils/channel-links.js` 的 `SLOTS`，只放确证过的官方域名），账号行的 ↗ 明细按钮直接取默认值打开浏览器，不再读 localStorage 覆盖值。随之删掉 `components/ChannelLinkEditor.vue`、`channel-links.js` 的 `readCustomLinks` / `saveCustomLinks` / `linkKeyOf`，以及页面里的 `linkEditor` / `customLinks` 状态与 `toggleLinkEditor` / `saveLinks` / `resetLinks` / `linkValuesOf` 四个函数
- **签到过的账号按钮置灰**：账号行的「签到」在当天已签到时变成「已签」并禁点（悬停显示签到时间），WorkBuddy 与 Trae 两张卡同构。原先 Trae 侧只有内存里的即时结论、没有落盘，因此刷新后按钮又变回可点：现在由插件把 `lastCheckinDay` 记进 `trae-accounts.json`，账号行报出与 WorkBuddy 同名的 `checkinDone` / `lastCheckinAt`，判据是**自然日**（跨零点自动失效）。只有「领到了」与「上游说今天已签过」才记，签到失败不记 —— 否则按钮会灰一整天，用户明明没签成却点不动。签到后页面立即重读账号列表，不用等下一轮 5 秒轮询
- **区域文案统一为「国内版 / 国际版」**：Qoder 那一区的「中国版」改成「国内版」，与 WorkBuddy 卡同名同写法 —— 同一个概念在一张卡上叫「国内版」、在另一张上叫「中国版」，用户得先想一下才敢确认两处说的是不是同一件事。改动覆盖账号行的区域标签、操作行的区域下拉（`国内版（qoder.cn）`）、模型页分组名、`channel-links.js` 的槽位标签、插件清单与 `protocol.PRODUCTS` 的 `displayName`、`channels:verify` 的展示名表与 `channels` skill 的说明。站点域名（qoder.com / qoder.cn）与 provider id（`qoder` / `qodercn`）都不动：前者是上游事实，后者是已落盘的凭据键与统计引用，改名会让历史账号与用量对不上
- **渠道账号页收掉余额与卡片内的批量入口**：账号行的「余额」、WorkBuddy 卡操作行的「全部签到 / 刷新余额」、Qoder 与 Trae 卡操作行的「领取积分 / 余额」一并移除，签到统一走页顶的「一键签到」与账号行的「签到」。原来「每张卡都画、不支持的置灰」是为了让各卡操作行等长、也能看出「这家没有这个功能」，代价是 Qoder 两家那两枚按钮永远点不动；批量入口只剩一处之后，卡内不再重复一套。随之删掉 `creditBusy` / `balances` 两个状态与 `balanceAccount` / `loadBalances` / `claimCredits` / `wbBalance` / `wbCheckinAll` / `wbRefreshBalances` 六个函数，卡片结果区只保留签到结果
- **状态面板加时间维度切换（当日 / 本月 / 近三月 / 本年）**：顶部一排分段控件，切档后「请求数」卡与「用量概览」一起换口径 —— 页面上的数字必须属于同一个区间，否则请求数与 Token 用量各说各话。原来固定「今天 / 本月」两栏对照，两栏还要靠 `subgrid` 对齐行轨道；现在一档只显示一份，subgrid 与中间分隔线一并删掉。近三月是**本月 + 往前两个自然月**（滚动三个月），本年从 1 月 1 日起，两个口径都写在切换控件右侧，避免被读成「近 90 天 / 近 365 天」。数据来自新端点 `GET /api/token-stats/range`（一次取回四档）：**月维度一律用月汇总桶求和**，不把按日明细加起来 —— 按日只留 35 天，月初用日明细算「本月」会少一截。`server/token-stats.js` 的月桶保留期因此独立出来（24 个月，跟着「本年 + 近三月」走），按日 / 按小时仍是 35 天
- **Trae / Qoder / Qoder 国内版改为可安装的渠道插件**：三家不再是宿主里的硬编码分支，而是 `server/channels/plugins/` 下的插件包。`plugin-host.js` 按清单（`channels-plugins.json`）发现并加载，建立 provider 索引；`owned/runtime.js` 只剩聚合逻辑，全文不含任何 provider 名字。加一家渠道 = 新建 `plugins/<id>/`（导出 `{ id, name, providers, checkinProviders, create(ctx) }`）+ 在 `plugin-store.js` 的 `BUILTIN_PLUGINS` 登记一项
- **插件凭据由宿主注入**：新增 `plugin-api.js`，插件拿到的 `ctx` 是显式的 `{ dataDir, logger, credentials, loginServer }`，不再 `require('../shared/accounts')`。装进来的第三方包因此不能绕过宿主直接读明文凭据（`channels:verify` 有断言盯着）
- **装 / 卸 / 启停**：新增 `GET|POST /api/channels/plugins` 与 CLI `node scripts/channels-plugin.js {list,add,remove,enable,disable}`。动作后自动重建运行时并重同步模型目录，provider 立刻出现或消失。**内置插件只允许停用不允许删除**（删记录下次启动会补回来；删 Qoder 的包会让已登录账号直接读不到目录）。刻意不做在线从 npm 拉包：来源必须是用户显式给的本地路径
- **渠道数不再写死**：`账号渠道（N 家）` 由 `channelProviderName()` 按运行时 providers 计算，装了第三方插件自动跟着变
- **失败隔离**：插件读取或初始化失败只影响它自己，`provider.status` 返回 `failures` 说明「声明了但没起来」—— 与「根本没装」是两个可区分的状态

### 修复

- **渠道模型开关不再互相清空**：`model.setEnabled`（引导页「选择模型」用的批量接口）原来把整个 `disabledModels` 用**只含本渠道**的新表整份替换 —— 在 Trae 勾一个模型，Qoder / Qoder 国内版的关闭清单会被清成「全部启用」。改为只替换本渠道的条目，其它渠道原样保留
- **「关于与更新」的版本号不再显示 `v未检查`**：这一行原来只读更新检查结果（`info.current`），检查更新没成功时（离线、GitHub 不通、静默检查还没跑完）就退化成占位文案，还把 `v` 前缀直接拼在「未检查」前面。版本是本地事实，改为优先取 `GET /api/system/status` 的版本（进页面即得，不依赖联网），检查结果只作兜底；两者都没有时显示 `—`，不再拿一句说明冒充版本号

### 新增

- **插件宿主回归** `scripts/test-channel-plugins.js`（8 项，已进 `npm test`）：内置插件默认加载、停用后 provider 消失、初始化失败不拖垮别家、外部插件按路径装入、统一 ABI、内置不可删、文件缺失可读报错、老清单自动补齐
- **状态面板四档口径回归**（`npm test` 第 18 组）：本月只累计本月、近三月含本月 + 前两个自然月、本年不含去年、四档请求数单调递增；月桶保留期与按日明细解耦（30 个月前的月桶才清，35 天前的按日桶照清）。`smoke-e2e` 另加一项 `/api/token-stats/range` 字段齐备与口径自洽
- `channels:verify` 扩到 8 项：插件入口与实现齐全、清单与登记一致、源展示名按运行时计算、插件不直连宿主存储

### 测试

## [2.0.0-beta.3] - 2026-10-23

上游对齐版：把「渠道实现必须与上游 `dsh-our-free-model` 一致」从口头约定变成可执行、接进 `npm test` 与 CI 的校验。运行时行为、协议与产物命名均无变化——重新生成的 `business.mjs` 与此前逐字节相同。

### 新增

- **渠道一致性校验**（`npm run channels:verify`，7 项）：`scripts/verify-channels.js` 用**与生成同一套改写管线**重跑上游 `pack.js`，与 `server/channels/business.mjs` 逐字节比对，能区分两种不一致——产物头记录的 SHA 与当前 `pack.js` 不同时提示「上游换了产物，重跑生成」，两者相同但内容不同时提示「产物被手改过，改渠道行为要回上游改源码」；同时核对渠道清单四处（面板 `PROVIDERS`、账号链接 `SLOTS`、CLI `PROVIDERS`、`CHANNEL_PROVIDER_NAME` 的「N 家」= 上游渠道数 + WorkBuddy）与面板展示名是否等于上游 `displayName`。已接到 `npm test` 末尾
- **auto 伪模型新增 `auto-least-conn`（并发优先 / 最小连接）**：挑**此刻在途请求数最少**的候选，并发跑多个任务时不再把请求一起压给同一个「历史最快」的模型；人人空闲时按中位延迟排，近期失败率过高的候选照样沉底。在途数由转发路径实时维护（派发 +1、换源或请求收尾 -1，流式请求占到连接关闭），冷启动不依赖日志。`/v1/models` 与面板策略伪模型文档同步更新为四档。
- **上游检出加为子模块** `vendor/dsh-our-free-model`：只作行为参考与再生成源（`pack.js`），构建与运行都不依赖它
- **模型失活（自动下线）**：连续失败 3 次、余额不足一次请求、该渠道没有可用账号时，模型自动失活。台账在 `server/model-health.js`（`model-health.json`，不入库），审计在 `server/model-health-audit.js`（启动即跑一轮 + 每 10 分钟一次）。失活只影响路由与目录：`/v1/models` 不再播报、建链跳过（含 auto 链与兜底），配置与引用一律不动；新增 `GET /api/model-health`、`POST /api/model-health/audit`、`POST /api/model-health/revive`。余额/账号属外部事实，恢复后审计自动恢复；连续失败需测试通过或手动恢复。渠道账号页的模型块与 Provider 管理页的模型 chip 上带「失活」标签（悬停看原因，点击恢复）
- **连通性测试可停止**：`/api/channels/test` 与 `/api/providers/:name/test` 监听响应关闭并 `AbortController` 中止在途上游调用（渠道包 `rt.complete` 传 signal、WorkBuddy 走 `isAborted`、通用源走 axios `signal`），候选之间也会检查中止；界面「中止 / 停止」不再只是「不开始下一个」，而是真的断开当前请求。用户主动中止不计入连续失败、也不写测试结论
- **账号被上游禁用自动标记**：测试 / 重测 / 查余额时只要上游明确说「账号已被禁用」（实测 LobsterAI `code=40302`，文案形如 `无法确认：lobsterai: code=40302 账号已被禁用`），该账号就在池里被自动停用，账号行上标红「已禁用」、悬停看上游原话。判定与原因台账在 `server/account-health.js`（`account-health.json`，不入库）与 `server/channels/index.js` 的 RPC 收口处：`account.update` 的 patch 只有 `enabled`，没有字段存原因；余额审计也走同一条路，所以最迟一轮审计内被发现。重新勾选启用即清标记；删号连带清原因。「无法确认 / 查询失败 / 限流」不算禁用，不会误停

### 变更

- **改写管线独立成模块** `scripts/channel-pack-transform.js`：`build-channels.js`（生成）与 `verify-channels.js`（校验）共用一条，改改写规则只动一处；拆分后的生成结果与拆分前逐字节一致
- **CI 测试 job 带子模块**：`actions/checkout` 加 `submodules: true`。缺子模块时校验只会打印「跳过」并以 0 退出，闸门等于没接上；构建 job 不需要，未改
- **新增 channels Agent Skill**（`.agents/skills/channels/`）：改动分层判定、上游重生成流程、新增渠道的同步点清单、用量口径、排查顺序与硬约束
- **「渠道账号」页的「账号 / 模型」切换改用分段控件组件**（`app/renderer/src/components/SegmentedTabs.vue`）：视图切换放在工具条左侧、比全局页签小一号。外观刻意做平：不画容器描边、不用凹槽底色，选中项是「主色浅底 + 主色文字」（与侧边栏选中态同一套配对，文字取深一档的 `--primary-text` 保证 11px 下够看清），未选中项次级灰、悬停才提亮 —— 主色实心留给「一键签到」这类动作按钮；自带 `role=tablist` + `aria-selected`、方向键 / Home / End 切换与 roving tabindex，选项支持字符串或 `{ value, label, badge }`（带计数），供其它页面的同类切换复用
- **模型页支持过滤**：工具栏新增输入框，按名称 / id 子串（不区分大小写，Esc 或 × 清除）过滤下方的全量目录（「已开启模型」不过滤、且排在工具栏之上 —— 过滤框在它下面，一眼看出它不受筛），分组计数按命中结果重算，无匹配时给出明确空态。**过滤同时收窄动作范围**：测试、全部打开 / 全部关闭都只作用于命中的模型（组头写明「作用于匹配的 N 个」，工具栏按钮的 title 也带数量），清空过滤即恢复全量。cline 一家目录 493 条，此前只能肉眼找
- **模型页工具栏去掉问号说明，「测试全部」改名「测试」并挪到批量开关左侧**：那套开关 / 测试 / 过滤的规则收在一个问号浮层里，等于默认没人会读，却常年占着工具栏最左侧一格。工具栏现在只剩输入框与动作按钮，顺序与每个渠道组头那一排一致（测试 → 全部开启 → 全部关闭），作用范围不同但位置同源，不必再靠文案分辨；测试中它仍就地变成「停止 x/y」。相关状态、`pointerdown` 收起监听与四处样式一并删除
- **移除模型页的「快速开启」下拉**（按 Flash 家族批量开启）：想开某一批被关掉的模型，用过滤输入框筛出来（如输入 `flash`）+ 组内「全部打开」两步就到；而它自带的「按名字猜家族」需要一张 9 条正则的表，上游改个名就归错族。相关的状态、样式与正则表一并删除
- **移除模型页的「重新读取目录」按钮**：目录本来就由页面自动重读（切到「模型」页、登录完成、删除账号、单个 / 渠道 / 全局批量开关之后各一次），这个按钮唯一的作用是让人怀疑「是不是要手点一下才新鲜」。空态文案改为「切走再回到『模型』页会自动重新读取」，WorkBuddy 保存时缺上游定义的报错也从「先点『重新读取目录』」改成同一条路径
- **「已开启模型」有了自己的测试入口**：右上角的「测试」只打这张清单（客户端现在真能调到的那些），不受过滤影响；工具栏的「测试全部」仍按渠道铺开、且受过滤收窄。两者共用同一套串行 + 间隔与「中止」逻辑
- **测试中的按钮就地变成「停止」**：原来跑起来之后三个测试入口全部变灰，得去工具栏另一端另找一个「中止」按钮 —— 那个位置和「开始」不在同一处，中途想收手要先找按钮。现在同一位置点第二次就是停止（标签变成 `停止 3/24`），在途那次照样断开、不计失败也不留标记，工具栏那个单独的「中止」按钮随之删掉；别的范围的测试按钮此时才是灰的，保证一次只跑一轮
- **Qoder 与 Qoder 中国版合并为一张卡**：它们在渠道包里是两套独立凭据（`qoder` → qoder.com、`qodercn` → qoder.cn），分两张卡要来回滚动才能对比两边的账号与余额。卡片内部按渠道分段，段头各自带徽标与渠道级开关；账号、登录、签到、余额仍各走各的 provider 端点。合并只改展示，卡 id 沿用 `qoder`，用户已拖好的卡片顺序不丢
- **首页状态面板去掉「当前模型」卡**：它只显示一个不在这里操作的只读值（`账号渠道（11 家） / workbuddy · Deepseek-V4.1-Flash` 这种长串），换模型在「模型来源」页，看用量在「用量统计」页；保留 Router 状态与请求数两张卡，同时不再为它多拉一次 `state` + `providers`
- **提示条的「复制」按钮改为图标**：提示条上只有一行字，文字按钮会把长报错挤成两三行；现在按钮只占 22px，复制成功 / 失败由图标本身切换（复制 → 对勾 / 叉号）并配色，文案挪到 `title` 与 `aria-label`
- **WorkBuddy 支持渠道级停用**：卡头补上与其它渠道一致的启用开关，一次停用 / 启用该卡全部账号。`/api/workbuddy/*` 没有批量接口，实现是逐账号调 disable / enable，且只动真正需要改的那部分 —— 对已启用的账号调 enable 会被服务端拒，对已禁用的账号重复 disable 会把原来的停用原因（可能是自动标记写下的故障原文）覆盖掉。冷却 / 熔断中的账号仍算「启用」，不受这个开关影响
- **WorkBuddy 行内启停改用与其它渠道相同的勾选框**：原来是行尾「禁用 / 恢复」两个文字按钮 —— 同一个概念在别家是左侧勾选框，只有这一家要去右边找按钮，还多一个确认弹窗。现在勾选框在左侧同一位置、点一下即生效、失败自动拨回；停用原因仍写「人工禁用」（渠道级开关写「渠道级停用」，账号详情里能分辨是谁关的）。「解冻」保留为独立按钮：冷却 / 熔断是上游暂时不可用，账号仍算启用，不属于启停。「已禁用」这个红标也改回「停用」语义 —— 红色与「已禁用」在别处专指上游封号，人自己点的停用不该用同一套词

### 修复

- **开局撞上一个卡死的模型后整个会话「loading 假死」**：根因有两层。其一，判定「用户取消」的规则按错误文案里的 `abort` 一刀切，而 undici 与我们自己的 `abort()` 抛的都是 `This operation was aborted` —— 上游卡到超时也被当成用户点了停止，于是这个模型的连续失败计数永远停在 0，永远不会失活，下一轮新会话还是它先上。其二，渠道包只在 120 秒的 first-token 超时才收手，而客户端通常在那之前就放弃：这次请求既没换成兜底模型，也没留下失败记录。现在渠道转发带**首帧看门狗**（默认 60 秒，`AIROUTE_CHANNEL_FIRST_CHUNK_TIMEOUT_MS` 可覆盖）：上限内一个字节都没给就主动中止这一次，回 `504` + `kind: 'stall'`，计入连续失败并让链上的兜底模型立刻上场；上限内收到过任何字节即撤掉看门狗（之后的长生成不算超时）。判据抽成 `server/failure-class.js`：只有 `499`、显式 `clientCancelled` 标记、或文案里带 `cancel / 取消` 才算「用户取消」，不再看 `abort`；客户端在等待期内主动断开仍是 `499` 且不计失败，等过上限才被放弃仍算卡死
- **一键签到不再打没有签到端点的渠道**：原来只排除 Gemini，而渠道包的 `credits.claimAll` 对 Cline、Raccoon 是显式返回「不支持每日签到」、对其它没写分支的一律 `unsupported provider`，于是每点一次就多两行「渠道出错」。改成白名单 `CLAIM_PROVIDERS`（LobsterAI / Qoder / Qoder 中国版 / Trae / Loomy / MiniMax / ZCode），一键签到的目标与按钮计数、卡片上的「领取积分」按钮都由它决定，不支持的渠道直接不出现在流程里

### 测试

- 新增 `channels:verify` 7 项；新增 `scripts/test-model-health.js` 15 项（失败阈值 / 成功清零 / 余额与账号判据 / 读数不可信不翻案 / 恢复语义 / prune）；新增 `scripts/test-account-health.js` 14 项（禁用文案识别 / 未知与限流不算禁用 / 四类 RPC 返回的证据归属 / 台账记录、去重、清除、prune）；新增 `scripts/test-failure-class.js` 12 项（`AbortError` 文案不再等于用户取消 / 卡死 504 与取消 499 的归属 / 状态码沿用 / 上限可覆盖，以及「卡死 3 次必失活、取消 3 次不失活」两条串联回归）；`npm test` 全绿（原有 5 个套件 + 新校验 + 三个新台账）；`npm run test:e2e` 58 项通过（新增「连续 3 次失败 → `/v1/models` 不再播报 → 手动恢复」与账号停用原因台账端点）

## [2.0.0-beta.2] - 2026-10-23

日志与图标的收尾版：状态面板的「最近请求」不再丢失兜底成功的请求，macOS 图标换成系统圆角网格。协议、配置格式与产物命名均无变化。

### 变更

- **macOS 应用图标改用系统圆角网格**：macOS 不会替第三方图标补圆角遮罩，原来满幅的黑底方图在 Dock / Finder / dmg 卷里就是一个直角方块。新增 `assets/icon-mac.png`（1024 画布，824 主体 + 四周 100px 留白 + 22.5% 圆角，四角透明，图形沿用原 logo 等比缩放），`electron-builder.json` 的 `mac.icon` 指向它；Windows 的 `icon.ico`、菜单栏托盘图标与窗口图标仍用原图

### 修复

- **最近请求的时间与顺序错位**：`getLogs` 的排序键在 `timestamp` 上又加了一次 `responseTime`，而 `timestamp` 本身就是完成时刻，慢请求因此被排到更晚、会把最新记录挤出状态面板的 5 条；任务合并行的时间又取首条完成时刻，显示时间比任务真正结束早一整个耗时，列表看着像缺行。改为统一按完成时刻排序，合并行时间取末条完成时刻
- **最近请求里 workbuddy 请求「消失」**：任务合并行取首条的模型与「首个非 200」状态，而每次请求都是主源 `lobsterai` 失败（502）→ `workbuddy` 兜底成功（200），两跳共用同一 `taskKey`，合并后整行停在主源的 502、备用模型被完全吞掉。改为模型与状态取末条（真正服务的上游 + 最终结果），错误仍保留首个用于「重试/降级」标记；`fallbackFrom → model` 随之能正确显示降级链路
- **WorkBuddy 流式中途失败漏记**：响应头已发出后再报错时直接收尾返回，没有写请求日志，这类请求在日志与用量里整条消失；补齐与渠道链路一致的 `logFailure`

### 测试

- `npm test` 全绿；`npm run test:e2e` 54 项通过。新增「合并结果取末条」与「主源 502 + 备用 200」两组断言

## [2.0.0-beta.1] - 2026-10-23

这一版把「免费账号渠道」做成与通用上游并列的一等模型来源：十家渠道各带账号池、模型目录与登录续期，模型引用新增 `channels/<provider>/<model>` 形态；`Provider 管理` 随之收缩为只配通用上游，整包迁移改由设置页的导出 / 导入承担。大版本号来自这层结构变化，协议侧无破坏性改动。

### 新增

- **十个免费账号渠道**：vendored 渠道包（MIT，Jet/iJetLi）落在 `server/channels/`，跑在 worker 线程里；只建一个 `channels` Provider（`type=channel`），模型 id 形如 `provider/model`，配置里引用形如 `channels/gemini/gemini-2.5-pro`。补全、账号池、登录续期都在渠道包内闭环，router 只做协议收口与转帧（Anthropic / OpenAI / Responses 三条入口收敛成 OpenAI Chat 再回来）；凭据与运行态落在 `server/channels-data/`（明文 `channel-credentials.json`，已进 `.gitignore`）
- **WorkBuddy 直通**：它的 payload 管线在主进程，补全走 `workbuddy.forwardChat`，渠道包只提供模型目录，避免两次有损转换
- **auto / auto-fast / auto-cheap 伪模型**：`/v1/models` 暴露三个伪模型，客户端点名即按「综合 / 体验优先（中位延迟）/ 性价比优先（免费与低倍率）」挑模型，不改 `state.current`——否则客户端能替人改全局状态。一次请求最多按序试 4 个候选，配置的兜底模型垫底；排序只来自本机日志（最近两份各 4000 行，缓存 60s），冷启动退化成配置顺序。`credits=0` 记为免费、字段缺失记为无数据，两者不混
- **「渠道账号」页**：一张卡一个渠道，登录态、账号数、模型数、跳转地址都在卡上；「模型」页分三段（已开启模型 / 全量目录 / 工具栏），长段说明收进问号浮层；模型测试按渠道分组并发（组内仍串行：400ms 间隔 + 抖动、8s 退避、连续 3 次限流熔断），卡片顺序可拖拽且只存本机
- **配置导出 / 导入**（设置页）：一个 JSON 带走模型来源（含明文 apiKey）、路由规则、兜底与被激活模型、服务端设置，以及 WorkBuddy / 渠道账号目录整棵树。覆盖式导入，写盘前把当前配置快照到 `data/config-backups/`（只留最近 5 份），写坏可回滚；导入后重建 WorkBuddy 与渠道运行时，否则界面显示新账号、请求还在用旧池。日志、Token 统计、积分历史、评测记录属于历史数据，不在备份内
- **Toast 可暂停、可复制**：鼠标移入暂停倒计时、移出按剩余时长继续；每条提示带「复制」按钮（Clipboard API 被拒时降级 `execCommand`），长错误信息不用再靠眼睛抄
- **`dev:isolated` 脚本**：用独立 `--user-data-dir=.dev-userdata` 起 Electron，与正式版的单实例锁隔离

### 变更

- **页面标题统一到布局顶部栏**：标题由路由 `meta.title` 渲染、常驻不随内容滚动，二级页面带返回按钮；页面内不再写 `<h1 class="page-title">`。**刷新 /「实时」角标**也移到标题右侧，页面用 `usePageActions` 登记自己的刷新函数与 loading，布局统一渲染，切页自动清空
- **`Provider 管理` 收缩为通用上游**：渠道与 WorkBuddy 的模型、账号改由渠道账号页管理
- **侧边栏**：一级菜单统一四个字，路由规则 / 模型来源 / 日志查看 / 用量统计 / 模型测分收进「高级」并置底；图标改为内联 SVG；主题（亮色 / 暗色 / 跟随系统）收敛为侧边栏底部唯一入口，设置页不再重复放一份
- **状态面板改版**：请求数 / 用量概览 / 最近请求三段式，实时角标跟随 5 秒轮询
- **使用教程重写**：新增「让 AI 自己接入」提示词（端口从服务端配置读，可一键复制）与 auto 三档策略说明表
- **CI**：Release 默认创建为草稿，确认无误后再手动发布（草稿不进 `/releases/latest`，客户端检查更新不受影响）

### 修复

- **渠道关停与初始化竞态**：`channels.shutdown()` 先等 `initializing` 落定再关，否则关掉之后旧 promise 会把 runtime 又设回来
- **卡片拖拽命中改用布局坐标**：判定挪到网格上用 `offsetLeft/offsetTop` 算布局盒子（动画期间 `getBoundingClientRect()` 是飞行中的位置，按它判定会丢步或打转），并恢复拖拽期间的 FLIP 动画（120ms，非拖拽 160ms，保留 4px 位移闸）

### 测试

- `scripts/test-channels.js`（11 项）、`scripts/test-auto-strategy.js`（10 项）、`scripts/test-config-io.js`（6 项）并入 `npm test`；`npm run test:e2e` 54 项通过

## [1.9.0] - 2026-10-21

Windows 从「只有一个免安装 exe」扩成两种分发形态：便携版继续免安装，另外新增可一键升级的安装版。

### 新增

- **Windows 安装版（NSIS 向导式）**：`oneClick: false` + `perMachine: false` + `allowElevation: false`，安装向导可选安装目录、建桌面 / 开始菜单快捷方式，装到当前用户目录，**全程不弹 UAC**——这是「一键升级能静默跑完」的前提
- **安装版应用内一键升级**：Windows 无法在运行中替换自身 exe，改为「独立助手进程等主进程退出 → 静默运行安装包 → 拉起新版本」。主流程：安装包 SHA-256 落盘后再校验一次 → 以 `ELECTRON_RUN_AS_NODE` detached 拉起 `app/main/win-update-helper.js` → 主进程退出 → 助手轮询主进程 PID 消失后执行 `安装包 /S --updated` → 启动安装后的应用（安装失败或等待超时则拉起旧版本，避免用户面前一个窗口都没有）。升级状态写入 journal（`installing` / `installed` / `error`），下次启动据此提示结果；Windows 无备份 / 回读 / 自动回滚（macOS 流程不变）
- **运行形态判定** `app/main/install-kind.js`：只认 electron-builder portable 目标注入的 `PORTABLE_EXECUTABLE_FILE` / `PORTABLE_EXECUTABLE_DIR`（便携版解包后的目录结构与安装版完全一致，靠文件特征区分不了），主进程把结果写进 `AIROUTE_INSTALL_KIND` 供 server 复用

### 变更

- **Windows 产物由 2 个变 4 个**（每个架构各出两份）：安装版 `AiRoute-<版本>-<arch>-setup.exe`、便携版 `AiRoute-<版本>-<arch>-portable.exe`（两类一眼可辨，不必靠「没有 -setup」反推）。`nsis` / `portable` 均设 `buildUniversalInstaller: false`，否则 electron-builder 会额外合成一个丢掉 `${arch}` 的 `AiRoute-<版本>-setup.exe`，与更新拼名规则对不上。便携版改名的旧名兼容由 Release 上的 `AiRoute.exe`（x64 便携副本，workflow 生成）承担：≤ v1.8.1 客户端手动下载只拼旧名，会回落到它
- **一键升级只接受安装版安装包**：Windows 上便携包带 `/S` 运行只会解包并启动自己（等于开了第二个实例），`installAssetCandidates` 在安装版形态下过滤掉便携包，主进程 `startInstall` 与 `updater-core.isWindowsSetupArtifact` 也会拒绝非 `-setup.exe`
- **便携版不支持一键升级**：`server/update.js` 的 `canOneClick()` 判定 + 检查更新返回 `installKind` / `oneClick`；设置页与侧边栏按形态给出「立即升级」或「手动下载」，手动保存对话框的默认文件名也按形态区分（`-setup.exe` / `-portable.exe`）
- **构建 / 发布自检改为按产物逐个校验**：`scripts/targets.js` 不再手写产物名，改为从 `electron-builder.json` 的 target + `artifactName` 模板推导（`artifacts()` / `artifactsFor()`），`build.js` 与 `verify-release.js` 对 4 个产物逐个校验 exe 元数据版本与体积

### 测试

- `scripts/test-update.js` 由 13 项扩到 25 项：新增「安装版一键升级（Windows）」4 项（校验通过才拉起助手 / SHA-256 不匹配不拉起 / 便携包拒绝 / 托管目录外拒绝）与「安装助手」7 项（参数解析、轮询等待与超时、`/S --updated` 调用、成功路径、安装失败拉起旧版本、等待超时、缺安装包）；测试框架改为同步 + 异步用例统一排队
- `test-workbuddy.js` 第 21 组重写为「构建产物名 ↔ 一键升级资产名一致」：从 `electron-builder.json` 推出产物名，再断言 `server/update.js` 拼出的资产名能命中，改命名时两侧不会各说各话

## [1.8.1] - 2026-10-21

对照参考实现 `linguo2625469/workbuddy2api-panel`（已停更，截至 `73a7560`）的近期提交，逐条重写在本项目技术栈（Node + Vue 3）上，集中修复「协议缺陷」与「静默丢收益」两类问题。

### 修复

- **通道校验失败被判成账号故障（P0）**：上游对 `11-128`（通道校验失败，账号健康）与 `11140`（账号被上游限制）返回的文案完全相同，都是 `request illegal`。旧实现把裸文案当账号故障标记，一旦上游判定请求不像官方客户端就会禁用整池账号。改为按业务码分流：`11-128` → `channel_refused`（换号轮转、不罚号），`11140` → `account_fault`（策略层罚号）；网关提示明确写出「账号本身健康」
- **上游推理队列满载被逐号冷却（P0）**：推理集群排队打满时上游回 `429 + 6021 queue.full`，这是渠道容量事件——同一时刻换任何账号都撞同一堵墙。旧实现按限流处置逐号软冷却，实测 2 秒绞杀整池健康号。新增 `upstream_busy` 分类：终止轮转、返回 503，不写账号冷却
- **`11158` 模型无权限未进模型级负缓存（P0）**：`11158 ... is not allowed for user type` 与 `11102` 同属确定性模型拒绝，但旧实现只认 `11102`，该（账号, 模型）组合每轮都重打一次上游。分类与负缓存均纳入 `11158`；`blockModelClear` 同步清理两类前缀（原先只清 `11102`，`11158` 条目一直挂到 TTL 到期，该模型对该账号最长 6 小时不可选）
- **非流式管线失败一律回 500（P0）**：终态状态码原写死 500，把「换个模型就行」（模型不可用 400）与「池中无号」（503）都说成网关故障。改为透出运行时给出的 `status`，并在 OpenAI 形态响应体附带 `kind` / `code`
- **缓存命中被算成 0，收益静默丢失（P1）**：上游存在「`prompt_tokens` 很大、`prompt_cache_hit_tokens` 恒为 0、`prompt_cache_miss_tokens` 很小」的矛盾形态，命中量被算成 0，缓存收益在统计里消失。`sse.normalizeUsageCacheAliases` 与 `server/upstream.js` 改为对称推导：`prompt - miss` 补出命中量；`prompt == miss` 时命中保持 0（不凭空造命中）；已有的真实命中值不被覆盖
- **`reasoning_text` 片段触发上游 400（P1）**：Codex 走 `/v1/responses`，其历史里的思考片段会被原样透传进 `/v1/chat/completions`，上游 content 类型白名单不含 `reasoning_text`，命中即 `400 code=11101`。`payload.prepareBody` 新增剔除：删掉 `reasoning_text` / `reasoning` 片段；剩空且无 `tool_calls` 时整条消息删除，有 `tool_calls` 时摘掉 `content` 字段（留空数组同样会被拒）
- **空 `function.name` 的脏调用让会话恒 400（P1）**：流式响应在工具名分片到达前异常结束时，聚合器产出 `name:""` 的条目，下一轮原样转发即被上游以「name 必须是非空字符串」拒绝，且带不带配对结果都拒——整条会话从此每轮失败。孤儿清理新增否决条件，只对「`function` 存在且 `name` 为空白字符串」的条目动手，`function` / `name` 缺失的占位条目不扩大打击面
- **同一账号并发刷新 token 把 RT 链作废（P1）**：上游对 refreshToken 反重放，同一 RT 被并发消费会回 12153 并作废整条链，账号从此恒 401。新增按 uid 的单飞表（不同账号仍并行），并在会话失效时采纳磁盘上更新的凭证重试一次（仅当磁盘 RT 与内存不同）
- **模型冷却原因在冷却结束后仍透出（P1）**：冷却到期不清 `e.reason`，原样透出会让面板把健康账号标成「限流中」，也把历史上游原文长期暴露在 `/status` 响应里。改为仅在与冷却态同时存在时透出；禁用态原因仍由 `disabledReason` 单独透出
- **对话请求缺少 `X-Conversation-ID`（P1）**：`conversationHeaders` 在调用方未提供会话 id 时不写该头，上游按缺字段处理。改为始终下发（缺省回落 32 位十六进制），会话 / 请求 / 消息 / 追踪六个 id 头保证齐全
- **官方补偿「盲领」把三种情形做成同构（P1）**：旧实现直接调领取接口，「当前没有补偿」「已经领过」「领取真的失败」在日志里完全一样；而补偿带领取截止日，签到排程停摆（被禁用 / 关机 / 账号被禁用）时会静默过期。改为先查 `compensation-status`、`active && !claimed && credit > 0` 才领取，三类跳过原因分别记录，真实失败（传输 / 非 2xx / 业务码非 0）一律显形，成功日志带截止时间
- **企业切换会话白跑成长任务（P1）**：`token_source=enterprise_switch` 的会话下，成长任务列表、额度查询等**读**端点照常，但 `/v2/report` 行为上报返回 200 却被上游静默丢弃——「读得见、记不上账」，任务进度永不跳动。执行侧（一键完成 / 入队执行 / 定时队列 / 活跃上报 / 连登管家 / 猫猫旅行 / 夜猫子）统一门控，返回 422 并给出「退出企业空间后重新登录授权」的可执行指引；读取、接任务、领奖、签到、保活、余额查询不受影响
- **「已达标未领」的成长任务奖励长期无人领取（P1）**：现有的三条链路都不负责这一环——执行队列只扫「有自动动作」的任务（白名单外永远扫不到），队列路径还要先重跑一遍行为动作而行事件按天幂等（当天第二次直接跳过），一键完成对达标任务直接跳过。于是经真实对话等异步链路点亮的任务，积分长期卡在达标未领。新增分钟级**补领清扫**（`sweepOnce`）：判据只用进度口径（`!claimed && target > 0 && current >= target`），**不认 `accept_status === 'completed'`**（该字段回读时短暂翻转后整体回滚，据此领奖会误领）；接受与领奖都幂等（重复领返回「已领取」，0 分 0 能）；默认与小程序口径分开提交（端标记不同，混提交会让 mp 任务报 `task not found`），领奖端点按任务出处分流而非码常量
- **同账号任务链路互相踩踏（P1）**：一键完成、执行队列、补领清扫三条链路各自持锁，交叉时对同一账号并发发写请求，上游回 `account_busy` 让条目变虚假失败。收敛为模块级单一账号占用表（`tryLockAccount` / `unlockAccount`），抢占失败即整账号本轮跳过，不打断进行中的链路，下一轮自然补上。执行队列改为**按账号整轮持锁**（取锁在 `runAccount` 外层、整个账号跑完后释放）：若只在单条任务里取放，清扫会在两条任务之间抢到账号，后续条目被自己的队列判成占用而变虚假失败
- **补领清扫的账号门控用错口径**：初版复用「成长任务执行」门控（国际版 + 企业切换会话），但那条针对的是 `/v2/report` 行为上报被静默丢弃；企业切换会话的**读端点与领奖实测正常**，拿它当清扫门控会让这类账号的达标奖励永远领不到。改为独立门控 `skipGrowthSweepFor`：国际版 + **真企业版**（`enterpriseId` 非空，上游直接 403 `growth system is only available for personal users`）跳过，企业切换会话照常清扫
- **补领计入「已领取」造成永久 +0 分噪音**：`accept_status` 未落到 `claimed` 时列表仍报 `claimable`，领奖回 `already_claimed`（0 分 0 能）。旧实现照样计入补领数，摘要每轮都写「补领 1 项 +0 分」而实际零到账，把真正的到账淹没。改为 `alreadyClaimed` 只发请求不计入统计（探测仍保留，保证幂等不漏领），且请求间隔节流照旧生效

### 新增

- **官方补偿状态面板**：「定时任务」页新增「官方补偿」卡片：逐号展示当前补偿状态、待领额度、领取截止与倒计时（≤48 小时标红），支持单号领取与逐号领取；查询失败的账号显式标红，不会被渲染成「当前没有待领补偿」。取数只在进页面与手动刷新时发生（补偿状态没有 overview 快照，挂进轮询就是定期轰炸上游），倒计时由本地时钟驱动
- **补偿相关接口**：`GET /api/workbuddy/compensation`（只读状态）、`POST /api/workbuddy/compensation/claim_all`、`POST /api/workbuddy/accounts/:uid/compensation`；汇总里 `errored` 与 `claimed` 分开计，避免把「全部查询失败」说成「当前没有待领补偿」
- **补领清扫排程**：「定时任务」页新增一行（开关 + 间隔分钟 + 最近执行 / 摘要 + 立即执行），默认启用、15 分钟一轮，走独立的分钟级 tick（不占用小时制时点表）；国际版与真企业版账号零上游请求。清扫只做接受 + 领奖两条幂等读改请求，故分钟级负担可忽略；只在真的发生补领 / 接受 / 出错时写运行日志，避免周期性「无事发生」刷屏

### 测试

- 离线测试由 222 项扩到 272 项，新增「P0/P1 协议缺陷回归」分组：错误分类分流（含 `429` 上位优先级）、`11158` 负缓存与清除边界（不碰 6004 限流）、缓存命中推导真值表、`reasoning_text` 与空 `tool_calls` 名清理、企业切换会话识别与执行门控、补偿「查状态 → 待领才领」全分支与汇总口径，以及补领清扫十项（只领达标未领 / 两轮幂等 / mp 端点分流 / 国际版与真企业版零请求 / 企业切换会话照常补领 / 单项失败不阻塞 / 账号占用跳过与解锁补跑 / 列表失败不误领 / `already_claimed` 不计入统计），以及执行队列整轮持锁与占用时「跳过而非失败」

## [1.8.0] - 2026-10-21

### 新增

- **macOS 一键升级**：「设置 → 关于与更新」与侧边栏提示条改为一步完成 **下载 → SHA-256 校验 → 备份 → 原子替换 → 回读校验 → 重启**，任一步失败自动回滚到上一版本
  - 安装包下载到 `userData/updates`，校验值优先取 GitHub Release 资产的 `digest`，缺失时读同版本 `SHA256SUMS.txt`；两者都拿不到时拒绝自动升级（不静默降级）
  - 替换前用 `ditto` 备份当前 `.app` 到 `updates/backup` 并回读可执行文件哈希；`hdiutil` 只读挂载 dmg，复制到 `/Applications` 同卷暂存目录后用 `rename` 完成原子替换
  - 回读校验 `CFBundleShortVersionString`、`codesign --verify --deep --strict` 与可执行文件 SHA-256；任一项不符立即把旧包改名回原位
  - 成功后 `app.relaunch()` 自动重启（Electron 无法单独热重载主进程）；旧包暂留为 `.airoute-old-*.app`，下次启动清理
  - 设置页保留「手动下载安装包」与「回滚到该版本」入口；Windows 与开发模式仍走手动下载
- **升级结果可追溯**：journal 记录每次升级的阶段与结果，启动时提示「已升级到 vX」或「上次升级失败（已回滚）」，失败时展示具体原因

### 工程

- 新增 `app/main/updater-core.js`（安装引擎，不依赖 Electron，可用假命令离线测试）与 `app/main/updater.js`（目标解析 / journal / 重启 / 启动清理）
- 新增 `scripts/test-update.js`（10 项离线测试）：校验值解析、版本比较、路径约束、安装成功、哈希不匹配、回读失败自动回滚、手动回滚
- `npm test` 现在同时运行 WorkBuddy 与一键升级测试

## [1.7.1] - 2026-10-21

### 新增

- **弹窗支持 Esc 关闭**：Providers 新增/编辑、WorkBuddy 账号详情、Benchmark 题目编辑与导入方式选择弹窗均可按 Esc 关闭；新增 `useEscClose` 组合式函数统一监听，输入法组词中（`isComposing`）不响应，避免中文输入时误关弹窗

## [1.7.0] - 2026-10-21

### 新增

- **亮色 / 暗色主题**：新增三态主题切换（跟随系统 / 亮色 / 暗色），默认跟随系统，未选择时不写本地存储；侧边栏底部三格按钮与设置页「外观」区块共享同一份状态，切换后立即生效
- **配色令牌体系**：界面颜色统一收敛到语义令牌（背景 / 文字 / 边框 / 浅底色 / 阴影 / 滚动条 / 图表），亮色取值与原状保持一致，暗色只覆盖颜色，尺寸与圆角两套共用；品牌色与 WorkBuddy 风险色标保持原值
- **首帧不闪白**：`index.html` 预置脚本在首帧渲染前写入 `<html data-theme>`；主进程同步 `nativeTheme.themeSource` 与窗口底色，原生菜单、对话框跟随用户选择，窗口缩放时不再从边缘露出白底

### 说明

- 本版同时包含 `1.7.0-beta.1` / `1.7.0-beta.2` 的 macOS 安装包、多架构产物与应用内更新改动，详见下方两个预发布条目

## [1.7.0-beta.2] - 2026-10-21

### 变更

- **产物名带版本与架构**：Windows 由写死的 `AiRoute.exe` 改为 `AiRoute-<版本>-<架构>.exe`，macOS 同为 `AiRoute-<版本>-<架构>.dmg`（模板见 `electron-builder.json` 的 `artifactName`）
- **Windows 增加 arm64**：`win.target` 配 `x64` + `arm64`，一次构建出两个便携版；macOS 由只出 arm64 扩到 `arm64` + `x64`，Intel Mac 可装
- **应用内更新按架构取包**：`server/update.js` 按 `process.arch` 拼 `x64` / `arm64` 资产名，Windows 保留旧名 `AiRoute.exe` 作回落；Release 额外上传一份 `AiRoute.exe`（x64 副本），兼容 ≤ v1.7.0-beta.1 老客户端的应用内更新
- **自检覆盖多架构**：新增 `scripts/targets.js` 作为平台 / 架构 / 产物命名的单一来源（架构读自 `electron-builder.json`），`scripts/build.js` 与 `scripts/verify-release.js` 逐架构校验 asar 版本、exe 元数据或 Info.plist + ad-hoc 签名、产物体积与 SHA256，任一架构缺失直接中断

## [1.7.0-beta.1] - 2026-10-21

### 新增

- **macOS 安装包（arm64 dmg）**：electron-builder 增加 mac 目标，采用 ad-hoc 签名（`identity: "-"`，无需开发者证书），产物名 `AiRoute-<version>-arm64.dmg`；`scripts/build.js` 与 `scripts/verify-release.js` 补齐 Info.plist 版本、代码签名有效性、dmg 体积与 asar 版本自检，签名缺失或版本不一致会直接中断构建，避免放出无法启动的包
- **自动发布流水线**：新增 `.github/workflows/release.yml`，推送 `v*` tag 时自动在 macOS / Windows 双平台构建、跑离线测试与发布前自检，并创建 GitHub Release；带后缀的 tag（如 `v1.7.0-beta.1`）自动标记为 prerelease，同时上传 `SHA256SUMS.txt`

### 构建与工程

- 提交 `package-lock.json`，CI 用 `npm ci` 可复现安装
- Electron 二进制下载源改为 `AIROUTE_ELECTRON_SOURCE` 控制：不设时走 npmmirror（本地行为不变），CI 走 GitHub 官方源
- electron-builder 显式 `--publish never`：在 tag 上构建时它默认 `onTagOrDraft` 会隐式发布，无 `GH_TOKEN` 时会让已生成的产物被判失败
- 发布前的 SHA256 改用 Node 内置 `crypto` 计算，不再依赖 `shasum` / PowerShell `Get-FileHash`（后者在 Windows runner 上会因模块未自动加载而失败）

## [1.6.1] - 2026-10-15

发布前全面自检（新增端到端冒烟测试 54 项、离线模块测试 220 项，均通过），修复以下问题：

### 修复

- **中文流式内容损坏（严重）**：上游响应按 TCP 分块到达时，分块边界若落在多字节字符中间，逐块 `toString()` 会在字符中部产生替换字符（U+FFFD），中文正文出现乱码且**不报错**、属静默损坏。四条链路（通用 Provider 流式 / Responses 转换 / WorkBuddy 流式 / WorkBuddy 非流式聚合）与用量提取缓冲统一改用增量 UTF-8 解码器，并在流末冲刷残留字节
- **重复的流结束标记**：上游 `[DONE]` 被 TCP 切分到两个分块时检测不到，网关会再补发一个，宽松客户端会因此丢弃其后的尾帧；改为跨分块滑窗检测
- **工具调用编号撞号**：正文里的原生工具调用标记被还原时，合成编号在真实调用的编号登记之前就算好了，导致同一编号出现两次，并让真实调用的函数名被当作重复帧误删；调整为先登记、后编号
- **任务队列同账号并发**：账号去重标记在该账号「取出待执行」的瞬间就被释放，执行期间再次入队会起第二个 worker 并发跑同一账号（上游会判为账号忙，条目变虚假失败）；改为账号执行结束后释放。同时修正队列运行状态在「扫描尚未结束」的窗口内被提前置为结束的问题，避免前端提前停止进度刷新、以及窗口内二次触发抹掉进行中的条目
- **账号被单次抖动打成终态**：对话路径遇到 12153（会话失效）一次就永久禁用账号（只能人工恢复），而保活路径是连续 3 次才禁用；统一为连续 3 次，单次抖动或偶发 12153 不再误伤可用账号
- **指纹脱敏误删正文**：脱敏层的键值剥离规则会一路吞到行尾或分号，用户提问或工具参数中只要出现 `cc_` 后跟 `=`，该处往后的内容会被静默清空；改为遇到空白即停，同时保持对真实指纹的剥离能力
- **发布产物携带作者配置**：打包排除清单遗漏 `state.json` / `server-config.json` / `fallback.json` / `rules.json`，新用户首次启动会选中一个不存在的模型（请求直接失败且界面无从恢复），并可能带上打包机器的指纹字段；四者一并排除，缺失时按内置默认值启动
- **异常堆栈泄漏**：无 body 或畸形 JSON 的写请求会抛错，Express 默认错误处理器把完整调用栈与安装绝对路径回给客户端；新增兜底错误中间件（详情只留服务端日志），为两处请求体解构补空值兜底，并在打包运行时显式切换为 production
- **遗漏的源文件**：`server/workbuddy/versioncheck.js` 与端到端测试脚本 `scripts/smoke-e2e.js` 未被版本控制跟踪（前者已被 `router.js` 引用），补齐

### 文档

- README 重构：以 **WorkBuddy 账号池与积分利用**为主线（积分怎么被花掉、怎么自动赚取、稳定性保障、账号池 8 个页签说明），代理转发、协议转换、智能路由、模型测分等辅助能力一笔带过；补充局域网无鉴权的使用提示

## [1.6.0] - 2026-10-10

### 新增

- **Codex / Responses 协议**：新增 `/v1/responses` 端点，WorkBuddy 通道支持 Responses → Chat 请求转换，并把上游流式帧逐帧回译为 Responses 事件流；使用 Responses 协议的客户端（如 Codex CLI）可直接接入
- **WorkBuddy 改写档位（compat / native）**：高级配置新增档位切换——compat 全量修补（参数归一、工具配对合并、上下文压缩、标记修复），native 保真直通（工具调用原样透传、仅保留上游硬性步骤），工具调用被改写导致异常时可切换排查
- **使用端身份**：高级配置可在 WorkBuddy 桌面端 / CodeBuddy IDE 两种出站指纹间切换，官网积分记录的「使用端」列随 UA 归因改变
- **系统状态面板**：设置页新增服务端版本与端口、应用内存占用（主进程 / 界面 / GPU）、日志缓存占用与「清空缓存」；配套日志自动清理（保留 90 天、目录上限 512MB）
- **推理档位与模型上限升级**：Provider 模型列表的推理档位改为候选下拉（候选来自该模型后台支持的档位并预选默认值，可自定义填写），并支持最大上下文 / 最大输出上限
- **积分历史与用量增强**：积分历史卡片支持按账号筛选与分页（每页 50 条），显示总条数与净变动；账号池「用量」页签新增「昨天」全天合计、数据起点 / 桶数 / 文件占用与「立即落盘」
- **日志页升级**：新增「重试 / 降级」状态识别与筛选、Token 未知显示 "-"、降级链路悬停说明；时间格式带年份

### 修复

- **流式链路健壮性**：长时间无字节的空闲流由看门狗主动收尾（5 分钟），下游断开立即释放上游，200 空流补错误帧与 [DONE] 不再挂死
- **连接策略**：首字节超时后不再换号空转，WAF 坏 IP 快速失败，设备令牌文件按 5 分钟缓存读取；客户端 IP 解析仅在可信代理网段采信转发头，防伪造来源
- **上下文超长与空回答重试**：上游报上下文超长时自动以激进比例（0.5）裁剪重试；「只有思考、没有最终回答」自动换号重试一次；轮转退避加抖动（封顶 8 秒）
- **工具调用保真**：背靠背工具声明自动合并（修复 deepseek 系 503 / 11148 拒绝），截断流中残缺的 tool_calls 参数剔除并留痕，合成调用编号接续防撞
- **启动端口占用防护**：启动时预检端口，若被占用（常见于旧版实例仍在运行、含系统托盘）弹窗明确提示并退出，杜绝「新界面连上旧服务」导致的版本号显示错误与功能错位
- **应用单实例**：重复启动时聚焦已有窗口并退出新进程，不再出现多个托盘实例与端口争用
- **托盘「退出」彻底退出应用**：先移除托盘图标再优雅退出，并带强制退出兜底，不再出现进程残留或托盘幽灵图标
- **「关于与更新」不再展示更新说明正文**，界面更简洁

### 其他

- README 与使用教程对齐当前实现（推理档位逐模型、系统状态、日志筛选、托盘菜单、高级配置等）

## [1.5.0] - 2026-10-09

### 新增

- **积分历史**：日志页新增「积分历史」卡片，每次真实查到的账号余额与上次比对，变动即留痕（正 = 获取，负 = 消耗）；支持读取最近 100 / 300 / 1000 条与净变动统计，账号列自动映射昵称
- **dev:web 脚本**：`pnpm dev:web` 只启动网关服务 + 前端页面（浏览器访问 http://localhost:5173），不启动 Electron 客户端

### 修复

- **上游工具调用标记还原**：请求未携带 tools 声明（客户端一次性 exec 探测、工具声明在中转环节丢失等场景）时，上游会把工具调用以原生标记文本写进助手正文，客户端识别不了导致回合直接结束、工具一次都没执行；现在出站响应（流式与非流式）会识别并还原为标准 tool_calls，判定拿不准时一律原文透出
- **对话缓存键回退**：客户端未提供 `X-Conversation-ID`（如 Claude Code 流量）时回退会话键，避免上游 `prompt_cache_key` 退化为每账号一个常量、同账号下所有客户端共享一个不断被逐出的前缀缓存槽

## [1.4.0] - 2026-10-09

### 新增

- **应用内一键更新**：启动后静默检查 GitHub Releases，发现新版本时侧边栏底部弹出提示条；「设置 → 关于与更新」支持手动检查、查看更新说明、应用内下载新版安装包
  - 双通道获取最新版本：GitHub API 优先，限速或不可达时自动回退 302 重定向解析，结果缓存 30 分钟
  - 下载支持选择保存位置、实时进度显示，完成后一键打开所在文件夹；下载的文件需手动替换当前 AiRoute.exe（不会自动替换），也可跳转 Release 页面手动下载

### 其他

- README 改版：精简界面截图，补充更新检查说明

## [1.3.0] - 2026-10-09

### 新增

- **WorkBuddy 账号池**：无需 API Key，OAuth 登录 WorkBuddy 账号，多号轮转共享额度，失败自动换号重试；含账号池配置页、运行日志与用量统计
- **WorkBuddy 定时任务**：签到、保活、成长任务、夜猫子任务

### 修复

- 托盘右键菜单「Auto (智能路由)」在选中具体模型时仍错误显示勾选的问题（Windows 对 radio 组内无勾选项时误标第一项，已改为 checkbox 渲染）
- 打包排除 WorkBuddy 凭证与个人运行数据，避免随公开发布泄露

### 变更

- **推理档位改为逐模型配置**：原「设置」页全局档位（不使用 / low / medium / high / max）移除，改在 Provider 管理的模型列表中逐模型设置（默认 / low / high / max / xhigh / 自定义值），「默认」表示不干预客户端原值

## [1.2.0] - 2026-09-11

### 新增

- **推理档位设置**：设置页新增「推理档位」下拉框（不使用 / low / medium / high / max，默认 max），保存立即生效无需重启。网关按档位强制覆盖客户端请求中的 `reasoning_effort`，非标档位（如 `xhigh`）不再被 OpenAI 协议上游拒绝（400，code 20024）

### 修复

- **system 消息兼容**：修复按 OpenAI 习惯把 `role:"system"` 消息放进 `messages` 数组的客户端（如 CodeBuddy）调用 Anthropic 协议上游报 `invalid params`、表现为 "All providers failed" 的问题——转发前自动把 system 消息提取合并到顶层 `system` 字段
- **打包脚本**：Electron 二进制镜像改为 npmmirror 直连，自动清理失效的 `ELECTRON_CUSTOM_DIR` 环境变量，解决打包时下载 404；规避 `pnpm-lock.yaml` 导致构建工具误调旧版 pnpm 而失败的问题

## [1.1.0] - 2026-09-07

### 新增

- **模型测分（Benchmark）**：内置 40 题题库（代码生成、代码修复、SQL、数学、逻辑推理、翻译、指令遵循、结构化输出、长上下文 9 个维度，满分 200 分），支持多模型并发评测
  - 客观题按规则自动判分：`exact` 精确匹配 / `contains` 关键词 / `regex` 正则 / `json` Schema 校验
  - 主观题可指定裁判模型按评分细则（rubric）打分
  - 题库可视化增删改、导入/导出 JSON、一键恢复内置题库
  - 评测结果输出总分与得分率、分类得分率、平均延迟、Token 消耗横向对比
- **Provider 多模型**：一个 Provider 可配置多个模型，每个模型可单独设置最大上下文与最大输出；老配置顶层 `model` 字段自动兼容
- **Provider 管理页改版**：由卡片网格改为一行一个的列表布局，信息层级压缩，模型 chip 化展示并可折叠
- **模型引用体系**：切换与路由的最小单位改为 `Provider名/模型ID`，侧边栏、状态面板、托盘菜单、路由规则、兜底模型四处统一
- **统一设计体系**：抽离 CSS 设计令牌（品牌色/语义色/文本色/边框/圆角/字号），全部页面样式统一维护
- **使用教程页**：接入地址随实际端口动态展示，功能概览补齐 Token 统计与模型测分

### 修复

- 托盘菜单：右键弹出前异步刷新，模型列表与选中态保持最新；修复打包后路径错误导致主进程崩溃
- 评测完成状态值前后端不一致（`done` → `completed`），历史列表不再出现「进行中」卡死记录；服务重启后残留的进行中记录自动标记为失败
- 流式响应：增加行缓冲，TCP 拆包导致 SSE 帧被截断时不再丢失用量统计
- 端点 URL 拼接：自动去除用户配置的尾斜杠，避免拼出 `//v1/messages` 双斜杠
- 自定义规则关键词：英文关键词按单词边界匹配，避免 `go` 误命中 `google`
- API 安全：CORS 收紧为仅放行本机来源；`/api/state`、`/api/rules`、`/api/server-config` 增加入参校验，非法引用/端口/规则不再落盘
- 移除永不命中的 `chatbot_task` 路由条件选项（与引擎实际支持的条件对齐）

## [1.0.0] - 2026-08

### 新增

- 初始版本：Anthropic / OpenAI 双协议请求代理、模型切换、智能路由（auto 模式）、Fallback 兜底、日志系统、Token 统计、Electron 可视化客户端、系统托盘
