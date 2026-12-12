"use strict";

// ============================================================
// Que una actualización que no se instala no se vuelva un bucle (1.6.8).
//
// El bucle (visto en actualizacion.log, 2 y 8 dic): «instalando 1.6.7» → la app se cierra → vuelve a abrir en la
// MISMA versión → a los 15 s encuentra el instalador ya bajado en la caché → pregunta otra vez → «Actualizar ahora» →
// se cierra… Nada recordaba que el intento anterior había fallado, y «Luego» además instalaba al cerrar, otra vez.
//
// Ahora se apunta cada intento en el disco ANTES de cerrar. Al arrancar, si se intentó instalar la versión X y sigue
// corriendo una más vieja, ese intento falló. Tras MAX_FALLOS fallos seguidos con la misma versión, esa versión se
// deja en pausa un día: ni pregunta, ni se instala al cerrar. Pasado el día, se permite UN intento más.
//
// No depende de Electron, así que se prueba sola (src/lib/desktop-intentos-actualizacion.test.ts).
// ============================================================

const MAX_FALLOS = 2;
const PAUSA_MS = 24 * 60 * 60 * 1000;

function versionMenor(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x < y;
  }
  return false;
}

const vacio = () => ({ version: null, fallos: 0, enCurso: false, pausaHasta: 0 });

function normaliza(e) {
  if (!e || typeof e !== "object" || typeof e.version !== "string") return vacio();
  return {
    version: e.version,
    fallos: Number.isFinite(e.fallos) ? e.fallos : 0,
    enCurso: e.enCurso === true,
    pausaHasta: Number.isFinite(e.pausaHasta) ? e.pausaHasta : 0,
  };
}

/**
 * Al arrancar: ¿falló el último intento?
 * @returns {{ estado: object, fallo: boolean, pausada: boolean }}
 */
function alArrancar(estadoGuardado, versionActual, ahora) {
  const e = normaliza(estadoGuardado);
  if (!e.version || !versionMenor(versionActual, e.version)) return { estado: vacio(), fallo: false, pausada: false };
  if (!e.enCurso) return { estado: e, fallo: false, pausada: e.pausaHasta > ahora };
  const fallos = e.fallos + 1;
  const pausaHasta = fallos >= MAX_FALLOS ? ahora + PAUSA_MS : 0;
  return { estado: { ...e, fallos, enCurso: false, pausaHasta }, fallo: true, pausada: pausaHasta > ahora };
}

/** ¿Se puede ofrecer/instalar esta versión ahora? */
function puedeInstalar(estadoGuardado, version, ahora) {
  const e = normaliza(estadoGuardado);
  if (e.version !== version) return true;
  return !(e.pausaHasta > ahora);
}

/** Se apunta justo antes de lanzar el instalador. */
function registraIntento(estadoGuardado, version) {
  const e = normaliza(estadoGuardado);
  const base = e.version === version ? e : { ...vacio(), version };
  return { ...base, enCurso: true };
}

module.exports = { alArrancar, puedeInstalar, registraIntento, versionMenor, MAX_FALLOS, PAUSA_MS };
