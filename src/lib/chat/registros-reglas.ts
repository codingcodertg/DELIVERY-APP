import { puedeAbrirLaOrden } from "@/lib/abrir-la-orden";
import { capacidadDelChofer } from "@/lib/agregar-material-avisos";
import { ciudadDeEntrega, ciudadesConocidas } from "@/lib/ciudad-de-entrega";
import { routeOrder } from "@/lib/dispatch";
import { alcanceDeChoferes, ordenesPorChofer, veAlChofer } from "@/lib/gestor/choferes-por-tienda";
import { cuentaDePallets, tiendaDeRecogida } from "@/lib/lista-unica";
import { paradasDelChofer } from "@/lib/ordenes-del-dia";
import { palletsDeLaOrden } from "@/lib/pallets";
import { isStoreToStore, type OrderTypeRules } from "@/lib/required";
import { facturaYId } from "@/lib/route-plan/etiqueta";
import { lecturaDeLaRuta } from "@/lib/route-plan/lectura-de-ruta";
import { filaHecha, ordenDelDiaDeMiRuta } from "@/lib/secciones-de-mi-ruta";
import type { Delivery, Settings, UserRole } from "@/lib/types";
import { fmtWindows } from "@/lib/utils";
import type { ChoferBreve, OrdenBreve, ParadaBreve } from "./registros-fuente";

/**
 * iFloor Chat · quién ve qué de una orden o una ruta compartida, y cómo queda lo que se enseña. PURO: lo usan las dos fuentes
 * (Supabase y demo). Las reglas son las de Entregas, llamadas con las mismas funciones:
 *  · Orden: `puedeAbrirLaOrden` (ventas, solo las suyas y los borradores).
 *  · Ruta: `alcanceDeChoferes` / `veAlChofer` / `ordenesPorChofer`, como «Ruta de hoy».
 * Y una de aquí (`veoAlChofer`): un chofer ve su ruta y ninguna otra. No quita nada: la RLS ya no le da las órdenes de otro, y sin
 * decirlo se le ofrecerían rutas que le saldrían vacías.
 * La RLS va por delante: aquí solo llega lo que la base ya dejó leer.
 */

/** Quien mira, y los ajustes de Entregas que hacen falta. */
export interface Yo { id: string; role: UserRole; store: string | null; nombre: string }
export type AjustesDeEntregas = Pick<Settings, "stores" | "driver_capacity" | "default_truck_capacity"> & { order_type_rules?: OrderTypeRules };

/** Paso 1 de una orden: lo que decide, y nada más. */
export type OrdenQueDecide = Pick<Delivery, "id" | "stage" | "created_by" | "assigned_sales_rep">;
export const COLUMNAS_QUE_DECIDEN = "id, stage, created_by, assigned_sales_rep";
/**
 * Paso 1 de una ruta. `delivery_name` NO va aquí: en una orden a cliente es el nombre del sitio de entrega. Solo se pide después, y
 * solo de las órdenes entre tiendas de un chofer que no veo entero (ahí es la tienda que recibe), para la excepción de la Intertienda.
 */
export type OrdenDeRutaQueDecide = OrdenQueDecide & Pick<Delivery, "assigned_driver" | "delivery_date" | "order_type"> & { delivery_name?: string | null };
export const COLUMNAS_QUE_DECIDEN_LA_RUTA = COLUMNAS_QUE_DECIDEN + ", assigned_driver, delivery_date, order_type";
/** ¿Es de una tienda a otra? Solo de estas se puede pedir a qué tienda llegan sin traer el nombre de un cliente. */
export const esEntreTiendas = (d: Pick<Delivery, "order_type">, a: AjustesDeEntregas): boolean => isStoreToStore(d.order_type, a.order_type_rules);

type Opcionales<K extends keyof Delivery> = Partial<Pick<Delivery, K>>;
/** Paso 2 de una orden. Las opcionales pueden faltar en la base (leeConOpcionales). */
export type OrdenQueSeVe = Pick<Delivery, "id" | "stage" | "delivery_date" | "order_no" | "order_code" | "order_suffix" | "invoice_num" | "invoices_extra" | "po2" | "account"> & Opcionales<"relay_step" | "devolucion_num" | "devolucion_factura">;
export const COLUMNAS_DE_LA_ORDEN = "id, stage, delivery_date, order_no, order_code, order_suffix, invoice_num, invoices_extra, po2, account";
export const OPCIONALES_DE_LA_ORDEN = ["relay_step", "devolucion_num", "devolucion_factura"];

/** Paso 2 de una ruta, de todas sus órdenes: solo lo que hace falta para ponerlas en orden. Ni código, ni cliente, ni factura, ni dirección. */
export type LineaDeRuta = OrdenDeRutaQueDecide & Pick<Delivery, "store" | "delivery_windows" | "est_pallets" | "actual_pallets"
  | "route_seq" | "load_no" | "pickup_seq" | "morning_priority" | "route_miles" | "pickup_gps_at" | "arrived_at" | "pod_delivered_at"> & Opcionales<"relay_step" | "done_sort_at"> & Partial<PrivadoDeLaLinea>;
export const COLUMNAS_DE_LA_LINEA = "id, store, delivery_windows, est_pallets, actual_pallets, route_seq, load_no, pickup_seq, morning_priority, route_miles, pickup_gps_at, arrived_at, pod_delivered_at";
export const OPCIONALES_DE_LA_LINEA = ["relay_step", "done_sort_at"];
/** Y lo que solo se pide de las que puedo abrir. */
export type PrivadoDeLaLinea = Pick<Delivery, "order_no" | "order_code" | "order_suffix" | "invoice_num" | "invoices_extra" | "po2" | "account" | "pickup_name" | "delivery_address" | "delivery_name"> & Opcionales<"devolucion_num" | "devolucion_factura">;
export const COLUMNAS_PRIVADAS_DE_LA_LINEA = "id, order_no, order_code, order_suffix, invoice_num, invoices_extra, po2, account, pickup_name, delivery_address, delivery_name";
export const OPCIONALES_PRIVADAS_DE_LA_LINEA = ["devolucion_num", "devolucion_factura"];

const limpio = (s: string | null | undefined): string | null => (s ?? "").trim() || null;

// ---------------------------------------------------------------------------------------------------------------------
// Órdenes
// ---------------------------------------------------------------------------------------------------------------------
export const puedoAbrir = (yo: Yo | null, d: OrdenQueDecide): boolean => puedeAbrirLaOrden(yo, d);

/**
 * Para BUSCAR: a ventas la base ya le da solo las que puede abrir, y no veinte ajenas que habría que tirar después. Es la misma
 * regla dicha a PostgREST (la prueba las compara); `puedoAbrir` se pasa igual a lo que llegue. null: no hace falta acotar.
 */
export const filtroDeLasQueAbro = (yo: Yo): string | null =>
  (yo.role === "sales" ? `stage.eq.draft,created_by.eq.${yo.id},assigned_sales_rep.eq.${yo.id}` : null);

function nombraLaOrden(d: Pick<OrdenQueSeVe, "order_no" | "order_code" | "order_suffix"> & Partial<OrdenQueSeVe>): Pick<OrdenBreve, "numero" | "codigo"> {
  const n = facturaYId({ ...d, po2: d.po2 ?? null });
  return { numero: n.principal, codigo: n.id };
}
export const ordenBreve = (d: OrdenQueSeVe): OrdenBreve =>
  ({ id: d.id, ...nombraLaOrden(d), cliente: limpio(d.account), etapa: d.stage, dia: d.delivery_date, anulada: d.stage === "canceled" });

/** Las etapas que la base le deja leer a bodega: de aprobada en adelante. */
export const DE_ALMACEN: ReadonlySet<string> = new Set(["approved", "fulfilling", "ready", "picked_up", "delivered"]);

// ---- «/hoy»: cuántas, sin decir cuáles ----
export type OrdenDeHoy = OrdenQueDecide & Pick<Delivery, "store" | "pickup_name" | "assigned_driver">;
export const COLUMNAS_DE_HOY = COLUMNAS_QUE_DECIDEN + ", store, pickup_name, assigned_driver";
/** «alcance»: de qué órdenes habla la cuenta. «porSalir» incluye las que no tienen chofer. */
export interface MiDia { alcance: "mias" | "tienda" | "todas"; tienda: string | null; total: number; entregadas: number; enCamino: number; porSalir: number; sinChofer: number }
const CUENTAN_HOY: ReadonlySet<string> = new Set(["pending", "pending_material", "approved", "fulfilling", "ready", "picked_up", "delivered"]);

/** Las tiendas que van con la mía (mismo «group» en Ajustes), o null si no tengo una de las de Ajustes. */
export function misTiendas(tienda: string | null, a: AjustesDeEntregas): ReadonlySet<string> | null {
  const limpias = (a.stores ?? []).map((s) => ({ nombre: s.name.trim(), grupo: limpio(s.group) ?? s.name.trim() }));
  const mia = limpias.find((s) => s.nombre === limpio(tienda));
  return mia ? new Set(limpias.filter((s) => s.grupo === mia.grupo).map((s) => s.nombre)) : null;
}
/** Las de hoy: ventas y choferes, las suyas; quien tiene tienda, las de su tienda (como el resumen de iFloor, 455); los demás, todas las que la base les da. */
export function cuentaMiDia(yo: Yo, a: AjustesDeEntregas, filas: readonly OrdenDeHoy[]): MiDia {
  const tiendas = misTiendas(yo.store, a);
  const alcance = yo.role === "sales" || yo.role === "driver" ? "mias" : tiendas ? "tienda" : "todas";
  const entra = (d: OrdenDeHoy): boolean => CUENTAN_HOY.has(d.stage) && puedoAbrir(yo, d)
    && (alcance === "todas" || (alcance === "mias" ? yo.role === "sales" || d.assigned_driver === yo.nombre : !!tiendas?.has(limpio(d.store) ?? limpio(d.pickup_name) ?? "")));
  const suyas = filas.filter(entra), cuantas = (f: (d: OrdenDeHoy) => boolean) => suyas.filter(f).length;
  const porSalir = (d: OrdenDeHoy) => d.stage !== "delivered" && d.stage !== "picked_up";
  return { alcance, tienda: alcance === "tienda" ? limpio(yo.store) : null, total: suyas.length, entregadas: cuantas((d) => d.stage === "delivered"), enCamino: cuantas((d) => d.stage === "picked_up"),
    porSalir: cuantas(porSalir), sinChofer: cuantas((d) => porSalir(d) && !limpio(d.assigned_driver)) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------------------------------------------------
const alcance = (yo: Yo, a: AjustesDeEntregas) => alcanceDeChoferes(yo, a.stores ?? []);

/** ¿Veo la ruta de este chofer? La mía, siempre. Un chofer, solo la suya: la base no le deja leer las órdenes de otro. */
export const veoAlChofer = (yo: Yo, a: AjustesDeEntregas, c: ChoferBreve): boolean =>
  c.id === yo.id || (yo.role !== "driver" && veAlChofer(alcance(yo, a), c.nombre));

export type DecisionDeRuta<T> = { ve: true; ordenes: T[]; /** false: solo veo parte (las Intertiendas que entran a mi tienda). */ entera: boolean } | { ve: false };
/**
 * Qué órdenes de esa ruta veo. `filas` puede traer las de otros choferes y otros días. A un chofer que no veo se le enseña, como
 * en «Ruta de hoy», solo la Intertienda que viene a mi tienda; si no trae ninguna, la ruta no está disponible.
 */
export function decideLaRuta<T extends OrdenDeRutaQueDecide>(yo: Yo, a: AjustesDeEntregas, c: ChoferBreve, dia: string, filas: readonly T[]): DecisionDeRuta<T> {
  const suyas = paradasDelChofer(filas, c.nombre, dia, "dia");   // las de «Mi ruta»: ni anuladas ni rechazadas
  if (veoAlChofer(yo, a, c)) return { ve: true, ordenes: suyas, entera: true };
  const mias = ordenesPorChofer(suyas, alcance(yo, a), { me: yo, tiendas: a.stores ?? [], reglas: a.order_type_rules });
  return mias.length ? { ve: true, ordenes: mias, entera: false } : { ve: false };
}
/** Cada orden son dos líneas, su recogida y su entrega: lo que mide `paradasDeLaRuta`, sin tener que leer el paso 2. */
export const cuantasParadas = (ordenes: readonly unknown[]): number => ordenes.length * 2;

/**
 * Las líneas de la ruta, como las lee el chofer en «Mi ruta» y con sus mismas funciones: el orden guardado, lo hecho primero. Sin el
 * plan publicado, que ventas y choferes no pueden leer: solo se nota en una orden que el plan repartió en varias cargas.
 */
export function paradasDeLaRuta(yo: Yo, a: AjustesDeEntregas, c: ChoferBreve, lineas: readonly LineaDeRuta[], entera: boolean): ParadaBreve[] {
  const ordenes = routeOrder(lineas as unknown as Delivery[]) as unknown as LineaDeRuta[];
  const porId = new Map(ordenes.map((d) => [d.id, d]));
  const etapaDe = (id: string) => porId.get(id)?.stage;
  const capacidad = capacidadDelChofer(c.nombre, a);
  const { filas } = lecturaDeLaRuta(ordenes, capacidad, null);
  const enOrden = ordenDelDiaDeMiRuta(filas, etapaDe, porId).map((i) => filas[i]);
  // La cuenta va sobre el orden que se enseña, para que cada línea siga a la de arriba.
  const cuenta = cuentaDePallets(enOrden.map((f) => f.cambio), capacidad).paradas;
  const ciudades = ciudadesConocidas((a.stores ?? []).map((s) => s.address));
  /** La abro, y llegó lo suyo: sin su código no hay con qué nombrarla. */
  const laAbro = (d: LineaDeRuta): d is LineaDeRuta & Pick<PrivadoDeLaLinea, "order_no" | "order_code" | "order_suffix"> => puedoAbrir(yo, d) && d.order_no !== undefined;
  // Con una sola parada cerrada, lo que queda a bordo dejaría sacar sus pallets restando: no se da en toda la ruta.
  const conCuenta = entera && ordenes.every(laAbro);
  return enOrden.flatMap((f, i): ParadaBreve[] => {
    const d = porId.get(f.tipo === "P" ? f.ordenes[0] : f.orden);
    if (!d) return [];
    const entrega = f.tipo === "D", hecha = filaHecha(f, etapaDe);
    const comun = { clave: f.tipo + "|" + d.id, clase: entrega ? "entrega" as const : "recogida" as const, orden_id: d.id, hecha, etapa: d.stage };
    // De la que no puedo abrir: que está, qué es y en qué etapa va. Nada más, aunque la fila lo trajera.
    if (!laAbro(d)) return [{ ...comun, numero: "", codigo: null, cliente: null, lugar: null, ventana: null, llego_en: null, hecha_en: null, pallets: null, a_bordo_despues: null, puedo_abrir: false }];
    const p: Partial<PrivadoDeLaLinea> = d;
    const destino = isStoreToStore(d.order_type, a.order_type_rules) ? limpio(p.delivery_name) : ciudadDeEntrega(p.delivery_address, ciudades) || null;
    return [{
      ...comun,
      ...nombraLaOrden({
        order_no: d.order_no, order_code: d.order_code, order_suffix: d.order_suffix, relay_step: d.relay_step,
        invoice_num: p.invoice_num ?? null, invoices_extra: p.invoices_extra ?? undefined, po2: p.po2 ?? null, devolucion_num: p.devolucion_num, devolucion_factura: p.devolucion_factura,
      }),
      cliente: limpio(p.account), lugar: entrega ? destino : tiendaDeRecogida({ store: d.store, pickup_name: p.pickup_name }),
      ventana: entrega && limpio(d.delivery_windows) ? fmtWindows(d.delivery_windows) : null,
      llego_en: entrega ? d.arrived_at ?? null : null, hecha_en: hecha ? (entrega ? d.pod_delivered_at : d.pickup_gps_at) ?? null : null,
      pallets: palletsDeLaOrden(d), a_bordo_despues: conCuenta ? cuenta[i].despues : null, puedo_abrir: true,
    }];
  });
}
