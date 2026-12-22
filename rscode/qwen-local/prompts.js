'use strict';
// Textos que se envían al modelo y utilidades sobre sus respuestas. Sin dependencias del editor.
const path = require('node:path');

const LIMIT = 40000; // caracteres de código que se envían como contexto, para no llenar la ventana del modelo
const SYSTEM = 'Eres un asistente de programación que trabaja dentro del editor RSCode, en el Mac del usuario. ' +
  'Responde en español y ve al grano. Cuando escribas código, entrégalo completo en un único bloque de código con su lenguaje.';

const shellQuote = text => /^[\w.\/-]+$/.test(text) ? text : "'" + text.replace(/'/g, "'\\''") + "'";

function testPlan(filePath, languageId) {
  const dir = path.dirname(filePath), ext = path.extname(filePath), base = path.basename(filePath, ext);
  const plan = (name, framework, command) => ({file: name && path.join(dir, name), framework, command, cwd: dir});
  switch (languageId) {
    case 'python': return plan(`test_${base}.py`, 'unittest', `python3 -m unittest ${shellQuote(`test_${base}.py`)}`);
    case 'javascript':
    case 'typescript': return plan(`${base}.test${ext}`, 'node:test y node:assert', `node --test ${shellQuote(`${base}.test${ext}`)}`);
    case 'go': return plan(`${base}_test.go`, 'el paquete testing', 'go test ./...');
    case 'rust': return plan(null, 'un módulo #[cfg(test)] para pegar al final del mismo archivo', 'cargo test');
    default: return plan(`${base}.test${ext}`, 'el marco de pruebas estándar del lenguaje', null);
  }
}

function fenced(ctx) {
  let code = ctx.selection || ctx.fileText || '';
  if (code.length > LIMIT) code = code.slice(0, LIMIT) + '\n… (recortado)\n';
  const label = ctx.selection ? 'Selección de' : 'Archivo';
  return `${label} ${ctx.fileName || 'sin título'}:\n\`\`\`${ctx.languageId || ''}\n${code}${code.endsWith('\n') ? '' : '\n'}\`\`\``;
}

function buildMessages(action, ctx) {
  const user = {
    chat: () => ctx.instruction + (ctx.includeFile ? '\n\n' + fenced(ctx) : ''),
    crear: () => `Escribe código para lo siguiente: ${ctx.instruction}` + (ctx.languageId ? `\nLenguaje del archivo activo: ${ctx.languageId}.` : '') +
      (ctx.selection ? '\n\n' + fenced(ctx) : ''),
    explicar: () => 'Explica qué hace este código, paso a paso y sin rodeos.\n\n' + fenced(ctx),
    corregir: () => 'Corrige los errores de este código. Devuelve el código corregido completo en un bloque y después una lista breve de lo que cambiaste.\n\n' + fenced(ctx),
    documentar: () => 'Documenta este código con comentarios de documentación en el estilo habitual del lenguaje. Devuelve el código completo en un bloque, sin cambiar su comportamiento.\n\n' + fenced(ctx),
    pruebas: () => {
      const plan = testPlan(ctx.filePath, ctx.languageId);
      return `Escribe pruebas unitarias para este código usando ${plan.framework}.` +
        (plan.file ? ` Se guardarán como ${path.basename(plan.file)} en la misma carpeta que ${ctx.fileName}, así que importa el código desde ese archivo.` : '') +
        ' Calcula paso a paso cada valor esperado antes de escribirlo y no incluyas ninguna prueba cuyo resultado no hayas comprobado.' +
        ' Devuelve solo las pruebas, completas, en un único bloque de código.\n\n' + fenced(ctx);
    },
  }[action];
  if (!user) throw new Error('Acción desconocida: ' + action);
  return [{role: 'system', content: SYSTEM}, {role: 'user', content: user()}];
}

const OPEN = /^ {0,3}(`{3,})([^`]*)$/;

// Parte una respuesta en texto y bloques de código. Un bloque sin cerrar (respuesta a medias) también cuenta.
// Las vallas se reconocen por líneas: un ``` en mitad de una línea, o precedido de «///», es parte del código.
function splitBlocks(markdown) {
  const blocks = [];
  let position = 0, textStart = 0, open = null;
  const pushText = end => { if (end > textStart) blocks.push({type: 'text', text: markdown.slice(textStart, end)}); };
  for (;;) {
    let end = markdown.indexOf('\n', position);
    const last = end === -1;
    if (last) end = markdown.length;
    const line = markdown.slice(position, end);
    if (!open) {
      const match = !last && line.match(OPEN);
      if (match) { pushText(position); open = {ticks: match[1].length, lang: match[2].trim(), body: end + 1}; }
    } else if (new RegExp('^ {0,3}`{' + open.ticks + ',}\\s*$').test(line)) {
      blocks.push({type: 'code', lang: open.lang, text: markdown.slice(open.body, position)});
      textStart = end; // el salto de línea que sigue al cierre queda en el texto siguiente
      open = null;
    }
    if (last) break;
    position = end + 1;
  }
  if (open) blocks.push({type: 'code', lang: open.lang, text: markdown.slice(open.body)});
  else pushText(markdown.length);
  return blocks;
}

function extractCode(markdown) {
  const block = splitBlocks(markdown).find(b => b.type === 'code');
  return block ? block.text : null;
}

module.exports = {buildMessages, extractCode, splitBlocks, testPlan, shellQuote};
