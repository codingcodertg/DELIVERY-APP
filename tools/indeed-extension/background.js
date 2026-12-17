/*
 * Service worker: el ÚNICO que habla con el hub. Como tiene host_permissions para rtg-hub.vercel.app no necesita CORS.
 * El token se lee de chrome.storage.local y nunca se escribe en el log ni se devuelve a la página.
 */
importScripts("nucleo.js");

const N = globalThis.RTGNucleo;
const HUB = N.HUB;
const RUTA = `${HUB}/api/indeed-bot/ingest`;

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
    const tab = await chrome.tabs.create({ url: perfil.url, active: false });
    tabId = tab.id;
    return await new Promise((resolver) => {
      const timer = setTimeout(() => fin({ result: "failed", error: "el perfil no dio el CV en 25 s" }), TIEMPO_AUX_MS);
      const alCerrar = (id) => { if (id === tabId) fin({ result: "failed", error: "se cerró la pestaña del perfil" }); };
      function fin(r) {
        clearTimeout(timer);
        chrome.tabs.onRemoved.removeListener(alCerrar);
        aux = null;
        resolver(r);
      }
      chrome.tabs.onRemoved.addListener(alCerrar);
      aux = { tabId, perfil, externalId: msg.externalId, fin };
    });
  } catch {
    aux = null;
    return { result: "failed", error: "no se pudo abrir el perfil" };
  } finally {
    if (tabId !== null) chrome.tabs.remove(tabId).catch(() => {});
    await chrome.storage.session.remove("auxHasta").catch(() => {});
  }
}

const esAux = (sender) => !!(aux && sender && sender.tab && sender.tab.id === aux.tabId);

chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  if (msg && msg.tipo === "auxiliar?") {
    responder(esAux(sender) ? { ok: true, perfil: aux.perfil, externalId: aux.externalId } : { ok: false });
    return false;
  }
  if (msg && msg.tipo === "auxiliarFin") {
    if (esAux(sender)) {
      const r = msg.resultado || {};
      aux.fin({ result: typeof r.result === "string" ? r.result : "failed", error: typeof r.error === "string" ? r.error.slice(0, 200) : null });
    }
    responder({ ok: true });
    return false;
  }
  // El CV de la pestaña auxiliar va SIEMPRE al externalId que guardó el worker, no al que diga la pestaña.
  const idCv = msg && msg.tipo === "cv" && esAux(sender) ? aux.externalId : msg && msg.externalId;
  const trabajo =
    msg && msg.tipo === "enviar" ? enviar(msg.item) : msg && msg.tipo === "probar" ? probar() : msg && msg.tipo === "puestos" ? puestos() : msg && msg.tipo === "cv" ? enviarCv(idCv, msg.base64) : msg && msg.tipo === "perfilAuto" ? perfilAuto(msg) : null;
  if (!trabajo) return false;
  trabajo.then(responder, () => responder({ ok: false, error: "Error interno de la extensión." }));
  return true;
});
