import { estaFueraPorAusencia, type AusenciaDeChofer } from "./cupo-del-dia";
import { shiftDateISO } from "./utils";

/**
 * Los días libres APROBADOS (vacaciones / enfermedad, Time Tracker) de cada chofer en el rango: id del perfil → fechas.
 * Una sola función para /driver-kpis y el Derby. Por id del empleado, no por nombre (revisión de seguridad: dos personas
 * pueden llamarse igual); solo choferes. Puro.
 */
export function diasLibresPorChofer(users: readonly { id: string; role?: string | null }[], ausencias: readonly AusenciaDeChofer[], desde: string, hasta: string): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const u of users) {
    if (u.role !== "driver") continue;
    for (let f = desde; f <= hasta; f = shiftDateISO(f, 1)) {
      if (!estaFueraPorAusencia(f, u.id, ausencias)) continue;
      const s = m.get(u.id) ?? new Set<string>(); s.add(f); m.set(u.id, s);
    }
  }
  return m;
}
