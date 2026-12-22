// iFloor de la Microsoft Store y el iFloor clásico (instalador nsis) en la misma PC. Los dos se abren con Windows y
// comparten la carpeta de datos y el candado de instancia única, así que en cada PC debe quedar uno solo. La app de la
// Store detecta la clásica (solo lee: nunca desinstala nada) y lo avisa como mucho una vez al día.
// Aquí va la lógica, sin Electron, para poder probarla; main.js pone los diálogos.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

/** El GUID de la clásica en «Aplicaciones instaladas»: electron-builder lo saca del appId (net.rdztilegroup.hub). */
const GUID_CLASICA = "6518596e-df58-5bd6-8ce5-00520ccbd59d";
const CLAVE_CLASICA = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${GUID_CLASICA}`;
/** «Aplicaciones instaladas» de Windows (en Windows 10, «Aplicaciones y características»). */
const APPS_INSTALADAS = "ms-settings:appsfeatures";

/** La carpeta de la clásica: el instalador es por usuario y no deja elegir otra. */
function carpetaClasica(env = process.env) {
  return env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, "Programs", "rtg-hub-desktop") : null;
}

/**
 * ¿Está instalada la clásica? { nombre } (como sale en «Aplicaciones instaladas», p. ej. «iFloor 1.7.4») o null.
 * Tiene que haber un .exe en su carpeta Y su clave de desinstalación. Si `reg` contesta que la clave no está (código 1),
 * no se avisa: la persona no la encontraría en la lista. Si `reg` no se pudo ejecutar, basta la carpeta.
 */
function detectaClasica({ env = process.env, readdir = fs.readdirSync, ejecuta = execFileSync } = {}) {
  const carpeta = carpetaClasica(env);
  try {
    if (!carpeta || !readdir(carpeta).some((f) => /\.exe$/i.test(f))) return null;
  } catch { return null; }
  try {
    const salida = ejecuta("reg", ["query", CLAVE_CLASICA, "/v", "DisplayName"], { encoding: "utf8", windowsHide: true, timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    const m = /DisplayName\s+REG_SZ\s+(.+)/.exec(String(salida || ""));
    return { nombre: m ? m[1].trim() : null };
  } catch (e) {
    return e && e.status === 1 ? null : { nombre: null };
  }
}

/** El día en la hora de la PC, «2026-12-21». */
function diaDe(fecha) {
  const dos = (n) => String(n).padStart(2, "0");
  return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}`;
}

/** ¿Toca avisar hoy? `guardado`: lo leído de aviso-clasica.json, o null. */
function tocaAvisar(guardado, ahora = new Date()) {
  return !guardado || guardado.dia !== diaDe(ahora);
}

/** ¿Ese pid es ahora mismo un proceso de este programa? Al apagar Windows el apunte se queda, y otro puede heredar el pid. */
function esEstePrograma(pid, ejecuta = execFileSync, exe = path.basename(process.execPath)) {
  try {
    const salida = ejecuta("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    return String(salida || "").toLowerCase().includes(`"${exe.toLowerCase()}"`);
  } catch { return false; }
}

/**
 * Cuando el candado ya está cogido: ¿lo tiene otra ventana de la propia app de la Store? La de la Store apunta su pid al
 * abrir. Si ese proceso ya no es iFloor (o no hay apunte), quien está abierto es la clásica.
 */
function loTieneLaTienda(guardado, vive = esEstePrograma) {
  const pid = guardado && guardado.pid;
  return Number.isInteger(pid) && pid > 0 && vive(pid);
}

/**
 * El aviso, en el idioma de la app (como intentos-actualizacion.avisoBloqueo). `abierta`: ¿la que está abierta ahora es
 * la clásica (la de la Store no pudo abrir)? Botón 0 = abrir «Aplicaciones instaladas»; 1 = más tarde.
 * El desinstalador cierra todo proceso «iFloor.exe», también el de la Store: por eso se dice que hay que volver a abrirla.
 */
function avisoClasica({ idioma, nombre = null, abierta = false }) {
  if (/^es\b/i.test(String(idioma || ""))) {
    const cual = nombre ? `«${nombre}»` : "el iFloor que lleva un número de versión en el nombre";
    return {
      title: "Hay dos iFloor en esta computadora",
      message: abierta ? "Está abierto el iFloor anterior. Quita ese y usa el de la Microsoft Store." : "Quita el iFloor anterior y quédate con este, el de la Microsoft Store.",
      detail: `Los dos se abren con Windows y solo puede funcionar uno a la vez.\n\n1. Abre «Aplicaciones instaladas».\n2. Busca ${cual} y desinstálalo. Deja el que dice solo «iFloor».\n3. iFloor se cerrará al desinstalar. Ábrelo otra vez desde el menú Inicio.\n\nTu información está en el hub: no se borra.`,
      buttons: ["Abrir Aplicaciones instaladas", "Más tarde"],
    };
  }
  const cual = nombre ? `"${nombre}"` : "the iFloor with a version number in its name";
  return {
    title: "There are two iFloor apps on this computer",
    message: abierta ? "The older iFloor is open. Remove it and use the one from the Microsoft Store." : "Remove the older iFloor and keep this one, from the Microsoft Store.",
    detail: `Both open with Windows, and only one can run at a time.\n\n1. Open "Installed apps".\n2. Find ${cual} and uninstall it. Keep the one named just "iFloor".\n3. iFloor will close during the uninstall. Open it again from the Start menu.\n\nYour information is in the hub: it is not deleted.`,
    buttons: ["Open Installed apps", "Later"],
  };
}

module.exports = { GUID_CLASICA, CLAVE_CLASICA, APPS_INSTALADAS, carpetaClasica, detectaClasica, diaDe, tocaAvisar, esEstePrograma, loTieneLaTienda, avisoClasica };
