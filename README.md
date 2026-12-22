# Qwen4 en local con llama.cpp, AI Pulse y RSCode

Un chat en español para hablar con **Qwen4-35B-A3B** en un Mac Apple Silicon, una ventana vertical (**AI Pulse**) para ver qué hace el equipo mientras genera texto, y un plugin (**Qwen local**) para usar el mismo modelo dentro del editor RSCode. Todo se comunica por la interfaz de red local del Mac: nada de lo que escribes sale del equipo. La descarga inicial del motor y del modelo requiere Internet.

Esta página es el inicio rápido. El [manual completo](MANUAL.md) explica cada ajuste, cada dato del panel, el plugin de RSCode y qué hacer cuando algo falla.

## Antes de empezar

La configuración probada es un **Apple M5 (10 núcleos) con 32 GiB** de memoria unificada y macOS 27.2.1. El modelo ocupa **32,0 GB** en disco (dos archivos: 20,5 GB + 11,5 GB). No se ha medido en otros equipos ni con menos memoria.

Necesitas:

- **Homebrew**, para instalar el motor llama.cpp. Si falta, está en [brew.sh](https://brew.sh).
- **Python 3.8 o posterior** accesible como `python3` (se probó con Python 3.15; solo se usa su biblioteca estándar).
- Lo que ya trae macOS: zsh, Ruby con Fiddle, jq, curl, shasum, osacompile, codesign y system_profiler.
- **Node.js** solo si quieres ejecutar las pruebas del proyecto.
- **RSCode** en `/Applications/RSCode.app` solo si quieres el plugin.

## Primera vez

1. Guarda esta carpeta en un sitio donde puedas escribir.
2. Abre Terminal. Escribe `cd ` (con un espacio), arrastra la carpeta a Terminal y pulsa Intro.
3. Ejecuta:

   ```sh
   zsh preparar.command
   ```

   Instala **llama.cpp** con Homebrew si falta (se exige la versión 1.2.0 o posterior), compila **AI Pulse.app** en `build` y descarga el modelo en `models`. Cada archivo se comprueba con su SHA-256 antes de darlo por bueno, y una descarga interrumpida continúa donde se quedó al repetir el comando. Termina con **Modelo listo**.

## Abrir y utilizar

1. Abre el monitor: `open 'build/AI Pulse.app'`.
2. Abre el chat: `zsh 'chat/Chat Qwen con llama.cpp.command'`. Carga el modelo (unos segundos) y abre [el chat local](http://127.0.0.1:11435/chat) en el navegador. Mantén abierta la Terminal que inició los servicios.
3. Escribe, por ejemplo, **Explica en dos frases qué es la memoria unificada**. Intro envía el mensaje, Mayús + Intro añade una línea y **Detener** interrumpe la respuesta. El modelo piensa antes de responder: su razonamiento queda plegado bajo **Razonamiento**. Al terminar aparecen los tokens de entrada, los de salida y la velocidad. **Nuevo chat** borra el historial de la pestaña.
4. Para usar la consola en lugar de la web: `zsh 'chat/Probar Qwen con llama.cpp.command'`. Ahí Control-C detiene la respuesta y `/exit` sale.
5. Para cerrarlo todo de una vez (el chat, el modelo y AI Pulse):

   ```sh
   zsh detener.command
   ```

   También puedes pulsar Control-C en la Terminal del lanzador y cerrar AI Pulse con ⌘Q.

## Usar el modelo desde RSCode

El plugin ya está empaquetado en `bin/qwen-local-0.1.0.vsix`. Para instalarlo (o reinstalarlo después de cambiar su código):

```sh
zsh rscode/instalar.command
```

Con el lanzador del chat abierto, en RSCode aparece el icono **Qwen local** en la barra lateral. Ahí tienes un chat que puede incluir el archivo activo y cuyos bloques de código se insertan en el editor con un botón. Al pulsar el botón derecho sobre el código aparece el menú **Qwen local** con **Crear código…**, **Explicar**, **Corregir**, **Documentar**, **Generar pruebas** y **Generar pruebas y ejecutarlas**. Los detalles están en el [manual](MANUAL.md#usar-el-modelo-desde-rscode).

## Leer las mediciones

| En pantalla | Qué mide |
|---|---|
| Actividad de la GPU | Porcentaje de uso de la GPU, su gráfico del último minuto y la temperatura media de sus sensores. |
| Actividad de la CPU | Carga calculada entre dos muestras consecutivas y temperatura media de sus sensores. |
| Consumo del Mac | Potencia del sistema cuando macOS publica el campo SystemLoad. Un vatímetro externo mide el consumo en el enchufe. |
| Memoria unificada | Memoria en uso del sistema sobre el total, y la parte que tiene reservada la GPU. |
| Salida | Tokens por segundo que genera el modelo. Durante la respuesta se calcula con los contadores de llama.cpp; al terminar se muestra la cifra exacta de la última petición. |
| Entrada | Tokens por segundo al leer la petición, el tamaño del contexto y el estado del chat. |

Un guion (—) significa que falta esa lectura.

## Rendimiento medido en este Mac

Todas las cifras se midieron en el M5 de 32 GiB con la configuración por defecto (variante **UD-IQ4_XS**, contexto de **65.536 tokens**, borrador MTP de 1 token), salvo donde se indica.

| Prueba | Resultado |
|---|---|
| «¿Cuánto es dos más dos? Responde solo con el número.» | Respondió 4 a **44,6 tok/s** |
| «Explica en dos frases qué es la memoria unificada.» | **39,2 tok/s** (319 tokens) |
| Texto de unas 400 palabras, 6 repeticiones (contexto de 32.768) | **38,2 – 40,1 tok/s** |
| Petición larga de 19.854 tokens | Leída a **418 tok/s** (47,5 s hasta la primera palabra), recuperó el dato del principio y respondió a 43,9 tok/s |
| Generar pruebas desde RSCode (1.731 tokens) | **42,1 tok/s**; las 15 pruebas generadas pasaron |
| Memoria en uso del sistema con el modelo cargado | **26,0 – 26,4 GiB** de 32, de los que la GPU reserva 22,3 – 22,4 GiB. Presión de memoria normal |
| Carga del modelo | Entre 1,5 y 5,3 s |
| GPU durante una generación larga | Hasta unos **94 °C** y unos 42 – 45 W. En reposo, unos 47 °C |

La variante mayor, **UD-Q4_K_XL**, también funciona, pero deja el Mac al límite: 29,6 – 30,1 GiB en uso, la GPU en su tope de 24,96 GiB, presión de memoria en aviso y memoria de intercambio creciendo. Fue algo más lenta (34,8 – 38,5 tok/s). Por eso no es la opción por defecto. El [manual](MANUAL.md#ajustes-del-motor) explica cómo cambiar de variante.

## Si algo falla

- **«Falta el modelo».** Ejecuta `zsh preparar.command`.
- **El chat dice «No hay conexión con el chat local».** La Terminal del lanzador se cerró. Vuelve a abrirlo.
- **AI Pulse no muestra tok/s.** Usa el chat del puerto **11435**. Las peticiones directas al puerto 8080 funcionan, pero el monitor no recibe la cifra exacta.
- **Quieres parar todo y liberar la memoria.** Ejecuta `zsh detener.command`.
- **El Mac se calienta.** Es lo esperado con la GPU al 100 %. El [manual](MANUAL.md#temperatura-y-consumo) explica por qué no es un riesgo y cómo reducirlo.

El manual tiene la [lista completa](MANUAL.md#si-algo-falla).

## Código y comprobaciones

`chat/` contiene la página del chat, el relé en Python y los lanzadores. `pulse/` contiene la ventana nativa (JavaScript para Automatización, AppKit y WebKit), el panel HTML y los lectores Ruby de IOKit y Mach; los sensores se leen sin sudo. `rscode/` contiene el código del plugin y su instalador, y `bin/` el plugin empaquetado. `models/` y `build/` se generan en tu Mac.

Desde la raíz:

```sh
python3 tests/relay.py    # relé, con un servidor de prueba
node tests/chat.cjs       # página del chat
node tests/panel.cjs      # panel de AI Pulse, con datos reales del Mac
node tests/rscode.cjs     # plugin de RSCode
```

Ninguna necesita el modelo. Además se comprobó en este Mac el recorrido completo: preparación desde cero, descarga verificada, chat en el navegador, lectura de AI Pulse y el plugin instalado generando un archivo de pruebas dentro de RSCode.

## Versiones y licencias

| Recurso externo | Revisión comprobada y procedencia |
|---|---|
| llama.cpp | 1.2.0 (build 13368, commit `7b923e60a`), instalado con Homebrew. [Licencia MIT](https://github.com/ggml-org/llama.cpp/blob/master/LICENSE). |
| Qwen4-35B-A3B | Apache License 2.0. Archivos GGUF de [unsloth/Qwen4-35B-A3B-GGUF](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF), revisión `3260a77d6f04ad2a5b227b1915b6a1d148140fad`. |
| `Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf` | 20.516.282.464 bytes. SHA-256 `9ac1d6d207656af457571f7acd06896f0af1a71c40cd14ea1c99d2c1d2bd1832` |
| `Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf` (opcional) | 24.719.106.144 bytes. SHA-256 `df7f699db92f4950ec820c89925eb40d912ea6a4c3f0388610b37ffe8a9421e6` |
| `…-00002-of-00002.gguf` (igual en las dos variantes) | 11.520.258.240 bytes. SHA-256 `419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4` |

El repositorio distribuye los fuentes del proyecto. Cada usuario obtiene el motor y el modelo desde sus distribuidores. Los componentes de Apple para la aplicación se generan con las herramientas de su propio Mac.
# QWEN-LOCAL_V1
