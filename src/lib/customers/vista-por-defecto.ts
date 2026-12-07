import { claveDeFiltro, SIN_VALOR, type FiltrosPorColumna } from "@/lib/orden-y-filtro";
import type { TamanoDeTabla } from "@/lib/mostrar-n";
import { estaArchivado, unVendedor, type Cliente } from "./reglas";

/**
 * Cómo ABRE la lista de Clientes. El dueño, 2026-11-05: «in Customers, for users the default should be that they see
 * THEIR customers, sorted ascending, and the default view will be 10».
 *
 * - Quien no es admin entra viendo SUS clientes (los que lo tienen de vendedor de comisión, `rep_id`). Es el filtro de
 *   la columna «Vendedor de comisión» de siempre, ya puesto: se ve en «Filtrado por», en el ▾ de la columna, y se quita
 *   con «Quitar filtros». No es un permiso: lo que deja ver la base (RLS) no cambia.
 * - El admin (también el admin solo de Clientes, `customers_role`) entra viendo todos.
 * - Quien no tiene ningún cliente asignado entra viendo todos: un filtro que lo esconde todo de entrada no ayuda.
 * - El orden de entrada ya era Cuenta ↑ (`ORDEN_INICIAL`), y la tabla enseña 10 filas hasta que la persona elige otro tamaño.
 *
 * Puro, sin navegador: lo prueba `vista-por-defecto.test.ts`.
 */
export const TAMANO_INICIAL_DE_CLIENTES: TamanoDeTabla = 10;

/**
 * El filtro de columna con que entra quien mira: «Vendedor de comisión = yo» si no es admin y tiene clientes vivos; si no, ninguno.
 *
 * D-NEXT (junta con Roberto, 2026-12-07: «Everto does have customers [...] he's not seeing any unassigned, which they should be
 * able to in each store»): el VENDEDOR entra con «yo» y además «sin asignar» marcados. Con solo «yo», quien ya tenía clientes
 * (Everto, 37) no veía ninguno de los sin vendedor que la 385 le deja leer y abrir; quien no tenía ninguno (Pablo) sí, porque
 * entraba sin filtro. Si no hay ningún sin vendedor en la lista, no se añade (la casilla no existiría en el ▾).
 */
export function filtrosDeEntrada(lista: readonly Cliente[], yo: string, esAdmin: boolean, esVendedor = false): FiltrosPorColumna {
  if (esAdmin || !yo) return {};
  // El valor es el que filtra la columna (el nombre del vendedor, D-683), sacado de sus propias filas.
  // D-NEXT (382): también donde es el SEGUNDO vendedor; la casilla es la suya (su nombre, con «Pre-existing» si lo lleva ahí).
  const mios = new Set<string>();
  for (const c of lista) {
    if (estaArchivado(c)) continue;
    const en = (e: string) => e;
    const mio = c.rep_id === yo ? unVendedor(c.rep_id, c.rep_name, c.rep_store, en) : c.rep2_id === yo ? unVendedor(c.rep2_id, c.rep2_name, c.rep2_store, en) : null;
    if (mio) mios.add(claveDeFiltro(mio));
  }
  if (!mios.size) return {};
  if (esVendedor && lista.some((c) => !estaArchivado(c) && !c.rep_id && !c.rep2_id)) mios.add(SIN_VALOR);
  return { rep_id: mios };
}

/** ¿Está puesto el filtro de vendedor? Con la tabla vacía, se ofrece «Ver todos» a un clic. */
export function filtraPorVendedor(filtros: FiltrosPorColumna): boolean {
  return (filtros.rep_id?.size ?? 0) > 0;
}
