/**
 * Robert, junta del 2026-12-16: en el campo «Invoice #» la gente pone el número de la SALES ORDER («SO 164875», «SO478»,
 * «SO# 164854»). La factura de verdad es un número de 4 a 7 dígitos (hoy 10xxxx Edinburg, 14xxxx McAllen, 17xxxx Pharr,
 * 18xxxx Brownsville), a veces con «M-» (M-56733), y a veces varias juntas («147528, 147527», «100173 / 100206»,
 * «100602 Y 100607»). Medido en producción ese día.
 *
 * Un número de SO SIN prefijo no se distingue de una factura por su forma (las SO de Brownsville son 164xxx, dentro del
 * rango de las facturas), así que solo se reconoce cuando coincide con el «SO #» de la misma orden. La base repite la
 * regla del prefijo (423, `guard_factura_no_es_so`).
 *
 * Solo se mira cuando el valor CAMBIA: una orden vieja con «SO 164616» o «CANCELED» sigue editándose sin tocarlo.
 */
export type Bilingue = { en: string; es: string };

/** «SO 164875», «SO478», «SO# 1», «S.O. 12», «Sales Order 9»: lleva la marca de una orden de venta. */
const MARCA_DE_SO = /(^|[^a-z])(s\.?\s*o\.?\s*[#:-]?\s*\d|sales\s*order)/i;

/** Un número de factura: 4 a 7 dígitos, con «M-» o «INV»/«#» delante si acaso. */
const UNA = String.raw`(?:inv[.-]?\s*#?\s*|#\s*)?(?:m-?\s*)?\d{4,7}`;
/** Varias, separadas por coma, barra, guion, «y»/«&»/«+» o espacios. */
const FORMATO = new RegExp(String.raw`^${UNA}(?:\s*(?:[,/&+;-]+|\by\b|and)?\s*${UNA})*$`, "i");

const SOLO_DIGITOS = (s: string) => s.replace(/\D/g, "");

export const AVISO_ES_SO: Bilingue = {
  en: "That is a Sales Order number (SO), not an invoice. Type the invoice number (e.g. 171234) — the SO goes in the SO # field.",
  es: "Eso es un número de Sales Order (SO), no una factura. Escribe el número de factura (ej. 171234) — la SO va en el campo SO #.",
};

export const AVISO_FORMATO: Bilingue = {
  en: "Invoice # must be the invoice number: 4–7 digits (e.g. 171234 or M-56733); several separated by commas.",
  es: "Factura # debe ser el número de factura: 4 a 7 dígitos (ej. 171234 o M-56733); varias separadas por comas.",
};

/** ¿Parece una SO? Con marca «SO…», o el mismo número que el «SO #» de la orden. */
export function pareceSalesOrder(valor: string | null | undefined, soDeLaOrden?: string | null): boolean {
  const v = (valor ?? "").trim();
  if (!v) return false;
  if (MARCA_DE_SO.test(v)) return true;
  const so = SOLO_DIGITOS(soDeLaOrden ?? "");
  return so.length >= 3 && /^\s*#?\s*\d+\s*$/.test(v) && SOLO_DIGITOS(v) === so;
}

/** ¿Tiene la forma de una factura (o varias)? */
export const formatoDeFacturaValido = (valor: string | null | undefined): boolean => FORMATO.test((valor ?? "").trim());

/**
 * Lo que impide guardar este «Invoice #». `null` = se puede (también vacío: si falta lo dice la regla de obligatorios, y
 * también si no cambió respecto a lo que ya tenía la orden — `antes`).
 */
export function problemaDeNumeroDeFactura(
  valor: string | null | undefined,
  opts: { soDeLaOrden?: string | null; antes?: string | null } = {},
): Bilingue | null {
  const v = (valor ?? "").trim();
  if (!v) return null;
  if (opts.antes !== undefined && v === (opts.antes ?? "").trim()) return null;
  if (pareceSalesOrder(v, opts.soDeLaOrden)) return AVISO_ES_SO;
  if (!formatoDeFacturaValido(v)) return AVISO_FORMATO;
  return null;
}
