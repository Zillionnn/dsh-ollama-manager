# Ollama 管理

给 Ollama 补上它自己不提供的界面：启停服务、看内存里还有哪些模型、设置「多久没请求才卸载」。

## 它能做什么

- **启停**：启动 / 停止 / 重启本机 Ollama 服务。停止会同时结束服务进程和官方安装器带的托盘程序（`ollama app.exe`），否则托盘会在几秒内把服务重新拉起来；端口被别的程序占用时会拒绝而不是误杀。
- **看内存**：列出 `/api/ps` 里已加载的模型、占用大小、显存占用和到期时间。
- **设置 keep-alive**：`5m`、`30m`、`1h`、`6h` 等时长，`-1` 永久驻留，`0` 用完立即卸载。
- **立即生效**：保存后会对当前已加载的模型逐个重新计时，不用等下一次请求，也不用重启服务。
- **单模型控制**：模型行上可以「立即卸载」或按当前 keep-alive「保持」。
- **服务端启动参数**：Flash Attention、KV cache 类型（`f16` / `q8_0`）、并发请求数、最大驻留模型数、默认上下文长度。保存后重启 Ollama 生效。
- **给 Agent 用**：同名工具 `ollama_admin` 提供 status / start / stop / restart / keep_alive / unload / pin / params。

## 用法

1. 打开 **设置 → Ollama 管理**。
2. 顶部卡片看服务状态；未运行时点「启动」。
3. 在「内存保持时长」里选预设或输入时长，点「保存并立即生效」。
4. 模型列表里对单个模型做卸载或保持。
5. 在「服务端启动参数」里选 Flash Attention / KV cache（`q8_0` 省显存），点「保存并重启」。

## 需要知道的限制

- **启停只在 Windows 上实现。** 其他系统上页面会提示不支持；状态查看仍然可用。
- **Ollama 没有运行时修改默认 keep-alive 的 API。** 插件把默认值存在自己的配置里，并在每次通过插件启动 Ollama 时以 `OLLAMA_KEEP_ALIVE` 注入。如果你用别的方式启动 Ollama，这个默认值不会自动套上去，但仍可以点「保存并立即生效」对当前已加载模型生效。
- **永久驻留（`-1`）会一直占着显存**，直到手动卸载或停止服务。
- 停止 Ollama 会中断正在进行的推理。
- 停止会结束托盘程序，所以任务栏里的 Ollama 图标会消失；下次点「启动」由插件直接拉起 `ollama serve`，不需要托盘。
- **服务端启动参数只对「由本插件启动的 Ollama」生效。** 这些是 `ollama serve` 的环境变量（`OLLAMA_FLASH_ATTENTION`、`OLLAMA_KV_CACHE_TYPE`、`OLLAMA_NUM_PARALLEL`、`OLLAMA_MAX_LOADED_MODELS`、`OLLAMA_CONTEXT_LENGTH`）；如果 Ollama 由托盘或其他方式启动，改这里不会影响它，需要先在本页「重启」一次。
- **对话采样参数（temperature、repeat_penalty 等）不在本页。** Ollama 只在单次请求的 `options` 里接受它们，而 DSH 的模型配置没有这些字段；要固化只能 `ollama create` 派生模型，或改 DSH 的请求层。
- 模型权重量化（`q4_K_M` / `q8_0`）是模型文件本身，运行时不能改；本页的 `q8_0` 指的是 KV cache 量化。
