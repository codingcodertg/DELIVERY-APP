/*
 * Service worker: el ÚNICO que habla con el hub. Como tiene host_permissions para rtg-hub.vercel.app no necesita CORS.
 * El token se lee de chrome.storage.local y nunca se escribe en el log ni se devuelve a la página.
 */
importScripts("nucleo.js");

const N = globalThis.RTGNucleo;
const HUB = "https://rtg-hub.vercel.app";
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

chrome.runtime.onMessage.addListener((msg, _sender, responder) => {
  const trabajo =
    msg && msg.tipo === "enviar" ? enviar(msg.item) : msg && msg.tipo === "probar" ? probar() : msg && msg.tipo === "puestos" ? puestos() : null;
  if (!trabajo) return false;
  trabajo.then(responder, () => responder({ ok: false, error: "Error interno de la extensión." }));
  return true;
});
