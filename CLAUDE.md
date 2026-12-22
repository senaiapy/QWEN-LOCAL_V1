# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A macOS/Apple Silicon-only kit: a Spanish-language web chat for the local model Qwen4-35B-A3B running on llama.cpp (`llama-server`), plus **AI Pulse**, a native vertical window that shows GPU/CPU/memory/power telemetry and tokens/s while the model generates, plus **Qwen local**, an extension for the RSCode editor (a Code-OSS build at `/Applications/RSCode.app`) that uses the same model. It is tuned for a base Apple M5 with 32 GB. There is no build system beyond shell scripts and no third-party Python/Ruby/JS dependencies. Python uses only the standard library. All user-facing text, log messages and test output are in Spanish. Keep it that way.

`README.md` is the quick start and `MANUAL.md` is the full user manual. Update both when behaviour or measured numbers change.

## Commands

Run everything from the repo root.

```sh
zsh preparar.command [UD-IQ4_XS|UD-Q4_K_XL]   # first-time setup: install llama.cpp with Homebrew, build the app, download+verify the model into models/ (default build UD-IQ4_XS)
zsh pulse/compilar.command                    # build build/AI Pulse.app (refuses to overwrite an existing build: move the old one out of build/ first)
open 'build/AI Pulse.app'                     # start the monitor window
zsh 'chat/Chat Qwen con llama.cpp.command'    # start llama-server + relay, open http://127.0.0.1:11435/chat
zsh 'chat/Probar Qwen con llama.cpp.command'  # same services, but runs llama-cli in the terminal
zsh detener.command                           # stop the chat (launcher, console, engine, relay) and quit AI Pulse
zsh rscode/instalar.command                   # package rscode/qwen-local into bin/qwen-local-<version>.vsix and install it in RSCode

python3 tests/relay.py                        # relay test (fake llama-server, no model needed)
node tests/chat.cjs                           # chat page test (stub DOM, no server needed)
node tests/panel.cjs                          # panel test (runs the real pulse/sample.rb, so it needs macOS)
node tests/rscode.cjs                         # RSCode extension test (fake SSE server and a stub vscode module)
```

There is no single-test selection: each test file is one script that exits non-zero on the first failing `assert`. All four use paths relative to the repo root, so run them from there.

## Architecture

Three processes communicate over loopback HTTP:

```
browser chat.html ──┐
RSCode extension ───┴► :11435 pulse_llama.py (relay) ──► :8080 llama-server (Homebrew) ── models/*.gguf
                              │ /pulse/status                │ /v1/models /metrics /slots
AI Pulse.app (JXA) ── every 2 s runs sample.rb ──────────────┘
```

- **`chat/Probar Qwen con llama.cpp.command`**: the real launcher. `Chat Qwen con llama.cpp.command` just re-execs it with `--pulse-chat`. The engine settings are four variables at the top: `build` (which quantisation in `models/`), `ctx`, `draft` and `max` (`--predict`, the per-response token cap that stops a runaway generation). It reuses a running server only if `/v1/models` on 8080 lists the alias `qwen4-35b-a3b`, waits up to 300 s for the model to load, starts the relay unless one already answers, and kills only the processes it started. The server log goes to `$TMPDIR/ai-pulse-llama-server.log`.
  - The flags `--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU` keep the 11.5 GB n-gram table (the second GGUF file) on the SSD. Without them the model does not fit in 32 GB.
  - `--cache-ram 1024` caps llama-server's host-memory cache of earlier conversations. Its default of 8192 MiB pushed the Mac into swap after a long session, so do not remove it.
  - `draft=1` and `build=UD-IQ4_XS` were chosen by measurement on the target Mac (see the tables in `MANUAL.md`). `UD-Q4_K_XL` runs but leaves the machine at memory pressure "warn".
  - llama-server and the relay are started through the `apart` Python one-liner (`os.setsid()` then `exec`), so they are not in the terminal's foreground process group. Without it, Ctrl-C in console mode (`llama-cli`) also kills the engine. The PID is unchanged, so `cleanup` still kills them.
  - `--spec-type draft-mtp` uses the model's own built-in drafter. `--no-ui --cors-origins localhost` turn off llama.cpp's own web chat and cross-origin browser access.
- **`chat/pulse_llama.py`**: a transparent reverse proxy on 127.0.0.1:11435. It serves `chat.html` at `/chat` and forwards everything else to llama-server on 8080 (`server.backend_port` overrides this, which is how the test injects a fake backend). It never rewrites request bodies. For `POST /v1/chat/completions` and `/v1/completions` it reads the response (SSE line by line, or a whole JSON body) into an `Observation` and takes exact rates and token counts from llama-server's `timings` object, which arrives on the final frame.
  - It exposes the live or last finished observation at `GET /pulse/status` as `{"service":"AI Pulse","request":{model, rate, inputRate, inputTokens, outputTokens, active, started}}`. The launcher and `sample.rb` check the `service` string to recognise the relay. An aborted request is dropped and never becomes the "last" one. A watcher thread per proxied request (`watch`) peeks at the client socket and, when the client hangs up, shuts down the upstream socket. That is what makes "Detener" stop llama-server while it is still reading a long prompt or producing a non-streamed answer, so keep it.
  - Security checks: the `Host` header must be `localhost:<port>` or `127.0.0.1:<port>`. Any request with an `Origin` header is rejected, except a same-origin `POST /v1/chat/completions`. Chunked request bodies are rejected. Keep these checks when changing the relay.
- **`chat/chat.html`**: self-contained page. `update(view, frame)` handles one SSE frame. `tests/chat.cjs` exercises it and also drives `submit()` against fake `fetch` replies. All error texts shown to the user are Spanish (`reason()` translates llama-server's context-overflow error). It sends `reasoning_content` back in the history so llama-server's prompt cache keeps matching, and reads the context size for its subtitle from `GET /props`.
- **`pulse/`**: the AI Pulse app. `compilar.command` uses `osacompile -l JavaScript` to turn `main.js` (JXA + AppKit/WebKit via the ObjC bridge) into a stay-open applet. It copies `sample.rb`, `sensors.rb` and `panel.html` into `Contents/Resources`, snapshots `system_profiler SPDisplaysDataType` to `gpu.json` (chip name and core count), and ad-hoc signs the bundle. Rebuild the app after changing those files.
  - `main.js` `idle()` runs every 2 s. It shells out to `/usr/bin/ruby sample.rb`, adds `capacity` (physical RAM), and pushes the JSON into the WKWebView via `window.updatePulse(...)`. If that fails it calls `window.markOffline()`. It reloads `panel.html` whenever the file's mtime changes.
  - `sample.rb` emits one JSON snapshot. GPU utilisation comes from `ioreg` AGXAccelerator, RAM from `vm_stat`, power from AppleSmartBattery `SystemLoad`, CPU ticks and SMC temperatures from `sensors.rb`. It also reads llama-server (`/v1/models`, `/metrics`, `/slots` on 8080) and the relay (`/pulse/status` on 11435). Every field may be `null`, and the panel renders missing values as `—`.
  - `sensors.rb` calls IOKit (AppleSMC, read-only commands, 80-byte struct) and Mach `host_statistics` directly through Ruby Fiddle. No sudo is needed.
  - `panel.html` is self-contained HTML/CSS/JS. Its only entry points are `window.updatePulse(sample)` and `window.markOffline()`. While a slot is active the output speed is computed from the change in `/slots` token counters between two samples. When idle it shows the relay's exact figure for the last request. CPU load is computed from two consecutive `cpuTicks` samples.
- **`rscode/qwen-local/`**: the RSCode extension, plain CommonJS with no dependencies and no build step. RSCode runs extensions on its bundled `bun`, not Node, so keep to APIs both support.
  - `client.js` (`streamChat`) and `prompts.js` (`buildMessages`, `splitBlocks`, `extractCode`, `testPlan`) must not import `vscode`. That is what lets `tests/rscode.cjs` run them directly. `extension.js` is the only file that touches the editor API.
  - `streamChat` must not send an `Origin` header, because the relay rejects it. It maps the `qwenLocal.razonamiento` setting to request fields: `desactivado` → `chat_template_kwargs.enable_thinking=false`, `bajo` → `reasoning_effort=low`, `alto` → nothing.
  - `extension.js` keeps the conversation in the extension host and posts the whole state to the webview (`media/chat.js`), which only renders it and sends back user actions. The webview never talks to the model itself. `chat.js` patches the existing DOM in place instead of rebuilding it, because state arrives about ten times a second while an answer streams and a rebuilt button cannot be clicked.
  - Every context-menu action starts a fresh model conversation (`history` is replaced), while chat messages continue the current one. Only the newest copy of an included file is kept in `history` (older user turns fall back to their `plain` text). Both rules keep the conversation inside the context window.
  - `splitBlocks` recognises code fences line by line (CommonMark style), so a ``` inside the code does not end the block.
  - `rscode/instalar.command` builds the VSIX by hand with `zip` (manifest + `[Content_Types].xml` + `extension/`) and installs it with RSCode's own CLI. The package name comes from `version` in `package.json`.
- **`tests/panel.cjs`** and **`tests/chat.cjs`** load the page's `<script>` into a `vm` sandbox with stub DOM nodes, so element ids in the HTML form a contract with the tests. They assert Spanish number formatting (e.g. `65,5 °C`).

## Invariants to preserve

- The model alias `qwen4-35b-a3b` appears in the launcher, `chat.html`, the tests and the docs, and must stay in sync.
- The model file names, sizes and SHA-256 values in `preparar.command` must match the docs. A file in `models/` without the `.part` suffix has passed its hash check. The launcher builds the first-file path from its `build` variable, which must be one of the builds `preparar.command` knows. The second file (the n-gram table) is byte-identical across builds, so `preparar.command` clones it with `/bin/cp -c` instead of downloading it again.
- `detener.command` finds this kit's processes with `pgrep -f` patterns: the launcher's file name, `llama-server … --alias qwen4-35b-a3b`, `chat/pulse_llama.py`, `llama-cli --server-base http://127.0.0.1:11435` and `AI Pulse.app/Contents/MacOS/`. Rename any of those and the pattern must change with it. It must never match by a bare process name, so that another `llama-server` on the machine is left alone.
- Ports are hard-coded: 8080 (llama-server; its own default is now 9931, so the launcher sets it) and 11435 (relay/chat).
- llama.cpp must be 1.2.0 or newer. `preparar.command` enforces this.
- `build/` and `models/` are generated and gitignored. Never commit or hand-edit them. `bin/` holds the packaged extension and is kept in the project: regenerate it with `zsh rscode/instalar.command` after changing `rscode/qwen-local/`, and update the file name in `README.md` and `MANUAL.md` when the version changes.
- The extension id is `ai-pulse.qwen-local`. Its commands, view id and settings in `package.json` form a contract with `extension.js`, and `tests/rscode.cjs` checks that they match.
- The scripts call `/bin/cp`, `/usr/bin/stat` and `/usr/bin/zip` by full path on purpose: GNU coreutils may come first in the user's `PATH` and its flags differ.
- The chat page `<title>` is `Qwen · Chat local`, and the launcher greps for it to detect a stale relay.
- Published speed and memory numbers in the docs were measured on the user's Mac. Do not replace them with estimates.
