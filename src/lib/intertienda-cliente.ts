import { hayClienteDetras, isStoreToStore, orderTypeRule, type OrderTypeRules } from "./required";
import { normalizaLugar, origenEsDestino } from "./order-endpoints";
import { alActivar, primerDiaDelPasoB } from "./relevo";
import { mismaTiendaOGrupo } from "./store-group";
import type { Delivery, NamedLocation } from "./types";

/**
 * INTERTIENDA CUSTOMER (migración 346).
 *
 * Una orden de cliente VENDIDA por la tienda Y (`store`, «Vendido desde») pero recogida en la tienda X (`pickup_name`)
 * no puede ir de X directo al cliente. Tiene que hacerse en dos pasos ligados: el paso A es X → Y y el paso B es Y →
 * cliente, y el B no se recoge hasta que el A esté entregado. Eso es un RELEVO (`relevo.ts`) cuya tienda de relevo es la
 * que vende; la única diferencia con un relevo normal es que se activa solo, en cuanto la orden se aprueba, y que la
 * tarifa de entrega se queda en el paso B (el del cliente).
 *
 * Este archivo es la regla sin pantalla: cuándo una orden pasa por la tienda que vende, cuándo hay que partirla, cómo se
 * llama cada paso y qué se escribe. `activar_intertienda_cliente` (346) hace lo mismo en la base.
 */

export type Bilingue = { en: string; es: string };

const buscaTienda = (nombre: string | null | undefined, tiendas: readonly NamedLocation[]): NamedLocation | undefined => {
  const n = normalizaLugar(nombre);
  return n ? tiendas.find((t) => normalizaLugar(t.name) === n) : undefined;
};

/** ¿Esta orden, tal como está, tiene que pasar por la tienda que la vende? `null` = no. */
export function pasaPorLaTiendaQueVende(
  d: Pick<Delivery, "order_type" | "store" | "pickup_name" | "delivery_name" | "delivery_address" | "relay_step" | "order_suffix">,
  reglas: OrderTypeRules | undefined,
  tiendas: readonly NamedLocation[],
): { origen: NamedLocation; tienda: NamedLocation } | null {
  if (!hayClienteDetras(d.order_type, reglas)) return null;
  if (d.relay_step != null) return null;
  if (d.order_suffix) return null;
  const origen = buscaTienda(d.pickup_name, tiendas);
  const tienda = buscaTienda(d.store, tiendas);
  if (!origen || !tienda) return null;
  if (mismaTiendaOGrupo(d.pickup_name, d.store, tiendas)) return null;
  if (normalizaLugar(d.delivery_name) === normalizaLugar(tienda.name)) return null;
  if (normalizaLugar(tienda.address) && normalizaLugar(d.delivery_address) === normalizaLugar(tienda.address)) return null;
  return { origen, tienda };
}

/** Las etapas en las que la orden se parte sola en A y B (aprobada y sin recoger). Antes (borrador, pendiente) solo se anuncia. */
export const ETAPAS_PARA_PARTIR: readonly string[] = ["approved", "fulfilling", "ready"];

/** ¿Hay que partirla YA? = pasa por la tienda que vende, está en una etapa de `ETAPAS_PARA_PARTIR` y no tiene hermanas. */
export function hayQuePartirla(
  d: Delivery,
  hermanas: readonly Pick<Delivery, "id">[],
  reglas: OrderTypeRules | undefined,
  tiendas: readonly NamedLocation[],
): boolean {
  if (!ETAPAS_PARA_PARTIR.includes(d.stage)) return false;
  if (hermanas.some((h) => h.id !== d.id)) return false;
  return pasaPorLaTiendaQueVende(d, reglas, tiendas) !== null;
}

/** ¿Este paso de relevo es de una Intertienda Customer? = el relevo pasa por la tienda que vende. Un traslado de tienda a
 *  tienda (stock) no lo es aunque pase por su tienda dueña (475); sin `order_type` a la vista se responde como siempre. */
export function esIntertiendaCliente(d: Pick<Delivery, "relay_step" | "store" | "pickup_name" | "delivery_name"> & { order_type?: string | null }): boolean {
  if ((d.order_type ?? "").trim() && isStoreToStore(d.order_type)) return false;
  const tienda = normalizaLugar(d.store);
  if (!tienda) return false;
  if (d.relay_step === 1) return normalizaLugar(d.delivery_name) === tienda;
  if (d.relay_step != null && d.relay_step >= 2) return normalizaLugar(d.pickup_name) === tienda;
  return false;
}

export type SubtipoDeIntertienda = "stock" | "customer";
export const TEXTO_DEL_SUBTIPO: Record<SubtipoDeIntertienda, Bilingue> = {
  // D-NEXT (2026-12-28): antes «Intertienda Stock». Solo el texto; lo guardado sigue siendo el tipo Intertienda.
  stock: { en: "For Stock from Store", es: "Stock para tienda" },
  customer: { en: "Intertienda Customer", es: "Intertienda Customer" },
};

/**
 * ¿La ficha esconde «SO #»? (dueño, 2026-12-28): el stock para tienda no sale de una orden de venta. No se esconde en la SO de una
 * factura (`sales_order_of`) ni en una orden que ya tiene su número guardado: ese se sigue viendo y corrigiendo.
 */
export function sinNumeroDeSO(
  valorTipo: string | null | undefined, tipoIntertienda: string | null,
  guardada?: { so_num?: string | null; sales_order_of?: string | null } | null,
): boolean {
  return !!tipoIntertienda && valorTipo === tipoIntertienda && !guardada?.sales_order_of && !(guardada?.so_num ?? "").trim();
}

/** "customer" si es un paso de Intertienda Customer o una orden que va a pasar por la tienda que vende; "stock" si es una orden tienda-a-tienda cuyo destino es la tienda que la pide (regla `storeToStore` y `homeIsDestination`) y no es un paso de relevo de cliente; `null` en lo demás. */
export function subtipoDeIntertienda(d: Delivery, reglas: OrderTypeRules | undefined, tiendas: readonly NamedLocation[]): SubtipoDeIntertienda | null {
  if (esIntertiendaCliente(d) || pasaPorLaTiendaQueVende(d, reglas, tiendas) !== null) return "customer";
  if (d.relay_step != null) return null;
  const regla = orderTypeRule(d.order_type, reglas);
  if (regla.homeIsDestination === true && origenEsDestino(d, regla, [...tiendas])) return "stock";
  return null;
}

/** «A: RDZ McAllen → RDZ Pharr · B: RDZ Pharr → cliente» (en) / (es «cliente»). `destino` = nombre del cliente o su dirección; vacío → "customer"/"cliente". */
export function textoDeLosPasos(origen: string, tienda: string, destino: string | null | undefined): Bilingue {
  const d = (destino ?? "").trim();
  return {
    en: `A: ${origen} → ${tienda} · B: ${tienda} → ${d || "customer"}`,
    es: `A: ${origen} → ${tienda} · B: ${tienda} → ${d || "cliente"}`,
  };
}

/**
 * Lo que se escribe al partirla, en TypeScript (el demo y las pruebas); `activar_intertienda_cliente` hace lo mismo en la base.
 * Igual que `alActivar` de relevo.ts con la tienda de relevo = la tienda que vende y el día del paso b =
 * `primerDiaDelPasoB(madre.delivery_date, hoy)`, con UNA diferencia: la tarifa de entrega (`delivery_fee`) se queda en el
 * paso B (el del cliente) y el paso A queda sin tarifa. `null` si `pasaPorLaTiendaQueVende` dice que no.
 */
export function alPartir(
  madre: Delivery,
  reglas: OrderTypeRules | undefined,
  tiendas: readonly NamedLocation[],
  a: { id: string; ahora: string; creador: string | null; hoy: string },
): { madre: Partial<Delivery>; paso: Delivery } | null {
  const hit = pasaPorLaTiendaQueVende(madre, reglas, tiendas);
  if (!hit) return null;
  // La tienda de relevo ES la que vende: la llamada va con `store` vacío (sin recogida, `alActivar` la tomaría por el
  // origen) y el `store` de verdad se devuelve al paso después.
  const r = alActivar({ ...madre, store: "" }, hit.tienda, primerDiaDelPasoB(madre.delivery_date, a.hoy), a);
  if (!r) return null;
  return {
    madre: { ...r.madre, delivery_fee: null },
    paso: { ...r.paso, store: madre.store, delivery_fee: madre.delivery_fee ?? null },
  };
}

/**
 * El botón «Customer» del formulario de una orden nueva (B2): pasa la orden de tienda a tienda a «cliente». `yaConTipoDeCliente`
 * es el borrador con el tipo de cliente ya puesto (lo hace el mismo camino que el selector). Encima se queda la tienda de
 * origen que la persona ya había elegido (`pickup_name`, o la «Vendido desde» si no hay recogida) como recogida, con su
 * dirección, y la tienda que vende pasa a ser la suya (`miTienda`), si la tiene. Lo que no se elige no se toca.
 */
export function pasaACliente(
  antes: Partial<Delivery>,
  yaConTipoDeCliente: Partial<Delivery>,
  miTienda: string | null | undefined,
  tiendas: readonly NamedLocation[] = [],
): Partial<Delivery> {
  const recogida = (antes.pickup_name ?? "").trim();
  const nombre = recogida || (antes.store ?? "").trim();
  const direccion = recogida ? (antes.pickup_address ?? null) : (tiendas.find((t) => t.name === nombre)?.address ?? null);
  // Quién vende: la tienda de la persona; si no tiene (admin, oficina de varias tiendas), la tienda DESTINO que ya había
  // elegido en la intertienda (la que pedía el material es la que le vende al cliente). Si no hay ninguna de las dos y había
  // un origen elegido, «Vendido desde» se deja vacío para que se elija: dejar ahí la tienda de origen la haría vendedora y
  // la orden saldría directa, que es justo lo que la regla de la compañía no permite.
  const destinoDeAntes = (antes.delivery_name ?? "").trim();
  const vende = miTienda?.trim() || (tiendas.some((t) => normalizaLugar(t.name) === normalizaLugar(destinoDeAntes)) ? destinoDeAntes : "");
  // El destino que traía era una TIENDA (la que pedía el material). Ahora el destino es el cliente: si se quedara la tienda,
  // la orden iría de tienda a tienda con tipo de cliente y la regla no la vería como Intertienda Customer.
  const destinoEraTienda = !!destinoDeAntes && tiendas.some((t) => normalizaLugar(t.name) === normalizaLugar(destinoDeAntes))
    && normalizaLugar(yaConTipoDeCliente.delivery_name) === normalizaLugar(destinoDeAntes);
  return {
    ...yaConTipoDeCliente,
    ...(nombre ? { pickup_name: nombre, pickup_address: direccion } : {}),
    ...(vende ? { store: vende } : nombre ? { store: "" } : {}),
    ...(destinoEraTienda ? { delivery_name: "", delivery_address: "", delivery_lat: null, delivery_lng: null } : {}),
  };
}

/** El valor del desplegable «Tipo de orden» para «Intertienda · Customer». No se guarda nunca: al elegirlo la orden queda con el tipo de cliente. */
export const SUFIJO_IT_CLIENTE = "::intertienda-customer";
export type OpcionDeTipo = { value: string; label: string };

/**
 * Las entradas del desplegable «Tipo de orden»: el tipo tienda-a-tienda cuyo destino es la tienda que pide (`intertienda`)
 * se parte en «Stock para tienda» (su valor de siempre) e «Intertienda · Customer» (valor virtual); si no hay
 * tipo de cliente o no hay ese tipo, la lista queda igual.
 */
/**
 * El rótulo de un tipo de orden en el idioma de la app. Los tipos se guardan con su nombre de siempre (`order_types`:
 * «Proveedor», «Otro»…) y ese valor no cambia; solo cambia lo que se lee. Roberto (2026-12-03): con la app en inglés salía
 * «Proveedor». «Customer», «Intertienda» y «Transfer» son nombres de la casa y se leen igual en los dos idiomas.
 */
export const NOMBRE_DEL_TIPO: Record<string, Bilingue> = {
  proveedor: { en: "Supplier", es: "Proveedor" },
  supplier: { en: "Supplier", es: "Proveedor" },
  otro: { en: "Other", es: "Otro" },
  other: { en: "Other", es: "Otro" },
};
export function rotuloDelTipo(tipo: string, lang: "en" | "es"): string {
  return NOMBRE_DEL_TIPO[tipo.trim().toLowerCase()]?.[lang] ?? tipo;
}

export function opcionesDeTipo(tipos: readonly string[], intertienda: string | null, tipoCliente: string | null, lang: "en" | "es" = "en"): OpcionDeTipo[] {
  const out: OpcionDeTipo[] = [];
  for (const t of tipos) {
    if (intertienda && tipoCliente && t === intertienda) {
      const r = rotuloDelTipo(t, lang);
      out.push({ value: t, label: TEXTO_DEL_SUBTIPO.stock[lang] }, { value: t + SUFIJO_IT_CLIENTE, label: `${r} · Customer` });
    } else out.push({ value: t, label: rotuloDelTipo(t, lang) });
  }
  return out;
}

/** Qué entrada enseña el desplegable: la de «Intertienda · Customer» si la orden es del tipo de cliente y es (o se eligió como) Intertienda Customer. */
export function valorDelTipo(tipo: string | null | undefined, intertienda: string | null, tipoCliente: string | null, esITCliente: boolean): string {
  const v = tipo ?? "";
  if (intertienda && tipoCliente && v === tipoCliente && esITCliente) return intertienda + SUFIJO_IT_CLIENTE;
  return v;
}
