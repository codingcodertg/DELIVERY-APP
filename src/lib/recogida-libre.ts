/**
 * Recogida libre: en «Otro» y «Proveedor» la recogida se teclea, no se elige entre nuestras tiendas (D-753, 2026-10-29).
 *
 * Roberto Rodriguez Jr, desde la ficha de una orden nueva (reenviado por el dueño): «Other and Supplier should give option
 * for pickup address to be inputted rather than saying to pickup at one of our stores».
 *
 * Por la REGLA del tipo, no por su nombre: un tipo con origen libre (`anyOrigin`, D-753 de «Otro») o sin cliente detrás
 * (`hasCustomer: false`, el «Proveedor» de D-511) recoge donde sea. En producción son exactamente Other y Proveedor; Customer,
 * Intertienda y Transfer siguen igual (la recogida es una tienda).
 *
 * D-NEXT (2026-12-21): **`anyOrigin` en un tipo de tienda a tienda no hace libre la recogida.** Intertienda tiene hoy marcada la
 * casilla «Origen libre» de Datos, y aquí se leía como «la recogida se teclea»: sin punto tecleado, la orden se quedaba sin
 * origen en el motor. En un tipo `storeToStore` la casilla dice solo lo que decía en D-537 —qué tiendas puede elegir ventas en
 * «Vendido desde», `origen-libre.ts`— y la recogida sigue siendo una de nuestras tiendas.
 *
 * Qué cambia con ella:
 * - El control de recogida abre en modo «escribir»: nombre tecleado y dirección buscada (y «Elegir guardado» si se quiere una
 *   de la lista).
 * - Elegir «Vendido desde» ya no pisa la recogida con esa tienda.
 * - Al cambiar a uno de estos tipos, una recogida que era una de nuestras tiendas se vacía para teclear la de verdad.
 */
import type { NamedLocation, OrderTypeRule } from "./types";
import { orderTypeRule, type OrderTypeRules } from "./required";
import { tiendaConPuntoDeAjustes } from "./tienda-de-ajustes";
import { esDevolucion } from "./devolucion-etiqueta";

type ReglaDeRecogida = Pick<OrderTypeRule, "anyOrigin" | "hasCustomer" | "storeToStore">;
type OrdenConRecogida = {
  order_type?: string | null; store?: string | null; pickup_name?: string | null; pickup_address?: string | null;
  pickup_point_lat?: number | null; pickup_point_lng?: number | null;
  order_code?: string | null; devolucion_num?: number | null;
};

/** ¿Puede una orden de este tipo llevar una recogida tecleada, con su punto (223)? Otro, Proveedor, y la Intertienda con la casilla. */
export function admiteRecogidaTecleada(regla: ReglaDeRecogida): boolean {
  return regla.anyOrigin === true || regla.hasCustomer === false;
}

/** ¿En este tipo la recogida SE TECLEA? (la ficha). Nunca en uno de tienda a tienda: ahí es una de nuestras tiendas. */
export function recogidaLibre(regla: ReglaDeRecogida): boolean {
  return admiteRecogidaTecleada(regla) && regla.storeToStore !== true;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** ¿La recogida es, por nombre Y por dirección, una de nuestras tiendas? Solo el nombre no basta (D-782, FV594). */
function esTiendaNuestra(d: OrdenConRecogida, tiendas: readonly { name: string; address?: string | null }[]): boolean {
  const nombre = norm(d.pickup_name), direccion = norm(d.pickup_address);
  return !!nombre && !!direccion && tiendas.some((s) => norm(s.name) === nombre && norm(s.address) === direccion);
}

/**
 * ¿La recogida de ESTA orden es libre, y no una de nuestras tiendas?
 * - Otro y Proveedor: siempre (D-782).
 * - Tienda a tienda con «Origen libre»: solo si alguien tecleó un sitio, o sea, si trae punto y su dirección no es la de la
 *   tienda del nombre. El punto de una tienda nuestra lo buscó el guardado de la ficha, no una persona: es la tienda.
 * - Una devolución (440) que se recoge en casa del cliente: siempre, tenga punto o no. Sin punto es «sin ubicar», nunca la
 *   tienda de `store`, que es a la que vuelve.
 * - Los demás: nunca.
 */
export function recogidaLibreDeLaOrden(d: OrdenConRecogida, reglas: OrderTypeRules | undefined, tiendas: readonly { name: string; address?: string | null }[]): boolean {
  if (esDevolucion(d)) return !esTiendaNuestra(d, tiendas) && (!!puntoDeRecogidaLibre(d) || !tiendas.some((s) => norm(s.name) === norm(d.pickup_name)));
  const regla = orderTypeRule(d.order_type, reglas);
  if (!admiteRecogidaTecleada(regla)) return false;
  if (recogidaLibre(regla)) return true;
  return !!puntoDeRecogidaLibre(d) && !!norm(d.pickup_address) && !esTiendaNuestra(d, tiendas);
}

/**
 * De dónde sale una orden, para el motor de rutas. Manda el punto tecleado; si no, la tienda de `pickup_name`; si no está (o no
 * tiene punto en Ajustes), la de `store`. Nunca se pierde un origen que una tienda resuelve.
 *
 * En Otro y Proveedor, sin punto no hay origen (D-782: mejor «sin punto» que mandar al chofer a una tienda equivocada), salvo
 * que el nombre Y la dirección sean los de una tienda nuestra, como en el paso B de un relevo: ahí no hay duda de dónde es.
 */
export function origenDeLaRecogida(d: OrdenConRecogida, tiendas: readonly NamedLocation[], reglas: OrderTypeRules | undefined):
  { libre: true; punto: { lat: number; lng: number } | null } | { libre: false; tienda: NamedLocation | null } {
  if (recogidaLibreDeLaOrden(d, reglas, tiendas)) {
    const punto = puntoDeRecogidaLibre(d);
    const tienda = !punto && esTiendaNuestra(d, tiendas) ? tiendaConPuntoDeAjustes(tiendas, d.pickup_name) : null;
    return tienda ? { libre: false, tienda } : { libre: true, punto };
  }
  return { libre: false, tienda: tiendaConPuntoDeAjustes(tiendas, d.pickup_name) ?? tiendaConPuntoDeAjustes(tiendas, d.store) };
}

/**
 * D-782 (223): el punto de la recogida libre, el que se geocodificó de la dirección tecleada al guardar. `0,0` y
 * lo que no es número cuentan como «sin punto», como `necesitaUbicacion` con la entrega.
 */
export function puntoDeRecogidaLibre(d: { pickup_point_lat?: number | null; pickup_point_lng?: number | null }): { lat: number; lng: number } | null {
  const lat = d.pickup_point_lat, lng = d.pickup_point_lng;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/** Lo que se escribe al guardar: el punto encontrado, o nada (la dirección cambió y no se encontró). */
export function parcheDePuntoDeRecogida(p: { lat: number; lng: number } | null): { pickup_point_lat: number | null; pickup_point_lng: number | null } {
  return { pickup_point_lat: p?.lat ?? null, pickup_point_lng: p?.lng ?? null };
}

/**
 * Lo que el desplegable de recogida ofrece con recogida libre: los puntos guardados que NO son una de nuestras tiendas
 * (Roberto: «pickup is not a store»). Sin repetidos, en su orden.
 */
export function opcionesDeRecogidaLibre(tiendas: readonly NamedLocation[], guardados: readonly NamedLocation[] | null | undefined): NamedLocation[] {
  const esTienda = new Set(tiendas.map((s) => s.name.trim().toLowerCase()));
  const vistos = new Set<string>();
  return (guardados ?? []).filter((l) => {
    const n = (l.name ?? "").trim().toLowerCase();
    if (!n || esTienda.has(n) || vistos.has(n)) return false;
    vistos.add(n);
    return true;
  });
}

/** Al cambiar al tipo: una recogida que es una de nuestras tiendas se vacía; una tecleada se respeta. */
export function sinRecogidaDeTienda<T extends { pickup_name?: string | null; pickup_address?: string | null }>(p: T, tiendas: readonly NamedLocation[]): T {
  const n = (p.pickup_name ?? "").trim().toLowerCase();
  if (!n || !tiendas.some((s) => s.name.trim().toLowerCase() === n)) return p;
  return { ...p, pickup_name: "", pickup_address: "" };
}
