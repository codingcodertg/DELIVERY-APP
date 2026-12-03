import type { Settings } from "@/lib/types";
import { millasImposibles } from "@/lib/distancia-plausible";
import { todayISO } from "@/lib/utils";
import { ciudadDeEntrega } from "@/lib/ciudad-de-entrega";
import { zonaDelPunto, zonaDeCiudad, type Zona } from "@/lib/zonas-de-entrega";

// ============================================================
// Delivery fee = zona × tramo de millas × precio (lista / descuento). Tabla «DEL FEE.xlsx» del dueño (2026-11-30),
// tres zonas sacadas de su boceto (`zonas-de-entrega.ts`). Todo redondea al múltiplo de $5 más cercano.
//
//                 LOCAL                 REGIONAL              OUTBOUND
//   1–10 mi       100      / 80         140+0.8mi / −20       400+mi    / igual
//   11–50 mi      105+0.8mi / −20       140+0.8mi / −20       400+mi    / igual
//   50+ mi        300+0.8mi / 105+mi    350+0.8mi / 140+mi    500+0.8mi / 400+mi   ← PENDIENTE de confirmar (dueño, 2026-12-03)
//
// Respuestas del dueño (2026-12-03): mi = millas de IDA desde la tienda de origen (route_miles, como ya se medía);
// el precio con descuento solo cuando el vendedor marca «Discounted delivery fee» en la orden (deliveries.fee_discounted);
// outbound «400 + mi» (a $1/mi, sin 0.8) es a propósito. La fila 50+ se implementa tal cual, pendiente de confirmar.
//
// Outbound pide aprobación del gerente (lo que antes era «no local»). Regional no.
// ============================================================

/** Cities inside the LOCAL delivery zone (the red outline on the RGV map). */
export const LOCAL_CITIES_DEFAULT = [
  "La Joya", "Alton", "Edinburg", "Elsa", "Palmview",
  "Mission", "McAllen", "Pharr", "San Juan", "Alamo", "Donna",
  "Weslaco", "Mercedes", "La Feria", "Harlingen", "San Benito",
  "Rio Hondo", "Ranch Viejo", "Brownsville", "Port Isabel", "South Padre",
  // Los pueblos de la frontera (D-690): «haz ese boundary en la mera frontera». Solo valen como
  // defecto: si Ajustes ya tiene su propia lista, manda la de Ajustes.
  "Hidalgo", "Granjeno", "Progreso", "Los Indios",
  // Peñitas también está en el río y es un vértice del polígono (D-690); sin pin, «Penitas» salía NO LOCAL (D-920).
  "Peñitas",
];

export function localCities(s?: Partial<Settings> | null): string[] {
  const c = s?.local_cities;
  return c && c.length ? c : LOCAL_CITIES_DEFAULT;
}

/** Sin mayúsculas ni acentos: «Peñitas», «Penitas» y «PENITAS» son la misma ciudad (D-920). */
const claveDeCiudad = (c: string) => c.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

/** True when `city` is one of the configured local-zone cities (case- and accent-insensitive). */
export function isLocalCity(city: string, s?: Partial<Settings> | null): boolean {
  const needle = claveDeCiudad(city || "");
  if (!needle) return false;
  return localCities(s).some((c) => claveDeCiudad(c) === needle);
}

/**
 * El escalón del redondeo, en dólares (D-283). El dueño: «round to the nearest 5». Antes eran
 * $10, y ese «$10» estaba escrito a mano en dos pantallas; ahora las dos lo leen de aquí.
 */
export const REDONDEO = 5;

/** Al múltiplo de `REDONDEO` más cercano. El .5 sube, como en Excel. */
export const redondear = (x: number) => Math.round(x / REDONDEO) * REDONDEO;

/**
 * El suelo de un tramo, aplicado DESPUÉS de redondear.
 *
 * Con un suelo múltiplo del escalón —105 y 5 lo son— los dos órdenes dan lo mismo, así que hoy da
 * igual. Se aplica después porque es el orden que sobrevive a que alguien ponga un suelo que no
 * sea múltiplo: redondear al final podría dejar el precio por debajo del mínimo.
 */
export const conSuelo = (redondeado: number, minimo: number | null) =>
  minimo == null ? redondeado : Math.max(minimo, redondeado);

// ---- La fórmula, como datos (D-244) -------------------------------------------------------
// Los umbrales y las cifras viven aquí una vez; el precio, el desglose y la tabla de Ajustes salen de lo mismo.

export type { Zona };
/** Por debajo de estas millas, el tramo corto: `miles < UMBRAL_CORTO` (la hoja dice «1-10 mi»; 0–10.99 cae aquí). */
export const UMBRAL_CORTO = 11;
/** Por encima de estas, el tramo largo: `miles > UMBRAL_LARGO` (50 exactas son del medio). */
export const UMBRAL_LARGO = 50;
/** El multiplicador de la hoja en los tramos «0.8 × mi». */
export const FACTOR_MILLA = 0.8;
/** Cuál de los dos precios se está calculando (D-303). */
export type Precio = "list" | "discount";
export type Banda = "corto" | "medio" | "largo";
/** Una celda de la hoja: `base + millas × factor`. factor 0 = precio plano. */
export type Celda = { base: number; factor: number };

const c = (base: number, factor: number): Celda => ({ base, factor });
/** La hoja «DEL FEE.xlsx», celda por celda. «(105 + 0.8 × mi) − 20» se escribe como base 85. */
export const TARIFA: Record<Zona, Record<Banda, Record<Precio, Celda>>> = {
  local: {
    corto: { list: c(100, 0), discount: c(80, 0) },
    medio: { list: c(105, FACTOR_MILLA), discount: c(85, FACTOR_MILLA) },
    largo: { list: c(300, FACTOR_MILLA), discount: c(105, 1) }, // 50+: pendiente de confirmar
  },
  regional: {
    corto: { list: c(140, FACTOR_MILLA), discount: c(120, FACTOR_MILLA) }, // (140 + 0.8 × mi) − 20
    medio: { list: c(140, FACTOR_MILLA), discount: c(120, FACTOR_MILLA) },
    largo: { list: c(350, FACTOR_MILLA), discount: c(140, 1) },
  },
  outbound: {
    corto: { list: c(400, 1), discount: c(400, 1) },
    medio: { list: c(400, 1), discount: c(400, 1) },
    largo: { list: c(500, FACTOR_MILLA), discount: c(400, 1) },
  },
};

export const ZONAS: Zona[] = ["local", "regional", "outbound"];
export type TramoId = `${Zona}-${Banda}`;

/** Un precio, con el camino que lo produjo. Los pasos son datos, no texto. */
export type PasoTarifa = {
  zona: Zona;
  tramo: TramoId;
  /** El rango en millas, con los comparadores del código: `< 11`, `11–50`, `> 50`. */
  desde: number | null;
  hasta: number | null;
  base: number;
  factor: number;
  /** `base + millas × factor`, antes de redondear. */
  bruto: number;
  /** Suelo del tramo: la hoja nueva no tiene ninguno (siempre null); se conserva el campo. */
  minimo: number | null;
  redondeo: number;
  redondeado: number;
  minimoAplicado: boolean;
  /** Recargo de mismo día, 0 si no aplica. */
  recargo: number;
  total: number;
};

export function bandaDe(miles: number): Banda {
  if (miles < UMBRAL_CORTO) return "corto";
  if (miles > UMBRAL_LARGO) return "largo";
  return "medio";
}

const RANGO: Record<Banda, [number | null, number | null]> = { corto: [null, UMBRAL_CORTO], medio: [UMBRAL_CORTO, UMBRAL_LARGO], largo: [UMBRAL_LARGO, null] };

/** `true`/`false` siguen valiendo (local / outbound) para quien llamaba con el booleano de antes. */
const comoZona = (z: Zona | boolean): Zona => (z === true ? "local" : z === false ? "outbound" : z);

/** El tramo que le toca a estas millas en esa zona, y su aritmética. De aquí sale la tarifa. */
export function pasoTarifa(miles: number, zona: Zona | boolean, recargo = 0, precio: Precio = "list"): PasoTarifa {
  const z = comoZona(zona);
  const banda = bandaDe(miles);
  const { base, factor } = TARIFA[z][banda][precio];
  const bruto = base + miles * factor;
  const redondeado = conSuelo(redondear(bruto), null);
  const [desde, hasta] = RANGO[banda];
  return { zona: z, tramo: `${z}-${banda}`, desde, hasta, base, factor, bruto, minimo: null, redondeo: REDONDEO, redondeado, minimoAplicado: false, recargo, total: redondeado + recargo };
}

export type FilaFormula = {
  tramo: TramoId;
  zona: Zona;
  desde: number | null;
  hasta: number | null;
  lista: { base: number; factor: number; minimo: number | null };
  descuento: { base: number; factor: number; minimo: number | null };
};

/** Las nueve celdas de la hoja (3 zonas × 3 tramos), evaluadas con `pasoTarifa`, no descritas. */
export function filasDeLaFormula(): FilaFormula[] {
  const muestras: number[] = [0, UMBRAL_CORTO, UMBRAL_LARGO + 1];
  return ZONAS.flatMap((zona) => muestras.map((mi) => {
    const l = pasoTarifa(mi, zona, 0, "list");
    const d = pasoTarifa(mi, zona, 0, "discount");
    return { tramo: l.tramo, zona, desde: l.desde, hasta: l.hasta,
      lista: { base: l.base, factor: l.factor, minimo: l.minimo }, descuento: { base: d.base, factor: d.factor, minimo: d.minimo } };
  }));
}

/** La tarifa de esas millas en esa zona, sin el recargo de mismo día. */
export function deliveryFee(miles: number, zona: Zona | boolean = "local", precio: Precio = "list"): number {
  return pasoTarifa(miles, zona, 0, precio).redondeado;
}

export type DeliveryZone = Zona | "unknown";

/** De dónde salió la zona (D-220). */
export type ZoneSource = "pin" | "city" | "none";

/** El nombre de la zona, en el idioma de quien mira. */
export function nombreDeZona(z: DeliveryZone, t: (en: string, es: string) => string): string {
  if (z === "local") return t("Local", "Local");
  if (z === "regional") return t("Regional", "Regional");
  if (z === "outbound") return t("Outbound", "Outbound");
  return t("Unknown", "Sin zona");
}

export interface FeeSuggestion {
  zone: DeliveryZone;
  city: string;
  list: number | null;
  discount: number | null;
  /** Solo OUTBOUND pide aprobación del gerente. */
  needsApproval: boolean;
  sameDay: boolean;
  sameDaySurcharge: number;
  zoneSource: ZoneSource;
  breakdown: FeeBreakdown | null;
}

/** El camino de los dos precios, con sus millas y su zona. */
export type FeeBreakdown = {
  miles: number;
  zona: Zona;
  /** `zona === "local"`, para quien leía el booleano. */
  local: boolean;
  list: PasoTarifa;
  discount: PasoTarifa;
};

/**
 * La zona sin pin, por la ciudad de la dirección: si Ajustes tiene su propia lista de ciudades locales y la ciudad está,
 * local; si no, el centro conocido de la ciudad contra los polígonos; ciudad desconocida → outbound (pide aprobación).
 */
export function zonaPorCiudad(city: string, s?: Partial<Settings> | null): Zona {
  if (s?.local_cities?.length && isLocalCity(city, s)) return "local";
  return zonaDeCiudad(city) ?? "outbound";
}

export function suggestDeliveryFee(
  d: {
    delivery_address?: string | null; route_miles?: number | null; delivery_date?: string | null;
    delivery_lat?: number | null; delivery_lng?: number | null;
  },
  s?: Partial<Settings> | null,
): FeeSuggestion {
  const hasAddr = !!(d.delivery_address || "").trim();
  const city = ciudadDeEntrega(d.delivery_address, localCities(s));
  const surcharge = Math.max(0, Number(s?.same_day_surcharge ?? 0));
  const sameDay = !!d.delivery_date && d.delivery_date === todayISO() && surcharge > 0;
  const add = sameDay ? surcharge : 0;
  if (!hasAddr) return { zone: "unknown", city: "", list: null, discount: null, needsApproval: false, sameDay, sameDaySurcharge: add, zoneSource: "none", breakdown: null };

  // La zona sale del PUNTO cuando lo hay (D-219); sin punto, de la ciudad.
  const porPunto = zonaDelPunto(d.delivery_lat, d.delivery_lng);
  const zona: Zona = porPunto ?? zonaPorCiudad(city, s);
  const miles = millasImposibles(d.route_miles) ? null : d.route_miles;
  const desglose: FeeBreakdown | null = miles != null
    ? { miles, zona, local: zona === "local", list: pasoTarifa(miles, zona, add, "list"), discount: pasoTarifa(miles, zona, add, "discount") }
    : null;
  return {
    zone: zona,
    zoneSource: porPunto != null ? "pin" : "city",
    city,
    list: desglose ? desglose.list.total : null,
    discount: desglose ? desglose.discount.total : null,
    needsApproval: zona === "outbound",
    sameDay,
    sameDaySurcharge: add,
    breakdown: desglose,
  };
}
