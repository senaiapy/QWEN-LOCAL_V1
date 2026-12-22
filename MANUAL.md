# Manual de Qwen4 local, AI Pulse y el plugin de RSCode

Este manual explica cómo instalar, usar y ajustar el kit en un Mac con Apple Silicon. Se escribió y se midió en un **Apple M5 (10 núcleos) con 32 GiB** y macOS 27.2.1. El [README](README.md) es la versión corta.

## Qué hay aquí

Son cuatro piezas que se hablan por la red local del Mac (`127.0.0.1`). Nada sale del equipo.

```
navegador (chat) ─┐
RSCode (plugin) ──┼─► puerto 11435: relé ──► puerto 8080: llama-server ── models/*.gguf
consola ──────────┘        │                        │
                           └── AI Pulse lee los dos cada 2 segundos
```

| Pieza | Qué hace |
|---|---|
| **llama-server** (llama.cpp) | El motor. Carga el modelo Qwen4-35B-A3B y genera el texto con la GPU. |
| **Relé** (`chat/pulse_llama.py`) | Sirve la página del chat y deja pasar las peticiones al motor sin tocarlas. De camino anota la velocidad exacta de cada respuesta para AI Pulse. |
| **AI Pulse** | Ventana vertical que muestra GPU, CPU, memoria, consumo y tokens por segundo. |
| **Qwen local** | Plugin para RSCode: chat y acciones sobre el código con el mismo modelo. |

El modelo tiene dos archivos. El primero (20,5 GB) son los pesos y se carga en la memoria de la GPU. El segundo (11,5 GB) es una tabla de consulta que **se queda en el SSD** y se lee sobre la marcha. Gracias a eso el modelo cabe en 32 GiB.

## Requisitos

- Mac con Apple Silicon. Probado solo en el M5 de 32 GiB. Con menos memoria no se ha probado.
- Unos 33 GB libres en disco para el modelo.
- [Homebrew](https://brew.sh), para instalar llama.cpp.
- Python 3.8 o posterior como `python3`.
- Node.js, solo para ejecutar las pruebas del proyecto.
- RSCode en `/Applications/RSCode.app`, solo para el plugin.

## Instalación

Desde la carpeta del proyecto:

```sh
zsh preparar.command
```

El comando hace cuatro cosas, y se puede repetir sin miedo porque salta lo que ya está hecho:

1. Instala llama.cpp con Homebrew si no encuentra `llama-server`, y comprueba que es la versión 1.2.0 o posterior.
2. Compila `build/AI Pulse.app`.
3. Descarga los dos archivos del modelo en `models/`. Mientras se descargan llevan el sufijo `.part`. Si la descarga se corta, vuelve a ejecutar el comando y continúa donde se quedó.
4. Comprueba el SHA-256 de cada archivo. Solo entonces le quita el sufijo `.part`. Un archivo en `models/` sin ese sufijo está verificado.

Termina con **Modelo listo**.

Para instalar también el plugin de RSCode: `zsh rscode/instalar.command` (ver [más abajo](#usar-el-modelo-desde-rscode)).

## Uso diario

### Abrir

```sh
open 'build/AI Pulse.app'                      # el monitor
zsh 'chat/Chat Qwen con llama.cpp.command'     # el motor, el relé y el chat en el navegador
```

El lanzador escribe **Cargando el modelo…**, y cuando está listo abre `http://127.0.0.1:11435/chat`. En las pruebas el modelo cargó en 1,5 – 5,3 segundos. **Deja abierta esa ventana de Terminal**: el motor vive mientras ella siga abierta.

Si ya hay un motor en marcha con este modelo, el lanzador lo reutiliza en lugar de abrir otro.

### El chat

- **Intro** envía. **Mayús + Intro** añade una línea.
- Mientras responde, el botón **Enviar** se convierte en **Detener**. Al pulsarlo el motor deja de trabajar enseguida: en las pruebas tardó 1,1 s en parar una respuesta y 4,1 s en dejar de leer una petición larga.
- El modelo piensa antes de contestar. Ese texto queda plegado bajo **Razonamiento**; pulsa para leerlo.
- Al terminar, bajo la respuesta aparece una línea como `44 tokens de entrada · 319 de salida · 39,2 tok/s`.
- Si la línea termina en **respuesta cortada por el límite de tokens**, la respuesta llegó al tope de 8.192 tokens. Escribe «continúa» para que siga.
- **Nuevo chat** borra la conversación. Recargar la página también: el historial solo vive en la pestaña.
- El subtítulo muestra el contexto configurado (por ejemplo `llama.cpp · Contexto: 65.536 tokens`). Es el espacio total que comparten la conversación y la respuesta.

### La consola

```sh
zsh 'chat/Probar Qwen con llama.cpp.command'
```

Arranca los mismos servicios pero abre el chat de `llama-cli` en la Terminal. También pasa por el relé, así que AI Pulse lo mide igual. **Control-C** detiene la respuesta en curso sin cerrar el motor; para salir escribe `/exit`, y entonces se cierran los servicios que inició el lanzador.

### Cerrar

Para cerrarlo todo de una vez, desde la carpeta del proyecto:

```sh
zsh detener.command
```

Detiene el chat (el lanzador, la consola si está abierta, el motor y el relé) y cierra AI Pulse. Responde con lo que ha hecho:

```
Chat detenido. El modelo ya no ocupa memoria.
AI Pulse cerrado.
```

Si algo no estaba en marcha lo dice (`El chat no estaba en marcha.`, `AI Pulse no estaba abierto.`) y no hace nada más, así que se puede ejecutar siempre sin riesgo. Solo cierra los procesos de este kit: si tienes otro `llama-server` con otro modelo, no lo toca. En las pruebas tardó menos de un segundo y la memoria libre del Mac pasó del 16 % al 86 %. También puedes hacer doble clic sobre `detener.command` en el Finder.

Las formas manuales siguen funcionando: **Control-C** en la Terminal del lanzador cierra los procesos que ese lanzador inició, y AI Pulse se cierra con **⌘Q**.

## AI Pulse, dato a dato

La ventana se actualiza cada 2 segundos. Un guion (—) significa que esa lectura no está disponible.

| Zona | Dato | Qué significa |
|---|---|---|
| **Actividad de la GPU** | Porcentaje grande y gráfico | Uso de la GPU ahora y durante el último minuto. Mientras el modelo escribe está cerca del 100 %. |
| | Temperatura GPU | Media de los sensores de la GPU, en °C. |
| **Actividad de la CPU** | Porcentaje y barra | Carga de todos los núcleos, calculada entre dos muestras. La primera muestra sale con guion. |
| | Temperatura | Media de los sensores de la CPU. |
| **Consumo del Mac** | Vatios | Potencia que el sistema dice estar usando. No es lo mismo que el consumo en el enchufe. |
| **Memoria unificada** | GiB y barra | Memoria en uso sobre el total del Mac. |
| | GPU · N GiB | La parte que tiene reservada la GPU. Con el modelo cargado ronda los 22 GiB. |
| **Generación de texto · Salida** | tok/s | Velocidad a la que escribe. Durante la respuesta es una estimación en vivo; al terminar se sustituye por la cifra exacta de esa respuesta. |
| | Línea de estado | El modelo cargado y de dónde sale la cifra: `Velocidad en directo` o `Midiendo la generación…` mientras escribe, `Última generación · N tokens` al terminar, `Esperando una generación` si aún no hubo ninguna y `Esperando al servidor local` si el motor no está en marcha. |
| **Generación de texto · Entrada** | tok/s | Velocidad a la que leyó la última petición. |
| | Contexto | `Contexto de 65.536 tokens`: el tamaño configurado. |
| | Línea de estado | `Procesando entrada…` mientras lee la petición, `Generando…` mientras responde, `Última petición · N tokens` al terminar, `Esperando una petición` o `Monitor del chat desconectado`. |

Dos cosas que conviene saber:

- La velocidad exacta solo se conoce para las peticiones que pasan por el puerto **11435** (el chat, la consola del lanzador y el plugin). Si otro programa habla directamente con el puerto 8080, AI Pulse muestra la estimación en vivo pero no la cifra final.
- La velocidad de entrada parece baja en mensajes cortos (por ejemplo 100 tok/s) porque casi todo el tiempo es fijo. Con textos largos se midieron 418 tok/s.

## Ajustes del motor

Están al principio de `chat/Probar Qwen con llama.cpp.command`. Edita el archivo, cierra el chat (Control-C en el lanzador, o `zsh detener.command`) y vuelve a abrirlo.

| Variable | Valor por defecto | Qué controla |
|---|---|---|
| `build` | `UD-IQ4_XS` | Variante del modelo. La otra opción es `UD-Q4_K_XL`. |
| `ctx` | `65536` | Tokens de contexto: lo que el modelo puede tener delante a la vez (conversación + respuesta). |
| `draft` | `1` | Tokens que adelanta el borrador MTP que trae el propio modelo. `0` lo desactiva. |
| `max` | `8192` | Tope de tokens por respuesta. |

### Qué variante usar

| | `UD-IQ4_XS` (por defecto) | `UD-Q4_K_XL` |
|---|---|---|
| Primer archivo | 20,5 GB | 24,7 GB |
| Memoria en uso del sistema | 26,0 – 26,4 GiB | 29,6 – 30,1 GiB |
| Memoria de la GPU | 22,3 – 22,4 GiB | 24,4 – 24,96 GiB (su tope en este Mac) |
| Presión de memoria | Normal | Aviso; la memoria de intercambio creció de 0,65 a 2,45 GB durante las pruebas |
| Velocidad en textos | 38,2 – 40,1 tok/s | 34,8 – 38,5 tok/s |

`UD-Q4_K_XL` guarda los pesos con algo más de precisión, pero en 32 GiB no deja sitio para nada más: con el navegador y el editor abiertos el Mac empieza a usar el disco como memoria. Úsala solo si vas a tener el Mac dedicado al modelo. Para cambiar:

```sh
zsh preparar.command UD-Q4_K_XL     # descarga solo los 24,7 GB que faltan
```

y pon `build=UD-Q4_K_XL` en el lanzador. La tabla de 11,5 GB es idéntica en las dos variantes, así que no se descarga otra vez ni ocupa el doble: se clona en el disco. Si con `UD-Q4_K_XL` notas el Mac lento, baja además `ctx` a `32768`.

### Contexto

Con 65.536 tokens se probó una petición de 19.854 tokens: el modelo la leyó a 418 tok/s (47,5 segundos hasta la primera palabra) y recuperó un dato que estaba al principio. Subir el contexto reserva más memoria (pasar de 32.768 a 65.536 costó cerca de 1 GiB). Valores mayores no se han probado en este Mac. Si la barra de memoria de AI Pulse se acerca al total, baja `ctx` a `32768`.

El lanzador no puede cambiar el contexto de un motor ya abierto: ciérralo primero.

### Caché de conversaciones

llama-server guarda en memoria el estado de las conversaciones anteriores para retomarlas sin releerlas. Su límite por defecto es de 8 GiB, demasiado para este Mac: en una sesión de pruebas con muchas conversaciones distintas, la memoria propia del motor llegó a 8,9 GB, la presión de memoria pasó a aviso y la memoria de intercambio subió a 3,6 GB. El lanzador fija ese límite en 1 GiB con `--cache-ram 1024`. Con él, el motor ocupó 2,0 GB recién cargado y 3,3 GB después de 40 conversaciones distintas, con la presión de memoria en normal.

El único coste es que, al volver a una conversación antigua que ya no está en la caché, el modelo tiene que releerla entera (a unos 418 tokens por segundo). La conversación en curso no se ve afectada.

### Borrador MTP

El modelo trae un pequeño «borrador» que propone los tokens siguientes para que el modelo principal solo tenga que confirmarlos. Medido en este Mac con el mismo texto:

| `draft` | `UD-IQ4_XS` | `UD-Q4_K_XL` |
|---|---|---|
| `0` (desactivado) | 35,3 tok/s | 31,6 – 32,3 tok/s |
| `1` | 38,2 – 40,1 tok/s | 36,5 – 38,5 tok/s |
| `2` | 36,6 tok/s | 33,2 – 37,9 tok/s |
| `3` | no medido | 27,3 – 30,7 tok/s |

Por eso el valor por defecto es `1`.

### Cuánto piensa el modelo

Qwen4 razona antes de responder, y ese razonamiento también cuesta tokens y tiempo. El chat del navegador siempre usa el razonamiento completo. En el plugin de RSCode se elige con un ajuste. Desde tus propios programas se controla en cada petición:

| Campo en la petición | Efecto |
|---|---|
| (nada) | Razonamiento completo. Una respuesta corta tardó unos 7,4 s. |
| `"reasoning_effort": "low"` | Razona un poco menos. |
| `"chat_template_kwargs": {"enable_thinking": false}` | No razona. La misma respuesta corta tardó 2,75 s. |

## Temperatura y consumo

Mientras el modelo escribe, la GPU trabaja al 100 %. En este Mac se midió:

| Situación | Temperatura de la GPU | Consumo |
|---|---|---|
| En reposo, con el modelo cargado | unos 47 °C | — |
| Respuestas normales seguidas, con pausas de 20 s | 77 – 80 °C | — |
| Generación larga y continua (varios minutos) | hasta unos 94 °C | 42 – 45 W |
| Pocos segundos después de parar | unos 71 °C | — |

**¿Puede dañar el Mac?** No es lo esperable. Los chips de Apple están diseñados para trabajar a estas temperaturas bajo carga máxima, y macOS se protege solo: sube los ventiladores, después reduce la velocidad del chip y, en último extremo, apaga el equipo antes de que se dañe. Cualquier tarea que use la GPU al 100 % (exportar vídeo, un juego) produce cifras parecidas. Lo que el calor sostenido sí acelera, a la larga, es el envejecimiento de la batería.

Lo que puedes hacer para que se caliente menos:

- Usa el Mac sobre una superficie dura y plana, sin tapar las rejillas de ventilación.
- Pulsa **Detener** cuando ya tengas lo que querías. La temperatura baja en segundos.
- Cuando termines de usar el modelo, ejecuta `zsh detener.command`: cierra el motor y devuelve la memoria al sistema.
- Mantén el tope `max` del lanzador. Existe por esto: durante las pruebas, una petición sin tope se quedó escribiendo en bucle 20.185 tokens durante unos 7 minutos, con la GPU por encima de 90 °C, hasta que se detuvo a mano. Con el tope de 8.192 tokens, lo peor que puede pasar son unos 3,5 minutos.
- En el plugin de RSCode, deja el razonamiento en `bajo` o `desactivado` para tareas sencillas: menos tokens, menos tiempo de GPU.
- Activa el **Modo de bajo consumo** en Ajustes del Sistema → Batería. Reduce la potencia máxima del chip y, con ella, el calor. A cambio el modelo escribirá más despacio. Cuánto, no se ha medido aquí.

Si AI Pulse muestra guiones en las temperaturas, macOS no publica esos sensores en ese equipo; no es un fallo del modelo.

## Usar el modelo desde RSCode

**Qwen local** es un plugin para RSCode que usa el modelo de este Mac para escribir, explicar, corregir y probar código. No necesita cuenta ni conexión: habla con el relé en `http://127.0.0.1:11435`, así que AI Pulse también mide lo que hace.

### Instalar

```sh
zsh rscode/instalar.command
```

El comando empaqueta `rscode/qwen-local/` en `bin/qwen-local-0.1.0.vsix` y lo instala con la herramienta de línea de órdenes de RSCode. Si RSCode estaba abierto, abre la paleta (**⇧⌘P**) y ejecuta **Developer: Reload Window**.

El archivo `bin/qwen-local-0.1.0.vsix` ya viene en el proyecto. Si prefieres instalarlo a mano: en RSCode abre la paleta (**⇧⌘P**), ejecuta **Extensions: Install from VSIX…** y elige ese archivo.

Para comprobar que está instalado:

```sh
/Applications/RSCode.app/Contents/Resources/app/bin/code --list-extensions | grep qwen
# ai-pulse.qwen-local
```

### Antes de usarlo

El modelo tiene que estar en marcha. Abre `zsh 'chat/Chat Qwen con llama.cpp.command'` y deja esa Terminal abierta (puedes cerrar la pestaña del navegador). Si el motor no está, el plugin lo dice en el panel: «No hay conexión con el modelo local».

### El panel de chat

En la barra lateral de RSCode aparece el icono **Qwen local** (una lupa con una marca de verificación). Al pulsarlo se abre el chat.

- Escribe y pulsa **Intro** (Mayús + Intro añade una línea). Mientras responde, el botón pasa a **Detener**.
- Marca **Incluir el archivo activo** para que el modelo vea el archivo que tienes abierto junto con tu pregunta.
- **Nuevo** borra la conversación. El chat recuerda los mensajes anteriores hasta entonces. Si marcas la casilla en varios mensajes, al modelo solo le llega la copia más reciente del archivo.
- Bajo cada respuesta aparecen los tokens y la velocidad, igual que en el chat del navegador.
- El **Razonamiento** del modelo, si lo hay, queda plegado encima de la respuesta.

Cada bloque de código de una respuesta trae cuatro botones:

| Botón | Qué hace |
|---|---|
| **Insertar** | Escribe el código donde está el cursor del editor. |
| **Reemplazar selección** | Sustituye el texto seleccionado en el editor. |
| **Archivo nuevo** | Abre un archivo sin título con ese código. |
| **Copiar** | Lo copia al portapapeles. |

Nada se escribe en tus archivos hasta que pulsas uno de esos botones. Todo se puede deshacer con **⌘Z**.

### Acciones sobre el código

Selecciona código (o no selecciones nada, para usar el archivo entero), pulsa el **botón derecho** y abre el menú **Qwen local**. Las mismas acciones están en la paleta (**⇧⌘P**) escribiendo «Qwen local».

| Acción | Qué hace |
|---|---|
| **Crear código…** | Pregunta qué quieres y escribe el código en el chat. Si hay texto seleccionado, lo usa como punto de partida. |
| **Explicar** | Explica paso a paso qué hace el código. |
| **Corregir** | Devuelve el código corregido y una lista breve de lo que cambió. |
| **Documentar** | Devuelve el mismo código con comentarios de documentación. |
| **Generar pruebas** | Escribe pruebas unitarias y las guarda en un archivo nuevo junto al original. |
| **Generar pruebas y ejecutarlas** | Lo mismo, y además las ejecuta en un terminal llamado «Qwen local». |

Las respuestas llegan al panel de chat. De archivos muy largos solo se envían los primeros 40.000 caracteres.

Cada acción del menú empieza una conversación nueva con el modelo: no arrastra el código de las acciones anteriores, aunque sus respuestas sigan a la vista en el panel. Lo que escribas después en el chat sí continúa la última acción, así que puedes pedir aclaraciones o cambios sobre esa respuesta.

### Dónde se guardan las pruebas y cómo se ejecutan

| Lenguaje | Archivo de pruebas | Marco | Comando |
|---|---|---|---|
| Python | `test_<nombre>.py` | unittest | `python3 -m unittest test_<nombre>.py` |
| JavaScript | `<nombre>.test.js` | node:test | `node --test <nombre>.test.js` |
| TypeScript | `<nombre>.test.ts` | node:test | `node --test <nombre>.test.ts` |
| Go | `<nombre>_test.go` | testing | `go test ./...` |
| Rust | el mismo archivo (módulo `#[cfg(test)]`) | — | `cargo test` |
| Otros | `<nombre>.test.<ext>` | el habitual del lenguaje | no se ejecuta solo |

El archivo original tiene que estar guardado. Si el archivo de pruebas ya existe, el plugin pregunta antes de sobrescribirlo. En Rust las pruebas van dentro del mismo archivo, así que el plugin no escribe nada: usa **Insertar** en el bloque de código y ejecuta `cargo test`.

### Crear y probar un programa, paso a paso

1. Abre una carpeta en RSCode y crea un archivo vacío, por ejemplo `precio.py`.
2. Botón derecho → **Qwen local → Crear código…** y escribe: *una función precio_final(precio, descuento, iva) que aplique el descuento y después el IVA*.
3. Cuando termine la respuesta, pulsa **Insertar** en el bloque de código y guarda el archivo (**⌘S**).
4. Botón derecho → **Qwen local → Generar pruebas y ejecutarlas**. Se crea `test_precio.py`, se abre, y el terminal muestra el resultado de `python3 -m unittest test_precio.py`.
5. Si alguna prueba falla, lee el fallo antes de tocar nada (ver el apartado siguiente). Para arreglar código: selecciónalo → **Qwen local → Corregir** → **Reemplazar selección**.

Este recorrido se comprobó en este Mac con el plugin instalado, dentro de RSCode: generar las pruebas de `precio.py` tardó 42 segundos (1.731 tokens a 42,1 tok/s) y las 15 pruebas generadas pasaron.

### Qué esperar del código generado

El modelo escribe código útil, pero se equivoca, y conviene saber cómo. Esto es lo que se midió en este Mac pidiéndole 16 veces pruebas unitarias para una función de 7 líneas:

- **Valores esperados mal calculados.** Con la primera versión de la petición, de 12 archivos solo 1 pasó entero. 9 traían entre 1 y 3 pruebas cuyo valor esperado era incorrecto: la función estaba bien y la prueba mal (por ejemplo, esperaba 239,4 donde el resultado correcto es 217,8). Subir el razonamiento a `alto` no lo arregló. Lo que sí funcionó fue pedirle que calcule paso a paso cada valor antes de escribirlo: con esa petición, que es la que usa el plugin, los 4 archivos generados pasaron enteros (15, 16, 17 y 19 pruebas). A cambio tarda más: entre 1.731 y 2.656 tokens, de 42 a 60 segundos.
- **Código que no compila.** Los otros 2 de esos 12 archivos no llegaron a ejecutarse: un nombre de función llevaba un espacio donde debía ir un guion bajo (`def test_redondeo_al alza(self):`) y Python no pudo cargar el archivo. No se ha encontrado la causa ni se ha visto con la petición nueva, pero cuatro archivos son pocos para darlo por resuelto.

Por eso:

1. Usa **Generar pruebas y ejecutarlas** en lugar de fiarte del archivo: el terminal dice enseguida si algo no compila o falla.
2. Cuando una prueba falle, comprueba primero **quién se equivoca**, la prueba o tu código. Haz la cuenta a mano o pregúntalo en el chat con el archivo incluido.
3. Si el archivo de pruebas da `SyntaxError`, mira la línea que indica el terminal. Suele bastar con corregir el nombre a mano, o seleccionarla y usar **Corregir**.
4. Lee el código antes de usarlo. El plugin no cambia tus archivos por su cuenta: solo escribe el archivo de pruebas cuando se lo pides, y todo lo demás pasa por los botones del chat.

Estas cifras son de una sola función y un solo lenguaje. Dan una idea de qué vigilar, no una tasa de error general.

### Ajustes del plugin

En RSCode, **⌘,** y busca «Qwen local».

| Ajuste | Valor por defecto | Para qué |
|---|---|---|
| `qwenLocal.servidor` | `http://127.0.0.1:11435` | Dirección del servidor. El 11435 es el relé (AI Pulse mide). El 8080 habla directamente con llama.cpp. |
| `qwenLocal.modelo` | `qwen4-35b-a3b` | Nombre del modelo que se envía. |
| `qwenLocal.razonamiento` | `bajo` | Cuánto piensa el modelo: `desactivado` (lo más rápido), `bajo` o `alto` (lo más cuidadoso y lento). |

### Desinstalar el plugin

```sh
/Applications/RSCode.app/Contents/Resources/app/bin/code --uninstall-extension ai-pulse.qwen-local
```

### Cambiar el plugin

El código está en `rscode/qwen-local/`. Después de cambiarlo, sube el número de `version` en su `package.json`, ejecuta `node tests/rscode.cjs` y vuelve a ejecutar `zsh rscode/instalar.command`.

## Usar el modelo desde otros programas

El motor ofrece una API compatible con la de OpenAI. Cualquier programa que acepte una «URL base» puede usar `http://127.0.0.1:11435/v1` con el modelo `qwen4-35b-a3b` y cualquier texto como clave.

Para medir la velocidad sin el navegador:

```sh
curl -s http://127.0.0.1:11435/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen4-35b-a3b","messages":[{"role":"user","content":"Explica en dos frases qué es la memoria unificada."}]}' \
  | python3 -c 'import json,sys; r=json.load(sys.stdin); print(r["choices"][0]["message"]["content"]); t=r["timings"]; print(t["predicted_n"], "tokens ·", round(t["predicted_per_second"], 1), "tok/s")'
```

El relé solo atiende peticiones hechas desde este Mac y rechaza las que vienen de páginas web ajenas. No lo expongas a la red.

## Si algo falla

| Síntoma | Qué hacer |
|---|---|
| **«Falta el modelo. Ejecuta primero: zsh preparar.command»** | Ejecuta ese comando. Si cambiaste `build` en el lanzador, el mensaje indica la variante que falta. |
| **«Actualiza llama.cpp: brew upgrade llama.cpp»** | Tu llama.cpp es anterior a la 1.2.0. Ejecuta ese comando. |
| **«La descarga no coincide con la revisión probada»** | El archivo descargado está dañado. Vuelve a ejecutar `zsh preparar.command`: lo descarga de nuevo. |
| **El lanzador se queda en «Cargando el modelo…»** | Mira el registro del motor: `tail -30 "$TMPDIR/ai-pulse-llama-server.log"`. Si otro programa ocupa el puerto 8080, ciérralo. |
| **No encuentras la Terminal del lanzador, o quieres cerrarlo todo** | Ejecuta `zsh detener.command`. |
| **«Cierra el lanzador anterior y vuelve a abrir este acceso»** | Hay un relé antiguo en marcha. Ejecuta `zsh detener.command` y vuelve a abrir el lanzador. |
| **El chat dice «No hay conexión con el chat local»** | La Terminal del lanzador se cerró. Vuelve a abrir el lanzador y reenvía: la pregunta sigue en el cuadro de texto. |
| **El chat dice «llama.cpp no está disponible»** | El relé sigue en marcha pero el motor se detuvo. Cierra el lanzador con Control-C y vuelve a abrirlo. Si se repite, mira el registro: `tail -30 "$TMPDIR/ai-pulse-llama-server.log"`. |
| **«La conversación ya no cabe en el contexto del modelo»** | La conversación supera los 65.536 tokens. Pulsa **Nuevo chat** (o **Nuevo** en RSCode). |
| **El chat dice «El modelo todavía se está cargando»** | Espera unos segundos y reenvía. |
| **AI Pulse no muestra tok/s exactos** | Abre [el estado del relé](http://127.0.0.1:11435/pulse/status): debe aparecer `AI Pulse`. Usa el chat del puerto 11435, no el 8080. |
| **AI Pulse muestra «Monitor del chat desconectado»** | El relé no está en marcha. Abre el lanzador. |
| **Guiones en temperatura o consumo** | macOS no publica esas lecturas en ese equipo o en ese momento. La primera muestra de CPU siempre sale con guion. |
| **El Mac va lento y la barra de memoria está casi llena** | Cierra otras aplicaciones, o baja `ctx` a `32768` en el lanzador. Con `UD-Q4_K_XL` es lo normal: vuelve a `UD-IQ4_XS`. |
| **Una respuesta no termina nunca** | Pulsa **Detener**. El tope `max` la corta sola a los 8.192 tokens. |
| **Una respuesta larga tarda en empezar** | Es el tiempo de lectura: unos 418 tokens por segundo. Un texto de 20.000 tokens tarda unos 48 segundos en empezar a responderse. |
| **El plugin dice «No hay conexión con el modelo local»** | Abre el lanzador del chat y vuelve a intentarlo. |
| **El menú «Qwen local» no aparece en RSCode** | Ejecuta **Developer: Reload Window** en la paleta. Si sigue sin aparecer, repite `zsh rscode/instalar.command`. |
| **«AI Pulse ya está compilado en build»** | Para recompilar, mueve antes `build/AI Pulse.app` fuera de `build`. |

## Actualizar y desinstalar

- **Actualizar llama.cpp:** `brew upgrade llama.cpp`. El kit se probó con la versión 1.2.0; una versión posterior puede cambiar opciones o cifras.
- **Recompilar AI Pulse** después de cambiar algo en `pulse/`: mueve `build/AI Pulse.app` fuera de `build` y ejecuta `zsh pulse/compilar.command`.
- **Quitar una variante del modelo:** borra sus dos archivos de `models/`. Si tienes las dos variantes, el segundo archivo de cada una comparte el mismo espacio en disco, así que borrar uno solo no libera esos 11,5 GB.
- **Desinstalar todo:** ejecuta `zsh detener.command`, borra la carpeta del proyecto (incluye `models/` y `build/`), ejecuta `brew uninstall llama.cpp` y desinstala el plugin de RSCode con el comando de más arriba.

## Mediciones completas

Todo se midió en el M5 de 32 GiB con llama.cpp 1.2.0. «Texto» es la petición *Escribe un texto de unas 400 palabras sobre la historia de los faros marítimos*.

| Configuración | Prueba | Resultado |
|---|---|---|
| IQ4_XS · ctx 65.536 · draft 1 | Suma corta | 44,6 tok/s; respuesta correcta |
| IQ4_XS · ctx 65.536 · draft 1 | Explicación en dos frases (319 tokens) | 39,2 tok/s |
| IQ4_XS · ctx 65.536 · draft 1 | Petición de 19.854 tokens | Entrada a 418 tok/s; 47,5 s hasta la primera palabra; dato recuperado; salida a 43,9 tok/s |
| IQ4_XS · ctx 65.536 · draft 1 | Pruebas unitarias desde RSCode (1.731 tokens) | 42,1 tok/s |
| IQ4_XS · ctx 32.768 · draft 1 | Texto, 6 repeticiones (1.203 – 2.143 tokens) | 38,2 – 40,1 tok/s |
| IQ4_XS · ctx 32.768 · draft 0 / 2 | Texto | 35,3 / 36,6 tok/s |
| Q4_K_XL · ctx 32.768 · draft 2 | Suma corta / explicación / texto | 44,5 / 38,2 / 34,8 tok/s |
| Q4_K_XL · ctx 32.768 · draft 2 | Petición de 19.841 tokens | Entrada a 407 tok/s; 48,8 s hasta la primera palabra; dato recuperado; salida a 36,6 tok/s |
| Q4_K_XL · ctx 32.768 · draft 0 / 1 / 2 / 3 | Explicación / texto | 32,3 / 31,6 · 38,5 / 36,5 · 37,9 / 33,2 · 27,3 / 30,7 tok/s |

| Memoria | IQ4_XS · ctx 32.768 | IQ4_XS · ctx 65.536 | Q4_K_XL · ctx 32.768 |
|---|---|---|---|
| En uso del sistema | 24,9 – 25,2 GiB | 26,0 – 26,4 GiB | 29,6 – 30,1 GiB |
| Reservada por la GPU | 21,3 – 21,4 GiB | 22,3 – 22,4 GiB | 24,4 – 24,96 GiB |
| Presión de memoria | Normal | Normal | Aviso |

Antes de cargar ningún modelo, el sistema usaba 8,2 GiB. Estas cifras se tomaron tras pocas peticiones y dependen de qué más tengas abierto: después de 56 conversaciones cortas con el límite de caché de 1 GiB, el sistema usaba 27,6 GiB con la presión de memoria en normal.
