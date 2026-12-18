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
// enlaza el perfil: se abre ese perfil en una pestaña en segundo plano, su content script trae el CV y se cierra.
//   - Una sola pestaña auxiliar a la vez; tope TIEMPO_AUX_MS; sin reintentos.
//   - Solo URLs que acepta N.perfilDeEnlace (https, host exacto resumes.indeed.com / employers.indeed.com).
//   - La pestaña auxiliar se reconoce SOLO por sender.tab.id (nunca por URL ni DOM) y el externalId lo pone el worker.
//   - Sin permiso «tabs»: tabs.create/remove y sender.tab.id no lo necesitan.
// ---------------------------------------------------------------------------
const TIEMPO_AUX_MS = 25000;
let aux = null; // { tabId, perfil, externalId, fin(resultado) }

async function perfilAuto(msg) {
  const perfil = N.perfilDeEnlace(msg && msg.url);
  if (!perfil) return { result: "failed", error: "el enlace del perfil no es de Indeed" };
  if (typeof msg.externalId !== "string" || !/^[\x21-\x7e]{1,200}$/.test(msg.externalId)) return { result: "failed", error: "datos no válidos" };
  // Una a la vez, también si el worker se reinició con una auxiliar abierta (chrome.storage.session).
  const { auxHasta = 0 } = await chrome.storage.session.get("auxHasta").catch(() => ({}));
  if (aux || auxHasta > Date.now()) return { result: "failed", error: "ya hay otro perfil abriéndose; espera unos segundos" };
  await chrome.storage.session.set({ auxHasta: Date.now() + TIEMPO_AUX_MS + 5000 }).catch(() => {});
  let tabId = null;
  try {
    const desde = Date.now();
    hijasVistas = [];
    ultimoFoco = null;
    const tab = await chrome.tabs.create({ url: perfil.url, active: false });
    tabId = tab.id;
    const r = await new Promise((resolver) => {
      const timer = setTimeout(() => fin({ result: "failed", error: "el perfil no dio el CV en 25 s" }), TIEMPO_AUX_MS);
      const alCerrar = (id) => { if (id === tabId) fin({ result: "failed", error: "se cerró la pestaña del perfil" }); };
      function fin(r) {
        clearTimeout(timer);
        chrome.tabs.onRemoved.removeListener(alCerrar);
        aux = null;
        resolver(r);
      }
      chrome.tabs.onRemoved.addListener(alCerrar);
      aux = { tabId, perfil, externalId: msg.externalId, fin, hijas: [], foco: null };
    });
    // 0.7.2: si no se guardó, el motivo lleva la versión y lo que vio chrome.downloads (antes se perdía).
    if (r.result === "saved" || r.result === "exists") return r;
    const vio = `${N.resumenDescargasAux(descargas, perfil.clave, desde)}${hijasVistas.length ? ` · pestañas nuevas: ${hijasVistas.join("; ")}` : " · Indeed no abrió pestañas nuevas"}`;
    const base = r.error || "sin motivo";
    return { ...r, error: `${base.startsWith("[v") ? base : `[v${VERSION}] ${base}`} · ${vio}`.slice(0, 700) };
  } catch {
    aux = null;
    return { result: "failed", error: "no se pudo abrir el perfil" };
  } finally {
    await devuelveFoco();
    if (tabId !== null) chrome.tabs.remove(tabId).catch(() => {});
    await chrome.storage.session.remove("auxHasta").catch(() => {});
  }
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
    const base = N.descargaDeIndeed(item);
    if (!base) return;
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
    anotaDiag(d, {});
  });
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
let ultimoFoco = null; // { tabId, devuelto } del respaldo activaAux; sobrevive a aux = null // diagnóstico: host+ruta oculta de cada pestaña nueva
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

/** Respaldo: la pestaña auxiliar se hace visible un momento (algunas descargas no salen de una pestaña oculta). */
async function activaAux(tab) {
  const a = aux;
  const [antes] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
  a.foco = ultimoFoco = { tabId: antes ? antes.id : null };
  await chrome.tabs.update(tab.id, { active: true });
  setTimeout(() => { if (aux === a) devuelveFoco(); }, 5000);
  return { ok: true };
}

async function devuelveFoco() {
  const f = ultimoFoco;
  if (!f || f.devuelto) return;
  f.devuelto = true;
  if (typeof f.tabId === "number") await chrome.tabs.update(f.tabId, { active: true }).catch(() => {});
}

const esAux = (sender) => !!(aux && sender && sender.tab && sender.tab.id === aux.tabId);

chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  if (msg && msg.tipo === "auxiliar?") {
    responder(esAux(sender) ? { ok: true, perfil: aux.perfil, externalId: aux.externalId, version: VERSION } : { ok: false });
    return false;
  }
  if (msg && msg.tipo === "auxiliarFin") {
    if (esAux(sender)) {
      const r = msg.resultado || {};
      aux.fin({ result: typeof r.result === "string" ? r.result : "failed", error: typeof r.error === "string" ? r.error.slice(0, 400) : null, perfil: r.perfil === true, via: typeof r.via === "string" ? r.via.slice(0, 40) : undefined });
    }
    responder({ ok: true });
    return false;
  }
  if (msg && msg.tipo === "activaAux") {
    // 0.7.3 (respaldo): solo la pestaña auxiliar, una vez; el foco vuelve a la pestaña de antes (devuelveFoco).
    if (!esAux(sender) || aux.foco) { responder({ ok: false }); return false; }
    activaAux(sender.tab).then(responder, () => responder({ ok: false }));
    return true;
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
  if (msg && msg.tipo === "cvDescarga") {
    cvDescarga(msg, sender).then(responder, () => responder({ result: "failed", error: "Error interno de la extensión." }));
    return true;
  }
  // El CV de la pestaña auxiliar va SIEMPRE al externalId que guardó el worker, no al que diga la pestaña.
  const idCv = msg && msg.tipo === "cv" && esAux(sender) ? aux.externalId : msg && msg.externalId;
  const trabajo =
    msg && msg.tipo === "enviar" ? enviar(msg.item) : msg && msg.tipo === "probar" ? probar() : msg && msg.tipo === "puestos" ? puestos() : msg && msg.tipo === "cv" ? enviarCv(idCv, msg.base64) : msg && msg.tipo === "perfilAuto" ? perfilAuto(msg) : null;
  if (!trabajo) return false;
  trabajo.then(responder, () => responder({ ok: false, error: "Error interno de la extensión." }));
  return true;
});
