// Qué instalador publica scripts/publica-desktop.mjs. La primera vez tomó el primer .exe de desktop/dist y publicó uno
// VIEJO (quedaba de una compilación anterior). Ahora tiene que ser exactamente RTG-Hub-Setup-<version>.exe, con la
// versión de desktop/package.json; si no está, o hay más de uno que pueda serlo, falla con un mensaje claro.

/**
 * @param {string[]} nombres  lo que hay en desktop/dist
 * @param {string} version    la de desktop/package.json
 * @returns {{ ok: true, exe: string } | { ok: false, error: string }}
 */
export function eligeInstalador(nombres, version) {
  if (!version || !/^\d+\.\d+\.\d+/.test(version)) return { ok: false, error: `Versión inválida en desktop/package.json: «${version}».` };
  const esperado = `RTG-Hub-Setup-${version}.exe`;
  const instaladores = nombres.filter((n) => /^RTG-Hub-Setup-.+\.exe$/i.test(n));
  // Sin distinguir mayúsculas (Windows tampoco): dos nombres que solo cambian en eso son ambigüedad.
  const coinciden = instaladores.filter((n) => n.toLowerCase() === esperado.toLowerCase());
  if (coinciden.length === 0) {
    const otros = instaladores.length ? ` Hay: ${instaladores.join(", ")}.` : "";
    return { ok: false, error: `No está ${esperado} en desktop/dist (versión ${version} de desktop/package.json).${otros} Compila primero: cd desktop && npm run dist.` };
  }
  if (coinciden.length > 1) return { ok: false, error: `Ambiguo: varios instaladores para ${version} en desktop/dist (${coinciden.join(", ")}). Deja solo uno.` };
  return { ok: true, exe: coinciden[0] };
}
