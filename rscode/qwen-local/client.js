'use strict';
// Cliente del servidor local (llama-server detrás del relé de AI Pulse). Sin dependencias del editor.

const REASONING = {
  desactivado: {chat_template_kwargs: {enable_thinking: false}},
  bajo: {reasoning_effort: 'low'},
  alto: {},
};

// Texto en español para un error de llama-server, que llega como {message, type, …} o como cadena.
function reason(error) {
  if (error?.type === 'exceed_context_size_error') {
    return `La conversación (${error.n_prompt_tokens.toLocaleString('es-ES')} tokens) ya no cabe en el contexto del modelo (${error.n_ctx.toLocaleString('es-ES')}). Pulsa «Nuevo» para empezar otra.`;
  }
  return typeof error === 'string' ? error : error?.message || '';
}

async function streamChat({baseUrl, model, messages, reasoning = 'alto', signal, onDelta}) {
  const body = {model, messages, stream: true, ...REASONING[reasoning]};
  let response;
  try {
    response = await fetch(baseUrl.replace(/\/+$/, '') + '/v1/chat/completions',
      {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal});
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('No hay conexión con el modelo local. Abre «Chat Qwen con llama.cpp.command» y vuelve a intentarlo.');
  }
  if (response.status === 502) throw new Error('llama.cpp no está disponible. Comprueba que el lanzador sigue abierto.');
  if (response.status === 503) throw new Error('El modelo todavía se está cargando. Espera unos segundos y vuelve a intentarlo.');
  if (!response.ok) {
    let why;
    try { why = reason(JSON.parse(await response.text()).error); } catch {}
    throw new Error(why || 'El servidor devolvió HTTP ' + response.status);
  }
  const out = {content: '', reasoning: '', timings: null, truncated: false};
  const decoder = new TextDecoder();
  let pending = '', finished = false;
  const line = text => {
    // La «s» hace que el punto acepte también los separadores de línea Unicode que el modelo puede escribir.
    const event = text.match(/^(data|error):\s*(.*)$/s);
    if (!event || event[2].trim() === '[DONE]') return;
    let frame;
    try { frame = JSON.parse(event[2]); } catch { throw new Error('La respuesta se interrumpió.'); }
    const error = event[1] === 'error' ? frame.error || frame : frame.error;
    if (error) throw new Error(reason(error) || 'El servidor devolvió un error.');
    const choice = frame.choices?.[0], delta = choice?.delta || {};
    out.reasoning += delta.reasoning_content || '';
    out.content += delta.content || '';
    out.timings = frame.timings || out.timings;
    finished = finished || choice?.finish_reason != null;
    out.truncated = out.truncated || choice?.finish_reason === 'length';
    if (onDelta && (delta.content || delta.reasoning_content)) onDelta({content: out.content, reasoning: out.reasoning});
  };
  for await (const part of response.body) {
    const lines = (pending + decoder.decode(part, {stream: true})).split('\n');
    pending = lines.pop();
    lines.forEach(line);
  }
  if (pending) line(pending);
  if (!finished) throw new Error('La respuesta se interrumpió.');
  return out;
}

module.exports = {streamChat};
