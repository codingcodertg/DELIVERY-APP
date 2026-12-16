"use strict";

// ============================================================
// Control inteligente de aplicaciones (Smart App Control) de Windows 11 (1.6.9).
//
// Diagnóstico del 14 dic en la laptop del dueño: cada «instalando 1.6.x» del registro de actualización coincide, al
// segundo, con un evento 3077 de Code Integrity: Windows NO deja arrancar RTG-Hub-Setup-<v>.exe porque lo firma nuestro
// certificado propio (no uno de una autoridad pública) y el archivo es nuevo, sin «reputación». La app se cerraba
// para instalar, el instalador nunca corría y la app se quedaba cerrada y en la versión vieja.
//
// Esto lee el estado en el registro con reg.exe (de Windows, siempre permitido):
//   HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy  VerifiedAndReputablePolicyState   0 = apagado, 1 = activo, 2 = evaluación
// En «activo» las actualizaciones pueden quedar bloqueadas; en «evaluación» Windows también puede bloquear.
// No depende de Electron: se prueba sola (src/lib/desktop-control-inteligente.test.ts).
// ============================================================

/** Lee la salida de `reg query ... /v VerifiedAndReputablePolicyState`. */
function estadoDesdeReg(salida) {
  const m = /VerifiedAndReputablePolicyState\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(String(salida || ""));
  if (!m) return "desconocido";
  const n = parseInt(m[1], 16);
  if (n === 0) return "apagado";
  if (n === 1) return "activo";
  if (n === 2) return "evaluacion";
  return "desconocido";
}

/** ¿Puede este estado bloquear el instalador? */
function puedeBloquear(estado) {
  return estado === "activo" || estado === "evaluacion";
}

/** Estado en esta máquina. Nunca lanza. */
function estadoControlInteligente(execFileSync) {
  try {
    const out = execFileSync("reg.exe", ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy", "/v", "VerifiedAndReputablePolicyState"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    return estadoDesdeReg(out);
  } catch {
    return "desconocido";
  }
}

module.exports = { estadoDesdeReg, puedeBloquear, estadoControlInteligente };
