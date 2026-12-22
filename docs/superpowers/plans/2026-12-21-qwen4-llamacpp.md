# Qwen4 on llama.cpp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Qwen3.8-27B on Ollama with Qwen4-35B-A3B on llama.cpp, tuned and measured on a base M5 with 32 GB, with updated docs.

**Architecture:** `llama-server` (Homebrew) listens on 127.0.0.1:8080 with the model from `models/`. The Python relay on 11435 serves the chat page, forwards to 8080, and records the final `timings` of each chat request. AI Pulse samples hardware, `/slots`, `/metrics` and the relay every 2 s.

**Tech Stack:** zsh launchers, Python 3 standard library, Ruby + Fiddle, JXA, plain HTML/JS, llama.cpp 1.2.0.

**Spec:** `docs/superpowers/specs/2026-12-21-qwen4-llamacpp-design.md`

## Global Constraints

- No third-party Python, Ruby or JS dependencies.
- All user-facing text, log lines and test output in Spanish.
- Ports: 8080 (llama-server), 11435 (relay and chat). Loopback only.
- Model alias: `qwen4-35b-a3b`. Model files, sizes and SHA-256 values exactly as in the spec table.
- llama.cpp version floor: 1.2.0.
- The folder is not a git repository: skip commit steps.
- Run every command from the repo root.

## Review Focus

1. Engine down or still loading when a request arrives: the relay answers 502 with `llama.cpp no disponible` (Task 1 test).
2. Client stops mid-stream ("Detener"): the relay drops the unfinished observation and `/pulse/status` stops reporting it as active (Task 1 test).
3. Server error frame such as a prompt longer than the context, `{"error":{"message":…}}`: the chat shows the message (Task 2 test).
4. Non-streaming request (`stream:false`, for example from `curl`): passes through unchanged and its `timings` are recorded (Task 1 test).
5. Engine and relay both offline: the panel shows `—` and `Sin modelo conectado` without throwing (Task 3 test).

---

### Task 1: Relay for llama-server

**Files:**
- Create: `chat/pulse_llama.py` (start from `chat/pulse_ollama.py`, then delete that file)
- Rewrite: `tests/relay.py`

**Interfaces:**
- Produces: `Relay` handler class; `server.backend_port` (default 8080) selects the upstream port; `GET /pulse/status` returns `{"service":"AI Pulse","request":R}` where `R` is `null` or `{model, rate, inputRate, inputTokens, outputTokens, active, started}`.
- `Observation.update(frame: dict) -> None`: `started` becomes true on the first non-empty `choices[0].delta.content`, `delta.reasoning_content`, `choices[0].text` or `choices[0].message.content`. `done` becomes true when `choices[0].finish_reason` is not null. From `frame["timings"]`: `rate = predicted_per_second` when `predicted_n > 0`, `inputRate = prompt_per_second` when `prompt_n > 0`, `inputTokens = prompt_n + cache_n`, `outputTokens = predicted_n`.

- [ ] **Step 1: Rewrite `tests/relay.py`** with a fake upstream and these assertions:
  - Streaming `POST /v1/chat/completions` (`text/event-stream`, three `data:` chunks 0.55 s apart, the last with `finish_reason:"stop"` and `timings {cache_n:5, prompt_n:20, prompt_per_second:250, predicted_n:40, predicted_per_second:20}`, then `data: [DONE]`): mid-stream status has `active` and `started` true; after it ends `rate==20`, `inputRate==250`, `inputTokens==25`, `outputTokens==40`, `active` false; the bytes the client received equal the bytes the fake sent; the body the fake received equals the body the client sent.
  - Non-streaming `POST /v1/chat/completions` with an `application/json` response carrying the same `timings`: same final status.
  - Client closes the socket after the first chunk: within 2 s the status is no longer `active` and still shows the previous finished request.
  - Upstream port closed: response status 502 and body contains `llama.cpp no disponible`.
  - `Host: evil.example` gives 403; `Origin: http://evil.example` on a POST gives 403; `GET /chat` returns HTML containing `<title>Qwen · Chat local</title>`.
  - Final line printed: `Relé de llama.cpp verificado`.
- [ ] **Step 2: Run `python3 tests/relay.py`.** Expected: fails on import of `chat/pulse_llama.py`.
- [ ] **Step 3: Implement `chat/pulse_llama.py`.** Keep the Host, Origin (same-origin `POST /v1/chat/completions` only), path and chunked-body checks, the hop-header filtering and the 128 MiB body cap. Track `POST` to `/v1/chat/completions` and `/v1/completions`. Do not modify the request body. For a `text/event-stream` response, forward line by line and feed each `data:` JSON payload except `[DONE]` to `update`. For any other tracked response, read it whole, feed it to `update` once, then forward it. Set `last` only when the observation is done and has a rate.
- [ ] **Step 4: Run `python3 tests/relay.py`.** Expected: prints `Relé de llama.cpp verificado`, exit 0.
- [ ] **Step 5: Delete `chat/pulse_ollama.py`.**

### Task 2: Chat page

**Files:**
- Modify: `chat/chat.html`
- Create: `tests/chat.cjs`

**Interfaces:**
- Consumes: relay routes `/v1/chat/completions` and `/props`.
- Produces: global `update(view, frame) -> boolean` (true when the frame carries a non-null `finish_reason`), where `view` has `details`, `thought`, `text`, `meta`.

- [ ] **Step 1: Write `tests/chat.cjs`** (load the `<script>` into a `vm` sandbox with stub DOM nodes, as `tests/panel.cjs` does) asserting:
  - `{choices:[{delta:{reasoning_content:"pienso"}}]}` appends to `thought`, un-hides `details`, returns false.
  - `{choices:[{delta:{content:"hola"}}]}` appends to `text`, returns false.
  - `{choices:[{delta:{},finish_reason:"stop"}],timings:{cache_n:5,prompt_n:20,predicted_n:40,predicted_per_second:21.26}}` returns true and sets `meta.textContent` to `25 tokens de entrada · 40 de salida · 21,3 tok/s`.
  - `{error:{message:"contexto excedido"}}` and `{error:"fallo"}` both throw with that text.
  - Final line printed: `Chat verificado`.
- [ ] **Step 2: Run `node tests/chat.cjs`.** Expected: fails on the first assertion.
- [ ] **Step 3: Update `chat/chat.html`.** Model constant `qwen4-35b-a3b`; heading `Qwen4 35B-A3B`; subtitle `llama.cpp · Contexto: N tokens`, with N read from `GET /props` (`default_generation_settings.n_ctx`) and `llama.cpp` alone when that fails. Post `{model, messages, stream:true}` to `/v1/chat/completions`; parse `data:` lines and stop at `[DONE]`. Store assistant turns in the history as `{role, content, reasoning_content}`. Keep the title `Qwen · Chat local`.
- [ ] **Step 4: Run `node tests/chat.cjs`.** Expected: prints `Chat verificado`.

### Task 3: AI Pulse sample and panel

**Files:**
- Modify: `pulse/sample.rb`, `pulse/panel.html`, `tests/panel.cjs`

**Interfaces:**
- Consumes: relay `/pulse/status` shape from Task 1.
- Produces: `sample.rb` JSON without `ollamaConnected`, `ollamaModel`, `ollamaRequest`, and with `relay` (boolean, relay answered as `AI Pulse`), `request` (the relay's `request`), `context` (first slot's `n_ctx` or null). Panel ids `inputRate`, `context`, `inputStatus` replace `ollamaRate`, `ollamaModel`, `ollamaStatus`.

- [ ] **Step 1: Update `tests/panel.cjs`** to assert:
  - With `request:{model:'qwen',active:false,started:true,rate:24,inputRate:120,inputTokens:1500,outputTokens:300}`, `context:32768`, no active slot: `rate` is `24`, `inference` is `Última generación · 300 tokens`, `inputRate` is `120`, `context` is `Contexto de 32.768 tokens`, `inputStatus` is `Última petición · 1500 tokens`.
  - With `request:{active:true,started:false}`: `inputStatus` is `Procesando entrada…`.
  - With `model:null, slots:null, request:null, relay:false, context:null`: `rate` and `inputRate` are `—`, `model` is `Sin modelo conectado`, `inputStatus` is `Monitor del chat desconectado`.
  - The existing slot-counter, CPU, temperature and watt assertions still pass.
- [ ] **Step 2: Run `node tests/panel.cjs`.** Expected: fails on a missing node id.
- [ ] **Step 3: Update `pulse/sample.rb`** per the Interfaces block and remove the port 11434 read.
- [ ] **Step 4: Update `pulse/panel.html`.** Engine card heading `Generación de texto · llama.cpp` with sections `Salida` (`rate`, `model`, `inference`) and `Entrada` (`inputRate`, `context`, `inputStatus`). When no slot is active and `request` is finished with a rate, `rate` shows `request.rate`. `inputStatus` is `Esperando una petición` when the relay is up with no request yet.
- [ ] **Step 5: Run `node tests/panel.cjs`.** Expected: exit 0.

### Task 4: Launchers and setup script

**Files:**
- Create: `chat/Probar Qwen con llama.cpp.command`, `chat/Chat Qwen con llama.cpp.command`
- Delete: `chat/Probar Qwen con Ollama.command`, `chat/Chat Qwen con Ollama.command`
- Rewrite: `preparar.command`
- Modify: `.gitignore` (add `/models/`, drop `/chat/runtime` and `/chat/.instalacion.*`)

- [ ] **Step 1: Write `preparar.command`.** Require arm64 and Python 3.8+. If `llama-server` is missing, require `brew` and run `brew install llama.cpp`. Reject versions below 1.2.0 with `Actualiza llama.cpp: brew upgrade llama.cpp`. Run `zsh pulse/compilar.command`. For each model file in the spec table that is missing from `models/`: `curl -fL -C - --retry 8` to `<name>.part`, verify with `shasum -a 256 -c`, rename. End with `Modelo listo.`
- [ ] **Step 2: Write the launcher** with the server flags from the spec. It reuses a running server only when `GET http://127.0.0.1:8080/v1/models` lists `qwen4-35b-a3b`, waits up to 300 s for `GET /health` to return 200 while printing `Cargando el modelo…`, logs to `$TMPDIR/ai-pulse-llama-server.log`, then starts `pulse_llama.py` unless `/pulse/status` already answers `AI Pulse`. `--pulse-chat` opens `http://127.0.0.1:11435/chat`; without it, run `llama-cli --server-base http://127.0.0.1:11435`. Variables at the top: `ctx`, `model`, `draft`.
- [ ] **Step 3: Run `zsh -n` on the three scripts.** Expected: no output.
- [ ] **Step 4: Run `zsh preparar.command`** once the background download has finished. Expected: ends with `Modelo listo.` and `build/AI Pulse.app` exists.

### Task 5: Run and measure on this Mac

- [ ] **Step 1:** Start the launcher with `--pulse-chat` and confirm in the server log that every layer is on the GPU and the n-gram table is read lazily.
- [ ] **Step 2:** Through the relay, send a short Spanish prompt and a prompt of about 20,000 tokens. Record `predicted_per_second`, `prompt_per_second`, `draft_n_accepted/draft_n`, the server's memory footprint, system memory in use and swap.
- [ ] **Step 3:** Repeat the short prompt with `--spec-type none` and with draft depth 3, and the long prompt with `--ctx-size 65536`. Keep the fastest draft setting, and 65,536 only if swap stays flat.
- [ ] **Step 4:** If memory pressure makes `UD-Q4_K_XL` unusable, switch to `UD-IQ4_XS` and repeat.
- [ ] **Step 5:** Open `build/AI Pulse.app` and confirm the panel shows live and final speeds during a chat request.

### Task 6: Documentation

**Files:**
- Rewrite: `README.md`, `CLAUDE.md`
- Create: `MANUAL.md`

- [ ] **Step 1:** Rewrite `README.md` in Spanish with the same sections as today, using only the numbers measured in Task 5 and the versions and hashes from the spec.
- [ ] **Step 2:** Write `MANUAL.md` in Spanish: daily start and stop, changing context, build, thinking and drafter, reading each panel field, measuring speed yourself, troubleshooting.
- [ ] **Step 3:** Update `CLAUDE.md` for the new commands, architecture and invariants.
- [ ] **Step 4:** Run all three tests one last time.
