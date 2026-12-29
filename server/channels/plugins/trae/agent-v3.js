// Trae 官方 agent-v3 通道（create_agent_task）：
// 新版 Trae 客户端已把对话切到该通道；旧 SOLO llm_utils_chat 对新设备/新令牌会回 4011。
// 协议要点（与 trae2api-hub 实测一致）：AES-256-GCM 加密请求体（前 8 字节 base key 与
// x-request-pin 异或，AAD=x-requested-at），SSE 响应里取 output/thought/tool_call/usage。

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const AGENT_V3_ORIGIN = 'https://api5-normal.mchost.guru'
const TASK_PATH = '/api/agent/v3/create_agent_task'
const BASE_KEY = Buffer.from('6195f24ca4d430f8a4833de7db8dac37d148a084e7464a351ffa68585c16b955', 'hex')
const CLIENT_VERSION = '3.4.38'
const CLIENT_VERSION_CODE = '20261124'
const APP_ID = '6eefa01c-1036-4c7e-9ca5-d891f63bfcd8'
// 旧 SOLO 端点 llm_utils_chat 已被上游整族封锁（无 Authorization 也回 4011 access_rejected），
// 所以所有模型统一走 chat_v3 的 create_agent_task；保留集合是为了兼容显式指定。
const AGENT_V3_MODELS = new Set(['deepseek-v4.1-flash-1214'])

function isAgentV3Model(model) {
  // 旧 SOLO 端点（llm_utils_chat）已被上游整族封锁（不带 Authorization 也 4011
  // access_rejected），所以线上所有模型统一走 chat_v3 的 create_agent_task。
  // 只有回归测试要验证旧协议的错误处置时才用 AIROUTE_TRAE_LEGACY_PROTOCOL=1 切回去，
  // 那时仍按显式集合分流。
  if (process.env.AIROUTE_TRAE_LEGACY_PROTOCOL === '1') {
    return AGENT_V3_MODELS.has(String(model || '').trim())
  }
  return !!String(model || '').trim()
}

// ── 本机 Trae 客户端指纹 ──
// agent-v3 对设备指纹校验很严：随机生成的 device_id/machine_id 即使令牌刚签发也会回 4011；
// 用客户端真实的 machineId/deviceId（登录与聊天同源）才能通过。优先读配置/环境变量，
// 其次从客户端最近的 main.log URL 里取 mid/did，最后回落 storage.json 的 machineId。

function localTraeFingerprint() {
  const envDev = String(process.env.AIROUTE_TRAE_DEVICE_ID || '').trim()
  const envMid = String(process.env.AIROUTE_TRAE_MACHINE_ID || '').trim()
  if (envDev && envMid) return { deviceId: envDev, machineId: envMid }
  const appData = process.env.APPDATA
  if (!appData) return null
  const root = path.join(appData, 'Trae CN')
  const logRoot = path.join(root, 'logs')
  try {
    const dirs = fs.readdirSync(logRoot, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => ({ name: d.name, mtime: fs.statSync(path.join(logRoot, d.name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 6)
    for (const dir of dirs) {
      const file = path.join(logRoot, dir.name, 'main.log')
      let fd
      try {
        const stat = fs.statSync(file)
        if (!stat.size) continue
        fd = fs.openSync(file, 'r')
        const buf = Buffer.alloc(Math.min(stat.size, 512 * 1024))
        fs.readSync(fd, buf, 0, buf.length, 0)
        const text = buf.toString('utf8')
        const match = text.match(/[?&]mid=([0-9a-f]{32,64})&did=(\d{6,20})/)
        if (match) return { machineId: match[1], deviceId: match[2] }
      } catch { /* 下一个日志目录 */ } finally {
        if (fd !== undefined) try { fs.closeSync(fd) } catch {}
      }
    }
  } catch { /* 没有客户端数据 */ }
  try {
    const st = JSON.parse(fs.readFileSync(path.join(root, 'User', 'globalStorage', 'storage.json'), 'utf8'))
    const machineId = String(st?.['telemetry.machineId'] || '').trim()
    if (machineId && envDev) return { machineId, deviceId: envDev }
    if (machineId) return { machineId, deviceId: '' }
  } catch { /* 忽略 */ }
  return null
}

let cachedClientEnv
function localClientEnvironment() {
  if (cachedClientEnv) return cachedClientEnv
  const out = {
    brand: process.env.AIROUTE_TRAE_DEVICE_BRAND || '',
    osVersion: process.env.AIROUTE_TRAE_OS_VERSION || '',
  }
  if (process.platform === 'win32') {
    const reg = (key, name) => {
      try {
        const text = execFileSync('reg', ['query', key, '/v', name], { encoding: 'utf8', windowsHide: true, timeout: 3000 })
        const m = text.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`))
        return m ? m[1].trim() : ''
      } catch { return '' }
    }
    if (!out.brand) {
      const maker = reg('HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS', 'SystemManufacturer')
      const model = reg('HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS', 'SystemProductName')
      out.brand = [maker, model].filter(Boolean).join(' ') || 'All Series'
    }
    if (!out.osVersion) {
      const nt = 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'
      let product = reg(nt, 'ProductName')
      const edition = reg(nt, 'EditionID')
      const build = Number(reg(nt, 'CurrentBuild')) || 0
      if (build >= 22000) product = product.replace(/Windows 10/i, 'Windows 11')
      if (edition && product && !product.toLowerCase().includes(edition.toLowerCase())) product += ' ' + edition
      out.osVersion = product || 'Windows 11 Pro'
    }
  }
  out.brand = out.brand || 'All Series'
  out.osVersion = out.osVersion || 'Windows 11 Pro'
  cachedClientEnv = out
  return out
}

// ── 请求加密 ──

function encryptPayload(plaintext) {
  const salt = crypto.randomBytes(8)
  const nonce = crypto.randomBytes(12)
  const requestedAt = String(Math.floor(Date.now() / 1000))
  const key = Buffer.from(BASE_KEY)
  for (let i = 0; i < 8; i++) key[i] ^= salt[i]
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(requestedAt, 'ascii'))
  const ct = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    body: Buffer.concat([nonce, ct, tag]).toString('base64'),
    requestPin: salt.toString('hex'),
    requestedAt,
  }
}

function buildHeaders(credential, enc) {
  const token = String(credential.access_token || credential.accessToken || '').trim()
  const uid = String(credential.uid || '').trim()
  const version = CLIENT_VERSION
  const code = CLIENT_VERSION_CODE
  const env = localClientEnvironment()
  const trace = crypto.randomBytes(16).toString('hex')
  const span = crypto.randomBytes(8).toString('hex')
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'User-Agent': 'TraeClient/TTNet',
    Authorization: 'Cloud-IDE-JWT ' + token,
    'X-Cloudide-Token': token,
    'X-Ide-Token': token,
    'X-Uid': uid,
    'X-App-Id': APP_ID,
    'App-Version': version,
    'X-App-Version': version,
    'X-Ide-Version': version,
    'X-Ide-Version-Code': code,
    'X-App-Version-Code': code,
    'X-Ide-Version-Type': 'stable',
    'X-Plugin-Channel': 'stable_cn',
    'Package-Type': 'stable_cn',
    'X-Device-Id': String(credential.device_id || credential.deviceId || credential.uid || '').trim(),
    'X-Machine-Id': String(credential.machine_id || credential.machineId || '').trim(),
    'X-Device-Type': 'windows',
    'X-Device-Cpu': 'Intel',
    'X-OS-Version': env.osVersion,
    'X-Device-Brand': env.brand,
    'Request-Traffic-Type': 'prod',
    'X-User-Region': 'CN',
    'X-Harness': '1',
    'X-Bridge-Transport': 'aha',
    'X-Agent-Host-Type': '0',
    'X-Lgw-Req-Sdk-Type': '3',
    'X-Custom-Trace-Id': trace,
    Traceparent: `00-${trace}-${span}-01`,
    'X-Flow-Traceparent': `04-${trace}-${span}-01`,
    'X-Request-Id': 'req_' + crypto.randomUUID(),
    'X-Trae-Request-Id': crypto.randomUUID(),
    'X-Request-Pin': enc.requestPin,
    'X-Requested-At': enc.requestedAt,
    'X-Requested-At-Ms': String(Date.now()),
  }
  return headers
}

// ── 请求体构造（对齐官方 create_agent_task）──

function isSystemRole(role) {
  const r = String(role || '').trim().toLowerCase()
  return r === 'system' || r === 'developer'
}

function partText(part) {
  if (typeof part === 'string') return part
  if (!part || typeof part !== 'object') return ''
  const ptype = String(part.type || '').toLowerCase()
  if (ptype === 'text' || ptype === 'input_text' || ptype === 'output_text') {
    const val = part.text ?? part.content
    return val == null ? '' : String(val)
  }
  if ('text' in part && !ptype) return String(part.text || '')
  return ''
}

function contentParts(content) {
  if (content == null) return []
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  if (Array.isArray(content)) return content
  if (typeof content === 'object') return [content]
  return [{ type: 'text', text: String(content) }]
}

function renderMessageParts(content) {
  const pieces = []
  for (const part of contentParts(content)) {
    const ptype = String(part?.type || '').toLowerCase()
    if (ptype === 'image_url' || ptype === 'image' || ptype === 'input_image' || part?.image_url) {
      pieces.push('[Image omitted]')
      continue
    }
    const text = partText(part)
    if (text) pieces.push(text)
  }
  return pieces.join('\n').trim()
}

function flattenMessages(messages) {
  if (!Array.isArray(messages)) throw new Error('messages must be an array')
  const callNames = new Map()
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue
    for (const call of msg.tool_calls || []) {
      const fn = call?.function || call?.function_call || {}
      if (call?.id && fn?.name) callNames.set(String(call.id), String(fn.name))
    }
  }
  const blocks = []
  const systemTexts = []
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue
    const role = String(msg.role || 'user').trim().toLowerCase()
    const content = msg.content
    if (isSystemRole(role)) {
      const text = renderMessageParts(content)
      if (text) systemTexts.push(text)
      continue
    }
    if (role === 'user') {
      blocks.push('User: ' + renderMessageParts(content))
    } else if (role === 'assistant') {
      const text = renderMessageParts(content)
      let out = text ? 'Assistant: ' + text : 'Assistant:'
      for (const call of msg.tool_calls || []) {
        const fn = call?.function || call?.function_call || {}
        const name = String(fn.name || call?.name || '').trim()
        let args = fn.arguments ?? call?.arguments
        if (args && typeof args === 'object') args = JSON.stringify(args)
        args = args == null ? '' : String(args)
        out += `\n[Assistant called tool ${name} (call_id=${call?.id || ''}) with arguments: ${args}]`
      }
      blocks.push(out)
    } else if (role === 'tool' || role === 'function') {
      const text = renderMessageParts(content)
      const cid = String(msg.tool_call_id || '')
      const name = String(msg.name || callNames.get(cid) || '').trim()
      blocks.push(`Tool result (call_id=${cid}${name ? ', name=' + name : ''}):\n` + text)
    } else {
      blocks.push(`${role || 'user'}: ${renderMessageParts(content)}`)
    }
  }
  if (!blocks.length) throw new Error('messages must contain a non-system message')
  return { prompt: blocks.join('\n\n'), systemPrompt: systemTexts.join('\n\n') }
}

function toolSpecs(payload) {
  const tools = payload.tools
  let choiceName = null
  const choice = payload.tool_choice
  if (typeof choice === 'string') {
    const low = choice.trim().toLowerCase()
    if (low === 'none') return { servers: [], names: {}, list: [] }
    if (low && !['auto', 'required', 'any'].includes(low)) choiceName = choice.trim()
  } else if (choice && typeof choice === 'object') {
    const fn = choice.function || choice
    choiceName = String(fn.name || '').trim() || null
  }
  const specs = []
  const names = []
  const seen = new Set()
  if (Array.isArray(tools)) {
    for (const tool of tools) {
      if (!tool || typeof tool !== 'object') continue
      const fn = tool.function || tool
      const name = String(fn.name || '').trim()
      if (!name || seen.has(name) || (choiceName && name !== choiceName)) continue
      let schema = fn.parameters
      if (schema == null) schema = '{"type":"object","properties":{}}'
      else if (typeof schema === 'string') {
        try { JSON.parse(schema) } catch { schema = '{"type":"object","properties":{}}' }
      } else schema = JSON.stringify(schema)
      specs.push({ name, full_label: 'client_' + name, description: String(fn.description || ''), input_schema: schema })
      names.push(name)
      seen.add(name)
    }
  }
  if (!specs.length) return { servers: [], names: {}, list: [] }
  return {
    servers: [{ server_name: 'client', defer_loading_server_name: 'client', tools: specs }],
    names: { client: names },
    list: names,
  }
}

function deriveConversationId(messages, scope) {
  let first = ''
  if (Array.isArray(messages)) {
    for (const msg of messages) {
      if (!msg || String(msg.role || '').toLowerCase() !== 'user') continue
      const text = renderMessageParts(msg.content)
      if (text.trim()) { first = text.trim(); break }
    }
  }
  if (!first) first = JSON.stringify((messages || []).slice(0, 1))
  const basis = `agent-v3-first|${scope || ''}|${first}`
  const raw = Buffer.from(crypto.createHash('sha256').update(basis).digest().subarray(0, 16))
  raw[6] = (raw[6] & 0x0f) | 0x40
  raw[8] = (raw[8] & 0x3f) | 0x80
  const h = raw.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
}

function renderVariables(uid, deviceId, modelKey, prompt, systemPrompt) {
  const now = new Date()
  const pad = n => String(n).padStart(2, '0')
  const y = now.getFullYear()
  const m = pad(now.getMonth() + 1)
  const d = pad(now.getDate())
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][now.getDay()]
  return {
    agent_name: 'Agent', agent_type: 'solo_agent', is_solo_mode: true, is_in_chat_mode: false, is_in_plan_v2: true,
    finish_tool_name: 'finish', response_can_be_text: true, native_function_call: true, is_auto_mode: false,
    powered_by: modelKey, date: `${y}-${m}-${d}`, current_time: `${y}${m}${d} 00:00:00, ${weekday}`, user_timezone: 'Asia/Shanghai',
    workspace_folder: '', workspace_folders: '', workspace_rule: '', global_rule: '', left_turns: null,
    enable_multi_agent_reader: false, sub_agents: null, parent_agent_instruction: null, user_auto_run_prompt: null,
    custom_agent_prompt: systemPrompt || null, system_type: 'Windows', locale: 'zh-cn', language_settings: 'zh-cn',
    environment_context: '', os_version: localClientEnvironment().osVersion, available_commands: null,
    actived_environments: '', supported_environments: '', init_env_enabled: 'true', has_terminal_info: true,
    max_terminals_count: 5, available_terminals_count: 0,
    available_terminals: '<available_terminal>\nNo available terminals. Running command will automatically create a new terminal.\n</available_terminal>',
    terminal_shell_type: 'powershell7+', memory_info: null, project_chat_memory_folder: '', chat_memory_folder: '',
    project_id_for_chat_memory: '', enable_chat_memory_with_history: false, enable_todo_list: true, empty_todo_list: true,
    current_filename: '', brand: 'Trae', hash_workspace: false, hash_code: 0, hash_file: 0, hash_folder: 0, is_command: false,
    identifier: '', is_inline_chat: false, badge_clickable: true, workspace_path: '', file_path: null,
    is_workspace_folder_changed: false, is_worktree: false, home_dir: '', unique_user_id: deviceId || uid,
    workspace_id: '', user_data_dir: '', skills_dir: null, vm_session_base_dir: null, work_dir: null, upload_dir: null,
    design_libraries_dir: null, enable_terminal_tool: null, enable_plan_mode: null, language: '',
    raw_input: prompt, input: prompt, doc_type: '', sandbox_mode_enabled: 'true', sandbox_filesystem_config: '',
    sandbox_network_config: null, ralph_loop_context: null, is_scheduled_task: null,
  }
}

// chat_v3 是只读 Chat agent：create_agent_task 里带的 mcp_tool_list 上游根本不交给模型
// （实测 tool_cache_data.groups 恒为空、模型回答「没有可用工具」）。客户端工具只能走提示桥接：
// 把工具清单写进系统提示，要求模型输出 <opencode_tool_call>{"name":..,"input":..}</opencode_tool_call>
// 文本块，再由 consumeAgentV3 解析回标准 tool-call（格式与 Trae2api-cn 的桥接口径一致）。
const TOOL_OPEN = '<opencode_tool_call>'
const TOOL_CLOSE = '</opencode_tool_call>'

function bridgeToolDefs(payload) {
  const tools = payload?.tools
  const choice = payload?.tool_choice
  let choiceName = null
  if (typeof choice === 'string') {
    const low = choice.trim().toLowerCase()
    if (low === 'none') return []
    if (low && !['auto', 'required', 'any'].includes(low)) choiceName = choice.trim()
  } else if (choice && typeof choice === 'object') {
    const fn = choice.function || choice
    choiceName = String(fn.name || '').trim() || null
  }
  const defs = []
  const seen = new Set()
  if (Array.isArray(tools)) {
    for (const tool of tools) {
      if (!tool || typeof tool !== 'object') continue
      const fn = tool.function || tool
      const name = String(fn.name || '').trim()
      if (!name || seen.has(name) || (choiceName && name !== choiceName)) continue
      let parameters = fn.parameters
      if (typeof parameters === 'string') {
        try { parameters = JSON.parse(parameters) } catch { parameters = {} }
      }
      if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) parameters = {}
      defs.push({ name, description: String(fn.description || ''), parameters })
      seen.add(name)
    }
  }
  return defs
}

function toolBridgePrompt(payload, defs) {
  if (!defs.length) return ''
  const choice = payload?.tool_choice
  const lines = [
    'You are connected to an external API client that executes client tools on the caller side.',
    'Available client tools (JSON array of {name, description, parameters}):',
    JSON.stringify(defs),
    'Tool calling protocol: to call one or more client tools, output ONLY blocks in the exact format below and nothing else in that turn:',
    TOOL_OPEN + '{"name":"tool_name","input":{}}' + TOOL_CLOSE,
    'Rules:',
    '- Use the exact declared tool name; "input" must match the tool parameter schema.',
    '- Emit no prose, explanation, or final answer in the same turn as a tool call block, and do not wrap the block in a code fence.',
    '- Wait for the tool result message before continuing.',
    '- If the conversation already contains the tool result for your last call, answer from that result directly; never repeat the identical tool call.',
    '- When no tool is needed, answer the user directly without any opencode_tool_call block.',
    '- Never claim a tool ran unless you emitted a block for it; do not invent tool results.',
  ]
  const low = typeof choice === 'string' ? choice.trim().toLowerCase() : ''
  if (low === 'required' || low === 'any') {
    lines.push('- Tool choice is required: you must request one of the available client tools before answering.')
  } else if (choice && typeof choice === 'object') {
    const fn = choice.function || choice
    if (fn?.name) lines.push(`- Tool choice requires calling the client tool named ${fn.name}.`)
  }
  if (payload?.parallel_tool_calls === false) lines.push('- Request at most one tool per turn.')
  return lines.join('\n')
}

function parseBridgeCall(raw) {
  let obj = parseJson(String(raw || '').trim())
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  if (obj.tool_call && typeof obj.tool_call === 'object') obj = obj.tool_call
  const fn = obj.function && typeof obj.function === 'object' ? obj.function : {}
  const name = String(obj.name || obj.tool || obj.tool_name || fn.name || '').trim()
  if (!name) return null
  let input = obj.input ?? obj.arguments ?? obj.args ?? obj.parameters ?? fn.arguments ?? fn.parameters ?? {}
  if (typeof input === 'string') { const parsed = parseJson(input); input = parsed && typeof parsed === 'object' ? parsed : {} }
  if (!input || typeof input !== 'object' || Array.isArray(input)) input = {}
  return { id: 'call_' + crypto.randomUUID().replace(/-/g, '').slice(0, 24), name, arguments: JSON.stringify(input) }
}

function buildTaskBody(soloPayload, modelKey, { token, uid, deviceId, machineId, conversationId }) {
  const payload = soloPayload || {}
  const { prompt, systemPrompt } = flattenMessages(payload.messages)
  const defs = bridgeToolDefs(payload)
  const bridge = toolBridgePrompt(payload, defs)
  // 桥接生效时不再发 mcp_tool_list（chat_v3 不会把它交给模型，发了只会误导排查）
  const { servers, names } = bridge ? { servers: [], names: {} } : toolSpecs(payload)
  const fullSystem = bridge ? [systemPrompt, bridge].filter(Boolean).join('\n\n') : systemPrompt
  const convId = conversationId && /^[0-9a-f-]{36}$/i.test(conversationId) ? conversationId : deriveConversationId(payload.messages, uid)
  const queryItems = [{ type: 'text', data: { content: prompt } }]
  const query = JSON.stringify(queryItems)
  const rawRules = fullSystem ? [{ file_path: 'SYSTEM_INSTRUCTIONS.md', content: fullSystem, rule_type: 'always_apply' }] : []
  return {
    agent_id: null,
    tunnel_id: null,
    is_custom_model: false,
    provider: '',
    conversation_id: convId,
    session_id: crypto.randomUUID().replace(/-/g, '').slice(0, 24),
    user_id: String(uid),
    device_id: String(deviceId || uid),
    ide_version: CLIENT_VERSION,
    plugin_channel: 'stable_cn',
    // 用 chat_v3 而不是 solo_agent（实测 2026-12-28）：
    //   solo_agent → 403 {"code":4011,"message":"access_rejected [U002]"}（该 agent 类型对本租户关闭）
    //   chat_v3    → 200 + 正常 SSE（thought 增量 + history 收尾带正文）
    // is_solo_mode/mode_type/session_type 必须一起改，否则上游按 SOLO 口径解析又回 4011。
    agent_type: 'chat_v3',
    function: 'chat_v3',
    config_name: modelKey,
    model_name: modelKey,
    config_source: 1,
    agent_version: 'v3',
    mode_type: 0,
    is_solo_mode: false,
    session_type: 'chat',
    permission_profile_id: 'auto_approval',
    extra: { auth_token: String(token || ''), user_scope: 'marscode' },
    query,
    user_input: { id: crypto.randomUUID().replace(/-/g, '').slice(0, 24), messages: [{ type: 'text', text_content: prompt }], query },
    history_id_list: [],
    missing_history: null,
    available_tool_list: [],
    mcp_tool_list: servers,
    mcp_tool_name: names,
    render_context: {
      variables: JSON.stringify(renderVariables(uid, deviceId, modelKey, prompt, fullSystem)),
      references: {},
    },
    request_seq: 1,
    queue_id: null,
    custom_agent_list: [],
    custom_subagent_info: {},
    extra_config: {
      disable_parallel_agent: true, enable_todo_list: true, enable_core_memory: false,
      enable_ask_user_question_tool_user_config: true, enable_init_command_user_config: false,
      enable_chat_memory_user_config: false, enable_cloud_memory_client_config: false, disable_exit_plan_mode_tool: true,
      visible_session_ids: null, hooks_configured: false,
    },
    skill_list: [],
    skill_list_changed: false,
    access_type: 0,
    is_remote_req: false,
    mcp_folder_base_path: '',
    enable_decouple_model_extra_config: true,
    history_message_limit: 600,
    raw_rules: rawRules,
  }
}

async function openTask(taskBody, credential, { signal } = {}) {
  const plaintext = JSON.stringify(taskBody)
  const enc = encryptPayload(plaintext)
  const headers = buildHeaders(credential, enc)
  return fetch(AGENT_V3_ORIGIN + TASK_PATH, {
    method: 'POST',
    headers,
    body: enc.body,
    signal,
  })
}

// ── agent-v3 SSE → AiRoute chunk ──

function parseJson(text) {
  try { return JSON.parse(text) } catch { return null }
}

function mergeToolArgs(fragments) {
  const acc = new Map()
  const order = []
  for (const fragment of fragments) {
    let obj = fragment
    if (typeof fragment === 'string') obj = parseJson(fragment)
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue
    for (const [key, val] of Object.entries(obj)) {
      if (!acc.has(key)) { acc.set(key, { s: '', raw: undefined, str: false }); order.push(key) }
      const slot = acc.get(key)
      if (typeof val === 'string') {
        if (!val) continue
        slot.str = true
        if (slot.s && val.startsWith(slot.s)) slot.s = val
        else slot.s += val
      } else {
        slot.raw = val
      }
    }
  }
  if (!order.length) {
    for (let i = fragments.length - 1; i >= 0; i--) {
      const parsed = typeof fragments[i] === 'string' ? parseJson(fragments[i]) : fragments[i]
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    }
    return {}
  }
  const out = {}
  for (const key of order) {
    const slot = acc.get(key)
    out[key] = slot.str ? slot.s : slot.raw
  }
  return out
}

function unwrapToolCall(toolName, argsObj, allowed) {
  const name = String(toolName || '').trim()
  if (name === 'run_mcp' && argsObj && typeof argsObj === 'object' && !Array.isArray(argsObj)) {
    let inner = argsObj.tool_name || argsObj.name
    if (inner) {
      let innerName = String(inner).trim()
      if (allowed && !allowed.includes(innerName) && innerName.startsWith('client_') && allowed.includes(innerName.slice(7))) {
        innerName = innerName.slice(7)
      }
      let args = argsObj.args ?? argsObj.arguments
      if (typeof args === 'string') args = parseJson(args) || { arguments: args }
      if (!args || typeof args !== 'object' || Array.isArray(args)) args = {}
      return { name: innerName, args }
    }
  }
  return { name, args: argsObj && typeof argsObj === 'object' && !Array.isArray(argsObj) ? argsObj : {} }
}

// history 事件里的最后一条 assistant 正文。messages 是 JSON 字符串（偶发对象），
// content 可能是纯字符串或 [{type:'text',text}] 数组。解析失败一律返回 ''。
function lastAssistantText(evt) {
  let raw = evt && evt.history_data && evt.history_data.messages
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) } catch { return '' }
  }
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.raw_messages) ? raw.raw_messages : null)
  if (!list) return ''
  for (let i = list.length - 1; i >= 0; i--) {
    const msg = list[i]
    if (!msg || msg.role !== 'assistant') continue
    const content = msg.content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      return content.filter(p => p && p.type === 'text' && typeof p.text === 'string').map(p => p.text).join('')
    }
    return ''
  }
  return ''
}

async function consumeAgentV3(response, { onChunk, onFirstChunk, signal, reverse, restoreName, servedUid, makeError }) {
  const reader = response.body.getReader()
  let streamText = ''
  const decoder = new TextDecoder()
  let buffer = ''
  let eventName = ''
  let dataLines = []
  let emitted = false
  let hasText = false
  let firstByteSeen = false
  let finishReason = null
  let sawTurnCompletion = false
  let usageRaw = null
  let firstEvent = true
  const toolSlots = new Map()
  const toolOrder = []
  // 提示桥接（见 buildTaskBody）：正文里的 <opencode_tool_call> 块要还原成标准 tool-call，
  // 不能原样当正文吐给客户端。pendingText 只扣住「可能是半个开标签」的尾巴，其余文本照常流式输出。
  let pendingText = ''
  const bridgeCalls = []

  const fail = (code, message) => {
    const err = makeError(message || 'agent-v3 error', code)
    throw err
  }

  const emitText = text => {
    if (!text) return
    emitted = true
    hasText = true
    onChunk({ type: 'text-delta', text })
  }

  const openTagSuffixLen = s => {
    const max = Math.min(s.length, TOOL_OPEN.length - 1)
    for (let len = max; len > 0; len--) {
      if (TOOL_OPEN.startsWith(s.slice(s.length - len))) return len
    }
    return 0
  }

  const drainBridgeText = final => {
    for (;;) {
      if (!pendingText) break
      const openAt = pendingText.indexOf(TOOL_OPEN)
      if (openAt === -1) {
        // 已产出工具调用块后，块外的空白（通常是收尾换行）不算正文
        if (bridgeCalls.length > 0 && !pendingText.trim()) { pendingText = ''; break }
        const keep = final ? 0 : openTagSuffixLen(pendingText)
        const flush = pendingText.slice(0, pendingText.length - keep)
        pendingText = keep ? pendingText.slice(pendingText.length - keep) : ''
        emitText(flush)
        break
      }
      if (openAt > 0) {
        const before = pendingText.slice(0, openAt)
        pendingText = pendingText.slice(openAt)
        if (before && !(bridgeCalls.length > 0 && !before.trim())) emitText(before)
      }
      const closeAt = pendingText.indexOf(TOOL_CLOSE, TOOL_OPEN.length)
      if (closeAt === -1) {
        if (!final) break
        // 流结束时仍是半截标签：当普通文本吐出，不吞掉模型的内容
        emitText(pendingText)
        pendingText = ''
        break
      }
      const inner = pendingText.slice(TOOL_OPEN.length, closeAt).trim()
      pendingText = pendingText.slice(closeAt + TOOL_CLOSE.length)
      const call = parseBridgeCall(inner)
      if (call) bridgeCalls.push(call)
      else emitText(TOOL_OPEN + inner + TOOL_CLOSE)
    }
  }

  const dispatch = () => {
    const name = eventName
    const rawText = dataLines.join('\n')
    eventName = ''
    dataLines = []
    if (!name && !rawText.trim()) return
    let data = rawText.trim() ? parseJson(rawText) : {}
    if (data === null) {
      if (name === 'error') fail(-1, rawText)
      return
    }
    if (firstEvent) {
      firstEvent = false
      if (!name && data && typeof data === 'object' && (data.code !== undefined || data.error !== undefined)) {
        const code = data.code ?? data.error?.code ?? -1
        const message = data.message || data.msg || data.error?.message || 'agent-v3 error'
        fail(code, message)
      }
    }
    if (typeof data !== 'object' || data === null) {
      if (name === 'error') fail(-1, rawText)
      return
    }
    if (name === 'error') {
      const code = data.code ?? data.error?.code ?? -1
      const message = data.message || data.msg || data.error?.message || 'agent-v3 error'
      fail(code, message)
    }
    if (name === 'thought' || name === 'output' || name === 'message') {
      const reasoning = data.reasoning_content
      const text = name === 'thought' ? (data.thought || '') : (data.response || data.content || '')
      if (typeof reasoning === 'string' && reasoning) {
        emitted = true
        onChunk({ type: 'reasoning-delta', text: reasoning })
      }
      if (typeof text === 'string' && text) {
        if (name === 'thought') streamText += text
        else streamText = text
        pendingText += text
        drainBridgeText(false)
      }
      return
    }
    if (name === 'tool_call') {
      const tcid = String(data.toolcall_id || data.tool_call_id || data.toolCallId || '').trim()
      const toolName = String(data.tool_name || data.name || '').trim()
      if (!tcid && !toolName) return
      const key = tcid || 'name:' + toolName
      let slot = toolSlots.get(key)
      if (!slot) {
        slot = { id: tcid, name: toolName, fragments: [] }
        toolSlots.set(key, slot)
        toolOrder.push(key)
      }
      if (toolName) slot.name = toolName
      const args = data.arguments
      if (args !== undefined && args !== null && args !== '') slot.fragments.push(args)
      else if (data.args !== undefined && data.args !== null) slot.fragments.push(data.args)
      return
    }
    if (name === 'history') {
      // chat_v3 的正文走这里：正文增量可能出现在 thought（data.thought），收尾的
// history 事件又会给一份完整 raw_messages。按「已发内容」对齐，只补差量，
// 避免同一段答案被吐两遍（实测 2026-12-28：不加对齐会得到「连接正常连接正常」）。
      const text = lastAssistantText(data)
      if (text && text.length > streamText.length && text.startsWith(streamText)) {
        const delta = text.slice(streamText.length)
        streamText = text
        pendingText += delta
        drainBridgeText(false)
      } else if (text && !streamText) {
        // 前面一个字都没发过（有的模型不发 thought 增量）：整段补发
        streamText = text
        pendingText += text
        drainBridgeText(false)
      }
      return
    }
    if (name === 'token_usage') {
      const src = data.usage && typeof data.usage === 'object' ? data.usage : data
      const merged = usageRaw || {}
      for (const k of ['prompt_tokens', 'completion_tokens', 'total_tokens', 'reasoning_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'cached_tokens', 'prompt_cache_hit_tokens', 'prompt_cache_miss_tokens', 'input_tokens', 'output_tokens', 'credit', 'credits', 'original_credits']) {
        if (src[k] !== undefined && src[k] !== null) merged[k] = src[k]
      }
      for (const k of ['prompt_tokens_details', 'completion_tokens_details']) {
        if (src[k] && typeof src[k] === 'object') merged[k] = { ...(merged[k] || {}), ...src[k] }
      }
      usageRaw = merged
      return
    }
    if (name === 'turn_completion') {
      sawTurnCompletion = true
      const reason = String(data.finish_reason || data.stop_reason || '').trim().toLowerCase()
      if (['stop', 'end_turn', 'tool_use', 'tool_calls', 'length', 'max_tokens', 'content_filter'].includes(reason)) {
        finishReason = { end_turn: 'stop', tool_use: 'tool_calls', max_tokens: 'length' }[reason] || reason
      }
      return
    }
    if (name === 'done' || name === 'chat_done') {
      sawTurnCompletion = true
      const reason = String(data.finish_reason || data.stop_reason || '').trim().toLowerCase()
      if (reason) finishReason = { end_turn: 'stop', tool_use: 'tool_calls', max_tokens: 'length' }[reason] || reason
    }
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      if (!firstByteSeen) { firstByteSeen = true; onFirstChunk?.() }
      let newline
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        if (line === '') dispatch()
        else if (line.startsWith('event:')) eventName = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''))
        else if (!eventName && !dataLines.length && line.trim().startsWith('{')) dataLines.push(line.trim())
      }
      if (signal?.aborted) throw makeError('请求已取消', 'ABORTED', 499)
    }
    if (eventName || dataLines.length) dispatch()
  } finally {
    try { reader.releaseLock() } catch {}
  }

  // 流收尾：把桥接缓冲里剩下的半截标签/文本冲出去，再把解析出的工具调用并入调用列表
  drainBridgeText(true)
  pendingText = ''

  const calls = []
  const allowed = reverse?.__allowedToolNames || null
  for (const key of toolOrder) {
    const slot = toolSlots.get(key)
    const argsObj = mergeToolArgs(slot.fragments)
    const unwrapped = unwrapToolCall(slot.name, argsObj, allowed)
    if (!unwrapped.name) continue
    const restored = restoreName ? restoreName(unwrapped.name, reverse) : unwrapped.name
    calls.push({
      index: calls.length,
      id: slot.id || ('call_' + crypto.randomUUID().replace(/-/g, '').slice(0, 24)),
      name: restored,
      arguments: JSON.stringify(unwrapped.args || {}),
    })
  }
  for (const bc of bridgeCalls) {
    let name = String(bc.name || '').trim()
    if (!name) continue
    if (allowed && !allowed.includes(name) && name.startsWith('client_') && allowed.includes(name.slice(7))) name = name.slice(7)
    const restored = restoreName ? restoreName(name, reverse) : name
    calls.push({ index: calls.length, id: bc.id, name: restored, arguments: bc.arguments })
  }

  if (calls.length) {
    if (!sawTurnCompletion && finishReason === null) fail('EMPTY', 'agent-v3 stream ended before turn_completion')
    for (const call of calls) {
      emitted = true
      onChunk({ type: 'tool-call-delta', index: call.index, id: call.id, name: call.name, argumentsDelta: call.arguments })
      onChunk({ type: 'block-end', index: call.index, block: { type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments } })
    }
  } else {
    if (!sawTurnCompletion) fail('EMPTY', 'agent-v3 stream ended before turn_completion')
    if (!hasText && !emitted) fail('EMPTY', 'agent-v3 returned empty content')
  }

  let usageStat
  if (usageRaw) {
    const input = Number(usageRaw.prompt_tokens ?? usageRaw.input_tokens ?? 0) || 0
    const output = Number(usageRaw.completion_tokens ?? usageRaw.output_tokens ?? 0) || 0
    const total = Number(usageRaw.total_tokens ?? (input + output)) || (input + output)
    const cacheRead = Number(usageRaw.cache_read_input_tokens ?? usageRaw.prompt_cache_hit_tokens ?? usageRaw.prompt_tokens_details?.cached_tokens ?? usageRaw.cached_tokens ?? 0) || 0
    const cacheWrite = Number(usageRaw.cache_creation_input_tokens ?? usageRaw.cache_write_tokens ?? 0) || 0
    const reasoningTokens = usageRaw.completion_tokens_details?.reasoning_tokens ?? usageRaw.reasoning_tokens
    const hasCredit = usageRaw.credit !== undefined || usageRaw.credits !== undefined || usageRaw.original_credits !== undefined
    const creditsAmount = Number(usageRaw.credit ?? usageRaw.credits ?? usageRaw.original_credits)
    const credits = hasCredit && Number.isFinite(creditsAmount) ? creditsAmount : undefined
    usageStat = { input, output, cacheRead, cacheWrite, ...(credits === undefined ? {} : { credits }), ...(servedUid ? { uid: servedUid } : {}) }
    onChunk({
      type: 'usage',
      usage: {
        inputTokens: input,
        outputTokens: output,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        totalTokens: total,
        reasoningTokens,
        ...(servedUid ? { uid: servedUid } : {}),
        ...(credits === undefined ? {} : { credits }),
      },
    })
  }

  const kind = calls.length > 0 || finishReason === 'tool_calls' || finishReason === 'tool_use'
    ? 'tool-calls'
    : finishReason === 'length' || finishReason === 'max_tokens'
      ? 'max-tokens'
      : 'stop'
  onChunk({ type: 'finish', reason: { kind } })
  return { emitted, servedUid, usage: usageStat }
}

module.exports = {
  AGENT_V3_MODELS,
  isAgentV3Model,
  localTraeFingerprint,
  localClientEnvironment,
  encryptPayload,
  buildHeaders,
  buildTaskBody,
  openTask,
  consumeAgentV3,
}
