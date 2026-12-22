const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const vm = require('node:vm');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve('rscode/qwen-local');
const {buildMessages, extractCode, splitBlocks, testPlan} = require(root + '/prompts.js');
const {streamChat} = require(root + '/client.js');

// --- prompts.js
assert.equal(extractCode('Hola\n```python\nprint(1)\n```\nfin\n```js\nx\n```'), 'print(1)\n');
assert.equal(extractCode('sin cerrar\n```go\nfunc main() {}\n'), 'func main() {}\n');
assert.equal(extractCode('solo texto'), null);
assert.deepEqual(splitBlocks('a\n```py\nb\n```\nc'), [{type: 'text', text: 'a\n'}, {type: 'code', lang: 'py', text: 'b\n'}, {type: 'text', text: '\nc'}]);
assert.deepEqual(splitBlocks('solo texto'), [{type: 'text', text: 'solo texto'}]);
// Un ``` dentro del código (ejemplo en un comentario de documentación, cadena de texto) no cierra el bloque.
const rust = 'Aquí:\n```rust\n/// Suma dos números.\n/// ```\n/// assert_eq!(suma(1, 2), 3);\n/// ```\nfn suma(a: i32, b: i32) -> i32 { a + b }\n```\nListo.';
assert.equal(extractCode(rust), '/// Suma dos números.\n/// ```\n/// assert_eq!(suma(1, 2), 3);\n/// ```\nfn suma(a: i32, b: i32) -> i32 { a + b }\n');
assert.equal(extractCode('```js\nconst cerca = "```";\nconsole.log(cerca);\n```\n'), 'const cerca = "```";\nconsole.log(cerca);\n');
assert.deepEqual(splitBlocks('usa `x` y "```" en línea'), [{type: 'text', text: 'usa `x` y "```" en línea'}]);
// Un bloque abierto con cuatro acentos graves solo se cierra con cuatro o más.
assert.equal(extractCode('````markdown\n```js\nx\n```\n````\n'), '```js\nx\n```\n');
assert.deepEqual(testPlan('/p/src/util.py', 'python'), {file: '/p/src/test_util.py', framework: 'unittest', command: 'python3 -m unittest test_util.py', cwd: '/p/src'});
assert.deepEqual(testPlan('/p/src/util.js', 'javascript'), {file: '/p/src/util.test.js', framework: 'node:test y node:assert', command: 'node --test util.test.js', cwd: '/p/src'});
assert.deepEqual(testPlan('/p/src/util.ts', 'typescript'), {file: '/p/src/util.test.ts', framework: 'node:test y node:assert', command: 'node --test util.test.ts', cwd: '/p/src'});
assert.deepEqual(testPlan('/p/pkg/util.go', 'go'), {file: '/p/pkg/util_test.go', framework: 'el paquete testing', command: 'go test ./...', cwd: '/p/pkg'});
assert.deepEqual(testPlan('/p/src/lib.rs', 'rust'), {file: null, framework: 'un módulo #[cfg(test)] para pegar al final del mismo archivo', command: 'cargo test', cwd: '/p/src'});
assert.deepEqual(testPlan('/p/a b/Main.kt', 'kotlin'), {file: '/p/a b/Main.test.kt', framework: 'el marco de pruebas estándar del lenguaje', command: null, cwd: '/p/a b'});
const ctx = {languageId: 'python', fileName: 'util.py', filePath: '/p/src/util.py', selection: 'def suma(a, b):\n    return a + b\n', fileText: 'import os\n'};
const tests = buildMessages('pruebas', ctx);
assert.equal(tests[0].role, 'system');
assert.equal(tests[1].role, 'user');
assert.match(tests[1].content, /unittest/);
assert.match(tests[1].content, /test_util\.py/);
// Sin esta instrucción, 9 de 12 archivos generados traían algún valor esperado mal calculado; con ella, 0 de 3.
assert.match(tests[1].content, /Calcula paso a paso cada valor esperado/);
assert.match(tests[1].content, /```python\ndef suma\(a, b\):/);
assert.match(buildMessages('explicar', ctx)[1].content, /Explica/);
assert.match(buildMessages('corregir', ctx)[1].content, /Corrige/);
assert.match(buildMessages('documentar', ctx)[1].content, /Documenta/);
assert.match(buildMessages('crear', {...ctx, selection: '', instruction: 'una función que invierta una cadena'})[1].content, /una función que invierta una cadena/);
assert.equal(buildMessages('chat', {instruction: 'hola'})[1].content, 'hola');
// Sin selección se usa el archivo entero, y un archivo enorme se recorta.
assert.match(buildMessages('explicar', {...ctx, selection: ''})[1].content, /import os/);
assert(buildMessages('explicar', {...ctx, selection: '', fileText: 'x'.repeat(200000)})[1].content.length < 50000);
assert.throws(() => buildMessages('otra', ctx), /Acción desconocida/);

// --- client.js contra un servidor SSE de prueba
const chunk = (delta, finish = null, extra = {}) => 'data: ' + JSON.stringify({choices: [{index: 0, delta, finish_reason: finish}], ...extra}) + '\n\n';
const timings = {cache_n: 5, prompt_n: 20, predicted_n: 40, predicted_per_second: 21.26};
let mode = 'ok', seen = null;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', d => body += d).on('end', () => {
    seen = {url: req.url, body: JSON.parse(body), origin: req.headers.origin};
    if (mode === '503') { res.writeHead(503, {'Content-Type': 'application/json'}); return res.end(JSON.stringify({error: {message: 'Loading model'}})); }
    if (mode === '400') { res.writeHead(400, {'Content-Type': 'application/json'}); return res.end(JSON.stringify({error: {message: 'petición incorrecta'}})); }
    if (mode === 'ctx') { res.writeHead(400, {'Content-Type': 'application/json'}); return res.end(JSON.stringify({error: {code: 400, type: 'exceed_context_size_error', message: 'request (90024 tokens) exceeds the available context size (65536 tokens), try increasing it', n_prompt_tokens: 90024, n_ctx: 65536}})); }
    res.writeHead(200, {'Content-Type': 'text/event-stream'});
    res.write(chunk({reasoning_content: 'pien'}) + chunk({reasoning_content: 'so'}));
    if (mode === 'cut') return res.end(chunk({content: 'ho'}));
    if (mode === 'badjson') return res.end(chunk({content: 'ho'}) + 'data: {"choi');
    if (mode === 'u2028') return res.end('data: {"choices":[{"delta":{"content":"uno\u2028dos"}}]}\n\n' + chunk({}, 'stop', {timings}) + 'data: [DONE]\n\n');
    if (mode === 'error') return res.end('data: ' + JSON.stringify({error: {message: 'fallo interno'}}) + '\n\n');
    if (mode === 'length') return res.end(chunk({content: 'ho'}) + chunk({}, 'length', {timings}) + 'data: [DONE]\n\n');
    if (mode === 'slow') { res.write(chunk({content: 'ho'})); return; }
    // Un fragmento partido en dos escrituras comprueba que las líneas se recomponen.
    const rest = chunk({content: 'ho'}) + chunk({content: 'la'}) + chunk({}, 'stop', {timings}) + 'data: [DONE]\n\n';
    res.write(rest.slice(0, 25)); setTimeout(() => res.end(rest.slice(25)), 20);
  });
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const messages = [{role: 'user', content: 'hola'}];
  const deltas = [];
  const out = await streamChat({baseUrl, model: 'qwen4-35b-a3b', messages, reasoning: 'bajo', onDelta: d => deltas.push({...d})});
  assert.deepEqual(out, {content: 'hola', reasoning: 'pienso', timings, truncated: false});
  assert.deepEqual(deltas.at(-1), {content: 'hola', reasoning: 'pienso'});
  assert.equal(seen.url, '/v1/chat/completions');
  assert.deepEqual(seen.body, {model: 'qwen4-35b-a3b', messages, stream: true, reasoning_effort: 'low'});
  assert.equal(seen.origin, undefined); // el relé rechaza peticiones con Origin
  await streamChat({baseUrl, model: 'm', messages, reasoning: 'desactivado'});
  assert.deepEqual(seen.body.chat_template_kwargs, {enable_thinking: false});
  await streamChat({baseUrl, model: 'm', messages, reasoning: 'alto'});
  assert.deepEqual(Object.keys(seen.body), ['model', 'messages', 'stream']);
  mode = 'length'; assert.equal((await streamChat({baseUrl, model: 'm', messages})).truncated, true);
  mode = 'cut'; await assert.rejects(streamChat({baseUrl, model: 'm', messages}), /se interrumpió/);
  mode = 'error'; await assert.rejects(streamChat({baseUrl, model: 'm', messages}), /fallo interno/);
  mode = '503'; await assert.rejects(streamChat({baseUrl, model: 'm', messages}), /todavía se está cargando/);
  mode = '400'; await assert.rejects(streamChat({baseUrl, model: 'm', messages}), /petición incorrecta/);
  mode = 'ctx'; await assert.rejects(streamChat({baseUrl, model: 'm', messages}), {message: 'La conversación (90.024 tokens) ya no cabe en el contexto del modelo (65.536). Pulsa «Nuevo» para empezar otra.'});
  mode = 'badjson'; await assert.rejects(streamChat({baseUrl, model: 'm', messages}), {message: 'La respuesta se interrumpió.'});
  // Un separador de línea Unicode dentro de un fragmento no hace que se pierda.
  mode = 'u2028'; assert.equal((await streamChat({baseUrl, model: 'm', messages})).content, 'uno\u2028dos');
  mode = 'slow'; const controller = new AbortController(); setTimeout(() => controller.abort(), 60);
  await assert.rejects(streamChat({baseUrl, model: 'm', messages, signal: controller.signal}), e => e.name === 'AbortError');
  server.closeAllConnections();
  const free = http.createServer(); await new Promise(r => free.listen(0, '127.0.0.1', r));
  const deadUrl = 'http://127.0.0.1:' + free.address().port; await new Promise(r => free.close(r));
  await assert.rejects(streamChat({baseUrl: deadUrl, model: 'm', messages}), /No hay conexión con el modelo local/);

  // --- extension.js con un módulo vscode de prueba: la activación registra lo que declara el manifiesto
  const manifest = JSON.parse(fs.readFileSync(root + '/package.json', 'utf8'));
  const commands = new Map(), providers = new Map();
  const notices = [];
  let focus = async () => {};
  const stub = {
    commands: {registerCommand: (id, fn) => (commands.set(id, fn), {dispose() {}}), executeCommand: (...args) => focus(...args)},
    window: {registerWebviewViewProvider: (id, p) => (providers.set(id, p), {dispose() {}}), activeTextEditor: undefined,
             showInformationMessage: async text => { notices.push(text) }, showWarningMessage: async () => {}, showErrorMessage: async () => {}, showInputBox: async () => undefined},
    workspace: {getConfiguration: () => ({get: (key, fallback) => key === 'servidor' ? baseUrl : fallback})},
    Uri: {joinPath: (...parts) => ({path: parts.map(String).join('/')})}, env: {clipboard: {writeText: async () => {}}},
  };
  const load = Module._load;
  Module._load = (request, ...rest) => request === 'vscode' ? stub : load(request, ...rest);
  const extension = require(root + '/extension.js');
  const context = {subscriptions: [], extensionUri: {path: root}};
  extension.activate(context);
  Module._load = load;
  assert.deepEqual([...commands.keys()].sort(), manifest.contributes.commands.map(c => c.command).sort());
  assert.deepEqual([...providers.keys()], manifest.contributes.views.qwenLocal.map(v => v.id));
  for (const item of manifest.contributes.menus['qwenLocal.menu']) assert(commands.has(item.command), item.command);
  assert.equal(manifest.contributes.configuration.properties['qwenLocal.servidor'].default, 'http://127.0.0.1:11435');
  assert.equal(manifest.contributes.configuration.properties['qwenLocal.modelo'].default, 'qwen4-35b-a3b');
  for (const file of [manifest.main, manifest.contributes.viewsContainers.activitybar[0].icon, 'media/chat.js', 'media/chat.css']) assert(fs.existsSync(path.join(root, file)), file);
  // Sin editor abierto, una acción sobre la selección avisa en lugar de fallar.
  await commands.get('qwenLocal.explicar')();
  assert.deepEqual(notices.splice(0), ['Abre un archivo y selecciona el código que quieres usar.']);

  // --- La conversación que la extensión envía al modelo
  const states = [];
  let receive;
  providers.get('qwenLocal.chat').resolveWebviewView({onDidDispose() {}, webview: {cspSource: 'x', asWebviewUri: uri => uri.path,
    postMessage: message => { states.push(JSON.parse(JSON.stringify(message))) }, onDidReceiveMessage: fn => { receive = fn }}});
  const editor = (fileName, text) => ({selection: {}, document: {languageId: 'python', fileName, isUntitled: false, getText: selection => selection ? '' : text}});
  const sent = () => seen.body.messages.map(m => m.role + ':' + m.content);
  mode = 'ok';
  stub.window.activeTextEditor = editor('/p/a.py', 'codigo_a = 1\n');
  await commands.get('qwenLocal.explicar')();
  assert.equal(seen.body.messages.length, 2);
  assert.match(seen.body.messages[1].content, /codigo_a/);
  // Cada acción del menú empieza de cero: el código de la acción anterior no viaja con la siguiente ni se acumula.
  stub.window.activeTextEditor = editor('/p/b.py', 'codigo_b = 2\n');
  await commands.get('qwenLocal.explicar')();
  assert.equal(seen.body.messages.length, 2);
  assert.doesNotMatch(JSON.stringify(seen.body.messages), /codigo_a/);
  // Una pregunta en el chat sí continúa la última acción, con el razonamiento de la respuesta anterior.
  await receive({type: 'enviar', text: '¿y por qué?', includeFile: false});
  assert.deepEqual(seen.body.messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
  assert.deepEqual(seen.body.messages[2], {role: 'assistant', content: 'hola', reasoning_content: 'pienso'});
  assert.equal(seen.body.messages[3].content, '¿y por qué?');
  // «Incluir el archivo activo» marcado en varios mensajes: solo viaja la copia más reciente del archivo.
  await receive({type: 'nuevo'});
  await receive({type: 'enviar', text: 'uno', includeFile: true});
  assert.match(seen.body.messages[1].content, /^uno\n\nArchivo b\.py:\n```python\ncodigo_b = 2\n```$/);
  await receive({type: 'enviar', text: 'dos', includeFile: true});
  assert.equal(seen.body.messages[1].content, 'uno');
  assert.equal(JSON.stringify(seen.body.messages).split('codigo_b').length - 1, 1);
  await receive({type: 'enviar', text: 'tres', includeFile: false});
  assert.equal(JSON.stringify(seen.body.messages).split('codigo_b').length - 1, 1);
  assert.match(seen.body.messages[3].content, /^dos\n\nArchivo b\.py/);
  // El panel recibe el estado completo: turnos, bloques y cifras.
  assert.equal(states.at(-1).busy, false);
  assert.deepEqual(states.at(-1).turns.at(-1), {role: 'assistant', blocks: [{type: 'text', text: 'hola'}], reasoning: 'pienso', meta: '25 tokens de entrada · 40 de salida · 21,3 tok/s', error: ''});
  // Un error del servidor se muestra en el turno y no se guarda en la conversación.
  mode = 'ctx';
  await receive({type: 'enviar', text: 'cuatro', includeFile: false});
  assert.match(states.at(-1).turns.at(-1).error, /ya no cabe en el contexto del modelo \(65\.536\)\. Pulsa «Nuevo»/);
  mode = 'ok';
  await receive({type: 'enviar', text: 'cinco', includeFile: false});
  assert.deepEqual(seen.body.messages.map(m => m.content.split('\n')[0]), [seen.body.messages[0].content, 'uno', 'hola', 'dos', 'hola', 'tres', 'hola', 'cinco']);
  // Si el panel no se puede abrir, la extensión no se queda bloqueada en «todavía está respondiendo».
  focus = async () => { throw new Error('vista no disponible') };
  await receive({type: 'enviar', text: 'seis', includeFile: false});
  focus = async () => {};
  seen = null;
  await receive({type: 'enviar', text: 'siete', includeFile: false});
  assert.equal(seen?.body.messages.at(-1).content, 'siete');
  assert.deepEqual(notices, []);

  // --- media/chat.js: el panel con un DOM de prueba
  const el = tag => ({tag, children: [], className: '', textContent: '', hidden: false, parent: null,
    append(...nodes) { for (const n of nodes) { n.parent?.children.splice(n.parent.children.indexOf(n), 1); n.parent = this; this.children.push(n) } },
    replaceChildren(...nodes) { for (const c of this.children) c.parent = null; this.children = []; this.append(...nodes) },
    remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null } },
    scrollHeight: 0, scrollTop: 0, clientHeight: 0});
  const walk = (node, out = []) => { out.push(node); node.children.forEach(c => walk(c, out)); return out };
  const dom = new Map(), posted = [];
  let listener;
  vm.runInNewContext(fs.readFileSync(root + '/media/chat.js', 'utf8'), {
    acquireVsCodeApi: () => ({postMessage: m => posted.push(m)}),
    document: {getElementById: id => dom.get(id) || dom.set(id, el(id)).get(id), createElement: el},
    window: {addEventListener: (type, fn) => { listener = fn }}});
  const paint = (turns, busy) => listener({data: {type: 'estado', turns, busy}});
  const log = dom.get('log');
  const texts = () => walk(log).filter(n => n.children.length === 0 && n.textContent && !n.hidden).map(n => n.textContent);
  paint([], false);
  assert.match(texts()[0], /Pide código aquí/);
  const user = {role: 'user', blocks: [{type: 'text', text: 'hazlo'}]};
  const answer = (text, extra = {}) => ({role: 'assistant', blocks: splitBlocks(text), reasoning: '', meta: '', error: '', ...extra});
  paint([user, answer('')], true);
  assert.deepEqual(texts(), ['Tú', 'hazlo', 'Qwen', 'Leyendo la petición…']);
  paint([user, answer('Mira:\n```py\nx = 1\n', {reasoning: 'pienso'})], true);
  const button = walk(log).find(n => n.textContent === 'Insertar'), card = log.children[0];
  const summary = walk(log).find(n => n.textContent === 'Razonamiento');
  assert.deepEqual(texts(), ['Tú', 'hazlo', 'Qwen', 'Razonamiento', 'pienso', 'Mira:', 'py', 'Insertar', 'Reemplazar selección', 'Archivo nuevo', 'Copiar', 'x = 1\n']);
  // Mientras llega la respuesta, lo ya pintado no se sustituye: un botón que se recrea 10 veces por segundo no se puede pulsar.
  paint([user, answer('Mira:\n```py\nx = 1\ny = 2\n```\nListo.', {reasoning: 'pienso más'})], true);
  assert.equal(walk(log).find(n => n.textContent === 'Insertar'), button);
  assert.equal(walk(log).find(n => n.textContent === 'Razonamiento'), summary);
  assert.equal(log.children[0], card);
  assert.deepEqual(texts(), ['Tú', 'hazlo', 'Qwen', 'Razonamiento', 'pienso más', 'Mira:', 'py', 'Insertar', 'Reemplazar selección', 'Archivo nuevo', 'Copiar', 'x = 1\ny = 2\n', 'Listo.']);
  button.onclick();
  assert.deepEqual({...posted.at(-1)}, {type: 'codigo', action: 'insertar', turn: 1, block: 1}); // la copia evita comparar prototipos de otro contexto
  paint([user, answer('Mira:\n```py\nx = 1\ny = 2\n```\nListo.', {reasoning: 'pienso más', meta: '5 tok/s'})], false);
  assert.equal(texts().at(-1), '5 tok/s');
  assert.equal(walk(log).find(n => n.textContent === 'Insertar'), button);
  // Un error sustituye al aviso de espera, y un chat nuevo lo borra todo.
  paint([user, answer('', {error: 'No hay conexión'})], false);
  assert.deepEqual(texts(), ['Tú', 'hazlo', 'Qwen', 'No hay conexión']);
  paint([], false);
  assert.equal(texts().length, 1);
  assert.equal(dom.get('send').textContent, 'Enviar');

  await new Promise(r => server.close(r));
  console.log('Plugin de RSCode verificado');
})().catch(e => { console.error(e); process.exit(1) });
