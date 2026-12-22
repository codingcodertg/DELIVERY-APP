"use strict";

// ============================================================
// Que una actualización que no se instala no se vuelva un bucle (1.6.8; 1.7.2: un solo fallo basta).
//
// El bucle (visto en actualizacion.log, 2 y 8 dic): «instalando 1.6.7» → la app se cierra → vuelve a abrir en la
// MISMA versión → a los 15 s encuentra el instalador ya bajado en la caché → pregunta otra vez → «Actualizar ahora» →
// se cierra… Nada recordaba que el intento anterior había fallado, y «Luego» además instalaba al cerrar, otra vez.
//
// Se apunta cada intento en el disco ANTES de cerrar (actualizacion-intentos.json). Al arrancar, si se intentó instalar
// la versión X y sigue corriendo una más vieja, ese intento falló. 1.7.2: con el Control inteligente de aplicaciones
// (Smart App Control) de Windows 11, el instalador firmado con nuestro certificado se bloquea SIEMPRE (eventos 3033/3077
// de Code Integrity): reintentar no sirve. Tras MAX_FALLOS (1) fallo esa versión queda BLOQUEADA: ni se ofrece ni se
// instala al cerrar, y la app explica que hay que instalar iFloor desde la Microsoft Store (o el instalador a mano).
// Una versión más nueva sí se vuelve a ofrecer (una vez).
//
// Si falta el marcador (p. ej. lo apuntó una versión sin él), se mira también actualizacion.log: un «instalando X»
// seguido de un «arranca» con una versión menor que X es el mismo fallo (fallosDesdeLog).
//
// No depende de Electron, así que se prueba sola (src/lib/desktop-intentos-actualizacion.test.ts).
// ============================================================

const MAX_FALLOS = 1;

function versionMenor(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x < y;
  }
  return false;
}

const vacio = () => ({ version: null, fallos: 0, enCurso: false, bloqueada: false });

function normaliza(e) {
  if (!e || typeof e !== "object" || typeof e.version !== "string") return vacio();
  const fallos = Number.isFinite(e.fallos) ? e.fallos : 0;
  return {
    version: e.version,
    fallos,
    enCurso: e.enCurso === true,
    // Un estado de 1.6.8–1.7.1 (con pausaHasta y sin bloqueada) que ya contaba un fallo queda bloqueado igual.
    bloqueada: e.bloqueada === true || fallos >= MAX_FALLOS,
  };
}

/**
 * Lee actualizacion.log: ¿el último «instalando X» terminó con un «arranca» de una versión menor que X?
 * Las líneas son «<fecha> v<versión> <texto>». Devuelve la X que falló, o null.
 */
function fallosDesdeLog(texto) {
  const lineas = String(texto || "").split(/\r?\n/);
  let intento = null;
  let fallida = null;
  for (const l of lineas) {
    const m = /^\S+ v(\S+) (.*)$/.exec(l.trim());
    if (!m) continue;
    const [, version, resto] = m;
    const inst = /^instalando (\S+)/.exec(resto);
    if (inst) { intento = inst[1]; continue; }
    if (intento && /^arranca\b/.test(resto)) {
      fallida = versionMenor(version, intento) ? intento : null;
      intento = null;
    }
  }
  return fallida;
}

/**
 * Al arrancar: ¿falló el último intento?
 * @param logTexto  actualizacion.log (opcional): si el marcador no sabe del intento, el registro sí.
 * @returns {{ estado: object, fallo: boolean, bloqueada: boolean }}
 */
function alArrancar(estadoGuardado, versionActual, logTexto) {
  let e = normaliza(estadoGuardado);
  const delLog = fallosDesdeLog(logTexto);
  // El registro dice que falló una versión que el marcador no tiene en curso (ni ya contada): se cuenta como intento.
  if (delLog && versionMenor(versionActual, delLog) && e.version !== delLog) e = { ...vacio(), version: delLog, enCurso: true };
  if (!e.version || !versionMenor(versionActual, e.version)) return { estado: vacio(), fallo: false, bloqueada: false };
  if (!e.enCurso) return { estado: e, fallo: false, bloqueada: e.bloqueada };
  const fallos = e.fallos + 1;
  const bloqueada = e.bloqueada || fallos >= MAX_FALLOS;
  return { estado: { ...e, fallos, enCurso: false, bloqueada }, fallo: true, bloqueada };
}

/** ¿Se puede ofrecer/instalar esta versión? */
function puedeInstalar(estadoGuardado, version) {
  const e = normaliza(estadoGuardado);
  return !(e.version === version && e.bloqueada);
}

/** Se apunta justo antes de lanzar el instalador. */
function registraIntento(estadoGuardado, version) {
  const e = normaliza(estadoGuardado);
  const base = e.version === version ? e : { ...vacio(), version };
  return { ...base, enCurso: true };
}

/**
 * El aviso cuando Windows bloqueó la actualización. `idioma`: el de la app (app.getLocale()). `hayTienda`: ¿hay ficha
 * propia en la Microsoft Store (tienda.enlaceTienda())? Sin ella no se nombra la Store como salida. `acciones` dice qué
 * hace cada botón, en el mismo orden: "tienda" | "instalador" | "cerrar".
 */
function avisoBloqueo(version, idioma, hayTienda = false) {
  const es = /^es\b|^es-/i.test(String(idioma || ""));
  const acciones = hayTienda ? ["tienda", "instalador", "cerrar"] : ["instalador", "cerrar"];
  const botones = es
    ? { tienda: "Abrir Microsoft Store", instalador: "Descargar instalador", cerrar: "Cerrar" }
    : { tienda: "Open Microsoft Store", instalador: "Download installer", cerrar: "Close" };
  const comun = { acciones, buttons: acciones.map((a) => botones[a]) };
  if (es) {
    return {
      ...comun,
      title: "Windows bloqueó la actualización",
      message: hayTienda
        ? "Windows bloqueó la actualización (Smart App Control). Instala iFloor desde la Microsoft Store."
        : "Windows bloqueó la actualización (Smart App Control). Puedes seguir usando iFloor en esta versión.",
      detail: `iFloor ${version} no se pudo instalar: el «Control inteligente de aplicaciones» de Windows bloquea el instalador. La app no volverá a intentarlo con esta versión. ${hayTienda
        ? "Instala iFloor desde la Microsoft Store (se actualiza sola); luego cierra y desinstala esta versión en Configuración → Aplicaciones, para no quedarte con dos, y abre la de la Store. O descarga el instalador y ábrelo a mano."
        : "Para actualizar, descarga el instalador oficial con este botón y ábrelo a mano. Si Windows también lo bloquea, avisa al administrador de RTG. No instales iFloor desde otro sitio."}`,
    };
  }
  return {
    ...comun,
    title: "Windows blocked the update",
    message: hayTienda
      ? "Windows blocked the update (Smart App Control). Install iFloor from the Microsoft Store."
      : "Windows blocked the update (Smart App Control). You can keep using this version of iFloor.",
    detail: `iFloor ${version} could not be installed: Windows Smart App Control blocks the installer. The app will not try this version again. ${hayTienda
      ? "Install iFloor from the Microsoft Store (it updates itself); then close and uninstall this version in Settings → Apps, so you do not keep two, and open the Store one. Or download the installer and run it manually."
      : "To update, download the official installer with this button and run it manually. If Windows blocks it too, tell your RTG administrator. Do not install iFloor from anywhere else."}`,
  };
}

module.exports = { alArrancar, puedeInstalar, registraIntento, versionMenor, fallosDesdeLog, avisoBloqueo, MAX_FALLOS };
