// Microsoft Store (paquete MSIX/APPX). La Store firma el paquete y lo actualiza ella misma, así que cuando la app corre
// instalada desde la Store NO se usa electron-updater, ni se instala el certificado propio de RTG (.cer), ni se toca el
// arranque con Windows (en un paquete MSIX eso lo declara el manifiesto, no el registro).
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

module.exports = { esTienda, identidadDeTienda };
