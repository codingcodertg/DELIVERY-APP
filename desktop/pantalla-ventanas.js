"use strict";
// Las dos ventanas de compartir pantalla: el selector y el aviso flotante. Son ficheros locales con su propio preload; las páginas
// del hub siguen sin ninguno. La lógica está en pantalla.js.
const path = require("node:path");
const { BrowserWindow, desktopCapturer, ipcMain, screen } = require("electron");
const { LEE, PARA, seAtiende, opciones, elegida, leeAviso, textos } = require("./pantalla.js");

const MIRA_MS = 1000;
/** Desde que se elige hasta que la página dice que comparte pasa una vuelta a la red. */
const ESPERA_MS = 25_000;
const PREFERENCIAS = { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, "pantalla-preload.js") };

function local(opcionesDeVentana, fichero) {
  const v = new BrowserWindow({ show: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, autoHideMenuBar: true, backgroundColor: "#152238", ...opcionesDeVentana, webPreferences: PREFERENCIAS });
  // Nunca salen en una captura: ni en lo que se comparte, ni las miniaturas del selector.
  const protege = () => { if (!v.isDestroyed()) v.setContentProtection(true); };
  protege(); v.on("show", protege);
  v.webContents.on("will-navigate", (e) => e.preventDefault());
  v.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  v.loadFile(path.join(__dirname, fichero));
  return v;
}

/**
 * Atiende `getDisplayMedia` de las páginas del hub. Siempre pregunta y nunca da sonido. Nunca se ofrece «esta pestaña»: capturar una
 * página por dentro se saltaría la protección de Customers y compañía, que vive en la ventana.
 */
function instalaPantalla({ win, sesion, esNuestro, idioma }) {
  const t = textos(idioma);
  let selector = null, ocupado = false, aviso = null, reloj = null;
  const mio = (v) => (v && !v.isDestroyed() ? [v.getMediaSourceId()] : []);

  const pregunta = async (duena) => {
    const fuentes = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 320, height: 200 }, fetchWindowIcons: false });
    const hay = opciones(fuentes, [...mio(aviso)]);
    if (duena.isDestroyed()) return null;
    return new Promise((ok) => {
      const v = selector = local({ parent: duena, modal: true, width: 760, height: 600, title: t.titulo }, "pantalla-selector.html");
      let di = null;
      const oye = (e, id) => { if (e.sender !== v.webContents) return; di = elegida(id, hay); v.close(); };
      ipcMain.on("pantalla:elige", oye);
      v.on("closed", () => { ipcMain.removeListener("pantalla:elige", oye); selector = null; ok(di); });
      v.webContents.on("did-finish-load", () => {
        const ficha = (f) => ({ id: f.id, nombre: f.name, foto: f.thumbnail && !f.thumbnail.isEmpty() ? f.thumbnail.toDataURL() : null });
        v.webContents.send("pantalla:datos", { t, pantallas: hay.pantallas.map(ficha), ventanas: hay.ventanas.map(ficha) });
        v.show();
      });
    });
  };

  sesion.setDisplayMediaRequestHandler((pedido, contesta) => {
    const marco = pedido.frame;
    const wc = marco && !marco.parent ? require("electron").webContents.fromFrame(marco) : null;
    const nuestra = !!wc && esNuestro(pedido.securityOrigin) && esNuestro(wc.getURL());
    if (!seAtiende({ nuestra, gesto: pedido.userGesture, video: pedido.videoRequested, ocupado: ocupado || !!reloj })) { contesta(null); return; }
    ocupado = true;
    const duena = BrowserWindow.fromWebContents(wc) || win;
    pregunta(duena).catch(() => null).then((f) => {
      ocupado = false;
      if (!f || wc.isDestroyed()) { contesta(null); return; }
      contesta({ video: { id: f.id, name: f.name } });
      vigila(wc);
    });
  });

  // ---- El aviso flotante: con otra ventana delante, es lo único que dice que se está compartiendo ----
  const quitaAviso = () => { clearInterval(reloj); reloj = null; if (aviso && !aviso.isDestroyed()) aviso.destroy(); aviso = null; };
  let parar = () => undefined;
  ipcMain.on("pantalla:para", (e) => { if (aviso && !aviso.isDestroyed() && e.sender === aviso.webContents) parar(); });
  function vigila(wc) {
    quitaAviso();
    const desde = Date.now();
    let visto = false, preguntando = false;
    parar = () => { if (!wc.isDestroyed()) wc.executeJavaScript(PARA, true).catch(() => undefined); };
    reloj = setInterval(() => {
      if (wc.isDestroyed()) { quitaAviso(); return; }
      if (preguntando) return;
      preguntando = true;
      wc.executeJavaScript(LEE, true).catch(() => null).then((x) => {
        preguntando = false;
        if (!reloj) return;
        const a = leeAviso(x);
        if (!a) { if (visto || Date.now() - desde > ESPERA_MS) quitaAviso(); return; }
        visto = true;
        if (aviso && !aviso.isDestroyed()) { if (!aviso.webContents.isLoading()) aviso.webContents.send("pantalla:aviso", a); return; }
        const area = screen.getDisplayMatching(win.getBounds()).workArea;
        const ancho = 560, alto = 64;
        const v = aviso = local({ width: ancho, height: alto, x: Math.round(area.x + (area.width - ancho) / 2), y: area.y + 8, frame: false, alwaysOnTop: true, skipTaskbar: true, focusable: true, title: a.titulo }, "pantalla-aviso.html");
        v.setAlwaysOnTop(true, "screen-saver");
        v.webContents.on("did-finish-load", () => { v.webContents.send("pantalla:aviso", a); v.showInactive(); });
        // Cerrarlo con Alt+F4 no puede dejar a nadie compartiendo sin saberlo: también para.
        v.on("close", () => parar());
      });
    }, MIRA_MS);
  }
  win.on("closed", () => { quitaAviso(); if (selector && !selector.isDestroyed()) selector.destroy(); });
}

module.exports = { instalaPantalla };
