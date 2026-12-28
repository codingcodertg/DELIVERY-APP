"use strict";

// ============================================================
// RTG Hub — ventana de escritorio para Windows (D-166).
//
// Una ventana que abre el hub y ya. No trae el sitio dentro: lo carga en vivo, igual que la
// cáscara de Android de los choferes. Es la misma decisión y por el mismo motivo — cuando se
// despliega a Vercel, todo el mundo tiene el cambio sin reinstalar nada. Solo hay que volver
// a compilar esto si cambia el icono, el nombre o algo de esta ventana.
//
// ---------------------------------------------------------------------------
// Lo que esta app NO es
// ---------------------------------------------------------------------------
// **No es el cliente de Time Tracker.** Aquel expone `window.ttDesktop` y con eso hace dos
// cosas: captura pantallas y actividad, y **esconde el selector de módulos** (D-076), porque
// salir de /timetracker detiene la captura en silencio.
//
// Esta ventana no expone ese puente, a propósito y no por olvido:
//
//   · Si lo expusiera, la web escondería el selector de módulos — que es justo lo único que
//     esta app viene a ofrecer.
//   · Y Time Tracker creería que puede capturar pantallas desde aquí, sin que haya nada al
//     otro lado que las tome.
//
// O sea: dentro de esta ventana, Time Tracker se comporta exactamente como en una pestaña
// del navegador. Quien tenga que cronometrar con capturas sigue usando su cliente.
// ============================================================

const { app, BrowserWindow, WebContentsView, ipcMain, shell, Menu, Tray, Notification, dialog, net, powerMonitor, screen } = require("electron");
const { tamanoDeHija } = require("./ventana-hija.js");
const intentos = require("./intentos-actualizacion.js");
const { estadoControlInteligente } = require("./control-inteligente.js");
// Solo http/https/mailto/tel/sms/rcapp llegan al navegador del sistema (ver url-externa.js).
const { esUrlExterna } = require("./url-externa.js");
const { tituloDeLaVentana } = require("./titulo.js");
// 1.7.0: pestañas (experimental, solo admins). El estado vive en pestanas.js, que tiene pruebas.
const {
  LIMITE, nueva, cerrar, activar, vecina, porNumero, mover, actualiza, aDormir, paraGuardar, desdeGuardado,
  siguienteACargar, cabeOtra, dejaEnPausa, trasFallar, rotulo, TOPE_DE_CARGA_MS, REINTENTO_MS, ENTRE_CAIDAS_MS,
  tituloDePestana, vaAPestana, modoAlArrancar, pestanaDelDescanso, altoDeBarra,
} = require("./pestanas.js");
// D-1057: el programa se llama iFloor, pero sus datos (registro del dispositivo, sesión, ventana) siguen en la carpeta de
// siempre. Sin esto, cambiar el productName los movía a %APPDATA%\iFloor y cada PC tenía que volver a aprobarse.
app.setPath("userData", require("path").join(app.getPath("appData"), "RTG Hub"));
// Solo para probar en desarrollo (`npm start`), NUNCA en la app instalada: otra carpeta de datos (para no tocar la de
// la app real ni chocar con su instancia única), otro sitio (p. ej. un servidor local) y forzar el modo pestañas.
const DEV = !app.isPackaged ? process.env : {};
if (DEV.RTG_USERDATA) app.setPath("userData", DEV.RTG_USERDATA);
const DEV_ADMIN = DEV.RTG_PESTANAS === "1";
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { crearConfianza } = require("./origenes.js");
const { esProtegidaPara, esCookieDeSesion } = require("./protegidas.js");
// La actualización automática (D-811): `electron-updater` pregunta a nuestro sitio (`/api/desktop-update/latest.yml`)
// si hay una versión más nueva, la baja en silencio y la instala al cerrar —o ya, si la persona acepta—. Es lo que hace
// que esta app NO haya que reinstalarla a mano tienda por tienda a partir de la 1.2.0. La 1.1.1 no la lleva: esa sí
// se reinstala una vez.
const { autoUpdater } = require("electron-updater");
const { confiaEnCertificado, verificaActualizacion } = require("./certificado.js");
// Microsoft Store: la Store firma y actualiza; nada de electron-updater, .cer propio ni arranque por registro (tienda.js).
const { esTienda, enlaceTienda, INSTALADOR_MANUAL } = require("./tienda.js");
const TIENDA = esTienda();
const clasica = require("./clasica.js");
const bandeja = require("./bandeja.js");
const { AGENTE: AGENTE_DE_PANTALLA } = require("./pantalla.js");
const { instalaPantalla } = require("./pantalla-ventanas.js");
const { CABECERA, idDeMaquina, salNueva, machineGuidDe } = require("./dispositivo.js");
const { execFileSync, spawn } = require("node:child_process");

const { SITIO_ACTUAL, ORIGENES_PROPIOS } = require("./dominios.js");
const SITIO = DEV.RTG_SITIO || SITIO_ACTUAL;
const INICIO = `${SITIO}/home`;
const ORIGEN = new URL(SITIO).origin;

// Dónde se recuerda el tamaño de la ventana. En la carpeta de datos del usuario, que es la
// única que Windows garantiza escribible (junto a Program Files no lo es).
const ESTADO = () => path.join(app.getPath("userData"), "ventana.json");
// Y dónde vive la sal de la identidad de esta instalación (D-811). Nace la primera vez y no se toca.
const SAL = () => path.join(app.getPath("userData"), "dispositivo.json");
// 1.6.8: el tamaño de las ventanas que se abren desde el hub (la grabadora, etc.) y los intentos de actualización.
const ESTADO_HIJA = () => path.join(app.getPath("userData"), "ventana-hija.json");
const INTENTOS = () => path.join(app.getPath("userData"), "actualizacion-intentos.json");
// 1.7.0: pestañas: { activado, admin (última respuesta firme del sitio), urls, activa }.
const PESTANAS = () => path.join(app.getPath("userData"), "pestanas.json");
// 1.7.6, solo la de la Store: el día del último aviso de «hay dos iFloor» y el pid de la que está abierta (clasica.js).
const AVISO_CLASICA = path.join(app.getPath("userData"), "aviso-clasica.json");
const ABIERTA_TIENDA = path.join(app.getPath("userData"), "tienda-abierta.json");
// 1.7.7: si ya se explicó qué hace la X (bandeja.js).
const BANDEJA = () => path.join(app.getPath("userData"), "bandeja.json");
const leeJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const escribeJson = (f, v) => { try { fs.writeFileSync(f, JSON.stringify(v)); } catch { /* nunca rompe la app */ } };
const leePestanas = () => leeJson(PESTANAS()) || {};
const escribePestanas = (v) => escribeJson(PESTANAS(), v);

// 1.7.4: las pestañas de fondo no se frenan. Una vista descolgada es, para Chromium, una página oculta: sus temporizadores
// pasan a 1 por segundo y, al rato, a 1 por minuto (medido: un latido de 25 s salía cada 60 s, y el canal en vivo de
// Supabase necesita ese latido). Se quita ese freno con los interruptores de Chromium y NO con `backgroundThrottling: false`:
// medido en Electron 33, esa opción deja `document.hidden` en false para siempre, y de él dependen el aviso de descanso
// del fichaje y las consultas periódicas que callan con la pestaña oculta (gastarían Supabase en las seis a la vez).
// Solo en modo pestañas; tiene que ir antes de `ready`.
if (DEV_ADMIN || modoAlArrancar(leePestanas())) {
  app.commandLine.appendSwitch("disable-background-timer-throttling");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-features", "IntensiveWakeUpThrottling");
}

/**
 * El id de ESTA instalación en ESTA máquina (D-811): sha256 del MachineGuid de Windows más una sal propia. Va en la
 * cabecera `x-rtg-device` de cada petición a nuestro sitio, y es lo que Security registra como «app de escritorio».
 * Copiar la app a otra PC da otro id. Si el registro no se deja leer, se usa solo la sal (ver `dispositivo.js`).
 */
function idDeEstaInstalacion() {
  let sal = null;
  try { sal = JSON.parse(fs.readFileSync(SAL(), "utf8")).sal || null; } catch { /* primera vez */ }
  if (!sal) {
    sal = salNueva();
    try { fs.writeFileSync(SAL(), JSON.stringify({ sal, creada: new Date().toISOString() })); } catch { /* sin carpeta: el id cambia en cada arranque, y Security lo verá como otro dispositivo */ }
  }
  let guid = null;
  try {
    guid = machineGuidDe(execFileSync("reg", ["query", "HKLM\SOFTWARE\Microsoft\Cryptography", "/v", "MachineGuid"], { encoding: "utf8", windowsHide: true }));
  } catch { /* sin registro (no es Windows, o sin permiso): solo la sal */ }
  return idDeMaquina(guid, sal);
}

function leeEstado() {
  try {
    const s = JSON.parse(fs.readFileSync(ESTADO(), "utf8"));
    if (Number.isFinite(s.width) && Number.isFinite(s.height)) return s;
  } catch { /* primera vez, o fichero roto: se usan los valores por defecto */ }
  return { width: 1280, height: 860 };
}

// ---------------------------------------------------------------------------
// El color con el que nace la ventana (D-226)
// ---------------------------------------------------------------------------
// Estaba fijo en `#0f151d`, el `--paper` del tema OSCURO, copiado del cliente de Time
// Tracker — donde sí aplica, porque aquel arranca en oscuro a propósito (D-080). **Aquí no**:
// el script de pre-pintado del hub (`layout.tsx`) elige oscuro solo si existe
// `window.ttDesktop`, que lo inyecta un `preload` que esta ventana **no tiene**. Así que el
// hub arranca en claro y la ventana lo enmarcaba en negro: parpadeo al abrir, y negro en
// cualquier zona que la web no llegue a pintar.
//
// Los dos valores son los `--paper` de `globals.css`, para que el marco y la página sean el
// mismo color y no haya costura.
const PAPEL = { light: "#f4f6f9", dark: "#0f151d" };

/**
 * El tema con el que se pinta el marco: el que se vio la última vez.
 *
 * El proceso principal no puede leer el `localStorage` de la página antes de crearla, y sin
 * `preload` tampoco hay puente. Así que se recuerda: tras cargar, se lee lo que la página
 * decidió y se guarda para el **próximo** arranque, igual que ya se recuerda el tamaño. La
 * primera vez sale claro, que es lo que pinta el script de pre-pintado sin preferencia
 * guardada; a partir de ahí, el marco acompaña a quien haya elegido oscuro.
 */
function temaRecordado() {
  try {
    const s = JSON.parse(fs.readFileSync(ESTADO(), "utf8"));
    return s.theme === "dark" ? "dark" : "light";
  } catch { return "light"; }
}

function guardaEstado(win) {
  try {
    if (win.isDestroyed() || win.isMinimized()) return;
    const b = win.getBounds();
    // Se conserva el tema recordado: `guardaEstado` escribe el fichero entero y sin esto
    // borraría lo que aprendió `did-finish-load`.
    fs.writeFileSync(ESTADO(), JSON.stringify({ ...b, maximized: win.isMaximized(), theme: temaRecordado() }));
  } catch { /* que no se recuerde el tamaño no es motivo para romper nada */ }
}

/**
 * Abrir al iniciar Windows (dueño, 11 nov: «que el RTG Hub haga launch on startup»). Se prende UNA vez, la primera
 * vez que corre esta versión; luego manda lo que la persona elija en Configuración de Windows → Aplicaciones →
 * Inicio (si lo apaga ahí, no se lo volvemos a prender). Solo en la app instalada, no con `npm start`.
 * La de la Microsoft Store también se abre con Windows (1.7.6), pero lo declara su manifiesto y no pasa por aquí.
 */
const ARRANQUE = () => path.join(app.getPath("userData"), "arranque.json");
function abrirAlIniciarLaPrimeraVez() {
  if (!app.isPackaged || process.platform !== "win32" || TIENDA) return;
  const previo = leeJson(ARRANQUE());
  if (previo && previo.decidido) {
    // 1.7.7: el arranque que ya existe pasa a abrir la app escondida, una vez, sin prender lo que la persona apagó.
    if (previo.oculta) return;
    try {
      for (const x of bandeja.arranquesPorArreglar(app.getLoginItemSettings().launchItems)) app.setLoginItemSettings(x);
      fs.writeFileSync(ARRANQUE(), JSON.stringify({ ...previo, oculta: true }));
    } catch { /* se intenta otra vez al siguiente arranque */ }
    return;
  }
  try {
    app.setLoginItemSettings({ openAtLogin: true, args: [bandeja.OCULTA] });
    fs.writeFileSync(ARRANQUE(), JSON.stringify({ decidido: true, oculta: true, cuando: new Date().toISOString() }));
  } catch { /* sin permiso o sin carpeta: se intenta otra vez al siguiente arranque */ }
}

/**
 * 1.7.6, solo la de la Store: si también está el iFloor clásico, se avisa (una vez al día) y se ofrece abrir
 * «Aplicaciones instaladas». Nunca desinstala nada. `abierta`: la clásica tiene el candado y esta no puede abrir.
 */
async function avisaSiHayClasica(abierta) {
  if (!TIENDA || !clasica.tocaAvisar(leeJson(AVISO_CLASICA))) return;
  const hay = clasica.detectaClasica();
  if (!hay) return;
  // Se apunta ANTES de enseñarlo; si no se puede apuntar, no se enseña (saldría en cada arranque).
  try { fs.writeFileSync(AVISO_CLASICA, JSON.stringify({ dia: clasica.diaDe(new Date()) })); } catch { return; }
  const opciones = { type: "info", noLink: true, defaultId: 0, cancelId: 1, ...clasica.avisoClasica({ idioma: app.getLocale(), nombre: hay.nombre, abierta }) };
  const [win] = BrowserWindow.getAllWindows();
  const { response } = await (win ? dialog.showMessageBox(win, opciones) : dialog.showMessageBox(opciones));
  if (response === 0) await shell.openExternal(clasica.APPS_INSTALADAS);
}

// 1.7.7: la bandeja. `muestraVentana` lo pone crearVentana; `saliendo` es «Salir del todo», instalar, o Windows apagándose.
let icono = null;   // sin esta referencia el recolector se lleva el icono
let muestraVentana = () => {};
let saliendo = false;
app.on("before-quit", () => { saliendo = true; });
// El instalador propio tiene que decirle a Windows quién es, con el mismo id de su acceso directo, o Windows no enseña sus
// avisos. La de la Store ya lo trae en el paquete.
if (!TIENDA && app.isPackaged && process.platform === "win32") app.setAppUserModelId("net.rdztilegroup.hub");

function ponIcono() {
  const t = bandeja.textos(app.getLocale());
  try {
    icono = new Tray(path.join(__dirname, "build", "icon.ico"));
    icono.setToolTip(t.pista);
    icono.setContextMenu(Menu.buildFromTemplate([
      { label: t.abrir, click: () => muestraVentana() },
      { type: "separator" },
      { label: t.salir, click: () => app.quit() },
    ]));
    icono.on("click", () => muestraVentana());
  } catch { icono = null; /* sin icono, la X cierra como siempre */ }
}

/** Una sola ventana por máquina: abrir el acceso directo dos veces enfoca la que ya está. */
const unica = app.requestSingleInstanceLock();
if (!unica && TIENDA && !clasica.loTieneLaTienda(leeJson(ABIERTA_TIENDA))) {
  // El candado lo tiene la clásica (que ya se enfocó sola): se avisa si toca y se cierra. Chromium trabaja en una carpeta
  // aparte para no tocar la sesión de la que está abierta.
  app.setPath("sessionData", path.join(app.getPath("temp"), "ifloor-aviso"));
  app.whenReady().then(() => avisaSiHayClasica(true)).catch(() => undefined).finally(() => app.quit());
} else if (!unica) {
  app.quit();
} else {
  if (TIENDA) {
    escribeJson(ABIERTA_TIENDA, { pid: process.pid });
    app.on("will-quit", () => { try { fs.unlinkSync(ABIERTA_TIENDA); } catch { /* ya no está */ } });
  }
  app.on("second-instance", (_e, argv) => { if (!argv.includes(bandeja.OCULTA)) muestraVentana(); });
  app.whenReady().then(() => {
    abrirAlIniciarLaPrimeraVez();
    ponIcono();
    const oculta = !!icono && process.argv.includes(bandeja.OCULTA);
    crearVentana({ oculta });
    // 1.6.6: confiar en el certificado de firma de RTG; nunca frena la app (ver certificado.js).
    if (!TIENDA) setTimeout(() => { confiaEnCertificado({ userData: app.getPath("userData") }).catch(() => undefined); }, 8000);
    if (TIENDA) setTimeout(() => { cuandoSeVea(() => { avisaSiHayClasica(false).catch(() => undefined); }); }, 5000);
  });
  app.on("window-all-closed", () => app.quit());
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) crearVentana();
  });
}

// Barra de título integrada (como Chrome) solo en Windows.
const OVERLAY = process.platform === "win32";
const ALTO_BARRA = 34;

/** Los diálogos esperan a que haya ventana: escondida, saldrían solos en medio de la pantalla. */
let cuandoSeVea = (f) => f();

function crearVentana({ oculta = false } = {}) {
  const previo = leeEstado();
  // 1.7.0: pestañas (experimental, solo admins). Se decide al arrancar con lo último que dijo el sitio (ver
  // pestanas.js → modoAlArrancar). Sin pestañas, todo es exactamente como en la 1.6.9: el hub vive en la propia
  // ventana y no hay preload. Con pestañas, la ventana pinta la BARRA (un fichero local, con su preload) y cada
  // pestaña del hub es una WebContentsView debajo, en la misma sesión (no se vuelve a entrar).
  const conf = leePestanas();
  const conPestanas = DEV_ADMIN || modoAlArrancar(conf);

  const win = new BrowserWindow({
    ...previo,
    // 1.7.7: con Windows abre sin ventana. `paintWhenInitiallyHidden: false`: la página sabe que está oculta y gasta menos.
    ...(oculta ? { show: false, paintWhenInitiallyHidden: false } : {}),
    minWidth: 900,
    minHeight: 600,
    title: "RTG Hub by iFloor",
    backgroundColor: conPestanas ? "#152238" : PAPEL[temaRecordado()],
    icon: path.join(__dirname, "build", "icon.ico"),
    // La barra de menú de Electron (Archivo/Editar/Ver…) no pinta nada aquí: la navegación
    // vive dentro de la web. Se quita, pero los atajos de recargar y de las herramientas
    // siguen existiendo abajo, porque un soporte remoto sin recargar es un soporte a ciegas.
    autoHideMenuBar: true,
    // Como Chrome: con pestañas en Windows no hay barra de título aparte; la barra de pestañas ES la barra de título
    // y los botones de minimizar/maximizar/cerrar del sistema se pintan encima, a la derecha, en la misma fila.
    // macOS y Linux siguen con su marco de siempre.
    ...(conPestanas && OVERLAY ? {
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#152238", symbolColor: "#ffffff", height: ALTO_BARRA },
    } : {}),
    webPreferences: {
      // Sin acceso a Node desde la página. Esta ventana carga un sitio remoto: si mañana ese
      // sitio sirviera algo comprometido, `nodeIntegration` convertiría un problema web en
      // un problema del ordenador de quien lo abrió.
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: true,
      // Solo en modo pestañas, y solo para la barra (fichero local). El hub nunca lleva preload.
      ...(conPestanas ? { preload: path.join(__dirname, "pestanas-preload.js") } : {}),
    },
  });
  // D-1085: el programa es iFloor y lo que abre es RTG Hub: la barra dice «RTG Hub by iFloor». El sitio sigue poniendo
  // su propio título («RTG Hub | Order & Dispatch»); aquí solo se le añade la firma, sin tocar la web.
  win.on("page-title-updated", (e, titulo) => {
    e.preventDefault();
    if (!conPestanas) win.setTitle(tituloDeLaVentana(titulo));
  });
  // Maximizar enseña la ventana: si nace escondida, se hace al abrirla.
  let vista = !oculta;
  win.once("show", () => { vista = true; });
  if (previo.maximized) { if (oculta) win.once("show", () => win.maximize()); else win.maximize(); }
  Menu.setApplicationMenu(null);

  // El agente de usuario dice qué es esto, igual que hace la cáscara de Android. `RTGHub/`, no `RDZHub/` (D-225):
  // en `src/` solo se mira para saber que es la app de escritorio y qué versión.
  const ua = `${win.webContents.getUserAgent()} RTGHub/${app.getVersion()} ${AGENTE_DE_PANTALLA}`;

  let instalando = false;   // D-1085: ver instalaYa, más abajo
  const sesion = win.webContents.session;
  const confianza = crearConfianza(ORIGEN, ORIGENES_PROPIOS);
  const esNuestro = (u) => confianza.esNuestro(u);

  // ---------------------------------------------------------------------------
  // Pestañas (1.7.0)
  // ---------------------------------------------------------------------------
  // `principal` es el webContents del hub que hace de «la ventana de siempre»: avisos, notificaciones, fichaje,
  // vigilancia de red, tema y ventanas hijas cuelgan de él. Sin pestañas es `win.webContents`.
  let estado = null;            // estado de pestanas.js (solo con pestañas)
  const vistas = new Map();     // id → WebContentsView
  let plegado = false;          // el sitio dijo «no es admin»: una sola vista a pantalla completa, sin barra
  let descanso = false;         // 1.7.1: hay pantalla de bloqueo del almuerzo: sin barra, sin cambiar de pestaña
  let aviso = null;
  let principal = win.webContents;
  const hubs = () => (conPestanas ? [...vistas.values()].map((v) => v.webContents) : [win.webContents]).filter((w) => !w.isDestroyed());
  // ---- La bandeja (1.7.7, bandeja.js) ----
  const textos = bandeja.textos(app.getLocale());
  // No sirve `isVisible()`: en Electron 33 también es false con la ventana solo minimizada.
  let escondida = oculta;
  win.on("show", () => { escondida = false; });
  cuandoSeVea = (f) => { if (win.isDestroyed()) return; if (!escondida) f(); else win.once("show", () => f()); };
  muestraVentana = (id = null) => {
    if (win.isDestroyed()) return;
    // Al mostrar una ventana escondida, Electron 33 le quita la protección de capturas (electron#45844, medido en la 33.4.11).
    // Se muestra transparente, se vuelve a proteger y entonces se ve.
    const tapada = escondida;
    if (tapada) win.setOpacity(0);
    try {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (conPestanas && id != null && estado && estado.activa !== id) accion({ tipo: "activar", id });
      aplicaTodas();
    } finally { if (tapada) win.setOpacity(1); }
  };
  /** ¿Está abierto Time Tracker en alguna página? Una que no contesta en 1 s no frena el cierre. */
  const hayCronometro = () => Promise.all(hubs().map((w) => Promise.race([
    w.executeJavaScript("!!window.__rtgSanarEscucha", true).catch(() => false),
    new Promise((ok) => setTimeout(() => ok(false), 1000)),
  ]))).then((r) => r.includes(true));
  const esconde = () => { guardaEstado(win); escondida = true; win.hide(); };
  let cerrando = false;
  const cierraOEsconde = async () => {
    if (cerrando) return;
    cerrando = true;
    try {
      const c = leeJson(BANDEJA()) || {};
      const que = bandeja.alCerrar({ hayBandeja: !!icono, saliendo, cronometro: await hayCronometro(), explicado: !!c.explicado });
      if (win.isDestroyed()) return;
      if (que === "cerrar") { app.quit(); return; }
      if (que === "ocultar") { esconde(); return; }
      const { response } = await dialog.showMessageBox(win, { type: "info", noLink: true, defaultId: 0, cancelId: que === "preguntar" ? 2 : 0, ...(que === "preguntar" ? textos.cronometro : textos.explica) });
      if (que === "explicar") escribeJson(BANDEJA(), { ...(leeJson(BANDEJA()) || {}), explicado: true });
      if (win.isDestroyed() || response === 2) return;
      if (response === 1) app.quit(); else esconde();
    } finally { cerrando = false; }
  };
  win.on("close", (e) => {
    if (saliendo || !icono) return;
    e.preventDefault();
    cierraOEsconde().catch(() => undefined);
  });
  win.on("session-end", () => { saliendo = true; });
  // Sin sesión no hay avisos: lo dice el icono, y con la ventana escondida se avisa una vez al día (bandeja.tocaRecordar).
  let fuera = false, recordado = null, recordatorio = null;
  const recuerda = (alArrancar) => {
    const ahora = new Date();
    if (!bandeja.tocaRecordar({ escondida, fuera, recordado, ahora, alArrancar }) || !Notification.isSupported()) return;
    recordado = clasica.diaDe(ahora);
    recordatorio = new Notification({ ...textos.sinSesion, icon: path.join(__dirname, "build", "icon.ico") });
    recordatorio.on("click", () => muestraVentana());
    recordatorio.show();
  };
  let primera = oculta;
  const miraSesion = (url) => {
    try { fuera = new URL(url).pathname.startsWith("/login"); } catch { return; }
    if (icono) icono.setToolTip(fuera ? textos.pistaSinSesion : textos.pista);
    recuerda(primera);
    primera = false;
  };
  const relojDeSesion = setInterval(() => recuerda(false), Number(DEV.RTG_RECUERDA_MS) || 15 * 60_000);
  win.on("closed", () => clearInterval(relojDeSesion));
  const wcActivo = () => {
    if (!conPestanas) return win.webContents;
    const v = vistas.get(estado.activa);
    return v && !v.webContents.isDestroyed() ? v.webContents : principal;
  };
  const urlVisible = () => {
    if (!conPestanas) return win.webContents.getURL();
    const v = vistas.get(estado.activa);
    const p = estado.pestanas.find((x) => x.id === estado.activa);
    return (v && !v.webContents.isDestroyed() && v.webContents.getURL()) || (p && p.url) || "";
  };

  // ---------------------------------------------------------------------------
  // Capturas: en negro solo en las pantallas con datos sensibles (1.5.0)
  // ---------------------------------------------------------------------------
  // `setContentProtection` hace que la ventana salga en negro en capturas y grabaciones. Se enciende solo en las rutas
  // de `protegidas.js` y se apaga al salir de ellas. El admin real queda exento (dueño, 2026-12-01). Lo pregunta el
  // proceso principal al sitio con las cookies de la sesión (`/api/escritorio/captura`), no a la página. Primero se
  // protege según la ruta (falla cerrado) y, si el sitio contesta que es admin, se quita. Con pestañas, manda la URL de
  // la pestaña ACTIVA (la ventana es una sola).
  let esAdmin = false;
  let consulta = 0;
  // 1.6.4: si la pregunta falla por red, se reintenta sola a los 2, 5, 15 y 30 s. Sigue fallando cerrado.
  const ESPERAS = [2000, 5000, 15000, 30000];
  let reintento = null;
  const preguntaAdmin = (intento = 0) => {
    const n = ++consulta;
    if (reintento) { clearTimeout(reintento); reintento = null; }
    return sesion
      .fetch(`${ORIGEN}/api/escritorio/captura`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("http " + r.status))))
      .then((d) => ({ si: d && d.admin === true, red: false }))
      .catch(() => ({ si: false, red: true }))
      .then(({ si, red }) => {
        if (n !== consulta) return;
        esAdmin = si;
        // 1.7.0: solo una respuesta FIRME (no un fallo de red) cambia el modo pestañas.
        if (!red) alSaberSiEsAdmin(si);
        if (red && intento < ESPERAS.length) {
          reintento = setTimeout(() => {
            preguntaAdmin(intento + 1).then(aplicaTodas);
          }, ESPERAS[intento]);
        }
      });
  };
  const aplica = (w, url) => { if (!w.isDestroyed()) w.setContentProtection(esProtegidaPara(url, esAdmin)); };
  const hijas = new Set();
  const aplicaTodas = () => {
    aplica(win, urlVisible());
    for (const h of hijas) aplica(h, h.isDestroyed() ? "" : h.webContents.getURL());
  };
  // 1.7.7: cada vez que una ventana se muestra o cambia de estado se protege otra vez (ver muestraVentana). Electron no
  // guarda el valor anterior: ponerle el mismo sirve.
  const reprotege = (w, url) => { for (const ev of ["show", "restore", "maximize", "unmaximize"]) w.on(ev, () => aplica(w, url())); };
  reprotege(win, urlVisible);
  // Olvida la respuesta, protege TODAS las ventanas (principal e hijas) y vuelve a preguntar.
  const reevalua = () => {
    esAdmin = false;
    aplicaTodas();
    preguntaAdmin().then(aplicaTodas);
  };
  sesion.cookies.on("changed", (_e, cookie) => {
    if (cookie && esCookieDeSesion(cookie.name)) reevalua();
  });

  // La identidad de la instalación (D-811), en una cabecera que SOLO esta app pone, y solo hacia nuestro sitio.
  const idInstalacion = idDeEstaInstalacion();
  sesion.webRequest.onBeforeSendHeaders((detalles, callback) => {
    const requestHeaders = { ...detalles.requestHeaders };
    if (esNuestro(detalles.url)) requestHeaders[CABECERA] = idInstalacion;
    callback({ requestHeaders });
  });

  // Compartir pantalla en el chat: siempre con el selector de la app, y con su aviso flotante mientras dure.
  instalaPantalla({ win, sesion, esNuestro, idioma: app.getLocale() });

  // 1.7.0: avisos y notificaciones solo desde UNA pestaña (la principal). Las demás no pueden pedir ni mostrar
  // notificaciones del sistema, y van silenciadas (ver `creaVista`). Sin pestañas no se instala nada aquí.
  if (conPestanas) {
    const callada = (wc) => !!wc && !plegado && wc !== principal && hubs().includes(wc);
    sesion.setPermissionRequestHandler((wc, permiso, cb) => cb(!(permiso === "notifications" && callada(wc))));
    sesion.setPermissionCheckHandler((wc, permiso) => !(permiso === "notifications" && callada(wc)));
  }

  // ---------------------------------------------------------------------------
  // Lo que se cuelga de cada página del hub (la ventana de siempre, o cada pestaña)
  // ---------------------------------------------------------------------------
  const preguntaSinConexion = (wc, { esPrincipal, id, url, motivo }) => {
    dialog.showMessageBox(win, {
      type: "warning",
      title: "Sin conexión",
      message: "No se pudo abrir RTG Hub.",
      detail: `Revise su conexión a internet y vuelva a intentarlo.\n\n(${motivo})\n${url}`,
      buttons: ["Reintentar", "Cerrar"],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => {
      if (wc.isDestroyed()) return;
      if (response === 0) wc.loadURL(esPrincipal ? INICIO : (url || INICIO), { userAgent: ua });
      else if (esPrincipal || !conPestanas) win.close();
      else accion({ tipo: "cerrar", id });
    });
  };
  const cablea = (wc, { esPrincipal, id = null }) => {
    wc.setUserAgent(ua);
    wc.on("did-navigate", () => reevalua());
    // Al entrar sin recargar a una pantalla protegida sin saber aún que es admin, se vuelve a preguntar.
    wc.on("did-navigate-in-page", (_e, url) => {
      aplicaTodas();
      if (!esAdmin && esProtegidaPara(url, false)) preguntaAdmin().then(aplicaTodas);
    });
    wc.on("did-finish-load", () => aplicaTodas());

    if (esPrincipal) {
      wc.on("did-navigate", (_e, url) => miraSesion(url));   // una carga que falla no pasa por aquí
      wc.on("did-navigate-in-page", (_e, url, esMarco) => { if (esMarco !== false) miraSesion(url); });
      // Las ventanas que se abren desde la app (window.open de una ruta nuestra con medidas) siguen la regla de
      // capturas; si no, abrir una cotización en ventana aparte se saltaría el negro.
      wc.on("did-create-window", (hija) => {
        hijas.add(hija);
        hija.on("closed", () => hijas.delete(hija));
        // 1.6.8: se recuerda el tamaño que la persona le dé, para la próxima ventana así.
        const guardaHija = () => {
          try {
            if (hija.isDestroyed() || hija.isMinimized() || hija.isMaximized() || hija.isFullScreen()) return;
            escribeJson(ESTADO_HIJA(), hija.getBounds());
          } catch { /* que no se recuerde no rompe nada */ }
        };
        hija.on("resized", guardaHija);
        hija.on("moved", guardaHija);
        hija.on("close", guardaHija);
        const protegeHija = (url) => aplica(hija, url);
        reprotege(hija, () => hija.webContents.getURL());
        protegeHija(hija.webContents.getURL());
        hija.webContents.on("did-navigate", () => reevalua());
        hija.webContents.on("did-navigate-in-page", (_e, url) => protegeHija(url));
      });
      // Se guarda el tema que la página acabó usando, para que el marco del PRÓXIMO arranque nazca del color correcto.
      wc.on("did-finish-load", () => {
        wc.executeJavaScript("document.documentElement.getAttribute('data-theme')", true)
          .then((tema) => {
            if (tema !== "dark" && tema !== "light") return;
            try {
              const s = JSON.parse(fs.readFileSync(ESTADO(), "utf8"));
              if (s.theme !== tema) fs.writeFileSync(ESTADO(), JSON.stringify({ ...s, theme: tema }));
            } catch { /* aún no hay fichero de estado: lo escribirá `guardaEstado` al cerrar */ }
          })
          .catch(() => undefined);
      });
      // La primera carga la inicia esta app hacia su propia URL de inicio, así que si termina en otro origen es porque
      // **nuestro** dominio redirigió allí (D-225). Se aprende una sola vez: ver `origenes.js`.
      wc.once("did-navigate", (_e, url) => {
        const nuevo = confianza.aprendeDeLaPrimeraCarga(url);
        if (nuevo) console.log(`[RTG Hub] el sitio redirige a ${nuevo}; se añade a los orígenes propios`);
      });
    }

    // Un enlace que no es nuestro sale al navegador SOLO si su esquema es http/https/mailto/tel. Cualquier otro se descarta.
    wc.setWindowOpenHandler(({ url, disposition, frameName }) => {
      // 1.7.7: tocaron un aviso. Solo saca la ventana al frente, y solo si lo pide una página nuestra.
      if (frameName === bandeja.AL_FRENTE) {
        if (esNuestro(url) && esNuestro(wc.getURL())) muestraVentana(id);
        return { action: "deny" };
      }
      if (esNuestro(url)) {
        // 1.7.0: con pestañas, un target=_blank o un Ctrl+clic hacia nuestro sitio abre una PESTAÑA (si cabe).
        if (conPestanas && !plegado && vaAPestana(disposition)) {
          abrePestana(url, { activar: disposition !== "background-tab", junto: id });
          return { action: "deny" };
        }
        // Las ventanas aparte (la grabadora, una cotización aparte) solo cuelgan de la principal, como hasta ahora.
        if (!esPrincipal) { if (conPestanas && !plegado) abrePestana(url, { activar: true, junto: id }); return { action: "deny" }; }
        // 1.6.8: una ventana nuestra nace con el último tamaño que se le dio, o con toda el área de trabajo.
        let tam = null;
        try {
          const area = screen.getDisplayMatching(win.getBounds()).workArea;
          tam = tamanoDeHija({ recordado: leeJson(ESTADO_HIJA()), area });
        } catch { /* sin pantalla que medir: el tamaño por defecto */ }
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            ...(tam || {}),
            minWidth: 600,
            minHeight: 400,
            autoHideMenuBar: true,
            backgroundColor: PAPEL[temaRecordado()],
            icon: path.join(__dirname, "build", "icon.ico"),
          },
        };
      }
      if (esUrlExterna(url)) shell.openExternal(url);
      return { action: "deny" };
    });

    wc.on("will-navigate", (e, url) => {
      if (esNuestro(url)) return;
      e.preventDefault();
      if (esUrlExterna(url)) shell.openExternal(url);
    });

    // Sin internet: se dice qué pasó y se ofrece reintentar. Con pestañas, primero se reintenta sola (fallaPestana).
    wc.on("did-fail-load", (_e, code, desc, url, esMarcoPrincipal) => {
      if (!esMarcoPrincipal || code === -3) return;   // -3 = navegación cancelada, no es un fallo
      // Escondida no se pregunta: se reintenta sola (al prender la PC la red suele tardar).
      if (escondida) {
        setTimeout(() => { if (!wc.isDestroyed()) wc.loadURL(esPrincipal ? INICIO : (url || INICIO), { userAgent: ua }); }, 15_000);
        return;
      }
      if (conPestanas) fallaPestana(id, url, desc || code);
      else preguntaSinConexion(wc, { esPrincipal, id, url, motivo: desc || code });
    });

    wc.on("before-input-event", (e, input) => atajos(e, input, wc));
    // Una página con cambios sin guardar no frena una instalación ya aceptada.
    // Al salir del todo se pregunta: sin esto, la página frenaría el cierre sin decir nada.
    wc.on("will-prevent-unload", (e) => {
      if (instalando) { e.preventDefault(); return; }
      if (!saliendo) return;
      muestraVentana(id);
      if (dialog.showMessageBoxSync(win, { type: "warning", noLink: true, defaultId: 0, cancelId: 0, ...textos.sinGuardar }) === 1) e.preventDefault();
      else saliendo = false;
    });
  };

  // Atajos mínimos, ya que no hay menú: recargar y abrir las herramientas para dar soporte. Con pestañas, además los de
  // Chrome. Sin pestañas, Ctrl+Shift+T le ofrece a un admin encenderlas (es el interruptor de vuelta).
  const atajos = (e, input, wc) => {
    if (input.type !== "keyDown") return;
    const k = (input.key || "").toLowerCase();
    const enBarra = conPestanas && wc === win.webContents;
    const destino = enBarra ? wcActivo() : wc;
    if (k === "f5" || (input.control && k === "r")) { destino.reload(); e.preventDefault(); return; }
    if (input.control && input.shift && k === "i") { destino.toggleDevTools(); e.preventDefault(); return; }
    if (!conPestanas) {
      if (input.control && input.shift && k === "t" && esAdmin) { e.preventDefault(); ofreceEncender(); }
      return;
    }
    if (plegado || descanso || enLogin() || !input.control || input.alt) return;
    if (k === "t" && !input.shift) { e.preventDefault(); accion({ tipo: "nueva" }); return; }
    if (k === "w" && !input.shift) { e.preventDefault(); accion({ tipo: "cerrar", id: estado.activa }); return; }
    if (k === "tab") { e.preventDefault(); accion({ tipo: "activar", id: vecina(estado, input.shift ? -1 : 1) }); return; }
    if (/^[1-9]$/.test(k) && !input.shift) {
      const id = porNumero(estado, Number(k));
      e.preventDefault();
      if (id != null) accion({ tipo: "activar", id });
    }
  };

  const reabre = () => {
    guardaEstado(win);
    guardaPestanas();
    app.relaunch();
    app.exit(0);
  };
  const ofreceEncender = () => {
    dialog.showMessageBox(win, {
      type: "question",
      title: "Pestañas (beta)",
      message: "¿Encender las pestañas?",
      detail: "Experimental, solo para administradores. La app se vuelve a abrir con una barra de pestañas arriba (Ctrl+T nueva, Ctrl+W cerrar, Ctrl+Tab cambiar). Se apagan con el botón ⏻ de la barra.",
      buttons: ["Encender y reabrir", "Cancelar"],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => {
      if (response !== 0) return;
      escribePestanas({ ...leePestanas(), activado: true, admin: true });
      reabre();
    });
  };

  // ---- Las vistas de las pestañas -------------------------------------------------------------------------------
  // Sin sesión (la pestaña principal está en /login) no hay pestañas: la barra solo enseña el título y no se puede
  // abrir ni cambiar de pestaña hasta entrar.
  const enLogin = () => {
    if (!estado) return false;
    const p = estado.pestanas.find((x) => x.principal) || estado.pestanas[0];
    try { return !!p && new URL(p.url).pathname.startsWith("/login"); } catch { return false; }
  };
  const pinta = () => {
    if (!conPestanas || win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send("pestanas:estado", { ...estado, pestanas: estado.pestanas.map((p) => ({ ...p, rotulo: rotulo(p) })), limite: LIMITE, aviso, plegado: plegado || enLogin(), descanso });
    const p = estado.pestanas.find((x) => x.id === estado.activa);
    win.setTitle(tituloDeLaVentana(p ? rotulo(p).texto : "RTG Hub"));
  };
  const coloca = () => {
    if (!conPestanas || win.isDestroyed()) return;
    const [ancho, alto] = win.getContentSize();
    // Sin barra de título aparte, la franja de arriba nunca se quita: si no, los botones de la ventana quedarían
    // encima del hub (plegado o descanso solo la dejan vacía, con el título).
    const arriba = OVERLAY ? ALTO_BARRA : altoDeBarra(ALTO_BARRA, { plegado, descanso });
    // Solo la activa está colgada de la ventana; las demás se descuelgan (Chromium las trata como ocultas y las
    // frena). Se descuelgan en vez de `setVisible(false)`: en Electron 33 una vista que vuelve de `setVisible(false)`
    // no se repintaba (medido al probar en local).
    const hijos = win.contentView.children;
    for (const [id, v] of vistas) {
      if (id === estado.activa) continue;
      if (hijos.includes(v)) win.contentView.removeChildView(v);
    }
    const v = vistas.get(estado.activa);
    if (v) {
      if (!win.contentView.children.includes(v)) win.contentView.addChildView(v);
      v.setBounds({ x: 0, y: arriba, width: ancho, height: Math.max(0, alto - arriba) });
    }
  };
  let guardado = null;
  function guardaPestanas() {
    if (!conPestanas || plegado || !estado) return;
    escribePestanas({ ...leePestanas(), ...paraGuardar(estado) });
  }
  const guardaPronto = () => { clearTimeout(guardado); guardado = setTimeout(guardaPestanas, 1000); };

  // ---- Cargar una pestaña y saber si cargó (1.7.7) ----
  // Antes una pestaña de fondo que fallaba se callaba y se quedaba en «Cargando…» para siempre, también al tocarla.
  const cargas = new Map();   // id → { intentos, caida, tope, otra }
  const cargaDe = (id) => { if (!cargas.has(id)) cargas.set(id, { intentos: 0, caida: 0, tope: null, otra: null }); return cargas.get(id); };
  const sueltaRelojes = (c) => { clearTimeout(c.tope); clearTimeout(c.otra); c.tope = c.otra = null; };
  const ponCarga = (id, carga) => { estado = actualiza(estado, id, { carga }); pinta(); };
  /** Empieza una carga de la app. El tope es solo hasta que el sitio contesta: nunca corta una página que ya se ve ni una descarga. */
  function vigilaCarga(id, url) {
    const c = cargaDe(id);
    sueltaRelojes(c);
    ponCarga(id, "cargando");
    c.tope = setTimeout(() => {
      const v = vistas.get(id);
      if (!v || v.webContents.isDestroyed()) return;
      fallaPestana(id, url, "el sitio no contesta");   // antes de parar: al parar, la página avisa de que «terminó»
      v.webContents.stop();
    }, TOPE_DE_CARGA_MS);
  }
  function recarga(id, url) {
    const v = vistas.get(id);
    const p = estado.pestanas.find((x) => x.id === id);
    if (!v || !p || v.webContents.isDestroyed()) return;
    // La principal, a INICIO hasta que haya abierto una vez (D-225); después, donde estaba.
    const destino = p.principal && !cargaDe(id).abrio ? INICIO : (esNuestro(url) ? url : p.url);
    vigilaCarga(id, destino);
    v.webContents.loadURL(destino, { userAgent: ua }).catch(() => undefined);
  }
  function fallaPestana(id, url, motivo) {
    const v = vistas.get(id);
    if (!v || v.webContents.isDestroyed() || win.isDestroyed()) return;
    const c = cargaDe(id);
    sueltaRelojes(c);
    const que = trasFallar({ intentos: c.intentos, activa: id === estado.activa && !escondida });
    if (que === "reintenta") {
      c.intentos += 1;
      ponCarga(id, "cargando");
      c.otra = setTimeout(() => recarga(id, url), REINTENTO_MS);
      return;
    }
    c.url = url;
    ponCarga(id, "fallo");
    if (que === "pregunta") preguntaSinConexion(v.webContents, { esPrincipal: v.webContents === principal, id, url, motivo });
  }
  /** Las que no cargaron, otra vez: al volver la red, o al tocar una. Escalonadas. */
  function reintentaFallidas(ids = estado.pestanas.filter((p) => p.carga === "fallo").map((p) => p.id)) {
    ids.forEach((id, i) => {
      const c = cargaDe(id);
      sueltaRelojes(c);
      c.intentos = 0;
      ponCarga(id, "cargando");
      c.otra = setTimeout(() => recarga(id, c.url), i * 2_000);
    });
  }

  const creaVista = (p) => {
    const v = new WebContentsView({
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: true },
    });
    v.setBackgroundColor(PAPEL[temaRecordado()]);
    vistas.set(p.id, v);
    const wc = v.webContents;
    if (p.principal) principal = wc;
    // Solo la principal suena (avisos, timbres). Las demás van en silencio siempre.
    else wc.setAudioMuted(true);
    cablea(wc, { esPrincipal: !!p.principal, id: p.id });
    wc.on("did-navigate", () => {
      const c = cargaDe(p.id);
      sueltaRelojes(c); c.abrio = true;
      if (estado.pestanas.some((x) => x.id === p.id && x.carga === "fallo")) ponCarga(p.id, "cargando");   // la abrió «Reintentar» o F5
    });
    wc.on("did-stop-loading", () => {
      const c = cargaDe(p.id);
      if (c.otra || !estado.pestanas.some((x) => x.id === p.id && x.carga === "cargando")) return;   // falló y espera su reintento
      sueltaRelojes(c); c.intentos = 0;
      ponCarga(p.id, null);
    });
    // La página se cayó (sin memoria, casi siempre). Se levanta una vez; si se cae otra vez enseguida, se dice.
    wc.on("render-process-gone", (_e, { reason }) => {
      if (reason === "clean-exit" || !vistas.has(p.id)) return;
      const c = cargaDe(p.id), ahora = Date.now();
      c.intentos = ahora - c.caida < ENTRE_CAIDAS_MS ? 1 : 0;
      c.caida = ahora;
      const suya = estado.pestanas.find((x) => x.id === p.id);
      fallaPestana(p.id, suya ? suya.url : p.url, "la página se cerró sola");
    });
    // Sin <title>, Chromium pone la dirección, y en su página de error, nada: se queda el nombre que tenía.
    wc.on("page-title-updated", (_e, t, explicito) => { if (explicito === false || !String(t || "").trim()) return; estado = actualiza(estado, p.id, { titulo: tituloDePestana(t) }); pinta(); });
    wc.on("page-favicon-updated", (_e, iconos) => {
      const ic = (iconos || []).find((u) => /^https?:/.test(u)) || null;
      estado = actualiza(estado, p.id, { icono: ic }); pinta();
    });
    const alNavegar = (url) => { const antes = enLogin(); estado = actualiza(estado, p.id, { url }); guardaPronto(); if (enLogin() !== antes) pinta(); };
    wc.on("did-navigate", (_e, url) => alNavegar(url));
    wc.on("did-navigate-in-page", (_e, url, esMarco) => { if (esMarco !== false) alNavegar(url); });
    vigilaCarga(p.id, p.principal ? INICIO : p.url);
    // La principal SIEMPRE arranca en INICIO: el origen de confianza se aprende solo de una navegación que inicia la app
    // (D-225), nunca de una URL leída de pestanas.json. Ya aprendido, se va a la URL guardada si sigue siendo nuestra.
    if (p.principal && p.url !== INICIO) {
      const guardada = p.url;
      wc.once("did-navigate", () => { if (esNuestro(guardada) && !wc.isDestroyed()) wc.loadURL(guardada, { userAgent: ua }); });
      wc.loadURL(INICIO, { userAgent: ua });
    } else {
      wc.loadURL(p.url, { userAgent: ua });
    }
    return v;
  };
  const quitaVista = (id) => {
    const v = vistas.get(id);
    if (!v) return;
    vistas.delete(id);
    if (cargas.has(id)) { sueltaRelojes(cargas.get(id)); cargas.delete(id); }
    estado = actualiza(estado, id, { carga: null });
    try { if (win.contentView.children.includes(v)) win.contentView.removeChildView(v); } catch { /* ya no estaba */ }
    try { if (!v.webContents.isDestroyed()) v.webContents.close(); } catch { /* ya cerrada */ }
  };

  function abrePestana(url, { activar: act = true, junto = null } = {}) {
    if (plegado || descanso || enLogin()) return;
    const r = nueva(estado, url, { activar: false, junto, ahora: Date.now() });
    if (r.lleno) { aviso = { texto: `Máximo ${LIMITE} pestañas: cierre una para abrir otra.`, cuando: Date.now() }; pinta(); return; }
    estado = r.estado;
    creaVista(estado.pestanas.find((p) => p.id === r.id));
    if (act) estado = activar(estado, r.id, Date.now());
    coloca(); pinta(); guardaPronto(); aplicaTodas();
    if (act) { const v = vistas.get(r.id); if (v) v.webContents.focus(); }
  }

  function accion(a) {
    if (!conPestanas || !a || plegado || descanso) return;
    if (a.tipo === "lista") { pinta(); return; }
    if (enLogin()) return;
    switch (a.tipo) {
      case "nueva": abrePestana(INICIO, { activar: true }); return;
      case "cerrar": {
        const id = Number(a.id);
        const antes = estado.pestanas.length;
        estado = cerrar(estado, id);
        if (estado.pestanas.length !== antes) quitaVista(id);
        break;
      }
      case "activar": {
        const id = Number(a.id);
        const p = estado.pestanas.find((x) => x.id === id);
        if (!p) return;
        estado = activar(estado, id, Date.now());
        if (!vistas.has(id)) creaVista({ ...p, dormida: false });   // estaba dormida: se vuelve a cargar
        else if (p.carga === "fallo") reintentaFallidas([id]);   // no se queda rota: tocarla la vuelve a pedir
        break;
      }
      case "mover": estado = mover(estado, Number(a.id), Number(a.destino)); break;
      case "apagar":
        dialog.showMessageBox(win, {
          type: "question",
          title: "Pestañas (beta)",
          message: "¿Apagar las pestañas?",
          detail: "La app se vuelve a abrir como siempre, en una sola ventana. Para encenderlas otra vez: Ctrl+Shift+T.",
          buttons: ["Apagar y reabrir", "Cancelar"],
          defaultId: 0,
          cancelId: 1,
        }).then(({ response }) => {
          if (response !== 0) return;
          guardaPestanas();
          escribePestanas({ ...leePestanas(), activado: false });
          reabre();
        });
        return;
      default: return;
    }
    // La que queda activa (p. ej. tras cerrar) puede estar dormida: se despierta.
    if (!vistas.has(estado.activa)) {
      const p = estado.pestanas.find((x) => x.id === estado.activa);
      estado = activar(estado, estado.activa, Date.now());
      if (p) creaVista({ ...p, dormida: false });
    }
    coloca(); pinta(); guardaPronto(); aplicaTodas();
    const v = vistas.get(estado.activa);
    if (v && !v.webContents.isDestroyed()) v.webContents.focus();
  }

  // El sitio dijo, en firme, si es admin. Sin pestañas: se apunta para el próximo arranque. Con pestañas y «no»
  // (salió y entró otra persona, o le quitaron el rol): se pliega ya a una sola vista a pantalla completa, sin barra,
  // y el próximo arranque ya es el de siempre.
  function alSaberSiEsAdmin(si) {
    const c = leePestanas();
    if (c.admin !== si) escribePestanas({ ...c, admin: si });
    // El sitio contesta «no» también sin sesión (al salir): si luego vuelve a decir «sí», se despliega otra vez.
    if (conPestanas && si && plegado) { plegado = false; coloca(); pinta(); return; }
    if (!conPestanas || si || plegado || DEV_ADMIN) return;
    plegado = true;
    for (const p of estado.pestanas) if (!p.principal) quitaVista(p.id);
    estado = activar({ ...estado, pestanas: estado.pestanas.filter((p) => p.principal) }, estado.pestanas[0].id, Date.now());
    coloca(); pinta();
    const v = vistas.get(estado.activa);
    if (v) v.webContents.focus();
  }

  if (conPestanas) {
    ipcMain.on("pestanas:accion", (ev, a) => { if (!win.isDestroyed() && ev.sender === win.webContents) accion(a); });
    win.webContents.on("before-input-event", (e, input) => atajos(e, input, win.webContents));
    // La barra no navega a ningún sitio ni abre ventanas.
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.loadFile(path.join(__dirname, "pestanas-barra.html"));
    estado = desdeGuardado(conf, esNuestro, INICIO);
    // Se carga la principal y la que estaba activa; las demás, solas y de una en una cuando esas terminen (la cola).
    creaVista(estado.pestanas[0]);
    const activa = estado.pestanas.find((p) => p.id === estado.activa);
    if (activa && !activa.principal) creaVista(activa);
    estado = activar(estado, estado.activa, Date.now());
    coloca();
    win.on("resize", coloca);
    win.on("maximize", coloca);
    win.on("unmaximize", coloca);
    win.on("restore", coloca);
    win.webContents.on("did-finish-load", pinta);
    win.on("focus", () => { const v = vistas.get(estado.activa); if (v && !v.webContents.isDestroyed()) v.webContents.focus(); });
    // La cola de las recuperadas. Sin sesión no se mueve: cada una iría a /login y perdería su dirección. Con la ventana
    // escondida tampoco: nadie las va a ver.
    const cola = setInterval(() => {
      if (plegado || descanso || escondida || enLogin() || !cargaDe(estado.pestanas[0].id).abrio) return;
      const id = siguienteACargar(estado);
      if (id == null) { if (!estado.pestanas.some((p) => p.porCargar)) clearInterval(cola); return; }
      if (!cabeOtra(os.freemem() / 1048576)) { estado = dejaEnPausa(estado); pinta(); return; }
      estado = actualiza(estado, id, { dormida: false, porCargar: false, ultimaVez: Date.now() });
      creaVista(estado.pestanas.find((p) => p.id === id));
    }, 2_000);
    // Las pestañas de fondo siguen vivas (1.7.4). Solo si a la PC le falta memoria se duerme (descarga) la más olvidada;
    // ver pestanas.js → aDormir. Se mira cada minuto.
    const sueno = setInterval(() => {
      if (plegado) return;
      const ids = aDormir(estado, Date.now(), os.freemem() / 1048576);
      if (!ids.length) return;
      // Una pestaña con el cronómetro de Time Tracker (`__rtgSanarEscucha`) no se duerme: dejaría de latir. Ni la que comparte pantalla.
      Promise.all(ids.map((id) => {
        const v = vistas.get(id);
        if (!v || v.webContents.isDestroyed()) return Promise.resolve([id, false]);
        return v.webContents.executeJavaScript("!!window.__rtgSanarEscucha || !!window.__ifloorPantalla", true).then((c) => [id, !!c]).catch(() => [id, false]);
      })).then((r) => {
        for (const [id, cronometro] of r) {
          if (cronometro || id === estado.activa || !vistas.has(id)) { estado = actualiza(estado, id, { ultimaVez: Date.now() }); continue; }
          quitaVista(id); estado = actualiza(estado, id, { dormida: true });
        }
        pinta();
      });
    }, 60_000);
    // 1.7.1: el bloqueo del almuerzo (FichajeDelHub, `[data-bloqueo-del-hub]`) vive dentro de una vista; la barra
    // y las demás pestañas quedaban fuera. Cada 1,5 s se mira qué vistas lo muestran: mientras haya, la vista que lo
    // tiene queda delante y tapa TODA la ventana (sin barra), y no se puede cambiar, abrir ni cerrar pestañas
    // (ni con la barra ni con atajos). Al volver del almuerzo, todo vuelve como estaba.
    let mirando = false;
    const vigilaDescanso = setInterval(() => {
      if (mirando || win.isDestroyed()) return;
      mirando = true;
      // Una que aún carga, o que se cayó, no contesta hasta terminar: no puede frenar a las demás.
      const muda = (id, wc) => wc.isDestroyed() || wc.isCrashed() || (wc.isLoadingMainFrame() && estado.pestanas.some((p) => p.id === id && p.carga === "cargando"));
      Promise.all([...vistas.entries()].map(([id, v]) => (muda(id, v.webContents)
        ? Promise.resolve([id, false])
        : v.webContents.executeJavaScript("!!document.querySelector('[data-bloqueo-del-hub]')", true).then((s) => [id, !!s]).catch(() => [id, false]))))
        .then((r) => {
          if (win.isDestroyed() || !estado) return;
          const objetivo = pestanaDelDescanso(estado, r.filter(([, s]) => s).map(([id]) => id));
          const ahora = objetivo != null;
          if (!ahora && !descanso) return;
          const cambia = ahora && objetivo !== estado.activa;
          if (ahora === descanso && !cambia) return;   // nada nuevo
          if (cambia) estado = activar(estado, objetivo, Date.now());
          descanso = ahora;
          coloca(); pinta();
          const v = vistas.get(estado.activa);
          if (v && !v.webContents.isDestroyed() && ahora) v.webContents.focus();
        })
        .finally(() => { mirando = false; });
    }, 1500);
    win.on("close", () => { clearTimeout(guardado); guardaPestanas(); });
    // Solo con `npm start`: para revisar el estado desde las herramientas de desarrollo. La app instalada no lo tiene.
    if (!app.isPackaged) global.__pestanas = () => ({ estado, vistas: [...vistas.keys()], plegado });
    win.on("closed", () => {
      clearInterval(sueno);
      clearInterval(cola);
      clearInterval(vigilaDescanso);
      for (const id of [...vistas.keys()]) quitaVista(id);
    });
  } else {
    cablea(win.webContents, { esPrincipal: true });
    win.loadURL(INICIO, { userAgent: ua });
  }

  // ---------------------------------------------------------------------------
  // Actualizarse sola (D-811)
  // ---------------------------------------------------------------------------
  // Se comprueba a los 15 s de abrir y cada 4 horas, con la cabecera de identidad (la ruta la pide para servir el
  // instalador sin sesión). D-1085: al aceptar, las ventanas se destruyen (sin preguntar a la página), el instalador
  // corre en silencio y vuelve a abrir la app, y si a los 5 s el proceso sigue vivo se corta. Todo queda en
  // `actualizacion.log` (carpeta de datos).
  // Microsoft Store: la Store actualiza la app; aquí no se busca nada.
  if (!TIENDA) {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.requestHeaders = { [CABECERA]: idInstalacion };
  // 1.6.6: la firma se comprueba contra la huella fijada del certificado de RTG (ver certificado.js).
  autoUpdater.verifyUpdateCodeSignature = verificaActualizacion;
  const registro = path.join(app.getPath("userData"), "actualizacion.log");
  const anota = (texto) => {
    try {
      if (fs.existsSync(registro) && fs.statSync(registro).size > 200_000) fs.unlinkSync(registro);
      fs.appendFileSync(registro, `${new Date().toISOString()} v${app.getVersion()} ${texto}
`);
    } catch { /* el registro nunca rompe la app */ }
  };
  // 1.6.9: lo que electron-updater dice (incluido «no se pudo lanzar el instalador») también va al registro.
  autoUpdater.logger = { info: (m) => anota(`updater: ${m}`), warn: (m) => anota(`updater aviso: ${m}`), error: (m) => anota(`updater error: ${m}`), debug: () => undefined };
  const sac = estadoControlInteligente(execFileSync);
  anota(`arranca (control inteligente: ${sac})`);
  // 1.6.8: el bucle «se cierra para instalar → vuelve a abrir igual → vuelve a pedir instalar» (ver
  // intentos-actualizacion.js). Si el intento anterior no subió la versión (marcador propio o, si falta, el registro),
  // cuenta como fallo. 1.7.2: con UN fallo esa versión queda bloqueada (Smart App Control la bloquea siempre): ni se
  // pregunta ni se instala al cerrar, y se avisa (instalador oficial; la Microsoft Store solo si hay ID de producto).
  let logTexto = "";
  try { logTexto = fs.readFileSync(registro, "utf8"); } catch { /* sin registro */ }
  const revisado = intentos.alArrancar(leeJson(INTENTOS()), app.getVersion(), logTexto);
  escribeJson(INTENTOS(), revisado.estado);
  if (revisado.fallo) anota(`la instalación de ${revisado.estado.version} no se completó (fallo ${revisado.estado.fallos})${revisado.bloqueada ? "; bloqueada: se avisa" : ""}`);
  const enPausa = (version) => !intentos.puedeInstalar(leeJson(INTENTOS()), version);
  let avisado = null;   // versión bloqueada de la que ya se avisó en esta sesión
  const avisaBloqueo = (version) => {
    if (avisado === version || win.isDestroyed()) return;
    avisado = version;
    anota(`${version}: aviso de bloqueo de Windows (${enlaceTienda() ? "Microsoft Store / " : ""}instalador manual)`);
    const tienda = enlaceTienda();   // null sin ID de producto: entonces no se ofrece la Store
    const { acciones, ...t } = intentos.avisoBloqueo(version, app.getLocale(), !!tienda);
    dialog.showMessageBox(win, { type: "warning", ...t, defaultId: 0, cancelId: acciones.indexOf("cerrar") }).then(({ response }) => {
      if (acciones[response] === "tienda" && tienda) shell.openExternal(tienda).catch(() => undefined);
      else if (acciones[response] === "instalador") shell.openExternal(INSTALADOR_MANUAL).catch(() => undefined);
    });
  };
  let bajada = null;   // versión ya descargada y lista
  const apuntaIntento = (version) => escribeJson(INTENTOS(), intentos.registraIntento(leeJson(INTENTOS()), version));
  // Instalar al cerrar («Luego») también es un intento: se apunta para que, si falla, cuente.
  app.on("before-quit", () => {
    if (bajada && !instalando && autoUpdater.autoInstallOnAppQuit) apuntaIntento(bajada);
  });
  let preguntado = null;   // versión por la que ya se preguntó en esta sesión: «Luego» no vuelve a preguntar cada 4 h
  const instalaYa = (version) => {
    if (instalando) return;
    instalando = true;
    saliendo = true;
    apuntaIntento(version);
    anota(`instalando ${version}`);
    guardaEstado(win);
    guardaPestanas();
    app.removeAllListeners("window-all-closed");
    for (const w of BrowserWindow.getAllWindows()) { try { w.destroy(); } catch { /* ya cerrada */ } }
    // 1.6.9: red de seguridad. Si Windows bloquea el instalador (Control inteligente de aplicaciones), nadie volvía
    // a abrir la app: se quedaba cerrada. cmd.exe (de Windows, siempre permitido) espera 90 s y abre iFloor. Si la
    // instalación salió bien, la app nueva ya está abierta y este segundo arranque solo la enfoca (instancia única).
    if (app.isPackaged) {
      try {
        spawn("cmd.exe", ["/d", "/c", `timeout /t 90 /nobreak >nul & start "" "${process.execPath}"`], { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true }).unref();
      } catch (e) { anota(`sin red de seguridad: ${e && e.message ? e.message : e}`); }
    }
    try {
      autoUpdater.quitAndInstall(true, true);   // en silencio, y vuelve a abrir la app al terminar
    } catch (e) {
      anota(`quitAndInstall falló: ${e && e.message ? e.message : e}`);
    }
    setTimeout(() => app.exit(0), 5000);
  };
  autoUpdater.on("error", (e) => { const m = e && e.message ? e.message : String(e); anota(`error: ${m}`); console.log(`[RTG Hub] actualización: ${m}`); });
  autoUpdater.on("update-available", (info) => anota(`hay ${info.version}; bajando`));
  autoUpdater.on("update-downloaded", (info) => {
    anota(`bajada ${info.version}`);
    bajada = info.version;
    if (enPausa(info.version)) {
      autoUpdater.autoInstallOnAppQuit = false;
      if (preguntado !== info.version) anota(`${info.version} bloqueada tras fallar; no se pregunta ni se instala al cerrar`);
      preguntado = info.version;
      cuandoSeVea(() => avisaBloqueo(info.version));
      return;
    }
    autoUpdater.autoInstallOnAppQuit = true;
    if (instalando || preguntado === info.version || win.isDestroyed()) return;
    preguntado = info.version;
    const pregunta = () => { if (!instalando && !win.isDestroyed()) dialog.showMessageBox(win, {
      type: "info",
      title: "Actualización lista",
      message: `iFloor ${info.version} está lista.`,
      detail: "La app se cierra, se actualiza sola y vuelve a abrir en unos segundos. Si elige «Luego», se instala al cerrar la app.",
      buttons: ["Reiniciar para actualizar", "Luego"],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => { if (response === 0) instalaYa(info.version); else anota(`luego ${info.version}`); }); };
    cuandoSeVea(pregunta);   // escondida no se instala sola: se perdería lo que quedó a medio escribir
  });
  const buscaActualizacion = () => autoUpdater.checkForUpdates().catch(() => undefined);
  setTimeout(buscaActualizacion, 15_000);
  setInterval(buscaActualizacion, 4 * 60 * 60 * 1000);
  }

  // ---------------------------------------------------------------------------
  // Volver de un corte de red sin perder el reloj de Time Tracker (D-916)
  // ---------------------------------------------------------------------------
  // El 2026-11-07 el portátil del dueño cambió de red varias veces y los latidos del cronómetro
  // dejaron de entrar 70 minutos aunque la red volvió a los pocos; la página no se enteró de que
  // había vuelto. La web ya sana sola (racha de latidos fallidos → `recuperacion.ts`), y esto es
  // el segundo cinturón desde el proceso principal, que sí ve la red: cada 30 s se mira
  // `net.isOnline()` (y al despertar del sistema), y al pasar de «sin red» a «con red» se le pide
  // a la página que sane. Sin `preload` no hay IPC: se despacha un evento `rtg:sanar` en la
  // página con `executeJavaScript`, y la página contesta dejando `window.__rtgSanarAck`. Si hay
  // quien escuche (`__rtgSanarEscucha`, lo pone el cronómetro) y en 60 s no contesta, la página
  // está muerta y se recarga sin caché: el cronómetro guarda su estado vivo en cada latido y
  // continúa la misma sesión al volver a montarse.
  vigilarRed(win, () => principal, () => { if (conPestanas) reintentaFallidas(); });

  win.on("close", () => { if (vista) guardaEstado(win); });   // si nunca se abrió, no hay tamaño nuevo que recordar
  win.on("resized", () => guardaEstado(win));
  win.on("moved", () => guardaEstado(win));
}

/** Cada cuánto se mira la red, y cuánto se le da a la página para contestar. */
const RED_CADA_MS = 30_000;
const ACK_EN_MS = 60_000;

function vigilarRed(win, hub = () => win.webContents, alVolver = () => {}) {
  let enLinea = net.isOnline();
  const mirar = () => {
    if (win.isDestroyed()) return;
    const ahora = net.isOnline();
    if (ahora === enLinea) return;
    enLinea = ahora;
    console.log(`[RTG Hub] red: ${ahora ? "vuelve" : "se fue"}`);
    if (ahora) { pedirSanar(hub()); alVolver(); }
  };
  const temporizador = setInterval(mirar, RED_CADA_MS);
  // Al despertar la red suele tardar unos segundos en volver: se mira dos veces.
  powerMonitor.on("resume", () => { setTimeout(mirar, 5_000); setTimeout(mirar, 20_000); });
  win.on("closed", () => clearInterval(temporizador));
}

/** `wc`: el webContents del hub (la ventana de siempre, o la pestaña principal). */
function pedirSanar(wc) {
  const pedido = Date.now();
  const js = `(() => {
    try { window.__rtgSanarPedido = ${pedido}; window.dispatchEvent(new CustomEvent("rtg:sanar", { detail: { at: ${pedido} } })); } catch (e) {}
    return !!window.__rtgSanarEscucha;
  })()`;
  wc.executeJavaScript(js, true)
    .then((escucha) => {
      if (!escucha) return; // no es Time Tracker: nada que sanar
      setTimeout(() => {
        if (wc.isDestroyed()) return;
        wc.executeJavaScript(`Number(window.__rtgSanarAck || 0) >= ${pedido}`, true)
          .then((ack) => { if (!ack) recargarSinCache(wc, "sin respuesta de la página en 60 s"); })
          .catch(() => recargarSinCache(wc, "la página no contesta"));
      }, ACK_EN_MS);
    })
    .catch(() => recargarSinCache(wc, "no se pudo hablar con la página"));
}

function recargarSinCache(wc, motivo) {
  if (wc.isDestroyed()) return;
  console.log(`[RTG Hub] recarga sin caché: ${motivo}`);
  wc.reloadIgnoringCache();
}
