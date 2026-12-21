# RTG Hub · Indeed (extensión de Chrome)

Envía a RTG Hub las solicitudes y los mensajes de Indeed que abres en tu Chrome normal. No recorre la bandeja por su
cuenta y nunca envía solo. Única excepción a «solo lee» (desde 0.6.0): al pulsar **Enviar** en Messages, abre el perfil
del candidato en una pestaña en segundo plano para traer su CV (ver abajo).

## Instalar (una vez)

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y elige la carpeta `tools\indeed-extension` de este repositorio.
4. En la tarjeta de la extensión, pulsa **Detalles → Opciones**, pega el token que te dio quien administra RTG Hub,
   pulsa **Guardar** y después **Probar conexión** (debe decir «Token correcto»).

El token se guarda en el almacenamiento de la extensión de esta cuenta de Chrome. No se escribe en ningún archivo del
repositorio ni en el registro.

## Uso

Abre en Indeed el **detalle** de una conversación o de una solicitud. En la bandeja de **Messages** basta con tener la
conversación seleccionada: la extensión la reconoce por la URL (`?id=`, `/conversations/<id>`, `#…`) o, si la URL no
cambia, por el encabezado «Applied to <puesto> in <ciudad>», y se actualiza sola al cambiar de conversación. Aparece un panel abajo a la derecha:

- **Enviar a RTG Hub**: manda lo que ves en esa página. El resultado sale en el panel: «Perfil creado · llamada agendada
  lun 16 nov 12:00», «Ya estaba en RTG Hub», «Mensaje anotado» o el motivo si se omitió.
- **Abrir perfil en RTG Hub** (desde 0.5.1): cuando el hub devuelve la ficha (perfil creado, «Ya estaba en RTG Hub»,
  «Ya estaba enviado», mensaje anotado), el panel muestra este enlace. Abre en pestaña nueva
  `https://rtg-hub.vercel.app/recruiting?candidato=<id>`, que abre la ficha del candidato en Reclutamiento. Pide tu
  sesión del hub y permiso de Reclutamiento; el id solo no da acceso.
- **Puesto en RTG Hub**: regla fija: si el título de Indeed habla de almacén/inventario va a **Warehouse Associate**;
  todo lo demás, a **Sales Representative**. Se puede cambiar a mano en el selector antes de enviar.
- **Programar llamada**: con la conversación abierta, el panel lee la hora que pide el candidato («llámame mañana a las
  3», «after 5pm», «tomorrow at 10»…) y rellena fecha y hora (hora de Texas), con la frase de donde salió. Se puede
  cambiar o marcar **Sin llamada**. Al pulsar **Enviar**, el hub pone esa llamada en la ficha (`phone_date`, la misma
  agenda de Reclutamiento). Si el candidato ya estaba enviado, volver a pulsar Enviar con otra hora la agenda igual.
- **Nunca envía solo**: un candidato va a RTG Hub únicamente cuando pulsas **Enviar a RTG Hub**.
- **Copiar diagnóstico**: copia un esquema de la página **sin texto personal** (etiquetas, clases y roles). Al final
  lista los botones y enlaces cuyo texto o aria-label tiene «resume», «cv», «currículum» o «download» (solo esas palabras
  y el largo del texto, nunca el resto), con «elegible» o el motivo del descarte. Pégalo en el chat cuando algo no se lea bien, o si el CV sale «no encontrado».

## Candidatos de Sourcing (desde 0.5.3)

Los candidatos que uno invita (pestaña **Sourcing** de Messages) abren su perfil en **Smart Sourcing**. La extensión
corre en cualquier página `https://*.indeed.com` y el panel sale siempre (al menos **Copiar diagnóstico**). Reconoce el
perfil de Smart Sourcing si la ruta lleva «sourcing» (o `/resumes/<id>`, `?resumeKey=`) o si la página dice «Smart
Sourcing» / la barra «Find candidates … Saved searches», y hay un `h1` con forma de nombre. Manda `kind: "sourcing"`:
nombre del `h1`, ciudad si hay una línea «Ciudad, TX» junto al nombre, el enlace del perfil (Indeed) y `externalId`
`src-<id>` sacado de la URL (o `src-h<hash>` si la URL no trae id; nunca el nombre en claro). El puesto actual del
candidato («puesto · empresa») **no** se manda como puesto: el puesto de RTG Hub se elige en el selector. El hub crea la
ficha aunque no haya teléfono (Smart Sourcing no lo muestra); si ya hay alguien con el mismo nombre, no se toca.
«Programar llamada» sale en «Sin llamada» por defecto.

CV en Sourcing: solo el icono de descarga de Indeed (aria-label/title «Download»/«Descargar» o data-testid con
«download») **con** un `blob:` de una página `https://*.indeed.com`, o un enlace https con ruta de CV conocida. Si el
icono es un botón sin enlace, el panel dice «CV no encontrado: Indeed lo muestra como botón sin enlace» y no pulsa nada.
El «Download» sin texto solo cuenta en el perfil de Sourcing (en Messages podría ser un adjunto del candidato).

**Desde 0.5.5 — captura del CV en Smart Sourcing.** El perfil (`https://resumes.indeed.com/resume/<resumeKey>`) solo
ofrece el CV con el menú de descarga de Indeed (`sourcing-download-menu`), un botón sin enlace. La extensión sigue sin
pulsar nada: `captura-pagina.js` corre en el mundo de la página (manifest `world: "MAIN"`, `document_start`, solo en
`https://resumes.indeed.com/*`) y envuelve `URL.createObjectURL`, `fetch` y `XMLHttpRequest`. Cuando la propia página
genera un PDF/DOC/DOCX (tipo `application/pdf`, `msword` u `officedocument`, respuesta de un origen https
`*.indeed.com`), guarda una copia como `blob:` de esa misma página en `<html data-rtg-cv>` y avisa con el evento
`rtg-indeed-cv`. Nunca guarda la URL de la respuesta ni el token. `content.js` solo la acepta si es un `blob:` del mismo
origen y del mismo resumeKey que la URL abierta (`capturaValida` en `nucleo.js`), y al pulsar **Enviar** valida bytes
y tamaño como siempre. Si no hay captura, el panel dice: «Para guardar el CV: pulsa la flecha de descarga de Indeed
(Download) y luego Enviar». Si el visor de Indeed ya cargó el CV, puede estar listo sin pulsar nada («CV listo»).
`externalId` de Sourcing: `src-<resumeKey>` de la ruta `/resume/<key>`; nunca el `token` ni otros parámetros.

**Privacidad del diagnóstico (0.5.5):** de la URL solo salen host, ruta con ids ocultos y los **nombres** de los
parámetros y del hash (nunca sus valores: ni `token` ni `_gl`). Iframes y enlaces: solo host + ruta, sin query, hash ni
`;parámetros` (doubleclick metía ahí `oref` con la URL del CV y su token).

El diagnóstico ahora empieza con host, ruta (ids ocultos), nombres de parámetros, tipo detectado, si vio «Smart
Sourcing» y los iframes; en «Controles de CV/descarga» también salen los botones con aria-label/title o data-testid de
descarga.

## Perfil y CV automáticos desde Messages (desde 0.6.0)

Al pulsar **Enviar a RTG Hub** en una conversación de Messages (y solo entonces):

1. El candidato se envía como siempre.
2. Si la **cabecera** de la conversación (`indeed-messaging--Conversation__header`) enlaza el perfil del candidato, la
   extensión lo abre en una **pestaña en segundo plano** (no te cambia de pestaña), trae el CV y la cierra. Solo cuentan
   enlaces `<a>` de la cabecera (nunca de un mensaje del candidato) con `https` y host exacto:
   - **Sourcing**: `https://resumes.indeed.com/resume/<resumeKey>`. Primero espera a que el visor de Indeed genere el
     CV solo (`captura-pagina.js`); si a los 5 s no lo hizo, abre **una vez** el menú de descarga de Indeed
     (`sourcing-download-menu`) y pulsa la opción **PDF**, solo dentro de esa pestaña auxiliar. Es la única vez que la
     extensión pulsa algo en Indeed, y es porque el dueño lo pidió. Puede que Chrome deje además el PDF en Descargas.
   - **Aplicantes**: un perfil de solicitud de `employers.indeed.com` (ruta de candidato/solicitud con id, terminada
     en `/view` o con `applicationId`/`applicantId`/`candidateId`; nunca un enlace a la vacante `/jobs/`). Ahí
     el CV es el blob del botón `download-resume-*`, como al enviar desde el perfil.
   El CV se manda al hub con el **mismo externalId** del envío de Messages (lo fija el service worker, no la pestaña).
   El panel de Messages dice «CV guardado en RTG Hub», «la ficha ya tenía CV» o el motivo.
3. **Una sola ficha**: con ese enlace, el envío desde Messages usa el mismo `externalId` que el perfil
   (`src-<resumeKey>` en Sourcing, `app-<id>` en aplicantes) en lugar de `msg-<conversación>`. Si este Chrome ya
   había mandado esa conversación con el id viejo (`msg-…`), se sigue usando el viejo para no duplicar. El hub no cambia:
   sigue ligando mensajes a fichas por nombre + puesto, y nunca escribe en una ficha que coincide solo por nombre.
4. **Límites**: una pestaña auxiliar a la vez; corta a los **23 s** y cierra la pestaña; nunca se muestra (0.7.8: `oculta-pagina.js` finge visibilidad solo en la pestaña `#rtg-aux`; prueba «perfil» y luego «cv»); solo
   `resumes.indeed.com` / `employers.indeed.com`. La pestaña auxiliar solo se reconoce por su id de pestaña (lo
   confirma el service worker). No hace falta el permiso «tabs».
5. Sin enlace de perfil en la cabecera, todo sigue como en 0.5.5. «Copiar diagnóstico» incluye la línea «Perfil enlazado
   en la cabecera (Messages)» (solo tipo, host y ruta con ids ocultos).

## 0.8.0: cola del perfil/CV en segundo plano

Antes, al pulsar **Enviar** en Messages, el service worker abría el perfil y el panel esperaba la respuesta; si mientras
tanto enviabas al siguiente candidato, la extensión lo rechazaba («ya hay otro perfil abriéndose») y su CV nunca se
pedía; y el resultado solo llegaba a la pestaña que lo pidió. Ahora:

- **Enviar** solo pone el perfil en una **cola** (`chrome.storage.local`, clave `colaCv`) y el panel dice «CV en cola (n);
  puedes pasar al siguiente candidato». Navegar, cambiar de conversación o cerrar la pestaña de Indeed no cancela nada.
- El service worker procesa la cola **de uno en uno** en **una sola** ventanita auxiliar sin foco (la misma se reutiliza
  para cada perfil y se cierra cuando la cola queda vacía). Nunca le quita el foco a tu pestaña.
- **Sin duplicados**: el mismo candidato (externalId) no entra dos veces; si su CV ya se guardó (o la ficha ya tenía),
  no se vuelve a pedir.
- **Reintentos**: si falla (tiempo agotado, Indeed lento, sin conexión), se reintenta a los 30 s y 60 s (3 intentos en
  total). Un perfil atascado se corta a los 23 s y no bloquea a los demás. Si el worker se reinicia, la cola sigue sola
  (`chrome.alarms` lo despierta cada minuto mientras haya pendientes).
- **Estado**: número de pendientes en el icono de la extensión («!» en rojo si algo falló); en el panel, la lista de los
  últimos candidatos con ⏳ en cola / ⟳ bajando / ✓ guardado / ✗ motivo, y **Borrar terminados**.
- 0.8.1: cada trabajo lleva un nonce en la URL auxiliar (`#rtg-aux.<nonce>`); el worker solo acepta mensajes de la
  pestaña auxiliar con ese nonce y con el perfil correcto en su URL, así un mensaje tardío del perfil anterior nunca
  pega un CV al candidato siguiente.
- Permiso nuevo: `alarms` (no pide confirmación). Las funciones de la cola están en `nucleo.js` (`cola*`) con pruebas.

## Qué se envía

Del detalle abierto: tipo (mensaje o solicitud), nombre, puesto, ubicación, teléfono si aparece, calificaciones, enlaces
de Indeed (solo `indeed.com`) y el texto del candidato (sus últimos mensajes, en los mensajes).

**CV**: al pulsar **Enviar a RTG Hub**, y solo entonces, después de mandar al candidato la extensión busca en el detalle
abierto un enlace de CV: solo en la cabecera de la conversación o el panel de la solicitud (nunca dentro de los mensajes
del candidato ni en el resto de la página), en `https://*.indeed.com` y con una ruta de descarga de CV conocida
(`/api/…/resume…`, `/…/resume/download`, `/candidates/…/resume`, `/resumes/<id>`; lista en `nucleo.js`, `RUTAS_CV`).
Si hay varios, gana el que dice «resume»/«CV»/«currículum» en su texto o aria-label. Si lo hay, **esta misma pestaña** baja el archivo con tu sesión de Indeed,
comprueba que de verdad es PDF, DOC o DOCX (por sus primeros bytes, no por el nombre) y que no pasa de **4 MB** (tope del
servidor de RTG Hub), y lo manda a `/api/indeed-bot/cv` con el mismo token. El hub lo guarda en la ficha que salió de ese
envío, igual que los CV de Gmail/Outlook. El panel añade una línea: «CV guardado en RTG Hub», «CV: la ficha ya tenía CV
(no se sobrescribió)», «CV no encontrado» o «CV no guardado: <motivo>». Si el CV falla, el candidato queda enviado igual.
La extensión no pulsa botones: si Indeed muestra el CV solo como botón sin enlace, dirá «CV no encontrado (… botón sin
enlace)». El servidor nunca descarga nada de Indeed.

## Si algo no se lee bien

Los selectores de la página de Indeed (`extractor.js`, objeto `SELECTORES`) son suposiciones marcadas `TODO`. Para
corregirlos: abre el detalle, pulsa **Copiar diagnóstico** y mándalo. No hace falta tocar nada más.

## Actualizar (versión nueva)

Es una extensión **descomprimida** (no está en Chrome Web Store y no se actualiza sola). Tras traer la versión nueva a
la carpeta, abre `chrome://extensions` y pulsa el botón de **recargar** (flecha circular) en la tarjeta «RTG Hub ·
Indeed»; después recarga la pestaña de Indeed.

## Pruebas

Desde la raíz del repositorio: `node --test tools/indeed-extension/nucleo.test.mjs` (funciones puras: identificadores, deduplicado,
textos de resultado, detección del enlace del CV, validación por bytes y, desde 0.6.0, elección del perfil de la cabecera
y externalId unificado).

## 0.7.3

Si Indeed abre el PDF en vez de descargarlo, la extensión también lo coge: pestaña nueva abierta por la pestaña oculta (se baja y se cierra), `window.open` / enlace / `<a download>` de la página (captura-pagina.js deja la URL en `data-rtg-url`) y, como respaldo una sola vez, la pestaña oculta se hace visible ~5 s y se vuelve a pulsar. El panel dice por qué vía llegó el CV o, si no llegó, los atributos de la opción pulsada y lo que abrió la página. Sin permisos nuevos.

## 0.7.5: grabar la descarga manual y respaldo «lo adjunto solo»

- **Grabar descarga manual** (panel): durante 30 s anota, sin datos personales, las peticiones de red de la página (método, host/ruta sin ids, nombres de parámetros, status, tipo), window.open, clics en enlaces con download, URL.createObjectURL (tipo y tamaño), cada elemento que se pulsa (tag, role, data-testid, aria-*, texto enmascarado), si aparece un segundo menú, y lo que ve chrome.downloads (host/ruta, mime, patrón del nombre). **Copiar grabación** lo copia. Si hay candidato (el último enviado desde esa pestaña o el perfil de Sourcing abierto) y baja un PDF, se adjunta.
- Si el CV automático falla tras «Enviar», durante 60 s la descarga que haga el dueño con el botón de Indeed (https *.indeed.com o indeed-cdn, blob: o data:, cualquier nombre: *-profile.pdf, resume…) se valida por bytes y, si es del perfil de ese candidato (ver 0.8.2), se sube y se borra el duplicado.

## 0.8.2: el respaldo manual comprueba de quién es la descarga

- En la ventana de 60 s (o 30 s al grabar) la descarga solo se adjunta si se comprueba que salió del perfil del candidato pendiente: la página desde la que se bajó (o la propia URL) lleva su identificador.
- Si es del perfil de otra persona, o no se puede saber de quién es (por ejemplo, un `blob:` sin página de origen o un archivo de indeed-cdn), **no se adjunta ni se borra**: el panel lo dice y el archivo queda en Descargas para subirlo a mano en la ficha.
- Si la ficha ya tenía CV, el archivo tampoco se borra.
- Pruebas: `node --test tools/indeed-extension/nucleo.test.mjs tools/indeed-extension/background.test.mjs`.
