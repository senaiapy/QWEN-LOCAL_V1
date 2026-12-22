#!/bin/zsh
# Detiene el chat (lanzador, consola, motor y relé) y cierra AI Pulse.
# Solo busca los procesos de este kit, por su línea de órdenes: otro llama-server con otro modelo no se toca.
set -u
vivos() { pgrep -f -- "$1" 2>/dev/null }
# cerrar <patrón>: pide a esos procesos que terminen y espera hasta 10 s. Devuelve 1 si no había ninguno.
cerrar() {
  local pids=($(vivos "$1"))
  (( $#pids )) || return 1
  kill $pids 2>/dev/null
  for i in {1..40}; do
    [[ -z "$(vivos "$1")" ]] && return 0
    sleep .25
  done
  # Lo que no atiende en 10 s se cierra a la fuerza: ninguno de estos procesos guarda nada al salir.
  kill -KILL $(vivos "$1") 2>/dev/null
  return 0
}
chat=0
# Primero la consola y el lanzador, que al salir cierra lo que él mismo inició; después, lo que haya quedado suelto.
for proceso in 'llama-cli --server-base http://127\.0\.0\.1:11435' 'Probar Qwen con llama\.cpp\.command' \
               'llama-server .*--alias qwen4-35b-a3b' 'chat/pulse_llama\.py'; do
  cerrar "$proceso" && chat=1
done
if (( chat )); then print 'Chat detenido. El modelo ya no ocupa memoria.'; else print 'El chat no estaba en marcha.'; fi
if cerrar 'AI Pulse\.app/Contents/MacOS/'; then print 'AI Pulse cerrado.'; else print 'AI Pulse no estaba abierto.'; fi
