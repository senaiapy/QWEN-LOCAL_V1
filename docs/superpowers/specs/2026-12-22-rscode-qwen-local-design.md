# "Qwen local" plugin for RSCode: design

Requested by the user on 2026-12-22: "create a qwen local plugin to use with rscode, to create a programation code and tell me to use this in a manual". The small-plugin shape below was proposed first and the user asked for it to be built.

## Intent

Use the local Qwen4 model from inside RSCode to write, explain, fix and test code, without sending anything off the Mac.

## Findings

- RSCode is installed at `/Applications/RSCode.app` (1.151.0.5). It is a Code-OSS build: ordinary VS Code extensions work, user data lives in `~/.rscode`, and `Contents/Resources/app/bin/code` is a working CLI (`--install-extension`, `--list-extensions`).
- llama-server accepts per-request `chat_template_kwargs: {"enable_thinking": false}` (no thinking, about 2.7 s for a short answer against 7 s) and `reasoning_effort: "low"`.

## Goals

- A side-bar chat that streams from the local model and can put code into the editor.
- Editor actions on the selection: explain, fix, document, generate tests, generate tests and run them, and create code from a description.
- Requests go through the relay on port 11435 so AI Pulse shows their speed.
- Spanish UI. Plain JavaScript, no npm dependencies, no build step.
- A section in `README.md` and `MANUAL.md` on using it.

## Non-goals

- An autonomous agent that edits several files or runs commands in a loop. Existing extensions (Cline, Continue) do that and can be pointed at `http://127.0.0.1:11435/v1`.
- Inline ghost-text completion.
- Publishing to a marketplace.

## Approaches considered

1. **Own small extension (chosen).** Fits the repo's no-dependency style, is in Spanish, and is small enough to read and change.
2. **Configure an existing agent extension.** More capable, but it is not "a plugin of ours", and RSCode ships without an extension gallery configured.
3. **Point the installed Claude Code extension at llama-server.** Invasive: it would change how the user's Claude Code works.

## Design

Folder `rscode/qwen-local/`:

| File | Responsibility |
|---|---|
| `package.json` | Manifest: activity-bar view `qwenLocal.chat`, commands, editor context submenu, settings. |
| `client.js` | `streamChat({baseUrl, model, messages, reasoning, signal, onDelta}) -> Promise<{content, reasoning, timings}>` over `fetch` + SSE. No `vscode` import. |
| `prompts.js` | Pure helpers: `buildMessages(action, ctx)`, `extractCode(markdown)`, `splitBlocks(markdown)`, `testPlan(filePath, languageId)`. No `vscode` import. |
| `extension.js` | Glue: webview view provider, commands, inserting code, creating the test file, running it in a terminal. |
| `media/chat.js`, `media/chat.css` | Webview UI. |
| `media/icon.svg` | Activity-bar icon. |

Settings: `qwenLocal.servidor` (default `http://127.0.0.1:11435`), `qwenLocal.modelo` (default `qwen4-35b-a3b`), `qwenLocal.razonamiento` (`desactivado`, `bajo`, `alto`; default `bajo`).

Commands (all under the category "Qwen local"): `qwenLocal.abrir`, `qwenLocal.nuevo`, `qwenLocal.crear`, `qwenLocal.explicar`, `qwenLocal.corregir`, `qwenLocal.documentar`, `qwenLocal.pruebas`, `qwenLocal.pruebasEjecutar`.

Every action posts a visible user message into the chat and streams the answer there. Each code block in an answer gets the buttons "Insertar", "Reemplazar selección", "Archivo nuevo" and "Copiar". The test commands write the first code block of the answer to the file named by `testPlan` and, for `pruebasEjecutar`, run its command in a terminal named "Qwen local".

`testPlan` table:

| Language | Test file for `src/util.py`-style names | Framework asked for | Command |
|---|---|---|---|
| python | `test_util.py` in the same folder | `unittest` | `python3 -m unittest <file>` |
| javascript | `util.test.js` | `node:test` + `node:assert` | `node --test <file>` |
| typescript | `util.test.ts` | `node:test` + `node:assert` | `node --test <file>` |
| go | `util_test.go` | `testing` | `go test ./...` |
| rust | none (tests go in the same file) | `#[cfg(test)]` | `cargo test` |
| other | `<name>.test.<ext>` | the language's standard one | none: the file is created but not run |

Packaging: `rscode/instalar.command` builds `build/qwen-local-<version>.vsix` with `zip` (manifest + `[Content_Types].xml` + `extension/`) and installs it with RSCode's CLI.

Tests: `tests/rscode.cjs` covers `prompts.js`, `client.js` against a fake SSE server, and loads `extension.js` with a stub `vscode` module to check that activation registers every command.

## Left to the builder

- Exact Spanish wording of prompts and UI.
- How much of the active file is sent as context (cap it so a request stays well under the context size).
