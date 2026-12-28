# RTG Hub — app de escritorio para Windows

Una ventana que abre **el hub** (`/home`), desde donde cada quien entra a los módulos que
tenga: Deliveries, RR. HH., Time Tracker, ERP.

Para **toda la empresa menos los choferes**. Ellos tienen su propia app de Android, que
además pide GPS permanente — un permiso que un vendedor o alguien de oficina no necesita y
no debería tener que conceder.

## Qué hace, y qué no

**No trae el sitio dentro.** Lo carga en vivo desde
`https://rtg-hub.vercel.app/home` (antes `deliveries-app-seven.vercel.app`, que redirige con 307 desde el 2026-09-04), igual que la cáscara de Android. Cuando
despliegas a Vercel, todo el mundo tiene el cambio **sin reinstalar nada**. Solo hay que
volver a compilar esto si cambia el icono, el nombre o algo de la ventana en sí.

**No es el cliente de Time Tracker.** Aquel expone `window.ttDesktop`, y con eso captura
pantallas y actividad y **esconde el selector de módulos** (D-076) — porque salir de
`/timetracker` detiene la captura en silencio.

Esta ventana no expone ese puente, a propósito:

- Si lo expusiera, la web escondería el selector de módulos, que es justo lo único que esta
  app viene a ofrecer.
- Y Time Tracker creería que puede capturar pantallas desde aquí, sin que haya nada al otro
  lado que las tome.

Dentro de esta ventana, Time Tracker se comporta **exactamente como en una pestaña del
navegador**. Quien tenga que cronometrar con capturas sigue usando su cliente.

## Probarla

```bash
cd desktop
npm install
npm start
```

Se abre la ventana contra el sitio en producción. Si no hay sesión, aparece el login.

### Pestañas (1.7.0, beta, solo admins)

Si el sitio dijo que la sesión es de un admin (`/api/escritorio/captura`), el siguiente arranque abre con una barra de
pestañas arriba: Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+1..9, arrastrar para reordenar, máximo 6. La primera
(principal) no se cierra y es la única con avisos, sonido y notificaciones. **Las de fondo siguen vivas (1.7.4)**: no se
descargan ni se frenan sus temporizadores, así que al volver están como se dejaron. Solo si a la PC le queda menos de 1 GB
de memoria libre se descarga la que lleve más tiempo sin usarse (una hora o más), de una en una. Las URLs se guardan en `pestanas.json`. Se apagan con ⏻ en la barra y se encienden con
Ctrl+Shift+T. Sin admin, la app es la de siempre (sin barra y sin preload). La lógica está en `pestanas.js`.

Para probar en local sin tocar la app instalada: `RTG_USERDATA=<carpeta> RTG_SITIO=http://localhost:3000 npm start`
(`RTG_PESTANAS=1` fuerza las pestañas). Esas variables no hacen nada en la app instalada.

## Compilar el instalador

```bash
cd desktop
npm run dist
```

Deja `desktop/dist/RTG Hub Setup 1.0.0.exe` — unos 78 MB, porque el instalador trae Electron
entero (el sitio no, ese se carga en vivo). Es un instalador NSIS **por usuario** (no pide permisos de
administrador), con acceso directo en el escritorio y en el menú de inicio.

### El icono

`build/icon.ico` — el logo "iF" de iFloor (i blanca, F naranja, fondo azul marino), el mismo
de `public/icon.svg`, de donde sale todo con `node scripts/icons/genera-iconos.mjs`.

La fuente legible es `build/icon.svg`. El `.ico` se genera de ahí y lleva **seis tamaños
dentro** (16 a 256): Windows usa el pequeño en la barra de tareas y el grande en el
escritorio, y con un solo tamaño el que no encaja se ve escalado y sucio.

Si algún día cambia el diseño, se edita el `.svg` y se vuelve a generar el `.ico` con los
mismos seis tamaños.

### Firma

El `.exe` no va firmado. Windows SmartScreen mostrará *"Windows protegió su PC"* la primera
vez, y hay que pulsar **Más información → Ejecutar de todas formas**. Se quita comprando un
certificado de firma de código; hasta entonces, conviene avisarlo al repartir el instalador
para que nadie crea que es un virus y lo borre.

## Detalles de la ventana

- **Una sola por máquina.** Abrir el acceso directo dos veces enfoca la que ya está.
- **Recuerda su tamaño y posición**, y si estaba maximizada.
- **Los enlaces de fuera abren en el navegador del sistema.** Esta ventana no tiene barra de
  direcciones ni botón de atrás: si un enlace a Google Maps se abriera aquí dentro, la
  persona se quedaría sin forma de volver.
- **Sin conexión** sale un aviso con un botón de reintentar, no una página en blanco con un
  error de Chromium.
- **F5** o **Ctrl+R** recarga. **Ctrl+Shift+I** abre las herramientas de desarrollo, para dar
  soporte a distancia.
- La página **no tiene acceso a Node** (`nodeIntegration: false`, `contextIsolation: true`,
  `sandbox: true`). Esta ventana carga un sitio remoto; sin eso, un día malo en la web sería
  un día malo en el ordenador de quien la abrió.

## Capturas de pantalla (desde la 1.5.0)

Las pantallas con datos que no deben salir en una foto —**Quote Builder, RR. HH., ERP y Clientes**— se
muestran **en negro en capturas y grabaciones** mientras la ventana está en una de ellas. En el resto del
hub no se protege, a propósito: el cliente de Time Tracker toma capturas para los registros de pago, y si
todo el hub saliera en negro, cronometrar desde aquí no serviría.

La lista de rutas está en `protegidas.js` (`RUTAS_PROTEGIDAS`). Es la misma que la de la
web (`src/lib/pantallas-protegidas.ts`); la prueba `src/lib/desktop-protegidas.test.ts` falla si se separan. Si se
añade una app sensible, se pone en las dos. La protección se decide en cada navegación y en cada cambio de
ruta sin recargar (`did-navigate` y `did-navigate-in-page`).

**Admins exentos (1.6.3):** tras cada navegación completa la ventana pregunta a `/api/escritorio/captura` con las cookies de la sesión; si contesta `{admin: true}` (admin real, sin suplantar) no se protege. Cualquier fallo protege.

Limitación: es la protección que Windows ofrece para ventanas. Evita las capturas normales y las grabaciones
de pantalla; no impide una foto con otro teléfono.

## Actualizar la app (no el sitio)

El sitio se actualiza solo. **Desde la 1.2.0 (D-811) la cáscara también**: `electron-updater`
pregunta a `https://rtg-hub.vercel.app/api/desktop-update/latest.yml` a los 15 s de abrir y cada
4 horas; si hay una versión más nueva la baja en silencio y la instala al cerrar (o ya, si la
persona acepta «Reiniciar ahora»). La 1.1.1 y anteriores no lo llevan, pero sí cargan la web: la web
les enseña «RTG Hub tiene versión nueva · Actualizar» (D-813, `AvisoDeEscritorio`), el botón abre el
instalador en el navegador del sistema (con `?d=<id del dispositivo>`, porque ese navegador no tiene
la sesión), y el instalador es de un clic (`oneClick`, `runAfterFinish`): al abrirlo se instala solo
encima de la vieja y abre la nueva. Nadie va a la tienda; quien esté allí pulsa dos veces.

Publicar una versión nueva:

```
cd desktop && npm install && npm run dist && cd ..
node --env-file=.env.local scripts/publica-desktop.mjs
```

Sube `latest.yml` y el instalador al almacén privado de Blob (los mismos de `/api/download/hub`),
con nombre estable. Siempre los dos juntos: el sha512 del yml tiene que ser el del exe que se
sirve, o la app descarta la descarga.

## Microsoft Store (paquete .appx)

`npm run dist:store` → `dist/iFloor-Store-<versión>.appx`. No cambia el instalador de siempre (`npm run dist`, nsis).

- La configuración está en `electron-builder.store.js` (parte de `package.json` y solo cambia el target a appx).
- **No se firma con nuestro .pfx**: Partner Center firma el paquete al publicarlo. No hace falta `CSC_LINK`.
- La identidad sale de Partner Center → la app → **Product management → Product identity**. Copiar a
  `store-identidad.json` (o a las variables `RTG_STORE_IDENTITY_NAME`, `RTG_STORE_PUBLISHER`,
  `RTG_STORE_PUBLISHER_DISPLAY_NAME`, que mandan sobre el archivo):
  - `Package/Identity/Name` → `identityName`
  - `Package/Identity/Publisher` (empieza por `CN=`) → `publisher`
  - `Package/Properties/PublisherDisplayName` → `publisherDisplayName`
  Ya están puestos los de iFloor, publicada (Store ID `9NGBSVQSDTK1`, en `tienda.js` → `STORE_PRODUCT_ID`). No se cambian: con otra identidad la Store rechaza la actualización.
- Dentro de la Store (`process.windowsStore === true`, ver `tienda.js`) la app no usa electron-updater (actualiza la
  Store), no instala el certificado propio (.cer) y no toca el arranque de Windows por el registro.
- **Se abre con Windows (1.7.6):** lo declara el manifiesto (`build/appx-extensiones.xml`, tarea `iFloorStartup`, que no se
  renombra). Según Microsoft: sin preguntar a la persona, después de abrir la app al menos una vez, y se apaga en
  Configuración → Aplicaciones → Inicio o en el Administrador de tareas; si la persona lo apaga, la app no puede volver a
  prenderlo. Qué pasa al **actualizar** desde una versión sin esa tarea no está documentado: se cuenta con que haga falta
  abrir iFloor una vez después de actualizar.
- **Con Windows abre escondida (1.7.7):** la tarea le pasa `--oculta` (`uap10:Parameters`, Windows 10 2004 o posterior; uno más
  viejo lo ignora y abre la ventana). La X no cierra: esconde la ventana junto al reloj para seguir avisando, y se sale con
  clic derecho en el icono → «Salir del todo». La lógica está en `bandeja.js`.
- Íconos de la Store: `build/appx/` (StoreLogo 50, Square44x44, Square150x150, Wide310x150), sacados de `build/icon.ico`.
- La versión del paquete es la de `package.json` (con un cuarto número que siempre es 0); cada envío sube de versión.
- El .appx es un paquete MSIX: `msstore publish --inputFile` pide .msix o .msixupload; el mismo archivo con la extensión `.msix` se abre bien con makeappx, pero la CLI no se ha probado con él. En un envío va uno solo, no los dos.
- **Clásica y Store en la misma PC:** son dos apps, las dos «iFloor», con la misma carpeta de datos (`%APPDATA%\RTG Hub`) y el mismo candado de instancia única: solo abre una a la vez, y abrir la segunda enfoca la primera. Desde la 1.7.6 las dos se abren con Windows y gana la que llegue primero. Hay que quedarse con una: se desinstala la clásica (no borra los datos). La de la Store la detecta (`clasica.js`, solo lee) y lo avisa como mucho una vez al día, con un botón a «Aplicaciones instaladas»; si la que está abierta es la clásica, la de la Store avisa y se cierra. El desinstalador clásico cierra todo `iFloor.exe`, también el de la Store: hay que volver a abrirlo.
