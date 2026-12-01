/*
 * Ollama manager — browser half.
 *
 * One Settings section that starts, stops, and restarts the local Ollama
 * server, shows the models currently resident in memory, and edits the
 * default keep-alive (5m / 30m / 1h / forever / unload-now).
 *
 * The operations themselves live in the Host half; this file only calls
 * `/plugins/dsh-ollama-manager/api/*` and renders the answers.
 */
window.__ModuleLoader__.load({
  id: 'dsh-ollama-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NS = 'settings.ollamaManager'
    const API = '/plugins/dsh-ollama-manager/api'

    const zh = {
      nav: 'Ollama 管理',
      title: 'Ollama 管理',
      subtitle:
        '启停本机 Ollama，查看已加载到内存的模型，并设置「多久没有请求就从内存卸载」。设置会对已加载模型立即生效，并作为下次启动的默认值。',
      running: '运行中',
      stopped: '未运行',
      checking: '正在检查…',
      refresh: '刷新',
      start: '启动',
      stop: '停止',
      restart: '重启',
      restarting: '重启中…',
      starting: '启动中…',
      stopping: '停止中…',
      version: '版本',
      address: '地址',
      exe: '可执行文件',
      modelsTitle: '已加载模型',
      modelsEmpty: '当前没有模型占用内存。',
      modelsError: '读取已加载模型失败：',
      size: '占用',
      vram: '显存',
      expires: '到期',
      expired: '即将卸载',
      unload: '立即卸载',
      pin: '保持',
      keepAliveTitle: '内存保持时长（keep-alive）',
      keepAliveDesc:
        '模型最后一次请求结束后，Ollama 会等待这段时间再从内存卸载。改这里等于改全局默认值；对已加载的模型会立刻重新计时。',
      keepAliveCurrent: '当前默认',
      keepAliveNotSet: '未设置（跟随 Ollama 默认 5 分钟）',
      keepAlivePlaceholder: '例如 30m、1h、-1、0',
      keepAliveApply: '保存并立即生效',
      keepAliveReset: '恢复默认',
      keepAliveCleared: '已恢复 Ollama 默认值（5 分钟）。',
      preset5m: '5 分钟',
      preset30m: '30 分钟',
      preset1h: '1 小时',
      presetForever: '永久驻留',
      presetZero: '用完即卸',
      keepAliveHint:
        '支持 5m / 30m / 1h / 6h 等时长写法；-1 表示永不卸载（显存一直被占用）；0 表示请求结束立即卸载。',
      serverTitle: '服务端启动参数（显存 / 并发）',
      serverDesc:
        '这些是 ollama serve 的环境变量。保存后要重启 Ollama 才生效；重启会卸载当前已加载的模型。',
      flashAttention: 'Flash Attention',
      flashAttentionHint: '长上下文省显存，通常和 q8_0 KV cache 一起开。',
      kvCacheType: 'KV cache 类型',
      kvCacheTypeHint: 'q8_0 约省一半 KV cache 显存；f16 是 Ollama 默认。',
      numParallel: '并发请求数 NUM_PARALLEL',
      numParallelHint: '同时处理的请求数，每个槽都占 KV cache 显存；0 = 不设置。',
      maxLoadedModels: '最大驻留模型数 MAX_LOADED_MODELS',
      maxLoadedModelsHint: '同时放在内存里的模型数；0 = 不设置。',
      contextLength: '默认上下文长度 OLLAMA_CONTEXT_LENGTH',
      contextLengthHint: '0 = 不设置（沿用 Ollama 默认或系统环境变量）；DSH 对话的上下文仍由模型配置决定。',
      serverSave: '保存',
      serverSaveRestart: '保存并重启',
      serverSaved: '参数已保存，重启 Ollama 后生效。',
      serverRestarted: '参数已保存，Ollama 已重启。',
      selectAuto: '不设置',
      selectOn: '开启',
      selectOff: '关闭',
      selectF16: 'f16（默认）',
      selectQ8: 'q8_0（省显存）',
      selectUnset: '不设置',
      saved: '已保存',
      appliedTo: '已对 {n} 个模型重新计时。',
      appliedNone: '当前没有已加载模型，下次请求时生效。',
      failed: '失败',
      notSupported: '当前系统不支持启停：插件目前只实现了 Windows。',
      unavailable:
        '读取不到 Host 接口。请确认插件已启用，且该页面由 DSH 的 Web 服务打开（不是纯桌面 file:// 模式）。',
      debugError: '页面渲染出错：',
      confirmStop: '停止 Ollama 会中断正在进行的推理，继续？',
      unloaded: '已请求卸载 {model}。',
      pinned: '已将 {model} 的 keep-alive 设为 {value}。',
      pathTitle: 'Ollama 可执行文件',
      pathDesc: '自动探测失败时手动填写 ollama.exe 的绝对路径。',
      pathSave: '保存路径',
      pathSaved: '路径已保存',
    }

    const en = {
      nav: 'Ollama manager',
      title: 'Ollama manager',
      subtitle:
        'Start and stop the local Ollama server, see which models are loaded in memory, and set how long they stay there after the last request. Changes apply to loaded models immediately and feed the next start.',
      running: 'Running',
      stopped: 'Stopped',
      checking: 'Checking…',
      refresh: 'Refresh',
      start: 'Start',
      stop: 'Stop',
      restart: 'Restart',
      restarting: 'Restarting…',
      starting: 'Starting…',
      stopping: 'Stopping…',
      version: 'Version',
      address: 'Address',
      exe: 'Executable',
      modelsTitle: 'Models in memory',
      modelsEmpty: 'No model is using memory right now.',
      modelsError: 'Reading loaded models failed: ',
      size: 'Size',
      vram: 'VRAM',
      expires: 'Expires',
      expired: 'unloading soon',
      unload: 'Unload now',
      pin: 'Hold',
      keepAliveTitle: 'Keep-alive',
      keepAliveDesc:
        'After the last request, Ollama waits this long before unloading the model. Editing it changes the global default and re-arms every loaded model right away.',
      keepAliveCurrent: 'Current default',
      keepAliveNotSet: "Not set (Ollama's own 5 minute default)",
      keepAlivePlaceholder: 'e.g. 30m, 1h, -1, 0',
      keepAliveApply: 'Save and apply',
      keepAliveReset: 'Reset to default',
      keepAliveCleared: "Reset to Ollama's 5-minute default.",
      preset5m: '5 minutes',
      preset30m: '30 minutes',
      preset1h: '1 hour',
      presetForever: 'Forever',
      presetZero: 'Unload now',
      keepAliveHint:
        'Duration spellings like 5m, 30m, 1h, 6h. -1 never unloads (VRAM stays reserved); 0 unloads right after the request.',
      serverTitle: 'Server start parameters (memory / concurrency)',
      serverDesc:
        'These are ollama serve environment variables. They take effect after restarting Ollama, and a restart unloads every loaded model.',
      flashAttention: 'Flash Attention',
      flashAttentionHint: 'Saves memory on long contexts; usually enabled together with q8_0 KV cache.',
      kvCacheType: 'KV cache type',
      kvCacheTypeHint: 'q8_0 roughly halves KV cache memory; f16 is the Ollama default.',
      numParallel: 'Parallel requests NUM_PARALLEL',
      numParallelHint: 'Requests handled at once; each slot reserves KV cache memory. 0 = unset.',
      maxLoadedModels: 'Max loaded models MAX_LOADED_MODELS',
      maxLoadedModelsHint: 'How many models may stay in memory at once. 0 = unset.',
      contextLength: 'Default context OLLAMA_CONTEXT_LENGTH',
      contextLengthHint:
        '0 = unset (Ollama default or the system environment variable). DSH conversation context still comes from the model configuration.',
      serverSave: 'Save',
      serverSaveRestart: 'Save and restart',
      serverSaved: 'Saved; restart Ollama to apply.',
      serverRestarted: 'Saved and Ollama restarted.',
      selectAuto: 'Unset',
      selectOn: 'On',
      selectOff: 'Off',
      selectF16: 'f16 (default)',
      selectQ8: 'q8_0 (saves memory)',
      selectUnset: 'Unset',
      saved: 'Saved',
      appliedTo: 'Re-armed {n} model(s).',
      appliedNone: 'No model is loaded; it applies on the next request.',
      failed: 'Failed',
      notSupported: 'Start/stop is not supported on this platform yet: only Windows is implemented.',
      unavailable:
        'The Host API did not answer. Check that the plugin is enabled and the page is served by the DSH Web server (not plain file:// desktop mode).',
      debugError: 'The page failed to render: ',
      confirmStop: 'Stopping Ollama interrupts running inference. Continue?',
      unloaded: 'Unload requested for {model}.',
      pinned: 'Keep-alive of {model} set to {value}.',
      pathTitle: 'Ollama executable',
      pathDesc: 'Fill this when auto-detection fails.',
      pathSave: 'Save path',
      pathSaved: 'Path saved',
    }

    const CSS = [
      '.olm-page{display:flex;flex-direction:column;gap:16px;padding:4px 2px 24px}',
      '.olm-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}',
      '.olm-title{margin:0;font-size:18px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.olm-subtitle{margin:6px 0 0;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-tertiary);max-width:62ch}',
      '.olm-card{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}',
      '.olm-cardTitle{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.olm-cardDesc{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-tertiary)}',
      '.olm-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.olm-meta{display:flex;gap:18px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-tertiary)}',
      '.olm-meta b{font-weight:600;color:var(--dsw-alias-label-secondary)}',
      '.olm-dot{width:9px;height:9px;border-radius:50%;background:var(--dsw-alias-label-tertiary);flex:0 0 auto}',
      '.olm-dot.on{background:var(--dsw-alias-state-business-primary)}',
      '.olm-dot.off{background:var(--dsw-alias-state-error-primary)}',
      '.olm-badge{font-size:11px;padding:1px 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-state-business-primary)}',
      '.olm-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 12px;font-size:12px;white-space:nowrap;flex:0 0 auto;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;cursor:pointer}',
      '.olm-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l1)}',
      '.olm-btn:disabled{opacity:.5;cursor:default}',
      '.olm-btn.primary{color:var(--dsw-alias-label-onbusiness);background:var(--dsw-alias-state-business-primary);border-color:transparent}',
      '.olm-btn.danger{color:var(--dsw-alias-state-error-primary)}',
      '.olm-table{width:100%;border-collapse:collapse;font-size:12px}',
      '.olm-table th{text-align:left;font-weight:500;color:var(--dsw-alias-label-tertiary);padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l4)}',
      '.olm-table td{padding:7px 8px;color:var(--dsw-alias-label-primary);border-bottom:1px solid var(--dsw-alias-border-l4);vertical-align:middle}',
      '.olm-table tr:last-child td{border-bottom:0}',
      '.olm-model{font-family:var(--dsw-font-mono,ui-monospace,monospace);word-break:break-all}',
      '.olm-actions{display:flex;gap:6px;justify-content:flex-end;white-space:nowrap}',
      '.olm-input{flex:1 1 220px;min-width:0;padding:6px 9px;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;outline:none}',
      '.olm-input:focus{border-color:var(--dsw-alias-link)}',
      '.olm-chips{display:flex;gap:6px;flex-wrap:wrap}',
      '.olm-chip{font-size:12px;padding:4px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.olm-chip:hover{border-color:var(--dsw-alias-link);color:var(--dsw-alias-link)}',
      '.olm-link{padding:0;font-size:12px;color:var(--dsw-alias-link);background:none;border:0;cursor:pointer}',
      '.olm-link:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}',
      '.olm-feedback{font-size:12px;padding:8px 12px;border-radius:6px}',
      '.olm-feedback.ok{color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.olm-feedback.error{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.olm-empty{font-size:13px;color:var(--dsw-alias-label-tertiary)}',
      '.olm-hint{margin-top:2px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}',
      '.olm-select{height:28px;padding:0 8px;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;outline:none}',
      '.olm-select:focus{border-color:var(--dsw-alias-link)}',
      '.olm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}',
      '.olm-field{display:flex;flex-direction:column;gap:4px}',
      '.olm-field .olm-input{flex:0 0 auto;width:100%}',
      '.olm-field .olm-select{width:100%}',
      '.olm-fieldLabel{font-size:12px;color:var(--dsw-alias-label-secondary)}',
    ].join('')

    async function callApi(path, options) {
      const init = {
        method: options?.method ?? 'GET',
        headers: {},
      }
      if (options?.body !== undefined) {
        init.headers['content-type'] = 'application/json'
        init.body = JSON.stringify(options.body)
      }
      const response = await fetch(API + path, init)
      const text = await response.text()
      let data = null
      try {
        data = text ? JSON.parse(text) : {}
      } catch {
        data = null
      }
      if (!response.ok || data === null || data.ok === false) {
        const message =
          (data && typeof data.error === 'string' && data.error) ||
          `HTTP ${response.status}`
        throw new Error(message)
      }
      return data
    }

    function formatBytes(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value <= 0) return '—'
      const gb = value / 1024 ** 3
      if (gb >= 1) return `${gb.toFixed(1)} GB`
      return `${Math.round(value / 1024 ** 2)} MB`
    }

    function formatExpiry(iso, t) {
      const time = Date.parse(iso)
      if (!Number.isFinite(time)) return '—'
      const remaining = time - Date.now()
      if (remaining <= 0) return t('expired')
      const minutes = Math.max(1, Math.round(remaining / 60000))
      return `${minutes} min`
    }

    function replace(template, values) {
      let text = template
      for (const [key, value] of Object.entries(values)) {
        text = text.split(`{${key}}`).join(String(value))
      }
      return text
    }

    function ManagerBody(props) {
      const t = typeof props?.t === 'function' ? props.t : (key) => key
      const [status, setStatus] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState('')
      const [draft, setDraft] = useState('')
      const [feedback, setFeedback] = useState(null)
      const [pathDraft, setPathDraft] = useState('')
      const [serverDraft, setServerDraft] = useState({
        flashAttention: 'auto',
        kvCacheType: '',
        numParallel: 0,
        maxLoadedModels: 0,
        contextLength: 0,
      })
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => {
          mounted.current = false
        }
      }, [])

      const refresh = useCallback(async (silent) => {
        try {
          const next = await callApi('/status')
          if (!mounted.current) return
          setStatus(next)
          if (!silent) {
            setError('')
            if (typeof next?.keepAlive === 'string') setDraft(next.keepAlive)
            if (typeof next?.ollamaPath === 'string') setPathDraft(next.ollamaPath)
            if (next?.server && typeof next.server === 'object') {
              setServerDraft({
                flashAttention: String(next.server.flashAttention ?? 'auto'),
                kvCacheType: String(next.server.kvCacheType ?? ''),
                numParallel: Number(next.server.numParallel ?? 0),
                maxLoadedModels: Number(next.server.maxLoadedModels ?? 0),
                contextLength: Number(next.server.contextLength ?? 0),
              })
            }
          }
        } catch (failure) {
          if (!mounted.current) return
          if (!silent) setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [])

      useEffect(() => {
        refresh(false)
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          refresh(true)
        }, 5000)
        return () => clearInterval(timer)
      }, [refresh])

      const act = useCallback(
        async (name, operation, successText) => {
          setBusy(name)
          setFeedback(null)
          try {
            await operation()
            if (successText) setFeedback({ kind: 'ok', text: successText })
            await refresh(true)
          } catch (failure) {
            setFeedback({
              kind: 'error',
              text: failure instanceof Error ? failure.message : String(failure),
            })
          } finally {
            if (mounted.current) setBusy('')
          }
        },
        [refresh],
      )

      const start = () => act('start', () => callApi('/start', { method: 'POST' }))
      const stop = () => {
        if (typeof window !== 'undefined' && !window.confirm(t('confirmStop'))) return
        act('stop', () => callApi('/stop', { method: 'POST' }))
      }
      const restart = () => act('restart', () => callApi('/restart', { method: 'POST' }))

      const applyKeepAlive = () => {
        const value = draft.trim()
        if (!value) return
        act('keepAlive', async () => {
          const result = await callApi('/keep-alive', {
            method: 'POST',
            body: { value },
          })
          const applied = Array.isArray(result?.applied) ? result.applied.length : 0
          setFeedback({
            kind: 'ok',
            text:
              applied > 0
                ? `${t('saved')} · ${replace(t('appliedTo'), { n: applied })}`
                : `${t('saved')} · ${t('appliedNone')}`,
          })
        })
      }

      const clearKeepAlive = () =>
        act('keepAlive', async () => {
          await callApi('/keep-alive', { method: 'POST', body: { value: 'clear' } })
          setDraft('')
          setFeedback({ kind: 'ok', text: t('keepAliveCleared') })
        })

      const applyServer = (restart) =>
        act(restart ? 'serverRestart' : 'serverSave', async () => {
          const result = await callApi('/params', {
            method: 'POST',
            body: { server: serverDraft, restart },
          })
          if (result?.server && typeof result.server === 'object') {
            setServerDraft({
              flashAttention: String(result.server.flashAttention ?? 'auto'),
              kvCacheType: String(result.server.kvCacheType ?? ''),
              numParallel: Number(result.server.numParallel ?? 0),
              maxLoadedModels: Number(result.server.maxLoadedModels ?? 0),
              contextLength: Number(result.server.contextLength ?? 0),
            })
          }
          setFeedback({
            kind: 'ok',
            text: restart ? t('serverRestarted') : t('serverSaved'),
          })
        })

      const unload = (model) =>
        act(`unload:${model}`, async () => {
          await callApi('/unload', { method: 'POST', body: { model } })
          setFeedback({ kind: 'ok', text: replace(t('unloaded'), { model }) })
        })

      const pin = (model, value) =>
        act(`pin:${model}`, async () => {
          await callApi('/pin', { method: 'POST', body: { model, value } })
          setFeedback({ kind: 'ok', text: replace(t('pinned'), { model, value }) })
        })

      const savePath = () =>
        act('path', async () => {
          await callApi('/config', { method: 'POST', body: { ollamaPath: pathDraft } })
          setFeedback({ kind: 'ok', text: t('pathSaved') })
        })

      const serverNumberField = (key, label, hint) =>
        h('div', { className: 'olm-field', key, title: hint }, [
          h('span', { className: 'olm-fieldLabel' }, label),
          h('input', {
            className: 'olm-input',
            type: 'number',
            min: 0,
            step: 1,
            value: String(serverDraft[key] ?? 0),
            onChange: (event) =>
              setServerDraft({
                ...serverDraft,
                [key]: Math.max(0, Math.floor(Number(event.target.value) || 0)),
              }),
          }),
        ])

      const disabled = status !== null && status.supported === false
      const running = status?.running === true
      const models = Array.isArray(status?.models) ? status.models : []
      const overallBusy = busy !== ''

      return h(
        'div',
        { className: 'olm-page' },
        h('style', { key: 'olm-css' }, CSS),
        h('div', { className: 'olm-head' }, [
          h('div', { key: 'text' }, [
            h('h2', { key: 'title', className: 'olm-title' }, t('title')),
            h('p', { key: 'subtitle', className: 'olm-subtitle' }, t('subtitle')),
          ]),
          h(
            'button',
            {
              key: 'refresh',
              type: 'button',
              className: 'olm-btn',
              disabled: overallBusy,
              onClick: () => {
                setFeedback(null)
                refresh(false)
              },
            },
            t('refresh'),
          ),
        ]),

        error ? h('div', { className: 'olm-feedback error', role: 'alert' }, `${t('unavailable')} ${error}`) : null,
        disabled ? h('div', { className: 'olm-feedback error' }, t('notSupported')) : null,

        h(
          'div',
          { className: 'olm-card' },
          h(
            'div',
            { className: 'olm-row' },
            h('span', { className: `olm-dot ${running ? 'on' : status ? 'off' : ''}` }),
            h(
              'span',
              { className: 'olm-cardTitle' },
              status === null ? t('checking') : running ? t('running') : t('stopped'),
            ),
            status?.version
              ? h('span', { className: 'olm-badge' }, `v${status.version}`)
              : null,
          ),
          h('div', { className: 'olm-meta' }, [
            h('span', { key: 'addr' }, [t('address'), ': ', h('b', { key: 'v' }, status?.baseUrl ?? '—')]),
            h('span', { key: 'ver' }, [t('version'), ': ', h('b', { key: 'v' }, status?.version || '—')]),
          ]),
          h(
            'div',
            { className: 'olm-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'olm-btn primary',
                disabled: overallBusy || running || disabled,
                onClick: start,
              },
              busy === 'start' ? t('starting') : t('start'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'olm-btn danger',
                disabled: overallBusy || !running || disabled,
                onClick: stop,
              },
              busy === 'stop' ? t('stopping') : t('stop'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'olm-btn',
                disabled: overallBusy || disabled,
                onClick: restart,
              },
              busy === 'restart' ? t('restarting') : t('restart'),
            ),
          ),
        ),

        h(
          'div',
          { className: 'olm-card' },
          h('div', { className: 'olm-cardTitle' }, t('modelsTitle')),
          status?.modelsError
            ? h('div', { className: 'olm-feedback error' }, `${t('modelsError')}${status.modelsError}`)
            : null,
          models.length === 0
            ? h('div', { className: 'olm-empty' }, t('modelsEmpty'))
            : h(
                'table',
                { className: 'olm-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, t('modelsTitle')),
                    h('th', null, t('size')),
                    h('th', null, t('vram')),
                    h('th', null, t('expires')),
                    h('th', null, ''),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  models.map((model) =>
                    h(
                      'tr',
                      { key: model.name },
                      h('td', { className: 'olm-model' }, model.name),
                      h('td', null, formatBytes(model.size)),
                      h('td', null, formatBytes(model.sizeVram)),
                      h('td', null, formatExpiry(model.expiresAt, t)),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'olm-actions' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'olm-btn danger',
                              disabled: overallBusy,
                              onClick: () => unload(model.name),
                            },
                            busy === `unload:${model.name}` ? '…' : t('unload'),
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'olm-btn',
                              disabled: overallBusy || !draft.trim(),
                              onClick: () => pin(model.name, draft.trim()),
                            },
                            busy === `pin:${model.name}` ? '…' : t('pin'),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        ),

        h(
          'div',
          { className: 'olm-card' },
          h('div', { className: 'olm-cardTitle' }, t('keepAliveTitle')),
          h('div', { className: 'olm-cardDesc' }, t('keepAliveDesc')),
          h('div', { className: 'olm-meta' }, [
            h('span', { key: 'cur' }, [
              t('keepAliveCurrent'),
              ': ',
              h('b', { key: 'v' }, status?.keepAlive || t('keepAliveNotSet')),
            ]),
          ]),
          h('div', { className: 'olm-chips' }, [
            ['5m', t('preset5m')],
            ['30m', t('preset30m')],
            ['1h', t('preset1h')],
            ['-1', t('presetForever')],
            ['0', t('presetZero')],
          ].map(([value, label]) =>
            h(
              'button',
              {
                key: value,
                type: 'button',
                className: 'olm-chip',
                onClick: () => setDraft(value),
              },
              label,
            ),
          )),
          h('div', { className: 'olm-row' }, [
            h('input', {
              key: 'input',
              className: 'olm-input',
              type: 'text',
              value: draft,
              placeholder: t('keepAlivePlaceholder'),
              onChange: (event) => setDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') applyKeepAlive()
              },
            }),
            h(
              'button',
              {
                key: 'apply',
                type: 'button',
                className: 'olm-btn primary',
                disabled: overallBusy || !draft.trim(),
                onClick: applyKeepAlive,
              },
              busy === 'keepAlive' ? '…' : t('keepAliveApply'),
            ),
            h(
              'button',
              {
                key: 'reset',
                type: 'button',
                className: 'olm-link',
                disabled: overallBusy || !status?.keepAlive,
                onClick: clearKeepAlive,
              },
              t('keepAliveReset'),
            ),
          ]),
          h('div', { className: 'olm-hint' }, t('keepAliveHint')),
        ),

        h(
          'div',
          { className: 'olm-card' },
          h('div', { className: 'olm-cardTitle' }, t('serverTitle')),
          h('div', { className: 'olm-cardDesc' }, t('serverDesc')),
          h('div', { className: 'olm-grid' }, [
            h('div', { className: 'olm-field', key: 'fa', title: t('flashAttentionHint') }, [
              h('span', { className: 'olm-fieldLabel' }, t('flashAttention')),
              h(
                'select',
                {
                  className: 'olm-select',
                  value: serverDraft.flashAttention,
                  onChange: (event) =>
                    setServerDraft({ ...serverDraft, flashAttention: event.target.value }),
                },
                [
                  h('option', { key: 'auto', value: 'auto' }, t('selectAuto')),
                  h('option', { key: 'on', value: 'on' }, t('selectOn')),
                  h('option', { key: 'off', value: 'off' }, t('selectOff')),
                ],
              ),
            ]),
            h('div', { className: 'olm-field', key: 'kv', title: t('kvCacheTypeHint') }, [
              h('span', { className: 'olm-fieldLabel' }, t('kvCacheType')),
              h(
                'select',
                {
                  className: 'olm-select',
                  value: serverDraft.kvCacheType,
                  onChange: (event) =>
                    setServerDraft({ ...serverDraft, kvCacheType: event.target.value }),
                },
                [
                  h('option', { key: 'unset', value: '' }, t('selectUnset')),
                  h('option', { key: 'f16', value: 'f16' }, t('selectF16')),
                  h('option', { key: 'q8', value: 'q8_0' }, t('selectQ8')),
                ],
              ),
            ]),
            serverNumberField('numParallel', t('numParallel'), t('numParallelHint')),
            serverNumberField('maxLoadedModels', t('maxLoadedModels'), t('maxLoadedModelsHint')),
            serverNumberField('contextLength', t('contextLength'), t('contextLengthHint')),
          ]),
          h('div', { className: 'olm-row' }, [
            h(
              'button',
              {
                key: 'save',
                type: 'button',
                className: 'olm-btn',
                disabled: overallBusy,
                onClick: () => applyServer(false),
              },
              busy === 'serverSave' ? '…' : t('serverSave'),
            ),
            h(
              'button',
              {
                key: 'restart',
                type: 'button',
                className: 'olm-btn primary',
                disabled: overallBusy,
                onClick: () => applyServer(true),
              },
              busy === 'serverRestart' ? '…' : t('serverSaveRestart'),
            ),
          ]),
        ),

        h(
          'div',
          { className: 'olm-card' },
          h('div', { className: 'olm-cardTitle' }, t('pathTitle')),
          h('div', { className: 'olm-cardDesc' }, t('pathDesc')),
          h('div', { className: 'olm-meta' }, [
            h('span', { key: 'exe' }, [t('exe'), ': ', h('b', { key: 'v' }, status?.exe ?? '—')]),
          ]),
          h('div', { className: 'olm-row' }, [
            h('input', {
              key: 'path',
              className: 'olm-input',
              type: 'text',
              value: pathDraft,
              placeholder: 'C:\\Users\\<you>\\AppData\\Local\\Programs\\Ollama\\ollama.exe',
              onChange: (event) => setPathDraft(event.target.value),
            }),
            h(
              'button',
              {
                key: 'save',
                type: 'button',
                className: 'olm-btn',
                disabled: overallBusy,
                onClick: savePath,
              },
              busy === 'path' ? '…' : t('pathSave'),
            ),
          ]),
        ),

        feedback
          ? h('div', { className: `olm-feedback ${feedback.kind}`, role: 'status' }, feedback.text)
          : null,
      )
    }

    /** Last-resort boundary: report a render failure instead of an empty pane. */
    function ManagerSection(props) {
      try {
        return h(ManagerBody, props)
      } catch (failure) {
        const t = typeof props?.t === 'function' ? props.t : (key) => key
        return h(
          'div',
          { className: 'olm-empty' },
          `${t('debugError')}${String(failure?.message ?? failure)}`,
        )
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ollama-manager: dictionaries')
        ctx.effect(
          () =>
            ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                {
                  name: 'settings.section',
                  id: 'ollama-manager',
                  order: 30,
                  label: () => ctx.locale.bind(NS)('nav'),
                  locale: NS,
                },
                ManagerSection,
              ),
            ),
          'ollama-manager: settings page',
        )
      },
    }
  },
})
