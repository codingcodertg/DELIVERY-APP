import { carrilesPara, fechasDelRango, type CifraDelDerby, type RangoDelDerby, type RespuestaDelDerby } from "./derby-de-choferes";
import { puntajeDeScoring } from "./metas-de-choferes";

/**
 * Solo para el demo local (`NEXT_PUBLIC_LOCAL_MODE`): choferes y cifras INVENTADOS. `/derby?demo=1…8` cambia cuántos hay
 * (con 4, uno de cada estado que importa; con 8, los cinco niveles, un empate y uno sin puntaje). El 2.º es «Diego Driver»,
 * el chofer del demo.
 */
const GENTE: [id: string, nombre: string, uso: number | null, precision: number | null, eficiencia: number | null][] = [
  ["d1", "Marcus Reyes", 98, 93, 98], ["u-drv", "Diego Driver", 91, 64, 94], ["d3", "Tasha Bell", 72, 41, 81], ["d4", "Ray Ortiz", null, null, null],
  ["d5", "Kim Park", 60, 24, 55], ["d6", "Devon Stone", 40, 12, 38], ["d7", "Luis Mata", 91, 64, 94], ["d8", "Dana Kowalski-Hernandez", 80, 35, null],
];
export function derbyDeDemo(cuantos: number, rango: RangoDelDerby, hoy: string, quien: { id: string; veTodos: boolean }): RespuestaDelDerby {
  const cifras: CifraDelDerby[] = GENTE.slice(0, Math.max(0, Math.min(8, cuantos))).map(([id, nombre, u, p, e]) => ({ id, nombre, usoPct: u, precisionPct: p, eficienciaPct: e, puntaje: puntajeDeScoring(u, p, e == null ? null : e / 100) }));
  return { ok: true, rango, ...fechasDelRango(rango, hoy), calculado: new Date().toISOString(), actualizando: false, parcial: false, carriles: carrilesPara(cifras, quien) };
}
