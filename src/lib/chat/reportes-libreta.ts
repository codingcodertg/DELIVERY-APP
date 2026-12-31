import type { Reporte } from "./reportes";
import type { FuenteDeReportes } from "./reportes-fuente";

/** «no»: la base contestó y ese id no tiene reporte (o no lo puedo ver). */
export type LeidoDeReporte = Reporte | "leyendo" | "fallo" | "no";

/**
 * Los reportes ya leídos, por el id con el que se pidieron (el suyo, o el del mensaje que lo pidió). Lo que se pide en el mismo
 * instante va en una sola lectura. Al releer, lo que había sigue a la vista hasta que llega lo nuevo.
 */
export function creaLibretaDeReportes(ver: FuenteDeReportes["ver"]) {
  const leidos = new Map<string, LeidoDeReporte>(), oyentes = new Set<() => void>();
  let cola = new Set<string>(), espera: Promise<void> | null = null;
  const avisa = () => { for (const f of [...oyentes]) f(); };
  const vacia = async (): Promise<void> => {
    await Promise.resolve();
    const ids = [...cola]; cola = new Set(); espera = null;
    for (let i = 0; i < ids.length; i += 100) {
      const tanda = ids.slice(i, i + 100);
      try {
        const rs = await ver(tanda);
        for (const id of tanda) {
          const r = rs.find((x) => x.id === id || x.origen_id === id || x.tarjeta_id === id), ya = leidos.get(id);
          // Dos lecturas pueden cruzarse: nunca se vuelve a una versión anterior.
          if (r && typeof ya === "object" && ya.version > r.version) continue;
          leidos.set(id, r ?? "no");
        }
      } catch { for (const id of tanda) if (typeof leidos.get(id) !== "object") leidos.set(id, "fallo"); }
    }
    avisa();
  };
  const encola = (id: string): Promise<void> => {
    if (!leidos.has(id) || leidos.get(id) === "fallo") { leidos.set(id, "leyendo"); avisa(); }
    cola.add(id);
    return (espera ??= vacia());
  };
  return {
    mira: (id: string): LeidoDeReporte => leidos.get(id) ?? "leyendo",
    oye(f: () => void) { oyentes.add(f); return () => { oyentes.delete(f); }; },
    /** «v»: la versión que dice su mensaje; con una más vieja a mano, se relee. */
    pide(id: string, v = 0) { const x = leidos.get(id); if (x === undefined || (typeof x === "object" && x.version < v)) void encola(id); },
    relee: encola,
    /** Todo lo que haya de ese reporte, con cualquiera de sus ids. */
    async releeReporte(id: string) { await Promise.all([...leidos].filter(([k, x]) => k === id || (typeof x === "object" && x.id === id)).map(([k]) => encola(k))); },
  };
}
export type LibretaDeReportes = ReturnType<typeof creaLibretaDeReportes>;
