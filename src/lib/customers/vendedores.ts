import type { Cliente } from "./reglas";

/** Lo que se enseña si no se conoce el nombre de alguien: nunca su id interno (D-707). */
export const NOMBRE_NO_DISPONIBLE = { en: "Name not available", es: "Nombre no disponible" } as const;
const ES_UN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Un valor del historial o de una solicitud: si es el id de una persona, su nombre (o que no se sabe); lo demás, tal cual. */
export const sinIdInterno = (v: string, t: (en: string, es: string) => string, nombres: Readonly<Record<string, string>> = {}): string =>
  nombres[v] ?? (ES_UN_ID.test(v) ? t(NOMBRE_NO_DISPONIBLE.en, NOMBRE_NO_DISPONIBLE.es) : v);

/**
 * El vendedor de cada cliente (D-683, migración 198). El dueño, 2026-10-25: «the customer app has a sales rep assigned
 * to each customer. Right now, they just have initials». `rep_id` es un perfil del hub con rol de vendedor; las iniciales
 * de QuickBooks (rep_store, rep_qb, rep_history) se quedan como estaban. Un vendedor ve solo los clientes sin vendedor,
 * los suyos y los que creó él (lo decide la base: política de la 198); en la ficha, al editar y al crear, se elige el
 * vendedor en un desplegable, y a los que no tienen se les puede poner.
 */
/** `store`: el código de su tienda (MCA, PHR…), cuando el perfil la tiene; sirve para ofrecer el 2.º vendedor de la misma tienda. */
export interface Vendedor { id: string; full_name: string; store?: string | null }

/**
 * Ayuda b2b0ed94 (Pablo Castilla, punto 3: «we currently don't have an option where there's a #2 rep in the same store»).
 * El vendedor que pide editar un cliente que ya existe (la edición es una solicitud que aprueba el admin, D-780) puede
 * proponer el 2.º vendedor de comisión: solo los vendedores de la tienda de esa ficha, y nunca el mismo del 1.º.
 */
export function vendedoresParaElSegundo(vendedores: readonly Vendedor[], c: { store: string | null | undefined; rep_id: string | null | undefined }, actual?: string | null): Vendedor[] {
  const tienda = (c.store ?? "").trim().toUpperCase();
  return vendedores.filter((v) => v.id === actual || (!!tienda && (v.store ?? "").toUpperCase() === tienda && v.id !== c.rep_id));
}

/** Los vendedores por nombre, para pintar la lista y la ficha. Quien no tiene nombre no entra. */
export const nombresDeVendedores = (v: readonly { id: string; full_name: string | null }[]): Map<string, string> =>
  new Map(v.map((x) => [x.id, (x.full_name ?? "").trim()] as const).filter(([, n]) => n));

/** Cada fila con el NOMBRE de su vendedor (`rep_name`), para la lista, el orden y la búsqueda. Sin vendedor, o sin nombre conocido, null. */
export function conVendedores<T extends Pick<Cliente, "rep_id"> & { rep2_id?: string | null }>(filas: readonly T[], nombres: ReadonlyMap<string, string>): (T & { rep_name: string | null; rep2_name: string | null })[] {
  // D-NEXT (382): y el del segundo vendedor de comisión.
  return filas.map((c) => ({ ...c, rep_name: c.rep_id ? nombres.get(c.rep_id) ?? null : null, rep2_name: c.rep2_id ? nombres.get(c.rep2_id) ?? null : null }));
}

/**
 * El vendedor QB de una fila con su NOMBRE COMPLETO (el dueño, 2026-12-04: «it's better to use the names, the full
 * names»). El nombre sale de `rep_id` (el mapa, o el `rep_name` ya puesto por `conVendedores` si no es el id pelado);
 * «MR-PRE» lleva la etiqueta «· Pre-existing / · Preexistente». Sin nombre conocido, las iniciales tal cual. No toca la base.
 */
export const ETIQUETA_PREEXISTENTE = { en: "Pre-existing", es: "Preexistente" } as const;
export const esPreexistente = (ini: string | null | undefined): boolean => /-PRE$/i.test((ini ?? "").trim());
export function repLabel(
  c: { rep_id?: string | null; rep_store?: string | null; rep_name?: string | null },
  namesById: ReadonlyMap<string, string> | null | undefined,
  t: (en: string, es: string) => string,
): string | null {
  const ini = (c.rep_store ?? "").trim();
  const delMapa = c.rep_id ? namesById?.get(c.rep_id) : undefined;
  const nombre = (delMapa ?? (c.rep_name && c.rep_name !== c.rep_id ? c.rep_name : "") ?? "").trim();
  if (!nombre) return ini || null;
  return esPreexistente(ini) ? `${nombre} · ${t(ETIQUETA_PREEXISTENTE.en, ETIQUETA_PREEXISTENTE.es)}` : nombre;
}

/** Ordenados por nombre, para el desplegable. */
export const vendedoresEnOrden = (v: readonly Vendedor[]): Vendedor[] =>
  [...v].sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? "", undefined, { sensitivity: "base" }));

/** Las iniciales de QuickBooks de una fila: `rep_store` y, si falta, `rep_qb`, en mayúsculas y sin espacios. */
export function inicialesDe(c: Pick<Cliente, "rep_store" | "rep_qb">): string | null {
  return (c.rep_store ?? "").trim().toUpperCase() || (c.rep_qb ?? "").trim().toUpperCase() || null;
}

export interface GrupoDeIniciales {
  iniciales: string;
  total: number;
  sinVendedor: number;
  /** Quién tiene hoy los clientes de estas iniciales, de más a menos. */
  vendedores: { id: string; nombre: string; n: number }[];
  ids: number[];
  idsSinVendedor: number[];
}

/**
 * Para «Asignar vendedores» (D-684): los clientes NO archivados agrupados por sus iniciales de QuickBooks, de más a menos.
 * Los que no tienen iniciales no salen: no hay a quién atribuirlos de golpe (se asignan uno a uno en su ficha).
 */
export function gruposPorIniciales(lista: readonly Cliente[]): GrupoDeIniciales[] {
  const porIni = new Map<string, GrupoDeIniciales & { _v: Map<string, { nombre: string; n: number }> }>();
  for (const c of lista) {
    if (c.archived_at) continue;
    const ini = inicialesDe(c);
    if (!ini) continue;
    let g = porIni.get(ini);
    if (!g) { g = { iniciales: ini, total: 0, sinVendedor: 0, vendedores: [], ids: [], idsSinVendedor: [], _v: new Map() }; porIni.set(ini, g); }
    g.total++;
    g.ids.push(c.id);
    if (!c.rep_id) { g.sinVendedor++; g.idsSinVendedor.push(c.id); continue; }
    const v = g._v.get(c.rep_id) ?? { nombre: c.rep_name ?? NOMBRE_NO_DISPONIBLE.en, n: 0 };
    v.n++;
    g._v.set(c.rep_id, v);
  }
  return [...porIni.values()]
    .map(({ _v, ...g }) => ({ ...g, vendedores: [..._v.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.n - a.n) }))
    .sort((a, b) => b.total - a.total || a.iniciales.localeCompare(b.iniciales));
}

/** Los ids que toca «Asignar»: los sin vendedor, o todos si se pide reasignar. */
export const idsParaAsignar = (g: GrupoDeIniciales, tambienConVendedor: boolean): number[] => (tambienConVendedor ? g.ids : g.idsSinVendedor);
