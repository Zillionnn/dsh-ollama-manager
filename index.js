/**
 * dsh-ollama-manager — Host half.
 *
 * Starts, stops, and restarts the local Ollama server, keeps loaded models
 * resident with a configurable keep-alive, and unloads them on demand.
 *
 * The operations live here once: HTTP routes under
 * `/plugins/dsh-ollama-manager/api` serve the Settings page, and the
 * `ollama_admin` tool serves the agent. Both call the same functions.
 *
 * @module dsh-ollama-manager
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import z from '@deepseek-ai/schemastery'

export const name = 'ollama-manager'

/** Services required before `apply` runs. */
export const inject = ['tools']

let defineTool
try {
  ;({ defineTool } = await import('@deepseek-ai/dsh-tools'))
} catch {
  defineTool = (definition) => definition
}

/** Row id; also the HTTP path segment the Settings page calls. */
const PACKAGE = 'dsh-ollama-manager'
const HTTP_BASE = `/plugins/${PACKAGE}/api`

const DEFAULTS = {
  baseUrl: 'http://127.0.0.1:11434',
  keepAlive: '',
  ollamaPath: '',
  flashAttention: 'auto',
  kvCacheType: '',
  numParallel: 0,
  maxLoadedModels: 0,
  contextLength: 0,
}

export const Config = z.object({
  baseUrl: z
    .string()
    .default(DEFAULTS.baseUrl)
    .description('Ollama API 地址（含端口），默认 http://127.0.0.1:11434'),
  keepAlive: z
    .string()
    .default(DEFAULTS.keepAlive)
    .volatile()
    .description(
      '默认 keep-alive：5m / 30m / 1h / -1（永不卸载）/ 0（用完立即卸载）。留空表示不覆盖 Ollama 自己的默认值（5 分钟）。',
    ),
  ollamaPath: z
    .string()
    .default(DEFAULTS.ollamaPath)
    .volatile()
    .description('ollama.exe 的绝对路径。留空时自动探测 OLLAMA_EXE 环境变量与常见安装位置。'),
  server: z
    .object({
      flashAttention: z
        .string()
        .default(DEFAULTS.flashAttention)
        .volatile()
        .description('OLLAMA_FLASH_ATTENTION：auto（不注入）/ on / off。长上下文省显存，需重启生效。'),
      kvCacheType: z
        .string()
        .default(DEFAULTS.kvCacheType)
        .volatile()
        .description('OLLAMA_KV_CACHE_TYPE：留空不注入；f16 或 q8_0（约省一半 KV cache 显存）。'),
      numParallel: z
        .number()
        .step(1)
        .min(0)
        .max(32)
        .default(DEFAULTS.numParallel)
        .volatile()
        .description('OLLAMA_NUM_PARALLEL：同时处理的请求数，0 = 不注入。每个并发槽都占 KV cache 显存。'),
      maxLoadedModels: z
        .number()
        .step(1)
        .min(0)
        .max(16)
        .default(DEFAULTS.maxLoadedModels)
        .volatile()
        .description('OLLAMA_MAX_LOADED_MODELS：同时驻留的模型数，0 = 不注入。'),
      contextLength: z
        .number()
        .step(1024)
        .min(0)
        .max(1048576)
        .default(DEFAULTS.contextLength)
        .volatile()
        .description('OLLAMA_CONTEXT_LENGTH：默认上下文长度，0 = 不注入（沿用 Ollama 默认或系统环境变量）。'),
    })
    .default({}),
})

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/** Read a Schemastery leaf, which is either a plain value or a volatile handle. */
function readLeaf(leaf, fallback) {
  if (leaf === undefined || leaf === null) return fallback
  if (typeof leaf.get === 'function') return leaf.get()
  return leaf
}

export function settingsOf(config) {
  return {
    baseUrl: String(readLeaf(config?.baseUrl, DEFAULTS.baseUrl))
      .trim()
      .replace(/\/+$/, ''),
    keepAlive: String(readLeaf(config?.keepAlive, DEFAULTS.keepAlive)).trim(),
    ollamaPath: String(readLeaf(config?.ollamaPath, DEFAULTS.ollamaPath)).trim(),
    server: {
      flashAttention: String(
        readLeaf(config?.server?.flashAttention, DEFAULTS.flashAttention),
      )
        .trim()
        .toLowerCase(),
      kvCacheType: String(
        readLeaf(config?.server?.kvCacheType, DEFAULTS.kvCacheType),
      ).trim(),
      numParallel: Number(readLeaf(config?.server?.numParallel, DEFAULTS.numParallel)),
      maxLoadedModels: Number(
        readLeaf(config?.server?.maxLoadedModels, DEFAULTS.maxLoadedModels),
      ),
      contextLength: Number(
        readLeaf(config?.server?.contextLength, DEFAULTS.contextLength),
      ),
    },
  }
}

/** Environment variables for `ollama serve`, from the saved server settings. */
function serverEnv(settings) {
  const env = {}
  const server = settings.server
  if (server.flashAttention === 'on') env.OLLAMA_FLASH_ATTENTION = '1'
  else if (server.flashAttention === 'off') env.OLLAMA_FLASH_ATTENTION = '0'
  if (server.kvCacheType === 'f16' || server.kvCacheType === 'q8_0') {
    env.OLLAMA_KV_CACHE_TYPE = server.kvCacheType
  }
  if (server.numParallel > 0) env.OLLAMA_NUM_PARALLEL = String(server.numParallel)
  if (server.maxLoadedModels > 0) {
    env.OLLAMA_MAX_LOADED_MODELS = String(server.maxLoadedModels)
  }
  if (server.contextLength > 0) {
    env.OLLAMA_CONTEXT_LENGTH = String(server.contextLength)
  }
  return env
}

/** Validate the server-parameter patch a UI or tool call proposes. */
function normalizeServerParams(input) {
  const patch = {}
  if (input === null || typeof input !== 'object') {
    throw new Error('服务端参数必须是一个对象。')
  }
  if (input.flashAttention !== undefined) {
    const value = String(input.flashAttention).trim().toLowerCase()
    if (!['auto', 'on', 'off'].includes(value)) {
      throw new Error('flashAttention 只能是 auto、on 或 off。')
    }
    patch.flashAttention = value
  }
  if (input.kvCacheType !== undefined) {
    const value = String(input.kvCacheType).trim().toLowerCase()
    if (!['', 'f16', 'q8_0'].includes(value)) {
      throw new Error('kvCacheType 只能是空、f16 或 q8_0。')
    }
    patch.kvCacheType = value
  }
  for (const key of ['numParallel', 'maxLoadedModels', 'contextLength']) {
    if (input[key] === undefined) continue
    const value = Number(input[key])
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`${key} 必须是非负整数。`)
    }
    patch[key] = value
  }
  return patch
}

/* ------------------------------------------------------------------ */
/* Process and HTTP helpers                                            */
/* ------------------------------------------------------------------ */

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: 20000, windowsHide: true, ...options },
      (error, stdout, stderr) => {
        resolve({
          ok: error === null,
          error: error instanceof Error ? error.message : '',
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        })
      },
    )
  })
}

async function waitFor(predicate, timeoutMs, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return false
}

function portOf(baseUrl) {
  try {
    const url = new URL(baseUrl)
    if (url.port) return Number(url.port)
    return url.protocol === 'https:' ? 443 : 80
  } catch {
    return 11434
  }
}

async function probe(baseUrl) {
  try {
    const response = await fetch(`${baseUrl}/api/version`, {
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) return { running: false, version: '' }
    const body = await response.json()
    return {
      running: true,
      version: typeof body?.version === 'string' ? body.version : '',
    }
  } catch {
    return { running: false, version: '' }
  }
}

/** Models currently resident in memory, as `/api/ps` reports them. */
async function loadedModels(baseUrl) {
  const response = await fetch(`${baseUrl}/api/ps`, {
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) {
    throw new Error(`读取已加载模型失败：HTTP ${response.status}`)
  }
  const body = await response.json()
  const models = Array.isArray(body?.models) ? body.models : []
  return models.map((model) => ({
    name: String(model?.name ?? model?.model ?? ''),
    size: Number(model?.size ?? 0),
    sizeVram: Number(model?.size_vram ?? 0),
    contextLength: Number(model?.context_length ?? 0),
    expiresAt: typeof model?.expires_at === 'string' ? model.expires_at : '',
  }))
}

/** Ollama accepts a duration string or a plain number of seconds. */
function keepAlivePayload(value) {
  const trimmed = String(value ?? '').trim()
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed)
  return trimmed
}

/**
 * Re-arm one loaded model's keep-alive timer. An empty prompt makes Ollama
 * update the existing load instead of running a completion.
 */
async function applyKeepAlive(baseUrl, model, keepAlive) {
  const response = await fetch(`${baseUrl}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt: '',
      stream: false,
      keep_alive: keepAlivePayload(keepAlive),
    }),
    signal: AbortSignal.timeout(120000),
  })
  const text = await response.text().catch(() => '')
  if (!response.ok) {
    throw new Error(
      `设置 ${model} 的 keep-alive 失败：HTTP ${response.status} ${text.slice(0, 200)}`,
    )
  }
}

/** Apply one keep-alive to every currently loaded model. */
async function applyToLoaded(settings, keepAlive) {
  const models = await loadedModels(settings.baseUrl)
  const applied = []
  const failed = []
  for (const model of models) {
    try {
      await applyKeepAlive(settings.baseUrl, model.name, keepAlive)
      applied.push(model.name)
    } catch (error) {
      failed.push({
        model: model.name,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { applied, failed }
}

/* ------------------------------------------------------------------ */
/* Windows process control                                             */
/* ------------------------------------------------------------------ */

async function findListenerPid(port) {
  const result = await run('netstat', ['-ano', '-p', 'tcp'])
  if (!result.ok) return null
  for (const line of result.stdout.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    if (parts[0] !== 'TCP' || parts.length < 5) continue
    if (parts[3] !== 'LISTENING') continue
    const local = parts[1]
    const localPort = Number(local.slice(local.lastIndexOf(':') + 1))
    if (localPort !== port) continue
    const pid = Number(parts[4])
    if (Number.isFinite(pid) && pid > 0) return pid
  }
  return null
}

async function imageNameOfPid(pid) {
  const result = await run('tasklist', [
    '/FI',
    `PID eq ${pid}`,
    '/FO',
    'CSV',
    '/NH',
  ])
  const match = /^"([^"]+)"/.exec(result.stdout.trim())
  return match ? match[1] : ''
}

/**
 * Every running Ollama process. The official Windows installer keeps a tray
 * process ("ollama app.exe") that restarts `ollama serve` within seconds of it
 * being killed, so stopping the server alone is not enough.
 */
async function listOllamaProcesses() {
  const result = await run('tasklist', ['/FO', 'CSV', '/NH'])
  const processes = []
  if (!result.ok) return processes
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = /^"([^"]+)","(\d+)"/.exec(line.trim())
    if (!match) continue
    const image = match[1]
    const pid = Number(match[2])
    if (Number.isFinite(pid) && pid > 0 && /^ollama(?: app)?\.exe$/i.test(image)) {
      processes.push({ image, pid })
    }
  }
  return processes
}

function resolveExe(configured) {
  if (configured) return configured
  const candidates = []
  if (process.env.OLLAMA_EXE) candidates.push(process.env.OLLAMA_EXE)
  if (process.env.LOCALAPPDATA) {
    candidates.push(join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'))
  }
  candidates.push('C:\\Program Files\\Ollama\\ollama.exe')
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate
  }
  return 'ollama'
}

async function startServe(settings) {
  if (process.platform !== 'win32') {
    throw new Error('本插件目前只在 Windows 上启停 Ollama。')
  }
  const current = await probe(settings.baseUrl)
  if (current.running) {
    return { started: false, alreadyRunning: true, running: true, version: current.version }
  }
  const exe = resolveExe(settings.ollamaPath)
  const env = { ...process.env, ...serverEnv(settings) }
  if (settings.keepAlive) env.OLLAMA_KEEP_ALIVE = settings.keepAlive

  let failure = null
  const child = spawn(exe, ['serve'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env,
  })
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 4000)
    child.once('spawn', () => {
      clearTimeout(timer)
      resolve()
    })
    child.once('error', (error) => {
      failure = error
      clearTimeout(timer)
      resolve()
    })
  })
  if (failure) {
    throw new Error(`启动 Ollama 失败（${exe}）：${failure.message}`)
  }
  child.unref()

  const ready = await waitFor(
    async () => (await probe(settings.baseUrl)).running,
    30000,
    500,
  )
  if (!ready) {
    throw new Error(
      'Ollama 进程已启动，但 30 秒内 API 未就绪。请检查 OLLAMA_HOST 是否与 baseUrl 一致，或手动运行 ollama serve 查看报错。',
    )
  }
  const after = await probe(settings.baseUrl)
  return { started: true, alreadyRunning: false, running: true, version: after.version }
}

async function stopServe(settings) {
  if (process.platform !== 'win32') {
    throw new Error('本插件目前只在 Windows 上启停 Ollama。')
  }
  const port = portOf(settings.baseUrl)
  const listenerPid = await findListenerPid(port)
  if (listenerPid === null) {
    const current = await probe(settings.baseUrl)
    return {
      stopped: false,
      running: current.running,
      reason: current.running ? 'no-listener' : 'not-running',
      killed: [],
    }
  }
  const listenerImage = await imageNameOfPid(listenerPid)
  if (listenerImage && !/ollama/i.test(listenerImage)) {
    throw new Error(
      `端口 ${port} 被非 Ollama 进程占用（${listenerImage}，PID ${listenerPid}），已拒绝结束它。`,
    )
  }

  const targets = new Map()
  targets.set(listenerPid, listenerImage || 'ollama')
  for (const process of await listOllamaProcesses()) targets.set(process.pid, process.image)

  const killed = []
  for (const [pid, image] of targets) {
    const result = await run('taskkill', ['/F', '/T', '/PID', String(pid)])
    if (result.ok || /not found|没有找到|无法找到/i.test(result.stderr)) {
      killed.push({ pid, image })
    }
  }

  let stopped = await waitFor(
    async () => !(await probe(settings.baseUrl)).running,
    15000,
    500,
  )
  if (!stopped) {
    // Something restarted it: end whatever now holds the port and try again.
    const again = await findListenerPid(port)
    if (again !== null) {
      await run('taskkill', ['/F', '/T', '/PID', String(again)])
      killed.push({ pid: again, image: 'ollama' })
      stopped = await waitFor(
        async () => !(await probe(settings.baseUrl)).running,
        15000,
        500,
      )
    }
  }
  if (!stopped) {
    throw new Error(
      `已结束 ${killed.length} 个 Ollama 进程，但 ${settings.baseUrl} 仍在响应。可能还有别的守护进程在重启它。`,
    )
  }
  return { stopped: true, running: false, killed }
}

async function restartServe(settings) {
  const current = await probe(settings.baseUrl)
  if (current.running) await stopServe(settings)
  await waitFor(async () => !(await probe(settings.baseUrl)).running, 15000, 500)
  const started = await startServe(settings)
  return { restarted: true, ...started }
}

/* ------------------------------------------------------------------ */
/* Public operations                                                   */
/* ------------------------------------------------------------------ */

async function statusOf(settings) {
  const current = await probe(settings.baseUrl)
  let models = []
  let modelsError = ''
  if (current.running) {
    try {
      models = await loadedModels(settings.baseUrl)
    } catch (error) {
      modelsError = error instanceof Error ? error.message : String(error)
    }
  }
  return {
    platform: process.platform,
    supported: process.platform === 'win32',
    running: current.running,
    version: current.version,
    baseUrl: settings.baseUrl,
    keepAlive: settings.keepAlive,
    keepAliveApplied: current.running ? settings.keepAlive : '',
    ollamaPath: settings.ollamaPath,
    exe: resolveExe(settings.ollamaPath),
    server: settings.server,
    models,
    modelsError,
  }
}

/* ------------------------------------------------------------------ */
/* HTTP plumbing                                                       */
/* ------------------------------------------------------------------ */

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '::1', '[::1]'])

function isLoopbackHostname(hostname) {
  const name = String(hostname ?? '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  return LOOPBACK_HOSTNAMES.has(name) || /^127(?:\.\d{1,3}){3}$/.test(name)
}

function bareHostname(value) {
  const text = String(value ?? '').trim()
  if (text.startsWith('[')) {
    const end = text.indexOf(']')
    return end > 0 ? text.slice(1, end) : text
  }
  const colon = text.indexOf(':')
  return colon > 0 ? text.slice(0, colon) : text
}

function isTrustedRequest(req) {
  const host = req.headers.host
  if (!host) return false
  const localAddress = String(req.socket?.localAddress ?? '').toLowerCase()
  const hostname = bareHostname(host)
  if (isLoopbackHostname(hostname)) return true
  if (localAddress && hostname.toLowerCase() === localAddress.replace(/^\[|\]$/g, '')) {
    return true
  }
  const origin = req.headers.origin
  if (!origin) return true
  try {
    const originHost = bareHostname(new URL(origin).hostname)
    return (
      isLoopbackHostname(originHost) ||
      (localAddress !== '' && originHost.toLowerCase() === localAddress)
    )
  } catch {
    return false
  }
}

async function readJsonBody(req, limit = 64 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  return JSON.parse(text)
}

/* ------------------------------------------------------------------ */
/* Agent tool                                                          */
/* ------------------------------------------------------------------ */

function formatStatus(status) {
  const lines = []
  lines.push(
    status.running
      ? `Ollama 正在运行${status.version ? `（v${status.version}）` : ''}：${status.baseUrl}`
      : `Ollama 未运行（${status.baseUrl}）`,
  )
  if (status.keepAlive) lines.push(`默认 keep-alive：${status.keepAlive}`)
  if (status.modelsError) lines.push(`读取已加载模型失败：${status.modelsError}`)
  if (status.models.length === 0) {
    lines.push('当前没有已加载到内存的模型。')
  } else {
    lines.push(`已加载模型（${status.models.length}）：`)
    for (const model of status.models) {
      const gb = (model.size / 1024 ** 3).toFixed(1)
      lines.push(
        `- ${model.name} · ${gb} GB · 到期 ${model.expiresAt || '未知'}`,
      )
    }
  }
  return lines.join('\n')
}

function ollamaTool({ readSettings, saveConfig, saveServerConfig, serialize }) {
  return defineTool({
    name: 'ollama_admin',
    description:
      'Manage the local Ollama server. Use action "status" before changing anything, "stop" / "start" / "restart" for the server, "keep_alive" to set how long loaded models stay in memory (value like 30m, 1h, -1 for forever, 0 to unload immediately), "unload" to drop one model now, "pin" to hold one model with a specific keep-alive, and "params" to set server start parameters (flashAttention, kvCacheType q8_0, numParallel, maxLoadedModels, contextLength). Keep-alives and params apply to the running server immediately or on the next restart; the saved values feed the next start.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        description:
          'One of: status, start, stop, restart, keep_alive, unload, pin, params.',
      },
      model: {
        type: 'string',
        description: 'Model name, required for unload and pin.',
      },
      value: {
        type: 'string',
        description:
          'keep-alive duration for keep_alive / pin (5m, 30m, 1h, -1, 0), or a JSON object for params, e.g. {"flashAttention":"on","kvCacheType":"q8_0"}.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          message: { type: 'string' },
          running: { type: 'boolean' },
          version: { type: 'string' },
          keepAlive: { type: 'string' },
          models: {
            type: 'array',
            items: { type: 'object', additionalProperties: true },
          },
        },
      },
      render: (_args, value) => [
        { type: 'text', text: String(value?.message ?? JSON.stringify(value)) },
      ],
    },
    async execute(args) {
      const settings = readSettings()
      const action = String(args?.action ?? 'status').trim().toLowerCase()
      return serialize(async () => {
        switch (action) {
          case 'status': {
            const status = await statusOf(settings)
            return {
              ok: true,
              action,
              message: formatStatus(status),
              running: status.running,
              version: status.version,
              models: status.models,
            }
          }
          case 'start': {
            const result = await startServe(settings)
            return {
              ok: true,
              action,
              message: result.alreadyRunning
                ? 'Ollama 已经在运行。'
                : `Ollama 已启动${result.version ? `（v${result.version}）` : ''}。`,
              running: true,
            }
          }
          case 'stop': {
            const result = await stopServe(settings)
            const killedCount = Array.isArray(result.killed) ? result.killed.length : 0
            return {
              ok: true,
              action,
              message: result.stopped
                ? `Ollama 已停止（结束了 ${killedCount} 个进程，含托盘程序）。`
                : result.running
                  ? `Ollama 仍在响应，但未在端口 ${portOf(settings.baseUrl)} 上找到监听进程。`
                  : 'Ollama 本来就没有在运行。',
              running: Boolean(result.running),
            }
          }
          case 'restart': {
            const result = await restartServe(settings)
            return {
              ok: true,
              action,
              message: `Ollama 已重启${result.version ? `（v${result.version}）` : ''}。`,
              running: true,
            }
          }
          case 'keep_alive': {
            const raw = String(args?.value ?? '').trim()
            const value = raw.toLowerCase() === 'clear' ? '' : raw
            if (!value && raw.toLowerCase() !== 'clear') {
              throw new Error('keep_alive 需要一个值，例如 30m、1h、-1 或 0；恢复默认请传 clear。')
            }
            await saveConfig({ keepAlive: value })
            if (!value) {
              return {
                ok: true,
                action,
                keepAlive: '',
                message: '已清除默认 keep-alive，之后改用 Ollama 自己的默认值（5 分钟）。',
              }
            }
            const running = (await probe(settings.baseUrl)).running
            const applied = running ? await applyToLoaded(settings, value) : { applied: [], failed: [] }
            const failedText = applied.failed.length
              ? `；${applied.failed.length} 个模型设置失败：${applied.failed
                  .map((entry) => `${entry.model}（${entry.error}）`)
                  .join('，')}`
              : ''
            return {
              ok: true,
              action,
              keepAlive: value,
              message: running
                ? `默认 keep-alive 已保存为 ${value}，并对 ${applied.applied.length} 个已加载模型生效${failedText}。`
                : `默认 keep-alive 已保存为 ${value}；Ollama 未运行，下次启动时生效。`,
            }
          }
          case 'unload': {
            const model = String(args?.model ?? '').trim()
            if (!model) throw new Error('unload 需要一个 model 参数。')
            await applyKeepAlive(settings.baseUrl, model, '0')
            return {
              ok: true,
              action,
              message: `已请求立即卸载模型 ${model}。`,
            }
          }
          case 'pin': {
            const model = String(args?.model ?? '').trim()
            const value = String(args?.value ?? '').trim()
            if (!model) throw new Error('pin 需要一个 model 参数。')
            if (!value) throw new Error('pin 需要一个 value 参数，例如 1h 或 -1。')
            await applyKeepAlive(settings.baseUrl, model, value)
            return {
              ok: true,
              action,
              message: `已将模型 ${model} 的 keep-alive 设为 ${value}。`,
            }
          }
          case 'params': {
            const raw = String(args?.value ?? '').trim()
            if (!raw) {
              throw new Error(
                'params 需要一个 JSON 对象，例如 {"flashAttention":"on","kvCacheType":"q8_0"}。',
              )
            }
            let input
            try {
              input = JSON.parse(raw)
            } catch {
              throw new Error('params 的 value 必须是 JSON 对象。')
            }
            const patch = normalizeServerParams(input)
            if (Object.keys(patch).length === 0) throw new Error('params 里没有可识别的字段。')
            await saveServerConfig(patch)
            return {
              ok: true,
              action,
              message:
                '服务端启动参数已保存；重启 Ollama 后生效（可再调用 restart）。',
            }
          }
          default:
            throw new Error(
              `未知 action：“${action}”。可用：status、start、stop、restart、keep_alive、unload、pin、params。`,
            )
        }
      })
    },
  })
}

/* ------------------------------------------------------------------ */
/* Plugin entry                                                        */
/* ------------------------------------------------------------------ */

export function apply(ctx, config) {
  const readSettings = () => settingsOf(config)

  /** Serialize server operations so start/stop/restart cannot interleave. */
  let tail = Promise.resolve()
  const serialize = (task) => {
    const next = tail.then(task, task)
    tail = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  const saveConfig = async (patch) => {
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber?.entry
    if (!editor || !entry) {
      throw new Error('当前 profile 不支持保存插件配置。')
    }
    await editor.edit(entry, (current) => ({ ...current, ...patch }))
  }

  const saveServerConfig = async (patch) => {
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber?.entry
    if (!editor || !entry) {
      throw new Error('当前 profile 不支持保存插件配置。')
    }
    await editor.edit(entry, (current) => ({
      ...current,
      server: { ...(current?.server ?? {}), ...patch },
    }))
  }

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(
      () =>
        toolCtx.tools.register(
          ollamaTool({ readSettings, saveConfig, saveServerConfig, serialize }),
        ),
      'ollama-manager: ollama_admin tool',
    )
  })

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const disposers = []
      const route = (path, handle) => {
        disposers.push(
          webCtx.webServer.register({
            kind: 'exact',
            path,
            handler: async (req, res) => {
              if (!isTrustedRequest(req)) {
                sendJson(res, 403, { ok: false, error: 'forbidden' })
                return
              }
              try {
                const body = req.method === 'POST' ? await readJsonBody(req) : {}
                const result = await handle(req, body)
                sendJson(res, 200, { ok: true, ...result })
              } catch (error) {
                sendJson(res, 400, {
                  ok: false,
                  error: error instanceof Error ? error.message : String(error),
                })
              }
            },
          }),
        )
      }

      const requirePost = (req) => {
        if (req.method !== 'POST') {
          throw new Error('该操作只接受 POST 请求。')
        }
      }

      route(`${HTTP_BASE}/status`, () => serialize(() => statusOf(readSettings())))
      route(`${HTTP_BASE}/start`, (req) => {
        requirePost(req)
        return serialize(() => startServe(readSettings()))
      })
      route(`${HTTP_BASE}/stop`, (req) => {
        requirePost(req)
        return serialize(() => stopServe(readSettings()))
      })
      route(`${HTTP_BASE}/restart`, (req) => {
        requirePost(req)
        return serialize(() => restartServe(readSettings()))
      })
      route(`${HTTP_BASE}/keep-alive`, async (req, body) => {
        requirePost(req)
        const raw = String(body?.value ?? '').trim()
        const value = raw.toLowerCase() === 'clear' ? '' : raw
        if (!value && raw.toLowerCase() !== 'clear') {
          throw new Error('keep-alive 需要一个值，例如 30m、1h、-1 或 0；要恢复 Ollama 默认值请传 clear。')
        }
        return serialize(async () => {
          await saveConfig({ keepAlive: value })
          const settings = readSettings()
          const running = (await probe(settings.baseUrl)).running
          if (!value) {
            return { keepAlive: '', cleared: true, running, applied: [], failed: [] }
          }
          const applied = running ? await applyToLoaded(settings, value) : { applied: [], failed: [] }
          return {
            keepAlive: value,
            cleared: false,
            running,
            applied: applied.applied,
            failed: applied.failed,
          }
        })
      })
      route(`${HTTP_BASE}/unload`, async (req, body) => {
        requirePost(req)
        const model = String(body?.model ?? '').trim()
        if (!model) throw new Error('unload 需要一个 model。')
        const settings = readSettings()
        await applyKeepAlive(settings.baseUrl, model, '0')
        return { model, unloaded: true }
      })
      route(`${HTTP_BASE}/pin`, async (req, body) => {
        requirePost(req)
        const model = String(body?.model ?? '').trim()
        const value = String(body?.value ?? '').trim()
        if (!model) throw new Error('pin 需要一个 model。')
        if (!value) throw new Error('pin 需要一个 value，例如 1h 或 -1。')
        const settings = readSettings()
        await applyKeepAlive(settings.baseUrl, model, value)
        return { model, keepAlive: value }
      })
      route(`${HTTP_BASE}/params`, async (req, body) => {
        requirePost(req)
        const patch = normalizeServerParams(body?.server ?? body)
        if (Object.keys(patch).length === 0) throw new Error('没有可保存的服务端参数。')
        const restart = body?.restart === true
        return serialize(async () => {
          await saveServerConfig(patch)
          const settings = readSettings()
          if (!restart) {
            return { server: settings.server, restarted: false }
          }
          const result = await restartServe(settings)
          return {
            server: readSettings().server,
            restarted: true,
            version: result.version,
          }
        })
      })
      route(`${HTTP_BASE}/config`, async (req, body) => {
        requirePost(req)
        const patch = {}
        if (typeof body?.ollamaPath === 'string') patch.ollamaPath = body.ollamaPath.trim()
        if (Object.keys(patch).length === 0) throw new Error('没有可保存的字段。')
        await saveConfig(patch)
        return { saved: patch }
      })

      return () => {
        for (const dispose of disposers) dispose()
      }
    }, 'ollama-manager: HTTP routes')
  })
}
