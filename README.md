# dsh-ollama-manager

DSH bundle that manages the local Ollama server.

- Settings page (**Ollama 管理**): start / stop / restart, loaded-model list, keep-alive editor.
- Agent tool `ollama_admin`: status, start, stop, restart, keep_alive, unload, pin.

The Host half registers local HTTP routes under `/plugins/dsh-ollama-manager/api`; the Client half is a Settings section. See `docs/DETAIL.md` for behavior and limitations.

## Fields

- `baseUrl` — Ollama API address (default `http://127.0.0.1:11434`).
- `keepAlive` — default keep-alive (e.g. `30m`, `-1`, `0`); empty leaves Ollama's own 5-minute default.
- `ollamaPath` — absolute path to `ollama.exe`; empty auto-detects.
- `server.flashAttention` — `auto` / `on` / `off`, injected as `OLLAMA_FLASH_ATTENTION` on start.
- `server.kvCacheType` — empty / `f16` / `q8_0`, injected as `OLLAMA_KV_CACHE_TYPE`.
- `server.numParallel`, `server.maxLoadedModels`, `server.contextLength` — `0` means unset; otherwise injected as the matching `OLLAMA_*` variable.
