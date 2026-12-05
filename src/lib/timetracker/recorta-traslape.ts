// Aprobar sin traslape: al aprobar una solicitud de tiempo se aprueba solo lo que NO está ya fichado.
//
// Pedido del dueño ("haz que ese problema no vuelva a pasar", dic 2026): el cronómetro de un
// empleado se para, pide llenar el hueco, y su rango toca o pisa por segundos lo ya fichado.
// Antes la aprobación fallaba entera (bloquesChocan o la restricción 082 de la base). Ahora se
// le resta lo ocupado, al milisegundo y con la misma regla que la base (rangos [inicio, fin):
// tocarse en el extremo no es traslape; filas sin fin o de 0 s no cuentan).
//
// Puro (sin React ni Supabase) para poder probarlo.

export interface Tramo { startMs: number; endMs: number }

/** Piezas más cortas que esto no se crean (un resto de segundos no vale una sesión). */
export const PIEZA_MINIMA_MS = 30_000;

export interface Recorte {
  /** Las piezas libres a crear, ordenadas. */
  piezas: Tramo[];
  /** Milisegundos pedidos (suma de los tramos pedidos). */
  pedidoMs: number;
  /** Milisegundos que se aprueban (suma de las piezas). */
  aprobadoMs: number;
  /** pedidoMs - aprobadoMs: lo que ya estaba registrado (o eran restos menores a la pieza mínima). */
  recortadoMs: number;
}

/** Une tramos válidos (fin > inicio) que se pisan o se tocan. */
function unir(tramos: Tramo[]): Tramo[] {
  const ok = tramos.filter((t) => Number.isFinite(t.startMs) && Number.isFinite(t.endMs) && t.endMs > t.startMs)
    .map((t) => ({ ...t })).sort((a, b) => a.startMs - b.startMs);
  const out: Tramo[] = [];
  for (const t of ok) {
    const last = out[out.length - 1];
    if (last && t.startMs <= last.endMs) last.endMs = Math.max(last.endMs, t.endMs);
    else out.push(t);
  }
  return out;
}

/** Resta a los tramos pedidos todo lo ocupado. Los pedidos se unen antes (dos bloques que se
 * pisan no crean tiempo doble). */
export function recortarTraslape(pedidos: Tramo[], ocupados: Tramo[], minimaMs = PIEZA_MINIMA_MS): Recorte {
  const ped = unir(pedidos);
  const occ = unir(ocupados);
  const pedidoMs = pedidos.reduce((a, t) => a + Math.max(0, t.endMs - t.startMs), 0);
  const piezas: Tramo[] = [];
  for (const p of ped) {
    let cursor = p.startMs;
    for (const o of occ) {
      if (o.endMs <= cursor) continue;
      if (o.startMs >= p.endMs) break;
      if (o.startMs > cursor) piezas.push({ startMs: cursor, endMs: o.startMs });
      cursor = Math.max(cursor, o.endMs);
      if (cursor >= p.endMs) break;
    }
    if (cursor < p.endMs) piezas.push({ startMs: cursor, endMs: p.endMs });
  }
  const finales = piezas.filter((t) => t.endMs - t.startMs >= minimaMs);
  const aprobadoMs = finales.reduce((a, t) => a + (t.endMs - t.startMs), 0);
  return { piezas: finales, pedidoMs, aprobadoMs, recortadoMs: Math.max(0, pedidoMs - aprobadoMs) };
}
