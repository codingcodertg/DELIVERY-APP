import type { UserRole } from "@/lib/types";
import { PRESETS_DE_FECHAS, presetDeFechasLeido } from "@/lib/preset-inicial";

/**
 * Las columnas de la tabla de Órdenes, por PERSONA (D-330).
 *
 * Hasta aquí vivían en `localStorage` con una clave por rol: por navegador y por rol, no por persona. Ahora viven
 * en `user_prefs` (migración 136), una fila por persona y preferencia, con el `localStorage` como red.
 *
 * Orden de lectura: la base → el navegador → el defecto del rol. **Nadie pierde su elección:** el navegador nunca se
 * borra, y si la base no contesta —o la 136 aún no está aplicada— todo sigue como antes, sin un error a la vista.
 *
 * VENTAS NO ELIGE. Su lista es una sola para toda la empresa y la pone un admin en Ajustes
 * (`settings.sales_columns`): es una decisión del dueño anterior a esto y no se revierte. Aquí ni se lee ni se
 * guarda nada para ventas — salvo el ANCHO de sus columnas (`_anchos`, D-338), que sí es suyo.
 */

/**
 * Las columnas que ve VENTAS: la lista de Ajustes —o el defecto del rol—, sin las que para ventas repiten lo que ya se ve.
 * El dueño (D-338): «in sales view invoice is duplicated as its already visible with the id number»: la celda `#` ya enseña
 * «INV …». D-330 la quitó del defecto; esto cierra el otro camino, que un admin la marque en Ajustes. La lista guardada NO se
 * toca: se filtra al leer.
 */
export const COLUMNAS_QUE_VENTAS_NO_VE: readonly string[] = ["invoice"];
export function columnasDeVentas(deAjustes: readonly string[] | null | undefined, defecto: readonly string[]): string[] {
  return (deAjustes ?? defecto).filter((k) => !COLUMNAS_QUE_VENTAS_NO_VE.includes(k));
}

export const CLAVE_DE_COLUMNAS = "order_columns";
/** Las columnas de las tablas del Gestor de Rutas (137). Misma forma: `{ "<rol>": [columnas] }`. Aquí no hay nada
 *  en el navegador que sembrar: nace con el defecto. */
export const CLAVE_DE_COLUMNAS_DEL_GESTOR = "routes_columns";
/** Las columnas de la tabla de RTG PROMOS (141). Misma forma: `{ "<rol>": [columnas] }`, y tampoco
 *  hay nada en el navegador que sembrar. */
export const CLAVE_DE_COLUMNAS_DE_PROMOS = "promos_columns";
/** Lo del hub (214, D-739): el orden de las apps que eligió el admin, `modules` (`orden-del-hub.ts`), y la app en la que cae
 *  cada persona al entrar, `entrada` (`entrada-al-app.ts`). Quien escribe una mitad conserva la otra. */
export const CLAVE_DE_ORDEN_DEL_HUB = "hub_order";
/** La lista CERRADA de la base (`user_prefs_key_permitida`). Una prueba la compara con la última migración que la toca. */
export const CLAVES_DE_PREFERENCIA = [CLAVE_DE_COLUMNAS, CLAVE_DE_COLUMNAS_DEL_GESTOR, CLAVE_DE_COLUMNAS_DE_PROMOS, CLAVE_DE_ORDEN_DEL_HUB] as const;
export type ClaveDePreferencia = typeof CLAVES_DE_PREFERENCIA[number];
export const claveDelNavegador = (rol: UserRole): string => `rtg_order_columns_${rol}`;
export const ROLES_QUE_ELIGEN: readonly UserRole[] = ["admin", "manager", "warehouse", "driver", "logistics", "accounting"];

/** Lo que guarda la base para `order_columns`: por rol, la lista de claves de columna. */
export type ColumnasPorRol = Partial<Record<UserRole, string[]>>;

const MAX_COLUMNAS = 64;   // 60 no alcanzaba: el Gestor de Rutas tiene 53 columnas y 9 marcas (`_v10`, «Usuario»): 62 con todo marcado
const esLista = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MAX_COLUMNAS && v.every((c) => typeof c === "string" && c.length > 0 && c.length <= 40);

/** Lo que venga de la base o del navegador, saneado: solo roles que eligen, solo listas de textos cortos. */
export function columnasValidas(v: unknown): ColumnasPorRol {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const r: ColumnasPorRol = {};
  for (const rol of ROLES_QUE_ELIGEN) { const lista = (v as Record<string, unknown>)[rol]; if (esLista(lista)) r[rol] = [...lista]; }
  return r;
}

/**
 * El ORDEN de las columnas vive en el mismo `value`, bajo la clave `_orden`, con la misma forma por rol:
 *   { "logistics": [visibles], "_orden": { "logistics": [todas, en el orden de la persona] } }
 * `_orden` NO es un rol: `columnasValidas` solo recorre `ROLES_QUE_ELIGEN`, así que nunca se cuela como uno. Y las dos
 * mitades se leen y se escriben SIEMPRE juntas (`valorDeColumnas`): guardar la visibilidad no pisa el orden, ni al revés.
 */
export const CLAVE_DEL_ORDEN = "_orden";

/**
 * El ANCHO de las columnas, la tercera mitad del mismo `value` (D-338): `{ "_anchos": { "<rol>": { "<columna>": px } } }`.
 * El dueño: «make it possible to resize columns and however it keeps that way it saves for ever». Arrastrar ya se podía; lo que
 * se arrastraba vivía en `localStorage`, o sea por navegador y no por persona.
 *
 * A diferencia de las otras dos mitades, esta vale para TODOS los roles, ventas incluida: ventas no elige QUÉ columnas ve
 * (eso es de Ajustes), pero el ancho es cosa de cada pantalla y cada persona. La RLS de la 136 es por `user_id`, sin rol.
 */
export const CLAVE_DE_ANCHOS = "_anchos";
export const ANCHO_MINIMO = 40;
export const ANCHO_MAXIMO = 800;
export const TODOS_LOS_ROLES: readonly UserRole[] = ["admin", "manager", "sales", "warehouse", "driver", "logistics", "accounting"];
export type AnchosPorRol = Partial<Record<UserRole, Record<string, number>>>;

/** Un juego de anchos, saneado: números finitos, recortados a [mínimo, máximo] y enteros; claves cortas; y, si se dice qué
 *  columnas existen, solo esas. Un ancho que no es un número se descarta: la columna vuelve a su ancho por defecto. */
export function anchosDeUnRol(v: unknown, conocidas?: readonly string[]): Record<string, number> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const r: Record<string, number> = {};
  for (const [k, px] of Object.entries(v as Record<string, unknown>).slice(0, MAX_COLUMNAS)) {
    if (!k || k.length > 40 || typeof px !== "number" || !Number.isFinite(px) || (conocidas && !conocidas.includes(k))) continue;
    r[k] = Math.round(Math.min(ANCHO_MAXIMO, Math.max(ANCHO_MINIMO, px)));
  }
  return r;
}

export function anchosValidos(v: unknown, conocidas?: readonly string[]): AnchosPorRol {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const r: AnchosPorRol = {};
  for (const rol of TODOS_LOS_ROLES) { const a = anchosDeUnRol((v as Record<string, unknown>)[rol], conocidas); if (Object.keys(a).length) r[rol] = a; }
  return r;
}

/**
 * Las PLANTILLAS de columnas (D-394), la cuarta mitad del mismo `value`: `{ "_plantillas": [ { n, v, o?, a? } ] }`.
 * El dueño: «add template in columns that will be like [save] the current order so if they change it and then want to go
 * back to the old one they can». Una plantilla es una FOTO con nombre de lo que la persona tenía puesto: qué columnas ve
 * (`v`), en qué orden (`o`, si la pantalla ordena) y con qué anchos (`a`, si la pantalla los guarda en la base).
 *
 * Son de la PERSONA, no del rol: una lista sola, no un mapa por rol como las otras mitades. Una persona tiene un rol; solo
 * un admin con «Ver como» ve varios, y a ese le sirve la misma plantilla en cualquiera (el catálogo de columnas es uno).
 * Además así el tamaño tiene techo: diez plantillas y no diez por rol (ver `MAX_PLANTILLAS` y la prueba del tope).
 *
 * Claves de una letra a propósito: la fila tiene un tope de 8 192 bytes en la base (136) y esta mitad es la única que crece
 * con lo que la persona decida guardar.
 */
export const CLAVE_DE_PLANTILLAS = "_plantillas";
export const MAX_PLANTILLAS = 10;
export const MAX_NOMBRE_DE_PLANTILLA = 40;
export interface PlantillaDeColumnas { n: string; v: string[]; o?: string[]; a?: Record<string, number> }

/** Lo que venga de la base o del navegador, saneado: una lista de a lo sumo `MAX_PLANTILLAS`, con nombre (recortado, no
 *  vacío, sin repetir sin distinguir mayúsculas) y columnas que sean listas de textos cortos. Lo que no vale se cae entero. */
export function plantillasValidas(v: unknown): PlantillaDeColumnas[] {
  if (!Array.isArray(v)) return [];
  const r: PlantillaDeColumnas[] = [];
  const vistos = new Set<string>();
  for (const x of v) {
    if (r.length >= MAX_PLANTILLAS) break;
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const { n, v: vis, o, a } = x as Record<string, unknown>;
    const nombre = typeof n === "string" ? n.trim().slice(0, MAX_NOMBRE_DE_PLANTILLA) : "";
    if (!nombre || vistos.has(nombre.toLowerCase()) || !esLista(vis)) continue;
    vistos.add(nombre.toLowerCase());
    const p: PlantillaDeColumnas = { n: nombre, v: [...vis] };
    if (esLista(o)) p.o = [...o];
    const anchos = anchosDeUnRol(a);
    if (Object.keys(anchos).length) p.a = anchos;
    r.push(p);
  }
  return r;
}

/**
 * Los FILTROS GUARDADOS de Órdenes (D-440), la quinta mitad del mismo `value`: `{ "_filtros": [ { n, f?, p?, c?, s?, l? } ] }`.
 * El dueño: «create cuztomizable filters that the user sorts different columns and that stays as a filter». Un filtro
 * guardado es una FOTO con nombre del estado de la tabla: los filtros de columna (`c`, columna → valores marcados), el orden
 * (`s`, columna y dirección: la tabla ordena por UNA columna), y si la persona quiso, la pastilla de etapa (`f`) y el chip de
 * fechas (`p`). `l` es el idioma en que se guardó: los valores de «Etapa» y «Prioridad» se filtran por su texto traducido.
 *
 * Como las plantillas: de la PERSONA (una lista, no un mapa por rol), claves de una letra, y sin migración — la clave de la
 * fila sigue siendo `order_columns`, que la lista cerrada de la base ya admite (141). El tamaño lo guarda `cabeEnLaFila`.
 */
export const CLAVE_DE_FILTROS = "_filtros";
export const MAX_FILTROS_GUARDADOS = 10;
export const MAX_NOMBRE_DE_FILTRO = 40;
/** Los chips de fechas que se pueden guardar: los tres que la pantalla enseña («Todas · Hoy · Mañana», D-588). Lo guardado
 *  antes como «recent» («Reciente», retirado) se lee como «Hoy»: `presetDeFechasLeido`. */
export const PRESETS_GUARDABLES: readonly string[] = PRESETS_DE_FECHAS;
const MAX_COLUMNAS_FILTRADAS = 20;
const MAX_VALORES_POR_COLUMNA = 300;
const MAX_LARGO_DE_VALOR = 200;
export type DireccionDeOrden = "asc" | "desc";
export interface FiltroGuardado {
  n: string;
  /** La pastilla de etapa (o «all», «Outdated», «Factura pendiente»). */
  f?: string;
  /** El chip de fechas. */
  p?: string;
  /** Columna → valores marcados (las claves de `claveDeFiltro`). */
  c?: Record<string, string[]>;
  /** La columna por la que se ordena y en qué dirección. */
  s?: [string, DireccionDeOrden];
  l?: "en" | "es";
}

const textoCorto = (x: unknown, max: number): x is string => typeof x === "string" && x.length > 0 && x.length <= max;

/** Los filtros de columna de un filtro guardado, saneados: columnas de nombre corto, valores de texto (el «sin valor» es
 *  « —», con su espacio), sin repetidos. Una columna sin valores no filtra y se cae. */
function columnasDeFiltro(v: unknown): Record<string, string[]> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const r: Record<string, string[]> = {};
  for (const [k, vals] of Object.entries(v as Record<string, unknown>).slice(0, MAX_COLUMNAS_FILTRADAS)) {
    if (!textoCorto(k, 40) || !Array.isArray(vals) || vals.length > MAX_VALORES_POR_COLUMNA) continue;
    const limpios = [...new Set(vals.filter((x): x is string => textoCorto(x, MAX_LARGO_DE_VALOR)))];
    if (limpios.length) r[k] = limpios;
  }
  return r;
}

/** Lo que venga de la base o del navegador, saneado: a lo sumo `MAX_FILTROS_GUARDADOS`, con nombre (recortado, no vacío, sin
 *  repetir sin distinguir mayúsculas). De cada uno se queda lo que vale; lo que no, se cae sin llevarse el resto. */
export function filtrosGuardadosValidos(v: unknown): FiltroGuardado[] {
  if (!Array.isArray(v)) return [];
  const r: FiltroGuardado[] = [];
  const vistos = new Set<string>();
  for (const x of v) {
    if (r.length >= MAX_FILTROS_GUARDADOS) break;
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const { n, f, p, c, s, l } = x as Record<string, unknown>;
    const nombre = typeof n === "string" ? n.trim().slice(0, MAX_NOMBRE_DE_FILTRO) : "";
    if (!nombre || vistos.has(nombre.toLowerCase())) continue;
    vistos.add(nombre.toLowerCase());
    const g: FiltroGuardado = { n: nombre };
    if (textoCorto(f, 40)) g.f = f;
    const chip = presetDeFechasLeido(p);
    if (chip) g.p = chip;
    const cols = columnasDeFiltro(c);
    if (Object.keys(cols).length) g.c = cols;
    if (Array.isArray(s) && s.length === 2 && textoCorto(s[0], 40) && (s[1] === "asc" || s[1] === "desc")) g.s = [s[0], s[1]];
    if (l === "en" || l === "es") g.l = l;
    r.push(g);
  }
  return r;
}

/** Los filtros guardados del `value` de la base, saneados. */
export function filtrosDeValor(v: unknown): FiltroGuardado[] {
  return v && typeof v === "object" && !Array.isArray(v) ? filtrosGuardadosValidos((v as Record<string, unknown>)[CLAVE_DE_FILTROS]) : [];
}

/** `anchos`, `plantillas` y `filtros` son opcionales al ESCRIBIR el tipo —no todas las pantallas los usan—, pero `prefsDeValor`
 *  devuelve siempre `anchos`. Las plantillas y los filtros se leen aparte (`plantillasDeValor`, `filtrosDeValor`). */
export interface PrefsDeColumnas { visibles: ColumnasPorRol; orden: ColumnasPorRol; anchos?: AnchosPorRol; plantillas?: PlantillaDeColumnas[]; filtros?: FiltroGuardado[] }

/** Del `value` de la base a sus dos mitades, saneadas. */
export function prefsDeValor(v: unknown): PrefsDeColumnas {
  const orden = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>)[CLAVE_DEL_ORDEN] : null;
  const anchos = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>)[CLAVE_DE_ANCHOS] : null;
  return { visibles: columnasValidas(v), orden: columnasValidas(orden), anchos: anchosValidos(anchos) };
}

/** Las plantillas del `value` de la base, saneadas. */
export function plantillasDeValor(v: unknown): PlantillaDeColumnas[] {
  return v && typeof v === "object" && !Array.isArray(v) ? plantillasValidas((v as Record<string, unknown>)[CLAVE_DE_PLANTILLAS]) : [];
}

/** De las dos mitades al `value` que se guarda. Sin orden elegido no se escribe `_orden`: el canónico no se guarda. */
export function valorDeColumnas(p: PrefsDeColumnas): Record<string, unknown> {
  const orden = columnasValidas(p.orden), anchos = anchosValidos(p.anchos), plantillas = plantillasValidas(p.plantillas), filtros = filtrosGuardadosValidos(p.filtros);
  return {
    ...columnasValidas(p.visibles),
    ...(Object.keys(orden).length ? { [CLAVE_DEL_ORDEN]: orden } : {}),
    ...(Object.keys(anchos).length ? { [CLAVE_DE_ANCHOS]: anchos } : {}),
    ...(plantillas.length ? { [CLAVE_DE_PLANTILLAS]: plantillas } : {}),
    ...(filtros.length ? { [CLAVE_DE_FILTROS]: filtros } : {}),
  };
}

/** Lo que hay en ESTE navegador, para todos los roles que eligen. Un JSON roto no es una elección. */
export function semillaDelNavegador(leer: (clave: string) => string | null): ColumnasPorRol {
  const crudo: Record<string, unknown> = {};
  for (const rol of ROLES_QUE_ELIGEN) {
    try { const t = leer(claveDelNavegador(rol)); if (t) crudo[rol] = JSON.parse(t); } catch { /* ese rol no tenía nada que valga */ }
  }
  return columnasValidas(crudo);
}

export type OrigenDeColumnas = "base" | "navegador" | "defecto";

/** Qué columnas ve esta persona con este rol, y de dónde salieron. */
export function columnasDe(rol: UserRole, deLaBase: ColumnasPorRol | null, delNavegador: ColumnasPorRol, defecto: readonly string[]): { columnas: string[]; origen: OrigenDeColumnas } {
  const b = deLaBase?.[rol];
  if (b) return { columnas: b, origen: "base" };
  const n = delNavegador[rol];
  if (n) return { columnas: n, origen: "navegador" };
  return { columnas: [...defecto], origen: "defecto" };
}

/**
 * ¿Hay que sembrar la base desde el navegador? SOLO si se pudo leer la base y no había fila, si el navegador tiene
 * algo, y si NO hay una suplantación en curso: durante una suplantación la sesión es la del suplantado, y el
 * navegador es el del admin — sembrar metería las columnas del admin en la fila de otra persona. Si no se sabe si
 * hay suplantación, no se siembra.
 */
export function hayQueSembrar(estado: { baseLeida: boolean; hayFila: boolean; suplantando: boolean | null }, delNavegador: ColumnasPorRol, anchosDelNavegador: AnchosPorRol = {}): boolean {
  return estado.baseLeida && !estado.hayFila && estado.suplantando === false && Object.keys(delNavegador).length + Object.keys(anchosDelNavegador).length > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// La base. Lo mínimo de supabase-js que se usa, para poder probarlo sin él.
// ---------------------------------------------------------------------------------------------------------------

type Respuesta<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
export interface ClienteDePrefs {
  from(tabla: "user_prefs"): {
    select(cols: string): { eq(c: string, v: string): { eq(c: string, v: string): { maybeSingle(): Respuesta<{ value: unknown }> } } };
    upsert(fila: { user_id: string; key: string; value: Record<string, unknown> }, opciones: { onConflict: string }): { select(cols: string): Respuesta<{ user_id: string }[]> };
  };
}

/** `leida: false` = no se pudo leer (sin red, o la tabla aún no existe): se sigue con el navegador y NO se siembra. */
export async function leeColumnas(supabase: ClienteDePrefs, userId: string, clave: ClaveDePreferencia = CLAVE_DE_COLUMNAS): Promise<{ leida: boolean; hayFila: boolean; columnas: ColumnasPorRol; orden: ColumnasPorRol; anchos: AnchosPorRol; plantillas: PlantillaDeColumnas[]; filtros: FiltroGuardado[] }> {
  try {
    const { data, error } = await supabase.from("user_prefs").select("value").eq("user_id", userId).eq("key", clave).maybeSingle();
    if (error) return { leida: false, hayFila: false, columnas: {}, orden: {}, anchos: {}, plantillas: [], filtros: [] };
    const p = prefsDeValor(data?.value);
    return { leida: true, hayFila: !!data, columnas: p.visibles, orden: p.orden, anchos: p.anchos ?? {}, plantillas: plantillasDeValor(data?.value), filtros: filtrosDeValor(data?.value) };
  } catch { return { leida: false, hayFila: false, columnas: {}, orden: {}, anchos: {}, plantillas: [], filtros: [] }; }
}

/** Guarda la fila propia, y MIDE que se escribió: en PostgREST un UPDATE de cero filas vuelve limpio. */
/** `orden` y `anchos`: SIEMPRE lo que se leyó (o lo que la persona acaba de cambiar). La fila se escribe entera, así que
 *  quien no pase una mitad la borra — por eso la página de Órdenes escribe por un solo sitio, con las tres. */
/** `plantillas` (D-394), igual: quien escribe la fila de una pantalla que tiene plantillas pasa las leídas, o las borra. */
/** `filtros` (D-440), igual: la página de Órdenes pasa los leídos en cada escritura, o los borra. */
export async function guardaColumnas(supabase: ClienteDePrefs, userId: string, columnas: ColumnasPorRol, clave: ClaveDePreferencia = CLAVE_DE_COLUMNAS, orden: ColumnasPorRol = {}, anchos: AnchosPorRol = {}, plantillas: PlantillaDeColumnas[] = [], filtros: FiltroGuardado[] = []): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("user_prefs").upsert({ user_id: userId, key: clave, value: valorDeColumnas({ visibles: columnas, orden, anchos, plantillas, filtros }) }, { onConflict: "user_id,key" }).select("user_id");
    return !error && !!data && data.length === 1;
  } catch { return false; }
}
