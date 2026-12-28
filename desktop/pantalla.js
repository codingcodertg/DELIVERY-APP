"use strict";
// Compartir pantalla en iFloor Chat. Electron 33 no trae selector: sin uno, `getDisplayMedia` falla. Aquí van las reglas y los
// textos, sin Electron, para poder probarlos (src/lib/desktop-pantalla.test.ts); las ventanas están en pantalla-ventanas.js.

/** Lo que la app añade a su agente para que la web sepa que ya se puede compartir desde aquí (src/lib/chat/pantalla.ts). */
const AGENTE = "IFloorPantalla/1";
/** Lo que hace la página: dice que comparte en `window.__ifloorPantalla` y para con este evento. El hub sigue sin preload. */
const DEJA = "rtg:dejar-pantalla";
const LEE = "(() => { const p = window.__ifloorPantalla; return p ? { titulo: String(p.titulo), miran: String(p.miran), boton: String(p.boton) } : null; })()";
const PARA = `window.dispatchEvent(new CustomEvent(${JSON.stringify(DEJA)}))`;

/** ¿Se atiende? Solo una página nuestra, porque la persona tocó algo, pidiendo vídeo, y de una en una. */
function seAtiende({ nuestra, gesto, video, ocupado }) {
  return nuestra === true && gesto === true && video === true && !ocupado;
}

/**
 * El identificador para que la ventana la capture WINDOWS. `getMediaSourceId()` da a las ventanas de la propia app uno terminado en
 * `:1` y con ese Chromium las pinta por dentro, sin mirar `setContentProtection`: Customers protegida se vería entera (comprobado
 * en Electron 33.4.11). Terminado en `:0` pasa por el sistema y la protección manda.
 */
function porElSistema(id) {
  return String(id).replace(/^(window:\d+):\d+$/, "$1:0");
}

/** Lo que se enseña: primero las pantallas. Nunca las ventanas de este selector ni del aviso flotante, ni una sin nombre. */
function opciones(fuentes, propias = []) {
  const fuera = new Set(propias.map(porElSistema));
  const hay = (fuentes || []).filter((f) => f && f.id).map((f) => ({ id: porElSistema(f.id), name: f.name, thumbnail: f.thumbnail })).filter((f) => !fuera.has(f.id));
  const pantallas = hay.filter((f) => f.id.startsWith("screen:"));
  const ventanas = hay.filter((f) => f.id.startsWith("window:") && String(f.name || "").trim());
  return { pantallas, ventanas };
}

/** Lo que manda el selector solo vale si es una de las que se enseñaron. */
function elegida(id, { pantallas, ventanas }) {
  return typeof id === "string" ? [...pantallas, ...ventanas].find((f) => f.id === id) || null : null;
}

const corto = (x, n) => String(x == null ? "" : x).replace(/\s+/g, " ").trim().slice(0, n);
/** Lo que dijo la página para el aviso flotante, limpio; null: ya no comparte. */
function leeAviso(x) {
  return x && typeof x === "object" && x.titulo ? { titulo: corto(x.titulo, 160), miran: corto(x.miran, 200), boton: corto(x.boton, 40) } : null;
}

function textos(idioma) {
  return /^es\b/i.test(String(idioma || "")) ? {
    idioma: "es", titulo: "Compartir pantalla", pregunta: "¿Qué quieres compartir?",
    nota: "Los demás verán todo lo que salga ahí mientras compartes, también avisos y datos de clientes.",
    pantallas: "Pantalla completa", ventanas: "Una ventana", pantalla: "Pantalla", ninguna: "No hay ventanas abiertas. Las minimizadas no salen.",
    cancelar: "Cancelar", compartir: "Compartir",
  } : {
    idioma: "en", titulo: "Share your screen", pregunta: "What do you want to share?",
    nota: "The others will see everything that appears there while you share, including notifications and customer data.",
    pantallas: "Entire screen", ventanas: "A window", pantalla: "Screen", ninguna: "No open windows. Minimized ones are not listed.",
    cancelar: "Cancel", compartir: "Share",
  };
}

module.exports = { AGENTE, DEJA, LEE, PARA, seAtiende, porElSistema, opciones, elegida, leeAviso, textos };
