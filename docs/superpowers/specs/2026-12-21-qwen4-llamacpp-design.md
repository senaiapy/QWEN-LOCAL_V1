# Qwen4 on llama.cpp for a 32 GB M5: design

> **Resultado (2026-12-22):** tras medir en el Mac, los valores finales son `UD-IQ4_XS`, contexto de 65.536, borrador MTP de 1 token, tope de 8.192 tokens por respuesta y `--cache-ram 1024`. Donde este documento diga otra cosa, mandan `CLAUDE.md` y `MANUAL.md`.

Approved by the user on 2026-12-21 ("yes continue").

## Intent

Move the stack from Qwen3.8-27B on Ollama/MLX to the newest open Qwen model, tuned for the user's own Mac (base Apple M5, 10 cores, 32 GB unified memory, macOS 27.2.1), run it locally to test it, and update the README and a manual with what was measured.

## Goals

- The chat and AI Pulse work end to end on this Mac with Qwen4-35B-A3B.
- Launch flags are the ones documented for this memory size, and real tokens/s and memory use are measured here.
- `README.md` and a new `MANUAL.md` describe the new setup, in Spanish like the rest of the repo. `CLAUDE.md` matches.

## Non-goals

- DeepSeek V4.1 Flash. It has 763 billion parameters and its smallest build is 233 GB, so it cannot run locally on 32 GB. The user has not yet chosen between a hosted variant and skipping it.
- Keeping Ollama support. Ollama's `qwen4` tags are 36–37 GB with no documented way to keep the lookup table on disk.
- Image input, tool calling, or multi-user serving.

## Anti-goals

- A setup that only works by swapping heavily.
- Published numbers that were not measured on this Mac.

## Constraints

- GPU working-set limit on this Mac: 24.96 GiB. Free disk: 692 GB.
- No third-party Python, Ruby or JS dependencies. User-facing text stays in Spanish.
- Loopback only. The relay keeps its Host and Origin checks.

## Approaches considered

1. **llama.cpp `llama-server` 1.2.0 with Unsloth's GGUF (chosen).** Unsloth documents the flags that read the 11.5 GB n-gram table from SSD on demand and recommends `UD-Q4_K_XL` for 32 GB Macs. On an M5 Max they measured 91 tok/s against 75 for MLX, and the built-in MTP drafter adds 20–40%. AI Pulse already reads llama.cpp on port 8080.
2. **Ollama 0.40.25.** Smallest change to the code, but every `qwen4` tag is 36–37 GB and the MLX build peaked at 35 GB in Unsloth's test. It is unlikely to fit in 32 GB.
3. **Basalt.** Three unrelated projects share the name. The popular one is NVIDIA-only. The Mac one has 47 stars, lists M1–M4, and only its author has benchmarked it.

## Design

**Engine.** `llama-server` from Homebrew (`brew install llama.cpp`), version 1.2.0 or newer. The llama.cpp release ships no Mac binary, so Homebrew replaces the pinned tarball. `preparar.command` installs it when missing and rejects versions older than 1.2.0.

**Model.** `unsloth/Qwen4-35B-A3B-GGUF` at commit `3260a77d6f04ad2a5b227b1915b6a1d148140fad`, build `UD-Q4_K_XL`, stored in `models/` (gitignored):

| File | Bytes | SHA-256 |
|---|---:|---|
| `Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf` | 24,719,106,144 | `df7f699db92f4950ec820c89925eb40d912ea6a4c3f0388610b37ffe8a9421e6` |
| `Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf` | 11,520,258,240 | `419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4` |

`preparar.command` downloads each file to `*.part` with a resumable `curl`, checks the SHA-256, and only then renames it. A file with its final name is therefore a verified file. Fallback if memory is too tight: `UD-IQ4_XS` (first file 20.5 GB).

**Server flags.** `--host 127.0.0.1 --port 8080 --alias qwen4-35b-a3b --parallel 1 --ctx-size 32768 --load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 --temp 1.0 --top-p 0.95 --top-k 20 --min-p 0.0 --metrics --no-ui --cors-origins localhost`. Thinking stays at the model default. The context starts at 32,768 and is raised to 65,536 only if the measured memory allows it.

**Launchers.** `chat/Probar Qwen con llama.cpp.command` starts `llama-server` if port 8080 does not already serve the alias, waits for the model to load, starts the relay, and either opens the chat (`--pulse-chat`) or runs `llama-cli --server-base http://127.0.0.1:11435` in the terminal. `chat/Chat Qwen con llama.cpp.command` re-execs it with `--pulse-chat`. It stops only the processes it started.

**Relay.** `chat/pulse_llama.py` on 127.0.0.1:11435. It serves `chat.html` at `/chat`, forwards everything else to port 8080, and keeps the Host, Origin and chunked-body checks. For `POST /v1/chat/completions` and `/v1/completions` it reads the SSE stream and records the `timings` object of the final chunk (`predicted_per_second`, `prompt_per_second`, token counts). `GET /pulse/status` returns `{"service":"AI Pulse","request":{model, rate, inputRate, inputTokens, outputTokens, active, started}}`. It no longer rewrites the request body.

**Chat page.** `chat.html` posts to `/v1/chat/completions` with `stream: true`, parses `data:` lines, shows `delta.reasoning_content` under "Razonamiento" and `delta.content` as the answer, and prints input tokens, output tokens and tok/s from the final `timings`. It sends `reasoning_content` back in the history so the server's prompt cache keeps matching.

**AI Pulse.** `sample.rb` drops the Ollama reads and emits the relay status as `request` plus the slot context size. `panel.html` replaces the "llama.cpp | Ollama" pair with "Salida | Entrada": output speed (live from `/slots`, exact from the relay when idle) and prompt-processing speed of the last request. `main.js`, `sensors.rb` and `compilar.command` are unchanged.

**Tests.** `tests/relay.py` uses a fake llama-server that streams SSE with `timings`. `tests/panel.cjs` covers the new panel fields.

**Docs.** `README.md` rewritten for the new stack with numbers measured on this Mac. `MANUAL.md` added: daily use, settings (context, build, thinking, drafter), reading the panel, troubleshooting. `CLAUDE.md` and `.gitignore` updated.

## Left to the builder

- Final context size and whether `UD-Q4_K_XL` or the fallback is used, decided by measurement.
- Exact wording of the Spanish UI and docs.
