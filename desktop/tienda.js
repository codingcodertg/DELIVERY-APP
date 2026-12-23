// Microsoft Store (paquete MSIX/APPX). La Store firma el paquete y lo actualiza ella misma, así que cuando la app corre
// instalada desde la Store NO se usa electron-updater, ni se instala el certificado propio de RTG (.cer), ni se toca el
// arranque con Windows desde el código: lo declara el manifiesto (build/appx-extensiones.xml) y lo apaga la persona.
// Electron pone `process.windowsStore === true` solo dentro de un paquete APPX/MSIX.
const fs = require("node:fs");
const path = require("node:path");

/** ¿Corre como app de la Microsoft Store? */
function esTienda(proc = process) {
  return !!proc && proc.windowsStore === true;
}

const PLACEHOLDER = /^PEGAR_|^CN=PEGAR_/;

/**
 * Identidad del paquete de la Store. Sale de Partner Center → la app → Product management → Product identity:
 *   Package/Identity/Name                     → identityName
 *   Package/Identity/Publisher                → publisher (empieza por "CN=")
 *   Package/Properties/PublisherDisplayName   → publisherDisplayName
 * Las variables de entorno mandan sobre desktop/store-identidad.json. Ninguno de estos datos es secreto.
 */
function identidadDeTienda(env = {}, archivo = path.join(__dirname, "store-identidad.json")) {
  let json = {};
  try { json = JSON.parse(fs.readFileSync(archivo, "utf8")); } catch { /* sin archivo: solo variables */ }
  const id = {
    identityName: env.RTG_STORE_IDENTITY_NAME || json.identityName || "",
    publisher: env.RTG_STORE_PUBLISHER || json.publisher || "",
    publisherDisplayName: env.RTG_STORE_PUBLISHER_DISPLAY_NAME || json.publisherDisplayName || "",
  };
  const faltan = Object.entries(id).filter(([, v]) => !v || PLACEHOLDER.test(v)).map(([k]) => k);
  if (id.publisher && !id.publisher.startsWith("CN=")) faltan.push("publisher (debe empezar por CN=)");
  return { ...id, faltan };
}

/**
 * El ID de producto de iFloor en la Microsoft Store (Partner Center → la app → Product identity → Store ID, p. ej.
 * "9NXXXXXXXXXX"). iFloor está publicada desde diciembre de 2026. Si se deja vacío NO se ofrece la Store (una búsqueda por nombre podría enseñar la
 * app de otro), solo el instalador oficial.
 */
const STORE_PRODUCT_ID = "9NGBSVQSDTK1";

/** El instalador a mano: link público y fijo del hub a la última versión (Blob). Antes GitHub Releases, que deja de
 * servir sin login cuando el repositorio pasa a privado. */
const INSTALADOR_MANUAL = "https://rtg-hub.vercel.app/api/descargas/ifloor";

/** El enlace a la ficha de iFloor en la Store, o null si no hay ID válido: nunca una búsqueda por nombre. */
function enlaceTienda(id = STORE_PRODUCT_ID) {
  const limpio = String(id || "").trim();
  return /^[A-Za-z0-9]{12}$/.test(limpio)
    ? `ms-windows-store://pdp/?productid=${limpio}`
    : null;
}

module.exports = { esTienda, identidadDeTienda, enlaceTienda, STORE_PRODUCT_ID, INSTALADOR_MANUAL };
