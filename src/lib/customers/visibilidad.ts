import type { UserRole } from "@/lib/types";
import { TIENDAS } from "./reglas";

/**
 * QUIÉN VE QUÉ CLIENTE: la regla de la app de Clientes, en un solo sitio (D-793, 2026-11-01).
 *
 * El dueño: «el quote builder la regla de customer debe ir totalmente ligada al customer app, y así en todas las apps».
 * La regla la decide la base —`erp.customers_ve_la_fila(rep_id, created_by, store)`, migración 217— con la sesión real.
 * Este fichero es su gemelo en TypeScript, para las pantallas que enseñan clientes con una sesión que NO es la de quien
 * mira (un admin que entra «como» un vendedor consulta con la sesión del admin) y para que ninguna app vuelva a escribir
 * su propia versión. Si la 217 cambia, cambia esto, y la prueba de al lado (que lee la 217) lo recuerda.
 *
 *   admin → todo
 *   los demás → los de SU tienda (el `store` del perfil, que es un nombre, contra el código de la fila)
 *   y el vendedor (`sales`), además, los suyos: por `rep_id` o por `created_by`
 *   sin tienda en el perfil → nada (salvo los suyos, si es vendedor)
 *
 * D-NEXT (385, solicitud 4013a8e6): el VENDEDOR ya no ve su tienda entera en todas: solo si su tienda tiene
 * `erp.stores.reps_see_all_customers` (WES y BRO al escribirla). En las demás ve los suyos y los SIN vendedor de su tienda.
 * Gerente, oficina y demás roles siguen viendo su tienda entera.
 *
 * D-NEXT (389, junta del dueño con Roberto, 2026-12-08): (1) Weslaco y (2) Brownsville pasan a la regla general —los suyos
 * y los SIN vendedor de su tienda, no los de otros vendedores— apagando su `reps_see_all_customers` (dato, no función).
 * (3) Mission ve además los SIN vendedor de McAllen («they're a shared store»): `erp.stores.reps_see_unassigned_from`
 * (por tienda: MIS → {MCA}). Solo los sin vendedor; los de otro vendedor de McAllen, no.
 *
 * D-NEXT (438): el vendedor que cambia de tienda ve los suyos de la anterior 30 días más (`traslado.ts`); después, no.
 */
export type QuienMira = {
  id: string; role: UserRole | null | undefined; store: string | null | undefined;
  /** Códigos de las tiendas donde el vendedor ve todos los clientes (`erp.tiendas_de_clientes()`). Sin cargar: las de la 385. */
  tiendasQueVenTodo?: readonly string[] | null;
  /** D-NEXT (389): por código de tienda, las OTRAS tiendas cuyos clientes sin vendedor ven sus vendedores
   *  (`erp.stores.reps_see_unassigned_from`). Sin cargar: el de partida. */
  sinVendedorDeOtras?: Readonly<Record<string, readonly string[]>> | null;
  /** D-NEXT (438): códigos de las tiendas de las que se fue hace 30 días o más: ahí ya no ve ni los suyos. Sin cargar:
   *  ninguna (con la sesión del propio vendedor ya lo decide la base). */
  tiendasVencidas?: readonly string[] | null;
};

/** Valor de partida del gemelo cuando aún no se leyó la base; manda la base. D-NEXT (389): ninguna (antes WES y BRO). */
export const TIENDAS_QUE_VEN_TODO_DE_PARTIDA: readonly string[] = [];
/** D-NEXT (389): Mission ve también los sin vendedor de McAllen. Valor de partida; manda la base. */
export const SIN_VENDEDOR_DE_OTRAS_DE_PARTIDA: Readonly<Record<string, readonly string[]>> = { MIS: ["MCA"] };

/** Las tiendas cuyos clientes SIN vendedor ve este vendedor: la suya y las que su tienda tenga añadidas (389). */
export function tiendasSinVendedorQueVe(yo: Pick<QuienMira, "store" | "sinVendedorDeOtras">): string[] {
  const mia = codigoDeTiendaDelPerfil(yo.store);
  if (!mia) return [];
  const mapa = yo.sinVendedorDeOtras ?? SIN_VENDEDOR_DE_OTRAS_DE_PARTIDA;
  return [mia, ...(mapa[mia] ?? []).map((c) => c.trim().toUpperCase()).filter((c) => c && c !== mia)];
}

/** ¿En la tienda de este vendedor se ven todos los clientes? */
export function suTiendaVeTodo(yo: Pick<QuienMira, "store" | "tiendasQueVenTodo">): boolean {
  const mia = codigoDeTiendaDelPerfil(yo.store);
  const lista = yo.tiendasQueVenTodo ?? TIENDAS_QUE_VEN_TODO_DE_PARTIDA;
  return !!mia && lista.some((c) => c.trim().toUpperCase() === mia);
}
export type FilaDeCliente = { store: string | null | undefined; rep_id: string | null | undefined; created_by: string | null | undefined; rep2_id?: string | null };

/** El código (BRO, MCA…) de la tienda del perfil, que es un NOMBRE («RDZ Brownsville»): el mapa de `TIENDAS`, como
 *  `erp.customers_codigo_de_tienda`. Acepta ya el código. Vacío = sin tienda. */
export function codigoDeTiendaDelPerfil(store: string | null | undefined): string {
  const s = (store ?? "").trim().toLowerCase();
  if (!s) return "";
  // D-NEXT (385): Mission no está en `TIENDAS` (no tiene pastilla), pero la base sí la mapea (`erp.customers_codigo_de_tienda`).
  if (s === "rdz mission" || s === "mis") return "MIS";
  return TIENDAS.find((t) => t.code.toLowerCase() === s || t.nombre.toLowerCase() === s)?.code ?? s.toUpperCase();
}

/** Gemelo de `erp.customers_ve_la_fila` (217). */
export function veLaFila(c: FilaDeCliente, yo: QuienMira): boolean {
  if (yo.role === "admin") return true;
  const mia = codigoDeTiendaDelPerfil(yo.store);
  if (mia && (c.store ?? "").trim().toUpperCase() === mia) {
    // D-NEXT (385): el vendedor, en su tienda, todo solo si su tienda lo tiene puesto; si no, los sin vendedor.
    if (yo.role !== "sales" || !c.rep_id || suTiendaVeTodo(yo)) return true;
  }
  // D-NEXT (389): los SIN vendedor de las otras tiendas que su tienda tiene añadidas (Mission → McAllen).
  if (yo.role === "sales" && !c.rep_id && tiendasSinVendedorQueVe(yo).includes((c.store ?? "").trim().toUpperCase())) return true;
  // D-NEXT (438): los suyos de una tienda de la que se fue, solo 30 días.
  if (yo.tiendasVencidas?.includes((c.store ?? "").trim().toUpperCase())) return false;
  // D-NEXT (382): también el segundo vendedor de comisión (la 4-argumentos de la base).
  return yo.role === "sales" && ((!!c.rep_id && c.rep_id === yo.id) || (!!c.rep2_id && c.rep2_id === yo.id) || (!!c.created_by && c.created_by === yo.id));
}

/** Las filas que esta persona ve, con la misma regla. */
export function filasQueVe<T extends FilaDeCliente>(filas: readonly T[], yo: QuienMira): T[] {
  return filas.filter((c) => veLaFila(c, yo));
}
