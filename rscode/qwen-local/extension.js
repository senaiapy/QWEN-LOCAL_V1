'use strict';
// Une el editor con el modelo local: panel de chat, acciones sobre el código y pruebas.
const vscode = require('vscode');
const path = require('node:path');
const {streamChat} = require('./client');
const {buildMessages, extractCode, splitBlocks, testPlan, shellQuote} = require('./prompts');

const setting = (key, fallback) => vscode.workspace.getConfiguration('qwenLocal').get(key, fallback);
const number = value => value.toLocaleString('es-ES', {maximumFractionDigits: 1});

function editorContext() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return null;
  const doc = editor.document;
  return {editor, languageId: doc.languageId, fileName: path.basename(doc.fileName), filePath: doc.isUntitled ? null : doc.fileName,
          selection: doc.getText(editor.selection), fileText: doc.getText()};
}

class Chat {
  constructor(context) {
    this.context = context;
    this.view = null;
    this.history = [];   // mensajes que se reenvían al modelo
    this.turns = [];     // lo que se pinta en el panel
    this.controller = null;
  }

  resolveWebviewView(view) {
    this.view = view;
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    view.webview.options = {enableScripts: true, localResourceRoots: [media]};
    const nonce = Array.from({length: 24}, () => Math.floor(Math.random() * 36).toString(36)).join('');
    const uri = name => view.webview.asWebviewUri(vscode.Uri.joinPath(media, name));
    view.webview.html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${uri('chat.css')}"></head><body>
<div id="log" aria-label="Conversación"></div>
<form id="form"><textarea id="prompt" rows="3" aria-label="Mensaje" placeholder="Pregunta o pide código…"></textarea>
<div class="row"><label><input type="checkbox" id="file"> Incluir el archivo activo</label><span class="grow"></span><button type="button" id="new">Nuevo</button><button id="send">Enviar</button></div></form>
<script nonce="${nonce}" src="${uri('chat.js')}"></script></body></html>`;
    view.webview.onDidReceiveMessage(message => this.receive(message));
    view.onDidDispose(() => { this.view = null; });
  }

  refresh() {
    this.view?.webview.postMessage({type: 'estado', turns: this.turns, busy: Boolean(this.controller)});
  }

  clear() {
    this.controller?.abort();
    this.history = [];
    this.turns = [];
    this.refresh();
  }

  async receive(message) {
    if (message.type === 'listo') return this.refresh();
    if (message.type === 'detener') return this.controller?.abort();
    if (message.type === 'nuevo') return this.clear();
    if (message.type === 'enviar') {
      const ctx = message.includeFile ? editorContext() : null;
      return this.ask('chat', {...ctx, selection: '', instruction: message.text, includeFile: Boolean(ctx)}, message.text);
    }
    if (message.type === 'codigo') {
      const code = this.turns[message.turn]?.blocks[message.block];
      if (code) return this.useCode(message.action, code);
    }
  }

  async useCode(action, block) {
    if (action === 'copiar') return vscode.env.clipboard.writeText(block.text);
    if (action === 'archivo') {
      const doc = await vscode.workspace.openTextDocument({content: block.text, language: block.lang || undefined});
      return vscode.window.showTextDocument(doc);
    }
    const editor = vscode.window.activeTextEditor;
    if (!editor) return vscode.window.showInformationMessage('Abre un archivo para poner ahí el código.');
    await editor.edit(edit => action === 'reemplazar' ? edit.replace(editor.selection, block.text) : edit.insert(editor.selection.active, block.text));
  }

  // Envía una acción al modelo y va pintando la respuesta. Devuelve el texto final, o null si falló o se detuvo.
  // Las acciones del menú empiezan una conversación nueva con el modelo y el chat continúa la que haya. Si cada
  // acción arrastrara el código de las anteriores, la conversación dejaría de caber en el contexto tras unas pocas.
  async ask(action, ctx, shown) {
    if (this.controller) {
      vscode.window.showInformationMessage('Qwen local todavía está respondiendo. Espera o pulsa Detener.');
      return null;
    }
    const [system, user] = buildMessages(action, ctx);
    let earlier = action === 'chat' ? this.history : [];
    // Del archivo incluido solo viaja la copia más reciente: en los mensajes anteriores queda la pregunta a secas.
    if (ctx.includeFile) earlier = earlier.map(m => m.plain === undefined ? m : {role: m.role, content: m.plain});
    const turn = {role: 'assistant', blocks: [], reasoning: '', meta: '', error: ''};
    this.turns.push({role: 'user', blocks: [{type: 'text', text: shown}]}, turn);
    this.controller = new AbortController();
    let painted = 0;
    try {
      await vscode.commands.executeCommand('qwenLocal.chat.focus');
      this.refresh();
      const out = await streamChat({
        baseUrl: setting('servidor', 'http://127.0.0.1:11435'), model: setting('modelo', 'qwen4-35b-a3b'),
        reasoning: setting('razonamiento', 'bajo'), signal: this.controller.signal,
        messages: [system, ...earlier.map(({plain, ...message}) => message), user],
        onDelta: delta => {
          turn.blocks = splitBlocks(delta.content);
          turn.reasoning = delta.reasoning;
          if (Date.now() - painted > 80) { painted = Date.now(); this.refresh(); }
        },
      });
      turn.blocks = splitBlocks(out.content);
      turn.reasoning = out.reasoning;
      const t = out.timings;
      if (t?.predicted_n > 0) turn.meta = `${number((t.prompt_n ?? 0) + (t.cache_n ?? 0))} tokens de entrada · ${t.predicted_n} de salida · ${number(t.predicted_per_second)} tok/s`;
      if (out.truncated) turn.meta += ' · respuesta cortada por el límite de tokens';
      // El razonamiento vuelve al servidor para que su caché del contexto siga coincidiendo.
      this.history = [...earlier, ctx.includeFile ? {...user, plain: ctx.instruction} : user,
                      {role: 'assistant', content: out.content, ...(out.reasoning && {reasoning_content: out.reasoning})}];
      return out.content;
    } catch (error) {
      turn.error = error.name === 'AbortError' ? 'Generación detenida.' : error.message;
      return null;
    } finally {
      this.controller = null;
      this.refresh();
    }
  }
}

function activate(context) {
  const chat = new Chat(context);
  const needEditor = () => { vscode.window.showInformationMessage('Abre un archivo y selecciona el código que quieres usar.'); };
  const onCode = (action, label) => async () => {
    const ctx = editorContext();
    if (!ctx || !(ctx.selection || ctx.fileText).trim()) return needEditor();
    await chat.ask(action, ctx, `${label} · ${ctx.fileName}${ctx.selection ? ' (selección)' : ''}`);
  };
  const create = async () => {
    const instruction = await vscode.window.showInputBox({title: 'Qwen local', prompt: '¿Qué código quieres crear?', placeHolder: 'Una función que lea un CSV y sume una columna'});
    if (!instruction) return;
    const ctx = editorContext();
    await chat.ask('crear', {...ctx, instruction}, `Crear código · ${instruction}`);
  };
  const tests = run => async () => {
    const ctx = editorContext();
    if (!ctx || !(ctx.selection || ctx.fileText).trim()) return needEditor();
    if (!ctx.filePath) return vscode.window.showInformationMessage('Guarda el archivo antes de generar sus pruebas.');
    const plan = testPlan(ctx.filePath, ctx.languageId);
    const answer = await chat.ask('pruebas', ctx, `Generar pruebas · ${ctx.fileName}${ctx.selection ? ' (selección)' : ''}`);
    const code = answer && extractCode(answer);
    if (!code) return;
    if (!plan.file) return vscode.window.showInformationMessage('En este lenguaje las pruebas van en el mismo archivo: usa «Insertar» en el bloque de código y ejecuta ' + plan.command + '.');
    const target = vscode.Uri.file(plan.file);
    const exists = await vscode.workspace.fs.stat(target).then(() => true, () => false);
    if (exists && await vscode.window.showWarningMessage(`${path.basename(plan.file)} ya existe.`, {modal: true}, 'Sobrescribir') !== 'Sobrescribir') return;
    await vscode.workspace.fs.writeFile(target, Buffer.from(code, 'utf8'));
    await vscode.window.showTextDocument(target, {preview: false});
    if (!run) return;
    if (!plan.command) return vscode.window.showInformationMessage('No conozco el comando de pruebas de este lenguaje. El archivo está creado: ejecútalo con tu herramienta habitual.');
    const terminal = vscode.window.terminals.find(t => t.name === 'Qwen local') || vscode.window.createTerminal({name: 'Qwen local'});
    terminal.show();
    terminal.sendText(`cd ${shellQuote(plan.cwd)} && ${plan.command}`);
  };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('qwenLocal.chat', chat, {webviewOptions: {retainContextWhenHidden: true}}),
    vscode.commands.registerCommand('qwenLocal.abrir', () => vscode.commands.executeCommand('qwenLocal.chat.focus')),
    vscode.commands.registerCommand('qwenLocal.nuevo', () => chat.clear()),
    vscode.commands.registerCommand('qwenLocal.crear', create),
    vscode.commands.registerCommand('qwenLocal.explicar', onCode('explicar', 'Explicar')),
    vscode.commands.registerCommand('qwenLocal.corregir', onCode('corregir', 'Corregir')),
    vscode.commands.registerCommand('qwenLocal.documentar', onCode('documentar', 'Documentar')),
    vscode.commands.registerCommand('qwenLocal.pruebas', tests(false)),
    vscode.commands.registerCommand('qwenLocal.pruebasEjecutar', tests(true)),
  );
}

module.exports = {activate, deactivate() {}};
