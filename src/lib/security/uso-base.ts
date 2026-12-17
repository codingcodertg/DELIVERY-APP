/**
 * Tablero del uso de la base (junta 16-dic, Robert). Puro: de las fotos diarias (`uso_base_diario`, migración 424)
 * saca una fila por semana: tamaño al cierre, cuánto creció, y cuánto se escribió (WAL y bloques de disco).
 *
 * Los contadores de escritura son ACUMULADOS desde su último reinicio (`*_desde`). Lo escrito entre dos fotos es la
 * resta; si el contador se reinició (cambió `*_desde` o bajó), lo escrito es el valor nuevo entero.
 */
export interface FotoDeUso {
  dia: string;
  db_bytes: number;
  tablas: { nombre: string; bytes: number }[] | null;
  wal_bytes: number | null;
  wal_desde: string | null;
  io_bytes: number | null;
  io_desde: string | null;
}

export interface SemanaDeUso {
  /** Lunes de la semana, AAAA-MM-DD. */
  semana: string;
  /** Última foto de la semana. */
  hasta: string;
  dbBytes: number;
  /** Crecimiento contra el cierre de la semana anterior, en %. null en la primera. */
  crecimientoPct: number | null;
  walBytes: number | null;
  ioBytes: number | null;
  dias: number;
}

/** Aviso si la base crece más de esto en una semana. */
export const UMBRAL_CRECIMIENTO_SEMANAL_PCT = 10;

export function lunesDe(dia: string): string {
  const [a, m, d] = dia.slice(0, 10).split("-").map(Number);
  const f = new Date(Date.UTC(a, m - 1, d));
  const dow = (f.getUTCDay() + 6) % 7; // lunes = 0
  f.setUTCDate(f.getUTCDate() - dow);
  return f.toISOString().slice(0, 10);
}

/** Lo escrito entre dos lecturas de un contador acumulado. */
export function escritoEntre(antes: number | null, desdeAntes: string | null, ahora: number | null, desdeAhora: string | null): number | null {
  if (ahora == null) return null;
  if (antes == null) return null;
  if (desdeAntes !== desdeAhora || ahora < antes) return ahora; // se reinició
  return ahora - antes;
}

export function semanasDeUso(fotos: readonly FotoDeUso[]): SemanaDeUso[] {
  const orden = [...fotos].sort((x, y) => x.dia.localeCompare(y.dia));
  const porSemana = new Map<string, { hasta: FotoDeUso; wal: number | null; io: number | null; dias: number }>();
  let previa: FotoDeUso | null = null;
  for (const f of orden) {
    const s = lunesDe(f.dia);
    const w = previa ? escritoEntre(previa.wal_bytes, previa.wal_desde, f.wal_bytes, f.wal_desde) : null;
    const io = previa ? escritoEntre(previa.io_bytes, previa.io_desde, f.io_bytes, f.io_desde) : null;
    const g = porSemana.get(s);
    const suma = (a: number | null | undefined, b: number | null) => (b == null ? (a ?? null) : (a ?? 0) + b);
    porSemana.set(s, { hasta: f, wal: suma(g?.wal, w), io: suma(g?.io, io), dias: (g?.dias ?? 0) + 1 });
    previa = f;
  }
  const out: SemanaDeUso[] = [];
  let anterior: number | null = null;
  for (const [semana, g] of [...porSemana.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const db = Number(g.hasta.db_bytes);
    out.push({
      semana, hasta: g.hasta.dia, dbBytes: db,
      crecimientoPct: anterior ? Math.round(((db - anterior) / anterior) * 1000) / 10 : null,
      walBytes: g.wal, ioBytes: g.io, dias: g.dias,
    });
    anterior = db;
  }
  return out;
}

/** La última semana que creció más del umbral (o null). */
export function avisoDeCrecimiento(semanas: readonly SemanaDeUso[], umbral = UMBRAL_CRECIMIENTO_SEMANAL_PCT): SemanaDeUso | null {
  const ult = semanas[semanas.length - 1];
  return ult && ult.crecimientoPct != null && ult.crecimientoPct > umbral ? ult : null;
}

/** Las tablas grandes de la última foto, con cuánto crecieron contra la foto de hace ~7 días. */
export function tablasQueCrecen(fotos: readonly FotoDeUso[]): { nombre: string; bytes: number; crecioBytes: number | null }[] {
  const orden = [...fotos].sort((x, y) => x.dia.localeCompare(y.dia));
  const ult = orden[orden.length - 1];
  if (!ult) return [];
  const limite = new Date(Date.parse(ult.dia + "T00:00:00Z") - 7 * 864e5).toISOString().slice(0, 10);
  const vieja = [...orden].reverse().find((f) => f.dia <= limite) ?? null;
  const antes = new Map((vieja?.tablas ?? []).map((t) => [t.nombre, Number(t.bytes)]));
  return (ult.tablas ?? []).map((t) => ({
    nombre: t.nombre, bytes: Number(t.bytes),
    crecioBytes: vieja && antes.has(t.nombre) ? Number(t.bytes) - (antes.get(t.nombre) as number) : null,
  }));
}
