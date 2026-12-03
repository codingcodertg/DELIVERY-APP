import { pointInPolygon } from "@/lib/geo";
import { ANILLOS_LOCAL, ANILLOS_REGIONAL } from "@/lib/zonas-de-entrega-datos";

// ============================================================
// Las tres zonas de la tarifa de entrega. v2 (junta 2026-12-02 con Roberto): **Local** = 5 mi alrededor de cada tienda +
// bloques rectos a lo largo de la autopista entre tiendas (I-2/US-83, I-69C); v3: ver trazo.json (línea negra = local, roja = regional); antes:
// círculos. **Regional** (dentro de la línea roja de Roberto, fuera de lo local) y **Outbound** (todo lo demás). Sustituye al
// polígono único de `delivery-zone.ts` para la tarifa. Los anillos se generan con scripts/zonas-de-entrega/generar.mjs desde trazo.json.
// Ejemplo del porqué: Hargill quedaba como local; queda fuera de la línea roja → outbound.
// ============================================================

export type Zona = "local" | "regional" | "outbound";

const comoLatLng = (a: [number, number][]) => a.map(([lat, lng]) => ({ lat, lng }));
/** Lo local en piezas (Valle alto + Brownsville no se tocan). */
export const LOCAL_LATLNG = ANILLOS_LOCAL.map(comoLatLng);
/** Regional en piezas: la línea roja recortada por el río (v4) puede dejar más de una. */
export const REGIONAL_LATLNG = ANILLOS_REGIONAL.map(comoLatLng);

/** La zona del punto, o `null` si no se puede decidir (sin coordenadas o pin en 0,0). */
export function zonaDelPunto(lat: number | null | undefined, lng: number | null | undefined): Zona | null {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  if (LOCAL_LATLNG.some((pieza) => pointInPolygon(lat, lng, pieza))) return "local";
  if (REGIONAL_LATLNG.some((pieza) => pointInPolygon(lat, lng, pieza))) return "regional";
  return "outbound";
}

/**
 * Centro aproximado de los pueblos del Valle, para decidir la zona de una orden SIN pin por la ciudad de su dirección.
 * La zona sale del mismo polígono que con pin; una ciudad que no está aquí cae en outbound (pide aprobación del gerente,
 * como antes «no local»).
 */
export const CENTRO_DE_CIUDAD: Record<string, [number, number]> = {
  "mcallen": [26.2034, -98.23], "edinburg": [26.3017, -98.1633], "mission": [26.2159, -98.3253], "palmhurst": [26.2559, -98.3183],
  "alton": [26.2873, -98.3086], "palmview": [26.2334, -98.3709], "pharr": [26.1948, -98.1836], "san juan": [26.1892, -98.1553],
  "alamo": [26.1834, -98.1231], "donna": [26.1703, -98.0519], "weslaco": [26.1595, -97.9908], "mercedes": [26.1498, -97.9136],
  "la feria": [26.1592, -97.8239], "harlingen": [26.1906, -97.6961], "san benito": [26.1326, -97.6311], "rio hondo": [26.2357, -97.582],
  "rancho viejo": [26.0393, -97.5561], "ranch viejo": [26.0393, -97.5561], "olmito": [26.0237, -97.534], "brownsville": [25.9017, -97.4975],
  "los fresnos": [26.0717, -97.4764], "laguna vista": [26.1009, -97.2903], "port isabel": [26.0734, -97.2086], "south padre": [26.1118, -97.1681],
  "south padre island": [26.1118, -97.1681], "hidalgo": [26.1003, -98.2631], "granjeno": [26.1384, -98.3017], "progreso": [26.0923, -97.957],
  "los indios": [26.0495, -97.7447], "penitas": [26.2306, -98.4442], "la joya": [26.247, -98.4814], "elsa": [26.2934, -97.9931],
  "edcouch": [26.2945, -97.9611], "la villa": [26.2987, -97.9247], "combes": [26.2454, -97.7203], "primera": [26.2259, -97.7531],
  "santa rosa": [26.2565, -97.8253], "sullivan city": [26.2773, -98.5636], "hargill": [26.4431, -98.0], "lyford": [26.4128, -97.7897],
  "raymondville": [26.4815, -97.7831], "sebastian": [26.3434, -97.7903], "rio grande city": [26.3798, -98.8203], "roma": [26.4053, -99.0159],
  "port mansfield": [26.5548, -97.4247], "arroyo city": [26.33, -97.44], "monte alto": [26.3731, -97.9672], "la blanca": [26.2876, -98.0353],
  "san carlos": [26.3006, -98.0725], "linn": [26.5631, -98.1189],
};

const clave = (c: string) => c.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

/** La zona por el nombre de la ciudad; `null` si no la conocemos. */
export function zonaDeCiudad(ciudad: string | null | undefined): Zona | null {
  const p = CENTRO_DE_CIUDAD[clave(ciudad || "")];
  return p ? zonaDelPunto(p[0], p[1]) : null;
}
