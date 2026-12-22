#!/bin/zsh
# Empaqueta el plugin «Qwen local» como VSIX en bin/ y lo instala en RSCode.
set -eu
cd -- "${0:A:h}"
rscode='/Applications/RSCode.app/Contents/Resources/app/bin/code'
[[ -x "$rscode" ]] || { echo 'No encuentro RSCode en /Applications/RSCode.app.'; exit 1; }
campo() { python3 -c 'import json, sys; print(json.load(open("qwen-local/package.json"))[sys.argv[1]])' "$1"; }
name=$(campo name) version=$(campo version) publisher=$(campo publisher)
mkdir -p ../bin
vsix="${PWD:h}/bin/$name-$version.vsix"
stage=$(mktemp -d "${TMPDIR:-/tmp}/qwen-local.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/extension"
/bin/cp -R qwen-local/. "$stage/extension/"
cat > "$stage/extension.vsixmanifest" <<XML
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="es-ES" Id="$name" Version="$version" Publisher="$publisher"/>
    <DisplayName>$(campo displayName)</DisplayName>
    <Description xml:space="preserve">$(campo description)</Description>
    <Categories>Other</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="$(python3 -c 'import json; print(json.load(open("qwen-local/package.json"))["engines"]["vscode"])')"/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui,workspace"/>
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
  </Assets>
</PackageManifest>
XML
cat > "$stage/[Content_Types].xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension=".json" ContentType="application/json"/><Default Extension=".vsixmanifest" ContentType="text/xml"/><Default Extension=".js" ContentType="application/javascript"/><Default Extension=".css" ContentType="text/css"/><Default Extension=".svg" ContentType="image/svg+xml"/></Types>
XML
rm -f -- "$vsix"
(cd "$stage" && /usr/bin/zip -qr -X "$vsix" extension.vsixmanifest '[Content_Types].xml' extension -x '*.DS_Store')
"$rscode" --install-extension "$vsix" --force
echo "Plugin instalado: $publisher.$name $version. Si RSCode estaba abierto, ejecuta «Developer: Reload Window»."
