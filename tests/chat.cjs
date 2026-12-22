const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const script = fs.readFileSync('chat/chat.html', 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const node = () => ({style:{}, append(){}, remove(){}, replaceChildren(){}, focus(){}, scrollHeight:0, scrollTop:0, clientHeight:0});
function load(fetch) {
  const nodes = new Map();
  const sandbox = {fetch, document: {
    getElementById: id => nodes.get(id) || nodes.set(id, node()).get(id),
    querySelector: () => node(), createElement: () => node(),
  }};
  vm.runInNewContext(script, sandbox);
  return {sandbox, nodes};
}
const collector = () => ({parts: [], append(t) { this.parts.push(t) }});
(async () => {
  const {sandbox, nodes} = load(async () => { throw new Error('sin red') });
  const view = {details: {hidden: true}, thought: collector(), text: collector(), meta: {}};
  assert.equal(sandbox.update(view, {choices: [{delta: {reasoning_content: 'pienso'}}]}), false);
  assert.deepEqual(view.thought.parts, ['pienso']);
  assert.equal(view.details.hidden, false);
  assert.equal(sandbox.update(view, {choices: [{delta: {content: 'hola'}}]}), false);
  assert.deepEqual(view.text.parts, ['hola']);
  assert.equal(sandbox.update(view, {choices: [], usage: {}}), false);
  assert.equal(sandbox.update(view, {choices: [{delta: {}, finish_reason: 'stop'}],
    timings: {cache_n: 5, prompt_n: 20, predicted_n: 40, predicted_per_second: 21.26}}), true);
  assert.equal(view.meta.textContent, '25 tokens de entrada · 40 de salida · 21,3 tok/s');
  const cut = {details: {hidden: true}, thought: collector(), text: collector(), meta: {}};
  assert.equal(sandbox.update(cut, {choices: [{delta: {}, finish_reason: 'length'}], timings: {cache_n: 0, prompt_n: 10, predicted_n: 8192, predicted_per_second: 40}}), true);
  assert.equal(cut.meta.textContent, '10 tokens de entrada · 8192 de salida · 40 tok/s · respuesta cortada por el límite de tokens');
  assert.throws(() => sandbox.update(view, {error: {message: 'contexto excedido'}}), /contexto excedido/);
  assert.throws(() => sandbox.update(view, {error: 'fallo'}), /fallo/);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(nodes.get('engine').textContent, undefined); // sin /props se queda el texto fijo del HTML
  const online = load(async () => ({ok: true, json: async () => ({default_generation_settings: {n_ctx: 32768}})}));
  await new Promise(r => setTimeout(r, 20));
  assert.equal(online.nodes.get('engine').textContent, 'llama.cpp · Contexto: 32.768 tokens');

  // --- submit(): la página entera contra respuestas simuladas del relé
  const sse = (...frames) => ({ok: true, status: 200, body: new ReadableStream({start(c) { for (const f of frames) c.enqueue(new TextEncoder().encode(f)); c.close() }})});
  const data = frame => 'data: ' + JSON.stringify(frame) + '\n\n';
  const done = data({choices: [{delta: {}, finish_reason: 'stop'}], timings: {cache_n: 0, prompt_n: 3, predicted_n: 2, predicted_per_second: 40}}) + 'data: [DONE]\n\n';
  function page(reply) {
    const nodes = new Map(), requests = [];
    const rich = () => ({style: {}, textContent: '', value: '', append(x) { if (typeof x === 'string') this.textContent += x }, remove() {}, replaceChildren() {}, focus() {}, scrollHeight: 0, scrollTop: 0, clientHeight: 0});
    const sandbox = {TextDecoderStream, AbortController, document: {getElementById: id => nodes.get(id) || nodes.set(id, rich()).get(id), querySelector: () => rich(), createElement: rich},
      fetch: async (url, options) => { if (url === '/props') return {ok: false}; requests.push(JSON.parse(options.body)); return reply(requests.length) }};
    vm.runInNewContext(script, sandbox);
    const send = async text => { nodes.get('prompt').value = text; await sandbox.submit({preventDefault() {}}); return {error: nodes.get('error').textContent, state: nodes.get('state').textContent} };
    return {send, requests, nodes};
  }
  // Con el lanzador cerrado, el navegador rechaza la petición con un texto en inglés: la página lo explica en español.
  let chat = page(async () => { throw new TypeError('Failed to fetch') });
  assert.deepEqual(await chat.send('hola'), {error: 'No hay conexión con el chat local. Abre «Chat Qwen con llama.cpp.command» y vuelve a enviar.', state: 'Error al generar'});
  assert.equal(chat.nodes.get('prompt').value, 'hola'); // la pregunta vuelve al cuadro para reenviarla
  // El razonamiento se reenvía en el historial, y un separador de línea Unicode dentro de un fragmento no lo descarta.
  chat = page(() => sse(data({choices: [{delta: {reasoning_content: 'pienso'}}]}), 'data: {"choices":[{"delta":{"content":"uno dos"}}]}\n\n', done));
  assert.deepEqual(await chat.send('primera'), {error: '', state: 'Listo'});
  await chat.send('segunda');
  assert.deepEqual(chat.requests[1].messages, [{role: 'user', content: 'primera'}, {role: 'assistant', content: 'uno dos', reasoning_content: 'pienso'}, {role: 'user', content: 'segunda'}]);
  // Errores del servidor, en español.
  const fail = (status, body) => page(() => ({ok: false, status, text: async () => JSON.stringify(body)})).send('hola');
  assert.match((await fail(502, {})).error, /llama\.cpp no está disponible/);
  assert.match((await fail(503, {})).error, /todavía se está cargando/);
  assert.equal((await fail(400, {error: {code: 400, type: 'exceed_context_size_error', message: 'request (90024 tokens) exceeds the available context size (65536 tokens), try increasing it', n_prompt_tokens: 90024, n_ctx: 65536}})).error,
    'La conversación (90.024 tokens) ya no cabe en el contexto del modelo (65.536). Pulsa «Nuevo chat» para empezar otra.');
  // Una respuesta cortada a media línea o sin final se cuenta como interrumpida, no como un error de JSON en inglés.
  assert.equal((await page(() => sse(data({choices: [{delta: {content: 'ho'}}]}), 'data: {"choi')).send('hola')).error, 'La respuesta se interrumpió.');
  assert.equal((await page(() => sse(data({choices: [{delta: {content: 'ho'}}]}))).send('hola')).error, 'La respuesta se interrumpió.');
  assert.equal((await page(() => sse('error: ' + JSON.stringify({error: {message: 'fallo interno'}}) + '\n\n')).send('hola')).error, 'fallo interno');

  console.log('Chat verificado');
})().catch(e => { console.error(e); process.exit(1) });
