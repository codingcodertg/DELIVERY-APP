// Configuración del paquete para la Microsoft Store: `npm run dist:store` → dist/iFloor-Store-<versión>.appx.
// Parte de la misma configuración de package.json (la del instalador nsis, que no cambia) y solo le añade el target
// appx. El paquete NO se firma con nuestro .pfx: Partner Center lo firma al publicarlo (por eso no hace falta CSC_LINK).
const fs = require("node:fs");
const { identidadDeTienda } = require("./tienda.js");
const base = require("./package.json").build;

const id = identidadDeTienda(process.env);
if (id.faltan.length) {
  console.warn(`[store] Faltan datos de Partner Center (${id.faltan.join(", ")}). El paquete sale para probar, pero la Store lo rechazará. Ver desktop/README.md → Microsoft Store.`);
}
// Con placeholders se usan valores válidos de forma para que el build no falle.
const ok = (v, def) => (v && !/PEGAR_/.test(v) ? v : def);

/**
 * 1.7.7: la tarea de inicio le pasa «--oculta» a la app (build/appx-extensiones.xml), con un atributo que Windows entiende
 * desde la versión 2004 (19041). La plantilla de electron-builder no declara ese espacio de nombres: se añade aquí, y como
 * «ignorable», para que un Windows más viejo se lo salte y abra la ventana como hoy, sin subir la versión mínima.
 */
function declaraParametros(ruta) {
  const antes = fs.readFileSync(ruta, "utf8");
  const despues = antes.replace(/<Package\b(?![^>]*xmlns:uap10)/, '<Package IgnorableNamespaces="uap10" xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"');
  if (despues === antes) throw new Error("appxmanifest: no se pudo declarar uap10");
  fs.writeFileSync(ruta, despues);
}

module.exports = {
  ...base,
  appxManifestCreated: declaraParametros,
  publish: null,
  files: base.files.filter((f) => f !== "build/rtg-hub-codesign.cer").concat(["tienda.js"]),
  win: { ...base.win, target: ["appx"], signtoolOptions: undefined },
  artifactName: "iFloor-Store-${version}.${ext}",
  appx: {
    applicationId: "iFloor",
    identityName: ok(id.identityName, "RTG.iFloor.Placeholder"),
    publisher: ok(id.publisher, "CN=00000000-0000-0000-0000-000000000000"),
    publisherDisplayName: ok(id.publisherDisplayName, "RTG Placeholder"),
    displayName: "iFloor",
    backgroundColor: "#111827",
    // Partner Center no acepta un .msix que admita Windows 10.0.17134 o anterior, y la CLI de la Store solo sube .msix.
    minVersion: "10.0.17763.0",
    languages: ["es-MX", "en-US"],
    // Se abre con Windows (dueño, dic 2026). No se usa «addAutoLaunchExtension»: fija TaskId="SlackStartup". El TaskId de
    // este archivo no se cambia nunca: Windows guarda con él si la persona lo apagó en Configuración → Inicio.
    customExtensionsPath: "build/appx-extensiones.xml",
  },
};
