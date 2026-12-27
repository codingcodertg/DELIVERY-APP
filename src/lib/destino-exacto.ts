import { esSoloCiudad } from "@/lib/solo-ciudad";

/**
 * Una orden de ENTREGA no se guarda con un destino que es solo ciudad o condado (caso real: la #2270, «Edinburg, Hidalgo
 * County, Texas», sin número ni calle: el chofer no tiene a dónde ir y el punto cae en el centro de la ciudad).
 *
 * Dos señales, las dos tienen que dejarla pasar:
 *  1. **Texto** (`destinoSoloCiudad`): quitados país, estado, código postal y condado, queda solo la ciudad (`esSoloCiudad`).
 *     Vale si es la dirección de una tienda de Ajustes, o si una persona soltó un pin a mano (el punto exacto existe).
 *  2. **Geocodificador** (`esResultadoAproximado`): Google contestó con un resultado de tipo ciudad/condado/código postal
 *     (`locality`, `administrative_area_level_*`…) y no con una calle, un número o un lugar.
 *
 * La recogida en tienda y la intertienda no pasan por aquí: `direccionesARevisar` ya no las devuelve.
 */

const TIPOS_EXACTOS = new Set([
  "street_address", "premise", "subpremise", "route", "intersection", "establishment", "point_of_interest",
  "plus_code", "street_number", "store", "parking", "airport",
]);
const TIPOS_AMPLIOS = new Set([
  "locality", "sublocality", "sublocality_level_1", "neighborhood", "colloquial_area", "postal_code", "postal_town",
  "administrative_area_level_1", "administrative_area_level_2", "administrative_area_level_3", "country", "political",
]);

/** ¿El resultado de Google es solo un área (ciudad, condado, código postal) y no una dirección? Sin tipos → no se sabe → no. */
export function esResultadoAproximado(types: readonly string[] | null | undefined): boolean {
  if (!types || types.length === 0) return false;
  if (types.some((t) => TIPOS_EXACTOS.has(t))) return false;
  return types.some((t) => TIPOS_AMPLIOS.has(t));
}

const norm = (s: string | null | undefined) => String(s ?? "").trim().toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ");

/** ¿El texto es la dirección (o el nombre) de una tienda de Ajustes? */
export function esDireccionDeTienda(texto: string, tiendas: readonly { name?: string | null; address?: string | null }[]): boolean {
  const n = norm(texto);
  if (!n) return false;
  return tiendas.some((s) => (!!s.address && norm(s.address) === n) || (!!s.name && norm(s.name) === n));
}

/** La regla de texto: ¿bloquear este destino por ser solo ciudad/condado? */
export function destinoSoloCiudad(
  texto: string | null | undefined,
  opts: { pinManual?: boolean; tiendas?: readonly { name?: string | null; address?: string | null }[] } = {},
): boolean {
  const t = String(texto ?? "").trim();
  if (!t || opts.pinManual) return false;
  if (esDireccionDeTienda(t, opts.tiendas ?? [])) return false;
  return esSoloCiudad(t);
}

/** Pregunta a `/api/geocode-point` si Google solo halló un área. Un fallo de red o un 404 no bloquean (no dicen nada). */
export async function geocodeEsAproximado(texto: string | null | undefined): Promise<boolean> {
  const address = String(texto ?? "").trim();
  if (!address) return false;
  try {
    const res = await fetch("/api/geocode-point", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }) });
    if (!res.ok) return false;
    const cuerpo = (await res.json().catch(() => null)) as { aproximado?: boolean } | null;
    return cuerpo?.aproximado === true;
  } catch { return false; }
}

export const AVISO_DESTINO_SOLO_CIUDAD = {
  en: "The delivery address is only a city/county. Enter the full address (house number and street), or drop an exact pin on the map. Not saved.",
  es: "La dirección de entrega es solo ciudad/condado. Escriba la dirección completa (número y calle), o marque un pin exacto en el mapa. No se guardó.",
} as const;
