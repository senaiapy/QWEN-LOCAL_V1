// Panel del chat. Solo pinta el estado que envía la extensión y le devuelve lo que hace el usuario.
const vscode = acquireVsCodeApi();
const log = document.getElementById('log'), input = document.getElementById('prompt'), send = document.getElementById('send');
const ACTIONS = [['insertar', 'Insertar'], ['reemplazar', 'Reemplazar selección'], ['archivo', 'Archivo nuevo'], ['copiar', 'Copiar']];
let busy = false;
let cards = []; // lo que hay pintado, turno a turno

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function card(role) {
  const node = el('article', role), reasoning = el('div'), details = el('details'), thought = el('pre', 'thought');
  const blocks = el('div'), wait = el('p', 'wait'), error = el('p', 'error'), meta = el('small', 'meta');
  details.append(el('summary', '', 'Razonamiento'), thought);
  node.append(el('b', '', role === 'user' ? 'Tú' : 'Qwen'), reasoning, blocks, wait, error, meta);
  return {role, node, reasoning, details, thought, blocks, wait, error, meta, parts: [], thinking: false};
}

function part(type, turn, block) {
  if (type === 'text') {
    const node = el('p');
    return {type, node, text: node};
  }
  const node = el('div', 'code'), bar = el('div', 'bar'), lang = el('span', 'lang'), text = el('pre');
  bar.append(lang);
  for (const [action, label] of ACTIONS) {
    const button = el('button', '', label);
    button.type = 'button';
    button.onclick = () => vscode.postMessage({type: 'codigo', action, turn, block});
    bar.append(button);
  }
  node.append(bar, text);
  return {type, node, lang, text};
}

const set = (node, text) => { if (node.textContent !== text) node.textContent = text; node.hidden = !text; };

// Pone un turno al día sin sustituir lo que ya está pintado. La respuesta llega unas diez veces por segundo:
// si cada vez se recrearan los botones, no daría tiempo a pulsarlos, y el razonamiento desplegado se cerraría.
function update(view, turn, index, waiting) {
  if (Boolean(turn.reasoning) !== view.thinking) {
    view.thinking = Boolean(turn.reasoning);
    view.reasoning.replaceChildren(...(view.thinking ? [view.details] : []));
  }
  if (view.thought.textContent !== turn.reasoning) view.thought.textContent = turn.reasoning || '';
  turn.blocks.forEach((block, j) => {
    if (view.parts[j] && view.parts[j].type !== block.type) view.parts.splice(j).forEach(old => old.node.remove());
    if (!view.parts[j]) {
      view.parts[j] = part(block.type, index, j);
      view.blocks.append(view.parts[j].node);
    }
    if (block.type === 'text') return set(view.parts[j].text, block.text.trim());
    if (view.parts[j].text.textContent !== block.text) view.parts[j].text.textContent = block.text;
    set(view.parts[j].lang, block.lang || 'código');
  });
  view.parts.splice(turn.blocks.length).forEach(old => old.node.remove());
  set(view.wait, waiting ? (turn.reasoning ? 'Pensando…' : 'Leyendo la petición…') : '');
  set(view.error, turn.error || '');
  set(view.meta, turn.meta || '');
}

function render(state) {
  busy = state.busy;
  send.textContent = busy ? 'Detener' : 'Enviar';
  const sticky = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  if (!state.turns.length) {
    cards = [];
    log.replaceChildren(el('p', 'empty', 'Pide código aquí, o selecciona código en el editor y usa el menú «Qwen local» del botón derecho.'));
    return;
  }
  if (!cards.length) log.replaceChildren();
  state.turns.forEach((turn, i) => {
    if (cards[i] && cards[i].role !== turn.role) cards.splice(i).forEach(old => old.node.remove());
    if (!cards[i]) {
      cards[i] = card(turn.role);
      log.append(cards[i].node);
    }
    update(cards[i], turn, i, busy && turn.role === 'assistant' && i === state.turns.length - 1 && !turn.blocks.length);
  });
  cards.splice(state.turns.length).forEach(old => old.node.remove());
  if (sticky) log.scrollTop = log.scrollHeight;
}

function submit() {
  if (busy) return vscode.postMessage({type: 'detener'});
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  vscode.postMessage({type: 'enviar', text, includeFile: document.getElementById('file').checked});
}

document.getElementById('form').onsubmit = event => { event.preventDefault(); submit(); };
input.onkeydown = event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!busy) submit(); } };
document.getElementById('new').onclick = () => vscode.postMessage({type: 'nuevo'});
window.addEventListener('message', event => { if (event.data.type === 'estado') render(event.data); });
vscode.postMessage({type: 'listo'});
