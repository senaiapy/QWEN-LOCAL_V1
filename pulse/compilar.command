#!/bin/zsh
set -eu
cd -- "${0:A:h}"
mkdir -p ../build
stage=$(mktemp -d ../build/.compilar.XXXXXX)
trap 'rm -rf -- "$stage"' EXIT
app="$stage/AI Pulse.app"
osacompile -s -l JavaScript -o "$app" main.js
cp sample.rb sensors.rb panel.html "$app/Contents/Resources/"
/usr/sbin/system_profiler SPDisplaysDataType -json > "$app/Contents/Resources/gpu.json"
/usr/bin/codesign --force --sign - "$app"
if [[ -d '../build/AI Pulse.app' ]]; then
  echo 'AI Pulse ya está compilado en build. Para recompilar, mueve la copia anterior fuera de build.'
else
  mv "$app" ../build/
fi
