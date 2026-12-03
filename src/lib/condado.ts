/**
 * Condado de una tienda, para el cupo del día (375). Roberto (admin), 2026-12-03: «The daily limit is shared with Hidalgo
 * county stores. Cameron County has its own.»
 *
 * Cameron = RDZ Brownsville (código BRO) y cualquier tienda cuyo nombre o dirección diga Brownsville / Harlingen /
 * San Benito / Cameron. Todo lo demás (Pharr, Edinburg, McAllen, Weslaco, Mission…) es Hidalgo.
 *
 * Espejo EXACTO de `public.condado_de_tienda`, `condado_de_orden` y `condado_del_chofer` (migración 375): si cambia la
 * regla aquí, cambia allí.
 */

export type Condado = "Hidalgo" | "Cameron";
export const CONDADOS: readonly Condado[] = ["Hidalgo", "Cameron"];

/** Palabras que hacen Cameron (en el nombre o en la dirección de Ajustes). */
const CAMERON = /(brownsville|harlingen|san benito|cameron)/i;

type TiendaDeAjustes = { name: string; address?: string | null };

/** El condado de una tienda por su nombre; la dirección se busca en las tiendas de Ajustes. Sin tienda, Hidalgo. */
export function condadoDeTienda(tienda: string | null | undefined, tiendas: readonly TiendaDeAjustes[] = []): Condado {
  const nombre = tienda ?? "";
  if (!nombre.trim()) return "Hidalgo";
  if (nombre.trim().toUpperCase() === "BRO") return "Cameron";
  const direccion = tiendas.find((t) => t.name === nombre)?.address ?? "";
  return CAMERON.test(`${nombre} ${direccion}`) ? "Cameron" : "Hidalgo";
}

/**
 * El condado de una orden: su tienda de RECOGIDA si es una tienda de Ajustes (un proveedor como «DALTILE» no lo es); si
 * no, la tienda que vendió.
 */
export function condadoDeOrden(
  orden: { pickup_name?: string | null; store?: string | null } | null | undefined, tiendas: readonly TiendaDeAjustes[] = [],
): Condado {
  const recogida = orden?.pickup_name ?? null, vendida = orden?.store ?? null;
  if (recogida && tiendas.some((t) => t.name === recogida)) return condadoDeTienda(recogida, tiendas);
  if (vendida && vendida.trim()) return condadoDeTienda(vendida, tiendas);
  return condadoDeTienda(recogida, tiendas);
}

/** El condado de un chofer: su tienda base (Ajustes → Rutas) o, si no la tiene, la de su perfil. */
export function condadoDelChofer(baseDeAjustes: string | null | undefined, tiendaDelPerfil: string | null | undefined, tiendas: readonly TiendaDeAjustes[] = []): Condado {
  return condadoDeTienda((baseDeAjustes ?? "").trim() || tiendaDelPerfil, tiendas);
}
