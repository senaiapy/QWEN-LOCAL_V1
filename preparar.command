#!/bin/zsh
# Uso: zsh preparar.command [UD-IQ4_XS|UD-Q4_K_XL]
set -eu
cd -- "${0:A:h}"
path+=(/opt/homebrew/bin)
build=${1:-UD-IQ4_XS}
# Tamaño y SHA-256 del primer archivo de cada variante, en la revisión probada de unsloth/Qwen4-35B-A3B-GGUF.
case $build in
  UD-IQ4_XS) bytes=20516282464 sha=9ac1d6d207656af457571f7acd06896f0af1a71c40cd14ea1c99d2c1d2bd1832 ;;
  UD-Q4_K_XL) bytes=24719106144 sha=df7f699db92f4950ec820c89925eb40d912ea6a4c3f0388610b37ffe8a9421e6 ;;
  *) echo 'Variantes disponibles: UD-IQ4_XS y UD-Q4_K_XL.'; exit 1 ;;
esac
[[ "$(uname -m)" = arm64 ]] || { echo 'Se necesita Apple Silicon.'; exit 1; }
python3 -c 'import sys; assert sys.version_info >= (3, 8)' || { echo 'Instala Python 3 y vuelve a abrir Terminal.'; exit 1; }
if ! command -v llama-server >/dev/null; then
  command -v brew >/dev/null || { echo 'Instala Homebrew desde https://brew.sh y vuelve a ejecutar este comando.'; exit 1; }
  brew install llama.cpp
fi
autoload -Uz is-at-least
version=$(llama-server --version 2>&1 | sed -n 's/^version: \([0-9.]*\).*/\1/p')
is-at-least 1.2.0 "${version:-0}" || { echo 'Actualiza llama.cpp: brew upgrade llama.cpp'; exit 1; }
zsh pulse/compilar.command
mkdir -p models
base=https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/$build
# Cada archivo se descarga como .part, se comprueba y solo entonces recibe su nombre definitivo.
obtener() {
  local name=$1 bytes=$2 sha=$3 part="models/$1.part"
  [[ -f "models/$name" ]] && return
  if [[ "$(/usr/bin/stat -f %z "$part" 2>/dev/null || echo 0)" != "$bytes" ]]; then
    curl -fL -C - --retry 8 --retry-delay 5 -o "$part" "$base/$name"
  fi
  echo "$sha  $part" | shasum -a 256 -c - || { rm -f -- "$part"; echo 'La descarga no coincide con la revisión probada. Vuelve a ejecutar este comando.'; exit 1; }
  mv -- "$part" "models/$name"
}
obtener "Qwen4-35B-A3B-$build-00001-of-00002.gguf" $bytes $sha
# El segundo archivo (la tabla de n-gramas) es idéntico en todas las variantes: si ya hay uno, se clona sin ocupar disco.
# El clon también entra como .part, para que pase la misma comprobación que una descarga antes de darlo por bueno.
tabla="Qwen4-35B-A3B-$build-00002-of-00002.gguf"
otra=(models/*-00002-of-00002.gguf(N))
if [[ ! -f "models/$tabla" && ! -f "models/$tabla.part" && -n "${otra[1]:-}" ]]; then
  /bin/cp -c "${otra[1]}" "models/$tabla.part"
fi
obtener "$tabla" 11520258240 419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4
echo 'Modelo listo.'
