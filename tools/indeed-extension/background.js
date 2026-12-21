/*
 * Service worker: el ÚNICO que habla con el hub. Como tiene host_permissions para rtg-hub.vercel.app no necesita CORS.
 * El token se lee de chrome.storage.local y nunca se escribe en el log ni se devuelve a la página.
 */
importScripts("nucleo.js");

const N = globalThis.RTGNucleo;
const HUB = N.HUB;
const RUTA = `${HUB}/api/indeed-bot/ingest`;
const VERSION = (() => { try { return chrome.runtime.getManifest().version; } catch { return "?"; } })();

async function leeToken() {
  const { token } = await chrome.storage.local.get("token");
  return typeof token === "string" ? token.trim() : "";
}

async function enviar(item) {
  const token = await leeToken();
  if (!token) return { ok: false, error: "Falta el token: abre Opciones de la extensión y pégalo." };
  let res;
  try {
    res = await fetch(RUTA, {
      method: "POST",
      // Sin cookies: con la sesión del hub abierta en Chrome, la cookie + Origin chrome-extension:// hacía que el
      // middleware CSRF (D-969) contestara 403 «bad origin». La ruta se autentica solo con el Bearer.
      credentials: "omit",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ items: [item] }),
    });
  } catch {
    return { ok: false, error: "Sin conexión con RTG Hub. Intenta de nuevo." };
  }
  if (!res.ok) return { ok: false, status: res.status, error: N.mensajePorEstado(res.status) };
  const j = await res.json().catch(() => ({}));
  const resultado = Array.isArray(j.results) ? j.results[0] : null;
  if (!resultado) return { ok: false, error: "Respuesta inesperada del hub." };
  return { ok: true, resultado };
}

/** Comprueba el token sin crear nada: un envío vacío con el token bueno responde 400 (el token se valida antes). */
async function probar() {
  const token = await leeToken();
  if (!token) return { ok: false, error: "Pega el token primero." };
  try {
    const res = await fetch(RUTA, {
      method: "POST",
      // Sin cookies: con la sesión del hub abierta en Chrome, la cookie + Origin chrome-extension:// hacía que el
      // middleware CSRF (D-969) contestara 403 «bad origin». La ruta se autentica solo con el Bearer.
      credentials: "omit",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ items: [] }),
    });
    if (res.status === 400) return { ok: true, mensaje: "Token correcto. Conexión con RTG Hub lista." };
    return { ok: false, error: N.mensajePorEstado(res.status) };
  } catch {
    return { ok: false, error: "Sin conexión con RTG Hub." };
  }
}

/** Puestos de Reclutamiento para el selector del panel. Se guardan 10 min para no pedirlos en cada conversación. */
async function puestos() {
  const { puestosCache } = await chrome.storage.local.get("puestosCache");
  if (puestosCache && Date.now() - puestosCache.en < 10 * 60 * 1000) return { ok: true, puestos: puestosCache.lista };
  const token = await leeToken();
  if (!token) return { ok: false, error: "Falta el token." };
  try {
    const res = await fetch(`${HUB}/api/indeed-bot/puestos`, { credentials: "omit", headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return { ok: false, status: res.status, error: N.mensajePorEstado(res.status) };
    const j = await res.json().catch(() => ({}));
    const lista = Array.isArray(j.puestos) ? j.puestos : [];
    await chrome.storage.local.set({ puestosCache: { en: Date.now(), lista } });
    return { ok: true, puestos: lista };
  } catch {
    return { ok: false, error: "Sin conexión con RTG Hub." };
  }
}

/**
 * CV que bajó la pestaña de Indeed: se manda en crudo a /api/indeed-bot/cv con el mismo token. El hub pega el CV a la
 * ficha del envío `externalId` (no a otra) y nunca sobrescribe uno que ya estaba.
 */
async function enviarCv(externalId, base64) {
  const token = await leeToken();
  if (!token) return { result: "failed", error: "falta el token" };
  if (typeof externalId !== "string" || typeof base64 !== "string") return { result: "failed", error: "datos no válidos" };
  const bytes = N.deBase64(base64);
  const v = N.validaCvBytes(bytes);
  if (!v.ok) return { result: "failed", error: v.motivo };
  try {
    const res = await fetch(`${HUB}/api/indeed-bot/cv?externalId=${encodeURIComponent(externalId)}`, {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "application/octet-stream", authorization: `Bearer ${token}` },
      body: bytes,
    });
    if (!res.ok) return { result: "failed", error: N.mensajePorEstado(res.status) };
    const j = await res.json().catch(() => ({}));
    return { result: j.result || "failed", error: j.error || null };
  } catch {
    return { result: "failed", error: "sin conexión con RTG Hub" };
  }
}

// ---------------------------------------------------------------------------
// Perfil automático desde Messages (0.6.0). SOLO tras pulsar «Enviar a RTG Hub» en una conversación cuya cabecera
// enlaza el perfil: se abre ese perfil en una ventanita aparte sin foco (0.7.9), su content script trae el CV y se cierra.
//   - Una sola pestaña auxiliar a la vez; tope TIEMPO_AUX_MS; sin reintentos.
//   - Solo URLs que acepta N.perfilDeEnlace (https, host exacto resumes.indeed.com / employers.indeed.com).
//   - La pestaña auxiliar se reconoce SOLO por sender.tab.id (nunca por URL ni DOM) y el externalId lo pone el worker.
//   - Sin permiso «tabs»: tabs.create/remove y sender.tab.id no lo necesitan.
// ---------------------------------------------------------------------------
const TIEMPO_AUX_MS = 23000;
let aux = null; // { tabId, perfil, externalId, fin(resultado) }

// ---------------------------------------------------------------------------
// 0.8.0: COLA. Antes «perfilAuto» corría ligado al mensaje de la pestaña de Messages y rechazaba un segundo candidato
// («ya hay otro perfil abriéndose») mientras el primero seguía: al pasar rápido al siguiente, su CV no se pedía nunca, y
// el resultado solo llegaba a la pestaña que lo pidió (si navegaba o se cerraba, se perdía). Ahora:
//   - «perfilAuto» solo ENCOLA (chrome.storage.local, sobrevive a reinicios del worker) y responde al momento.
//   - Un único corredor procesa la cola de uno en uno en UNA ventanita auxiliar sin foco que se reutiliza (se navega su
//     pestaña al siguiente perfil) y se cierra cuando la cola queda vacía.
//   - Reintentos con espera creciente, tope por trabajo, vigilante con chrome.alarms (despierta al worker).
//   - Número en el icono (pendientes) y aviso a la pestaña que lo pidió, si sigue abierta. Nada de esa pestaña cancela.
// ---------------------------------------------------------------------------
const CLAVE_COLA = "colaCv";
let candadoCola = Promise.resolve();
/** Lee-modifica-escribe la cola en serie (varios mensajes a la vez no se pisan). fn(cola) => { cola, ...extra }. */
function conCola(fn) {
  const p = candadoCola.then(async () => {
    const { [CLAVE_COLA]: cola = [] } = await chrome.storage.local.get(CLAVE_COLA).catch(() => ({}));
    const r = await fn(Array.isArray(cola) ? cola : []);
    if (r && r.cola) {
      await chrome.storage.local.set({ [CLAVE_COLA]: r.cola }).catch(() => {});
      pintaBadge(r.cola);
    }
    return r;
  });
  candadoCola = p.catch(() => {});
  return p;
}

function pintaBadge(cola) {
  if (!chrome.action) return;
  const b = N.colaBadge(cola);
  chrome.action.setBadgeText({ text: b.texto }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: b.color }).catch(() => {});
  const r = N.colaResumen(cola);
  chrome.action.setTitle({ title: `RTG Hub · Indeed — CV en cola: ${r.pendientes + r.corriendo} · guardados: ${r.listos} · fallaron: ${r.fallos}` }).catch(() => {});
}

async function perfilAuto(msg, sender) {
  const perfil = N.perfilDeEnlace(msg && msg.url);
  if (!perfil) return { result: "failed", error: "el enlace del perfil no es de Indeed" };
  if (typeof msg.externalId !== "string" || !/^[\x21-\x7e]{1,200}$/.test(msg.externalId)) return { result: "failed", error: "datos no válidos" };
  const tabId = sender && sender.tab ? sender.tab.id : null;
  const r = await conCola((cola) => N.colaAgrega(cola, { id: msg.externalId, url: perfil.url, nombre: msg.nombre, tabId }, Date.now()));
  despierta();
  const pos = r.cola.filter((t) => t.estado === "pendiente" || t.estado === "corriendo").length;
  return { result: "queued", estado: r.estado, enCola: pos };
}

// --- ventana auxiliar reutilizada --------------------------------------------------------------------------------------
async function ventanaAux(url, alTab) {
  const { auxVentana } = await chrome.storage.session.get("auxVentana").catch(() => ({}));
  if (auxVentana && typeof auxVentana.tabId === "number") {
    const tab = await chrome.tabs.get(auxVentana.tabId).catch(() => null);
    if (tab && tab.windowId === auxVentana.winId) {
      // Misma URL (reintento): un cambio solo de hash no recarga la página; se fuerza la recarga.
      const igual = tab.url && tab.url.split("#")[0] === url.split("#")[0];
      alTab(tab.id);
      await chrome.tabs.update(tab.id, { url });
      if (igual) await chrome.tabs.reload(tab.id).catch(() => {});
      return auxVentana;
    }
  }
  // 0.7.9: en una pestaña de fondo Chrome no deja que Indeed baje el PDF; va en una ventanita aparte SIN foco en la
  // esquina de la ventana del dueño (visible para Chrome, sin cambiarle la pestaña). Se crea una vez y se reutiliza.
  const orig = await chrome.windows.getLastFocused().catch(() => null);
  const g = N.geometriaVentanaAux(orig);
  const win = await chrome.windows.create({ url, type: "popup", focused: false, ...g });
  if (orig && typeof orig.id === "number" && orig.focused) chrome.windows.update(orig.id, { focused: true }).catch(() => {});
  const tabId = win.tabs && win.tabs[0] ? win.tabs[0].id : (await chrome.tabs.query({ windowId: win.id }))[0].id;
  alTab(tabId);
  const v = { winId: win.id, tabId };
  await chrome.storage.session.set({ auxVentana: v }).catch(() => {});
  return v;
}

async function cierraVentanaAux() {
  const { auxVentana } = await chrome.storage.session.get("auxVentana").catch(() => ({}));
  await chrome.storage.session.remove("auxVentana").catch(() => {});
  if (auxVentana && typeof auxVentana.winId === "number") await chrome.windows.remove(auxVentana.winId).catch(() => {});
}

/** Un trabajo de la cola: abre el perfil en la ventana auxiliar y espera el CV (tope TIEMPO_AUX_MS). Nunca lanza. */
async function correPerfil(trabajo) {
  const perfil = N.perfilDeEnlace(trabajo.url);
  if (!perfil) return { result: "failed", error: "el enlace del perfil no es de Indeed" };
  const desde = Date.now();
  hijasVistas = [];
  ultimoFoco = null;
  let tabId = null;
  let alCerrar = null;
  let alCambiarRef = null;
  const r = await new Promise((resolver) => {
    let hecho = false;
    const timer = setTimeout(() => fin({ result: "failed", error: "el perfil no dio el CV en 23 s" }), TIEMPO_AUX_MS);
    alCerrar = (id) => { if (id === tabId) fin({ result: "failed", error: "se cerró la ventana del perfil" }); };
    function fin(x) {
      if (hecho) return;
      hecho = true;
      clearTimeout(timer);
      chrome.tabs.onRemoved.removeListener(alCerrar);
      if (alCambiarRef) chrome.tabs.onUpdated.removeListener(alCambiarRef);
      aux = null;
      resolver(x);
    }
    // aux se fija ANTES de navegar: el content script de la página nueva pregunta «auxiliar?» al cargar.
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    const destino = N.urlAuxiliar(perfil.url, nonce);
    aux = { tabId: -1, perfil, externalId: trabajo.id, nonce, fin, hijas: [], foco: null };
    chrome.tabs.onRemoved.addListener(alCerrar);
    // aux.tabId se fija solo cuando la pestaña YA cargó la URL nueva (con este nonce): antes, nada de ella cuenta.
    const alCambiar = (id, cambio, tab) => {
      const u = (cambio && cambio.url) || (tab && tab.url) || "";
      if (id !== tabId || !u.includes(nonce)) return;
      chrome.tabs.onUpdated.removeListener(alCambiar);
      if (aux && aux.fin === fin) aux.tabId = id;
    };
    alCambiarRef = alCambiar;
    chrome.tabs.onUpdated.addListener(alCambiar);
    ventanaAux(destino, (id) => { tabId = id; })
      .then(async () => {
        const t = await chrome.tabs.get(tabId).catch(() => null);
        if (t && t.url && t.url.includes(nonce)) alCambiar(tabId, null, t);
      }).catch(() => fin({ result: "failed", error: "no se pudo abrir el perfil" }));
  });
  if (r.result === "saved" || r.result === "exists") return r;
  // 0.7.2: si no se guardó, el motivo lleva la versión y lo que vio chrome.downloads.
  const vio = `${N.resumenDescargasAux(descargas, perfil.clave, desde)}${hijasVistas.length ? ` · pestañas nuevas: ${hijasVistas.join("; ")}` : " · Indeed no abrió pestañas nuevas"}`;
  const base = r.error || "sin motivo";
  return { ...r, error: `${base.startsWith("[v") ? base : `[v${VERSION}] ${base}`} · ${vio}`.slice(0, 700) };
}

let corriendo = null; // id del trabajo que ESTE worker está corriendo
let bucle = null;

/** Arranca el corredor si no está ya. Procesa hasta que no quede nada listo para correr. */
function despierta() {
  if (bucle) return bucle;
  bucle = (async () => {
    try {
      await conCola((cola) => ({ cola: N.colaRepara(cola, Date.now(), corriendo) }));
      for (;;) {
        const sig = await conCola((cola) => {
          const t = N.colaSiguiente(cola, Date.now());
          return t ? { cola: N.colaMarcaCorriendo(cola, t.id, Date.now()), t } : { t: null };
        });
        if (!sig.t) break;
        corriendo = sig.t.id;
        let r;
        try { r = await correPerfil(sig.t); } catch (e) { r = { result: "failed", error: String((e && e.message) || e).slice(0, 150) }; }
        corriendo = null;
        const fin = await conCola((cola) => ({ cola: N.colaTermina(cola, sig.t.id, r, Date.now()) }));
        const t = fin.cola.find((x) => x.id === sig.t.id);
        // Aviso a la pestaña que lo pidió (si sigue abierta). Si navegó o se cerró, no pasa nada: queda en la cola.
        if (t && (t.estado === "listo" || t.estado === "fallo")) avisaPestana(t.tabId, { tipo: "colaFin", externalId: t.id, url: t.url, nombre: t.nombre, resultado: { result: r.result, error: r.error || null, perfil: r.perfil === true, via: r.via } });
      }
    } finally {
      corriendo = null;
      bucle = null;
      const { [CLAVE_COLA]: cola = [] } = await chrome.storage.local.get(CLAVE_COLA).catch(() => ({}));
      const prox = N.colaProximo(cola);
      // Sin nada corriendo ahora: la ventana auxiliar se cierra (se vuelve a abrir para el próximo reintento).
      await cierraVentanaAux();
      if (prox !== null && chrome.alarms) chrome.alarms.create("colaCv", { when: Math.max(prox, Date.now() + 1000) });
    }
  })();
  return bucle;
}

if (chrome.alarms) {
  // Vigilante: despierta al worker cada minuto mientras haya cola (y en la hora del próximo reintento).
  chrome.alarms.create("colaVigia", { periodInMinutes: 1 });
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === "colaCv" || a.name === "colaVigia") despierta();
  });
}
// Al arrancar el worker (también tras un reinicio): repara la cola y sigue donde iba.
chrome.storage.local.get(CLAVE_COLA).then(({ [CLAVE_COLA]: cola = [] }) => {
  pintaBadge(cola);
  if (cola.some((t) => t.estado === "pendiente" || t.estado === "corriendo")) despierta();
}, () => {});

async function estadoCola() {
  const { [CLAVE_COLA]: cola = [] } = await chrome.storage.local.get(CLAVE_COLA).catch(() => ({}));
  return { ok: true, resumen: N.colaResumen(cola), lineas: N.colaLineas(cola) };
}

async function limpiaCola() {
  await conCola((cola) => ({ cola: cola.filter((t) => t.estado === "pendiente" || t.estado === "corriendo") }));
  return estadoCola();
}

// ---------------------------------------------------------------------------
// CV por chrome.downloads (0.7.0). El «Indeed profile» PDF de Smart Sourcing (…-profile.pdf) lo baja Chrome directo
// (URL con Content-Disposition o blob que la página no hace pasar por createObjectURL), así que captura-pagina.js no lo
// ve. Aquí se mira cada descarga que empieza: solo https *.indeed.com, blob: de un origen https *.indeed.com o data: con
// referrer de Indeed, y solo cuenta si su resumeKey (del referrer = la página del perfil) es el del envío.
//   - https: se vuelve a bajar con la sesión (fetch del worker; si falla, desde la pestaña del perfil).
//   - blob:/data:: lo lee la pestaña del perfil (mismo origen) / se decodifica aquí.
//   - Se valida por bytes (N.validaCvBytes) y sube por enviarCv al MISMO externalId src-<resumeKey>.
//   - Solo la descarga que disparó la pestaña auxiliar (la extensión) se cancela/borra; la del usuario nunca.
// Diagnóstico: la última descarga vista (host+ruta, sin query ni nombre) en chrome.storage.session.
// ---------------------------------------------------------------------------
const VENTANA_DESCARGA_MS = 10 * 60 * 1000; // una descarga hecha antes de pulsar Enviar vale 10 min
const ESPERA_DESCARGA_MS = 25000;
const descargas = []; // { id, en, ...N.descargaDeIndeed }
const esperas = new Set(); // { clave, externalId, tabId, listo(d) }
const enProceso = new Set();

async function anotaDiag(d, cambios) {
  Object.assign(d, cambios);
  const { url, ...sinUrl } = d; // la URL completa (con token) nunca se guarda
  await chrome.storage.session.set({ ultimaDescarga: sinUrl }).catch(() => {});
}

async function leeConTope(res) {
  const largo = Number(res.headers.get("content-length") || "0");
  if (largo > N.MAX_CV_EXTENSION) throw new Error("el CV pasa de 4 MB");
  const lector = res.body.getReader();
  const trozos = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > N.MAX_CV_EXTENSION) {
      lector.cancel().catch(() => {});
      throw new Error("el CV pasa de 4 MB");
    }
    trozos.push(value);
  }
  const bytes = new Uint8Array(total);
  let o = 0;
  for (const t of trozos) { bytes.set(t, o); o += t.byteLength; }
  return bytes;
}

/** Pide a la pestaña del perfil que baje la URL (blob: de su origen o https de Indeed). Devuelve bytes o lanza. */
async function bajaDesdePestana(tabId, url) {
  if (typeof tabId !== "number") throw new Error("sin pestaña para leer el archivo");
  const r = await chrome.tabs.sendMessage(tabId, { tipo: "bajaUrl", url }).catch(() => null);
  if (!r || typeof r.base64 !== "string") throw new Error((r && r.error) || "la pestaña no pudo leer el archivo");
  return N.deBase64(r.base64);
}

async function bytesDeDescarga(d, tabId) {
  if (d.esquema === "data") {
    const b = N.bytesDeDataUrl(d.url);
    if (!b) throw new Error("data: no válido");
    return b;
  }
  if (d.esquema === "blob") return bajaDesdePestana(tabId, d.url);
  // https *.indeed.com: con la sesión de Indeed (host_permissions). Si no se deja, desde la pestaña.
  try {
    const res = await fetch(d.url, { credentials: "include" });
    if (!N.enlaceIndeed(res.url || d.url)) throw new Error("la descarga salió de indeed.com");
    if (!res.ok) throw new Error(`Indeed respondió ${res.status}`);
    const b = await leeConTope(res);
    if (N.validaCvBytes(b).ok) return b;
    throw new Error("no es PDF/DOC desde el worker");
  } catch (e) {
    try {
      return await bajaDesdePestana(tabId, d.url);
    } catch (e2) {
      throw new Error(`worker: ${String((e && e.message) || e).slice(0, 60)}; pestaña: ${String((e2 && e2.message) || e2).slice(0, 60)}`);
    }
  }
}

/** Baja, valida y sube la descarga d al externalId dado. Nunca lanza. */
async function procesaDescarga(d, tabId, externalId) {
  if (enProceso.has(d.id)) return { result: "failed", error: "esa descarga ya se está procesando" };
  enProceso.add(d.id);
  try {
    const bytes = await bytesDeDescarga(d, tabId);
    const v = N.validaCvBytes(bytes);
    if (!v.ok) {
      await anotaDiag(d, { resultado: `no válido: ${v.motivo}` });
      return { result: "failed", error: v.motivo };
    }
    const r = await enviarCv(externalId, N.aBase64(bytes));
    await anotaDiag(d, { resultado: `${r.result}${r.error ? ` (${r.error})` : ""} · ${v.ext} ${bytes.length} B` });
    return r;
  } catch (e) {
    const error = String((e && e.message) || e).slice(0, 150);
    await anotaDiag(d, { resultado: `error: ${error}` });
    return { result: "failed", error };
  } finally {
    enProceso.delete(d.id);
  }
}

/** Solo para descargas que disparó la extensión (pestaña auxiliar): quita el archivo duplicado del disco y de la lista. */
async function quitaDescargaAuto(id) {
  try {
    const [it] = await chrome.downloads.search({ id });
    if (it && it.state === "complete") await chrome.downloads.removeFile(id).catch(() => {});
    else await chrome.downloads.cancel(id).catch(() => {});
    await chrome.downloads.erase({ id }).catch(() => {});
  } catch { /* nada */ }
}

if (chrome.downloads && chrome.downloads.onCreated) {
  chrome.downloads.onCreated.addListener((item) => {
    if (armado && Date.now() < armado.hasta && armado.grabar) avisaPestana(armado.tabId, { tipo: "grabaLinea", linea: N.lineaGrabaDescarga(item) });
    const base = N.descargaDeIndeed(item);
    if (!base) { if (N.descargaManual(item)) tomaManual(item); return; }
    const d = { id: item.id, en: Date.now(), ...base, mismoPerfil: false, resultado: "sin envío pendiente (se guarda 10 min)" };
    descargas.push(d);
    while (descargas.length > 10) descargas.shift();
    // 1) La pestaña auxiliar (Messages → perfil): la descarga la disparó la extensión.
    if (aux && aux.perfil && aux.perfil.tipo === "sourcing" && d.clave === aux.perfil.clave) {
      const a = aux;
      anotaDiag(d, { mismoPerfil: true, resultado: "procesando (pestaña auxiliar)" });
      procesaDescarga(d, a.tabId, a.externalId).then((r) => {
        if (r.result === "saved" || r.result === "exists") quitaDescargaAuto(d.id);
        if (aux === a) a.fin({ result: r.result, error: r.error || null, perfil: !!d.perfilIndeed, via: "chrome.downloads" });
      });
      return;
    }
    // 2) Un «Enviar» del perfil esperando su descarga.
    for (const w of esperas) {
      if (w.clave === d.clave) {
        esperas.delete(w);
        anotaDiag(d, { mismoPerfil: true, resultado: "procesando" });
        w.listo(d);
        return;
      }
    }
    if (tomaManual(item)) return;
    anotaDiag(d, {});
  });
}

// ---------------------------------------------------------------------------
// 0.7.5: respaldo manual + grabación. «armaManual» (desde el panel) abre una ventana (60 s tras un fallo, 30 s al grabar)
// en la que se miran las descargas de Indeed (https *.indeed.com / indeed-cdn, blob: de esos orígenes, data:). Una sola
// ventana a la vez (la última gana); solo la primera descarga válida cuenta.
// 0.8.2: solo se adjunta la que se COMPRUEBA que es del candidato armado (mismo perfil; N.descargaEsDelArmado). La de
// otro perfil o la que no dice de quién es no se sube ni se borra: se avisa y la ventana sigue abierta.
// ---------------------------------------------------------------------------
let armado = null; // { tabId, externalId, perfil, hasta, grabar, usado }

function avisaPestana(tabId, msg) {
  if (typeof tabId === "number") chrome.tabs.sendMessage(tabId, msg).catch(() => {});
}

async function bytesManual(d, tabId) {
  if (d.esquema === "https") {
    // https de Indeed o indeed-cdn: con la sesión (host_permissions); si no se deja, el camino normal (pestaña).
    try {
      const res = await fetch(d.url, { credentials: "include" });
      if (res.ok && N.descargaManual({ url: res.url || d.url })) {
        const by = await leeConTope(res);
        if (N.validaCvBytes(by).ok) return by;
      }
    } catch { /* sigue */ }
    return bytesDeDescarga(d, tabId);
  }
  if (d.esquema !== "blob") return bytesDeDescarga(d, tabId);
  // blob: lo lee una pestaña de su mismo origen: primero la del panel, luego cualquier pestaña de ese origen.
  const origen = new URL(d.url.slice(5)).origin;
  const ids = [tabId];
  try { for (const t of await chrome.tabs.query({ url: `${origen}/*` })) if (!ids.includes(t.id)) ids.push(t.id); } catch { /* nada */ }
  let ultimo = null;
  for (const id of ids) {
    try { return await bajaDesdePestana(id, d.url); } catch (e) { ultimo = e; }
  }
  throw ultimo || new Error("ninguna pestaña pudo leer el blob");
}

function tomaManual(item) {
  const a = armado;
  if (!a || a.usado || Date.now() > a.hasta || !a.externalId) return false;
  const base = N.descargaManual(item);
  if (!base) return false;
  const deQuien = N.descargaEsDelArmado(item, a.perfil);
  if (deQuien !== "si") {
    avisaPestana(a.tabId, { tipo: "cvNoAdjuntado", motivo: deQuien });
    return false;
  }
  a.usado = true;
  const d = { id: item.id, en: Date.now(), ...base, mismoPerfil: true, resultado: "procesando (descarga manual)" };
  descargas.push(d);
  while (descargas.length > 10) descargas.shift();
  (async () => {
    let r;
    if (enProceso.has(d.id)) return;
    enProceso.add(d.id);
    try {
      const bytes = await bytesManual(d, a.tabId);
      const v = N.validaCvBytes(bytes);
      if (!v.ok) r = { result: "failed", error: v.motivo };
      else r = await enviarCv(a.externalId, N.aBase64(bytes));
      await anotaDiag(d, { resultado: `${r.result}${r.error ? ` (${r.error})` : ""} · manual` });
    } catch (e) {
      r = { result: "failed", error: String((e && e.message) || e).slice(0, 150) };
      await anotaDiag(d, { resultado: `error: ${r.error}` });
    } finally {
      enProceso.delete(d.id);
    }
    // «exists»: la ficha ya tenía CV y este no se guardó; el archivo del dueño no se borra.
    if (r.result === "saved") quitaDescargaAuto(d.id);
    else if (r.result !== "exists") a.usado = false; // no era un CV válido: la ventana sigue abierta para la siguiente descarga
    avisaPestana(a.tabId, { tipo: "cvManual", resultado: { ...r, perfil: !!d.perfilIndeed, via: `descarga manual ${d.nombre}` } });
  })();
  return true;
}

if (chrome.downloads && chrome.downloads.onChanged) {
  chrome.downloads.onChanged.addListener((delta) => {
    const a = armado;
    if (!a || !a.grabar || Date.now() > a.hasta + 5000) return;
    if (delta.filename && delta.filename.current) avisaPestana(a.tabId, { tipo: "grabaLinea", linea: `descarga #${delta.id} nombre final: ${N.patronNombre(delta.filename.current)}` });
    if (delta.mime && delta.mime.current) avisaPestana(a.tabId, { tipo: "grabaLinea", linea: `descarga #${delta.id} mime: ${String(delta.mime.current).replace(/[^A-Za-z0-9.+\/-]/g, "").slice(0, 60)}` });
    if (delta.state && delta.state.current) avisaPestana(a.tabId, { tipo: "grabaLinea", linea: `descarga #${delta.id} estado: ${delta.state.current}` });
  });
}

function armaManual(msg, sender) {
  const tabId = sender && sender.tab ? sender.tab.id : null;
  if (typeof tabId !== "number") return { ok: false };
  const ext = typeof msg.externalId === "string" && /^[\x21-\x7e]{1,200}$/.test(msg.externalId) ? msg.externalId : null;
  const ms = Math.min(Math.max(Number(msg.ms) || 60000, 5000), 120000);
  armado = { tabId, externalId: ext, perfil: N.perfilDelArmado(ext, msg.url), hasta: Date.now() + ms, grabar: !!msg.grabar, usado: false };
  return { ok: true, hasta: armado.hasta, conCandidato: !!ext };
}

/** «Enviar» en un perfil de Sourcing sin CV capturado: usa la descarga de ese perfil (reciente o en los próximos 25 s). */
async function cvDescarga(msg, sender) {
  const tabId = sender && sender.tab ? sender.tab.id : undefined;
  const clave = N.resumeKeyDeUrl((sender && (sender.url || (sender.tab && sender.tab.url))) || "");
  if (!clave || !msg || msg.externalId !== `src-${clave}`) return { result: "failed", error: "el envío no es de este perfil" };
  if (!chrome.downloads) return { result: "failed", error: "falta el permiso de descargas" };
  // 0.7.1: auto = la pestaña va a pulsar ella misma la descarga de Indeed: se espera la NUEVA (no una vieja del usuario).
  const auto = !!msg.auto;
  let d = auto ? null : N.descargaParaClave(descargas.filter((x) => !enProceso.has(x.id)), clave, Date.now(), VENTANA_DESCARGA_MS);
  if (d) await anotaDiag(d, { mismoPerfil: true, resultado: "procesando" });
  if (!d) {
    d = await new Promise((resolver) => {
      const w = { clave, externalId: msg.externalId, tabId, auto, listo: (x) => { clearTimeout(t); resolver(x); } };
      const t = setTimeout(() => { esperas.delete(w); resolver(null); }, ESPERA_DESCARGA_MS);
      esperas.add(w);
    });
  }
  if (!d) return { result: "not-found", error: auto ? "Indeed no bajó el PDF en 25 s" : null, pista: !auto };
  const r = await procesaDescarga(d, tabId, msg.externalId);
  // Solo la descarga que disparó la extensión (auto) y solo si subió bien: se borra el duplicado de Descargas.
  if (auto && (r.result === "saved" || r.result === "exists")) quitaDescargaAuto(d.id);
  return { ...r, perfil: !!d.perfilIndeed };
}

// ---------------------------------------------------------------------------
// 0.7.3: Indeed puede ABRIR el PDF en una pestaña nueva en vez de descargarlo. Toda pestaña cuyo openerTabId es la
// pestaña auxiliar se mira: si su URL es https *.indeed.com, blob: o data: de Indeed se baja (sesión de Indeed / desde la
// auxiliar), se valida por bytes y se sube al externalId del worker. La pestaña hija se cierra siempre (la abrió la
// extensión). Sin permisos nuevos: tabs.onCreated/onUpdated dan la URL en hosts con host_permissions (*.indeed.com).
// ---------------------------------------------------------------------------
let hijasVistas = [];
let ultimoFoco = null; // 0.7.8: ya no se activa la pestaña auxiliar; queda por compatibilidad // diagnóstico: host+ruta oculta de cada pestaña nueva
const hijasEnProceso = new Set();

function miraHija(tabId, url) {
  const a = aux;
  if (!a || hijasEnProceso.has(tabId)) return;
  const h = N.urlDePestanaHija(url);
  if (!h) {
    if (url && !/^about:|^chrome:/i.test(url)) hijasVistas.push(`${N.rutaSegura(url)} (no es de Indeed)`);
    return;
  }
  hijasEnProceso.add(tabId);
  const d = { id: `tab${tabId}`, en: Date.now(), esquema: h.esquema, url: h.url, ruta: N.rutaSegura(h.url), clave: a.perfil.clave };
  procesaDescarga(d, a.tabId, a.externalId).then((r) => {
    hijasVistas.push(`${d.ruta} → ${r.result}${r.error ? ` (${String(r.error).slice(0, 60)})` : ""}`);
    chrome.tabs.remove(tabId).catch(() => {});
    hijasEnProceso.delete(tabId);
    if (aux === a && (r.result === "saved" || r.result === "exists")) a.fin({ result: r.result, error: null, perfil: false, via: "pestaña nueva" });
  });
}

if (chrome.tabs && chrome.tabs.onCreated) {
  chrome.tabs.onCreated.addListener((tab) => {
    if (!aux || tab.openerTabId !== aux.tabId) return;
    aux.hijas.push(tab.id);
    const u = tab.pendingUrl || tab.url;
    if (u && u !== "about:blank") miraHija(tab.id, u);
  });
  chrome.tabs.onUpdated.addListener((tabId, cambio) => {
    if (!aux || !aux.hijas.includes(tabId) || !cambio.url) return;
    if (cambio.url !== "about:blank") miraHija(tabId, cambio.url);
  });
}

async function devuelveFoco() {
  const f = ultimoFoco;
  if (!f || f.devuelto) return;
  f.devuelto = true;
  if (typeof f.tabId === "number") await chrome.tabs.update(f.tabId, { active: true }).catch(() => {});
}

// 0.8.1: la pestaña auxiliar se reutiliza: además del id de pestaña, el nonce del trabajo y el perfil de sender.url.
const esAux = (sender, msg) => !!(sender && sender.tab && N.auxMensajeValido(aux, sender.tab.id, msg && msg.nonce, sender.url || sender.tab.url || ""));

chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  if (msg && msg.tipo === "auxiliar?") {
    responder(esAux(sender, msg) ? { ok: true, perfil: aux.perfil, externalId: aux.externalId, version: VERSION } : { ok: false });
    return false;
  }
  if (msg && msg.tipo === "auxiliarFin") {
    if (esAux(sender, msg)) {
      const r = msg.resultado || {};
      aux.fin({ result: typeof r.result === "string" ? r.result : "failed", error: typeof r.error === "string" ? r.error.slice(0, 400) : null, perfil: r.perfil === true, via: typeof r.via === "string" ? r.via.slice(0, 40) : undefined });
    }
    responder({ ok: true });
    return false;
  }
  if (msg && msg.tipo === "diagDescargas") {
    chrome.storage.session.get("ultimaDescarga").then(
      ({ ultimaDescarga }) => responder({ linea: N.lineaDescarga(ultimaDescarga || null) }),
      () => responder({ linea: N.lineaDescarga(null) }),
    );
    return true;
  }
  if (msg && msg.tipo === "cancelaEsperaAuto") {
    // La pestaña no encontró la opción de descarga: su espera «auto» ya no debe llevarse (ni borrar) otra descarga.
    const clave = N.resumeKeyDeUrl((sender && (sender.url || (sender.tab && sender.tab.url))) || "");
    for (const w of esperas) if (w.auto && w.clave === clave && w.tabId === (sender.tab && sender.tab.id)) { esperas.delete(w); w.listo(null); }
    responder({ ok: true });
    return false;
  }
  if (msg && msg.tipo === "armaManual") {
    responder(armaManual(msg, sender));
    return false;
  }
  if (msg && msg.tipo === "cvDescarga") {
    cvDescarga(msg, sender).then(responder, () => responder({ result: "failed", error: "Error interno de la extensión." }));
    return true;
  }
  // El CV de la pestaña auxiliar va SIEMPRE al externalId que guardó el worker, no al que diga la pestaña.
  const idCv = msg && msg.tipo === "cv" && esAux(sender, msg) ? aux.externalId : msg && msg.externalId;
  const trabajo =
    msg && msg.tipo === "enviar" ? enviar(msg.item) : msg && msg.tipo === "probar" ? probar() : msg && msg.tipo === "puestos" ? puestos() : msg && msg.tipo === "cv" ? enviarCv(idCv, msg.base64) : msg && msg.tipo === "perfilAuto" ? perfilAuto(msg, sender) : msg && msg.tipo === "colaEstado" ? estadoCola() : msg && msg.tipo === "colaLimpia" ? limpiaCola() : null;
  if (!trabajo) return false;
  trabajo.then(responder, () => responder({ ok: false, error: "Error interno de la extensión." }));
  return true;
});
