#!/bin/zsh
set -eu
cd -- "${0:A:h}"
path+=(/opt/homebrew/bin)
# Ajustes del motor. MANUAL.md explica cuándo cambiarlos.
build=UD-IQ4_XS   # variante del modelo: UD-IQ4_XS (memoria holgada) o UD-Q4_K_XL (más precisión, memoria al límite)
ctx=65536         # tokens de contexto, compartidos entre conversación y respuesta
draft=1           # tokens que adelanta el borrador MTP del propio modelo; 0 lo desactiva
max=8192          # tope de tokens por respuesta, para que un bucle no caliente el Mac durante minutos
model="$PWD/../models/Qwen4-35B-A3B-$build-00001-of-00002.gguf"
name=qwen4-35b-a3b
py=python3
server_pid=''
relay_pid=''
# El motor y el relé arrancan en su propia sesión. Así Control-C en la consola solo detiene la respuesta de
# llama-cli; si compartieran grupo con este guion, la misma pulsación cerraría también el motor.
apart='import os, sys
try: os.setsid()
except OSError: pass
os.execvp(sys.argv[1], sys.argv[1:])'
cleanup() {
  [[ -z "$relay_pid" ]] || kill "$relay_pid" 2>/dev/null || true
  [[ -z "$server_pid" ]] || kill "$server_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
ready() { /usr/bin/curl --noproxy '*' -fsS --max-time 2 "$1" 2>/dev/null; }
# Mientras el modelo se carga, llama-server responde 503 y esta comprobación falla.
ours() { ready http://127.0.0.1:8080/v1/models | jq -e --arg n "$name" '.data|any(.id==$n)' >/dev/null; }
if ! ours; then
  command -v llama-server >/dev/null || { print -u2 'Falta llama.cpp. Ejecuta primero: zsh preparar.command'; exit 1; }
  [[ -f "$model" && -f "${model/00001-of/00002-of}" ]] || { print -u2 "Falta el modelo. Ejecuta primero: zsh preparar.command $build"; exit 1; }
  log="${TMPDIR:-/tmp}/ai-pulse-llama-server.log"
  spec=(--spec-type draft-mtp --spec-draft-n-max $draft)
  (( draft )) || spec=()
  # La tabla de n-gramas (el segundo archivo, 11,5 GB) se lee del SSD fila a fila y no ocupa memoria.
  # --cache-ram limita a 1 GiB la caché de conversaciones anteriores. Con su valor por defecto (8 GiB) el motor
  # llegó a ocupar 8,9 GB propios tras una sesión de pruebas y el Mac empezó a usar memoria de intercambio.
  # Con el límite se quedó en 3,3 GB después de 40 conversaciones distintas.
  "$py" -c "$apart" llama-server --model "$model" --alias $name --host 127.0.0.1 --port 8080 --parallel 1 --ctx-size $ctx --predict $max \
    --load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU --cache-ram 1024 $spec \
    --temp 1.0 --top-p 0.95 --top-k 20 --min-p 0.0 \
    --metrics --no-ui --cors-origins localhost >"$log" 2>&1 &
  server_pid=$!
  print 'Cargando el modelo… La primera vez puede tardar varios minutos.'
  for i in {1..600}; do
    ours && break
    kill -0 $server_pid 2>/dev/null || { tail -12 "$log"; exit 1; }
    sleep .5
  done
  ours || { tail -12 "$log"; print -u2 'El motor no terminó de cargar el modelo.'; exit 1; }
fi
if ! ready http://127.0.0.1:11435/pulse/status | jq -e '.service=="AI Pulse"' >/dev/null; then
  "$py" -c "$apart" "$py" "$PWD/pulse_llama.py" &
  relay_pid=$!
  for i in {1..24}; do ready http://127.0.0.1:11435/pulse/status >/dev/null && break; sleep .25; done
fi
ready http://127.0.0.1:11435/pulse/status | jq -e '.service=="AI Pulse"' >/dev/null || { print -u2 'El monitor local del chat no está disponible.'; exit 1; }
if [[ "${1:-}" == "--pulse-chat" ]]; then
  url="http://127.0.0.1:11435/chat"
  ready "$url" | /usr/bin/grep -q '<title>Qwen · Chat local</title>' || { print -u2 'Cierra el lanzador anterior y vuelve a abrir este acceso.'; exit 1; }
  print "Chat local: $url"
  /usr/bin/open "$url" || print 'Abre la dirección anterior en tu navegador.'
  if [[ -n "$relay_pid" || -n "$server_pid" ]]; then
    print 'Mantén esta ventana abierta mientras usas el chat. Pulsa Control-C para terminar.'
    wait
  fi
else
  llama-cli --server-base http://127.0.0.1:11435 "$@"
fi
