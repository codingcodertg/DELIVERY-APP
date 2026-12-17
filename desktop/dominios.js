"use strict";

// ============================================================
// Los dominios del hub: EL ÚNICO SITIO donde se escriben.
//
// Lo leen la app de escritorio (main.js, origenes.js), la cáscara de Android
// (mobile/capacitor.config.ts) y la web (src/lib/sitio.ts). Una prueba
// (src/lib/sitio.test.ts) falla si alguno se separa de aquí.
//
// Cambio de dominio a iFloor (feat/dominio-ifloor):
//   1. Cuando el dominio esté comprado y agregado en Vercel, poner su origen en
//      DOMINIO_NUEVO, p. ej. "https://ifloorhub.com". Mientras esté vacío no
//      hace nada (un placeholder con forma de URL quedaría de confianza).
//   2. SITIO_ACTUAL NO se cambia en el mismo paso: las apps instaladas y el
//      auto-update (desktop/package.json → publish.url) apuntan a él, y debe
//      seguir sirviendo siempre. Ver dominio-ifloor/INSTRUCCIONES.md.
// ============================================================

/** El dominio de siempre. Debe seguir funcionando aunque haya uno nuevo. */
const SITIO_ACTUAL = "https://rtg-hub.vercel.app";

/** DOMINIO_NUEVO: el origen iFloor (comprado el 2026-12-16). Vacío = sin dominio nuevo. www.ifloor.work redirige aquí. */
const DOMINIO_NUEVO = "https://ifloor.work";

function origenDe(u) {
  try {
    const url = new URL(u);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** Orígenes que son «nuestros» (https, sin duplicados, sin vacíos). */
const ORIGENES_PROPIOS = [...new Set([SITIO_ACTUAL, DOMINIO_NUEVO].map(origenDe).filter(Boolean))];

module.exports = { SITIO_ACTUAL, DOMINIO_NUEVO, ORIGENES_PROPIOS };
