import type { Mensaje } from "./contrato";
import type { Registro } from "./registros";

/**
 * iFloor Chat · los mensajes que publica iFloor (migración 455): qué son y cómo se dicen. Pura, sin red.
 *
 * Un mensaje es de iFloor SOLO si su tipo es «bot» y no tiene autor: eso lo escribe la base y nadie más puede. `meta` y el
 * nombre no prueban nada, porque una persona manda los que quiera: en un mensaje suyo, `meta.bot` no se mira.
 */
export type ClaveDeAviso = "rechazada" | "anulada" | "no_salio";
export type ClaveDeResumen = "manana" | "cierre";
export type ClaveDeBot = ClaveDeAviso | ClaveDeResumen | "gente";
type Traduce = (en: string, es: string) => string;

export type AvisoDelBot = { aviso: ClaveDeAviso; n: number } | { aviso: ClaveDeResumen; cuentas: Record<string, number>; lunes: boolean }
  /** La tarjeta de un reporte de una orden (476): solo su id y su versión. Lo que dice se lee aparte, y solo quien es miembro. */
  | { aviso: "reporte"; reporte: string; v: number };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const esDelBot = (m: Pick<Mensaje, "tipo" | "autor_id">): boolean => m.tipo === "bot" && m.autor_id === null;

const CUENTAS: Record<ClaveDeResumen, readonly string[]> = {
  manana: ["hoy", "listas", "sin_preparar", "sin_chofer", "llegan", "atrasadas"],
  cierre: ["entregadas", "rechazadas", "cambiaron", "quedan", "siguiente", "siguiente_sin_preparar"],
};
const entero = (x: unknown): number | null => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : null);

/** Lo que dice, o null: no es de iFloor, o es de una versión que esta pantalla no conoce (entonces se pinta su texto). */
export function avisoDelBot(m: Pick<Mensaje, "tipo" | "autor_id" | "meta">): AvisoDelBot | null {
  if (!esDelBot(m)) return null;
  const b = (m.meta as { bot?: Record<string, unknown> } | null)?.bot;
  if (typeof b !== "object" || b === null) return null;
  if (b.aviso === "rechazada" || b.aviso === "anulada" || b.aviso === "no_salio") {
    const n = entero(b.n);
    return n ? { aviso: b.aviso, n } : null;
  }
  if (b.aviso === "reporte") return typeof b.reporte === "string" && UUID.test(b.reporte) ? { aviso: "reporte", reporte: b.reporte, v: entero(b.v) ?? 1 } : null;
  if (b.aviso !== "manana" && b.aviso !== "cierre") return null;
  const suyas = b.cuentas as Record<string, unknown> | undefined, cuentas: Record<string, number> = {};
  for (const k of CUENTAS[b.aviso]) { const n = entero(suyas?.[k]); if (n === null) return null; cuentas[k] = n; }
  return { aviso: b.aviso, cuentas, lunes: b.lunes === true };
}

/** La frase. Nunca lleva número de orden, cliente, tienda ni motivo: eso sale en la ficha, a quien puede verla. */
export function fraseDelBot(a: AvisoDelBot, t: Traduce): string {
  switch (a.aviso) {
    case "rechazada": return a.n === 1 ? t("The customer refused a delivery", "El cliente rechazó una entrega") : t(`Customers refused ${a.n} deliveries`, `Los clientes rechazaron ${a.n} entregas`);
    case "anulada": return a.n === 1 ? t("An order was canceled", "Se anuló una orden") : t(`${a.n} orders were canceled`, `Se anularon ${a.n} órdenes`);
    case "no_salio": return a.n === 1 ? t("An order missed its day and was rescheduled", "Una orden no salió en su día y cambió de fecha")
      : t(`${a.n} orders missed their day and were rescheduled`, `${a.n} órdenes no salieron en su día y cambiaron de fecha`);
    case "reporte": return t("Order report", "Reporte de orden");
    case "manana": return t("Good morning. This is how the store starts today:", "Buenos días. Así empieza la tienda hoy:");
    case "cierre": return t("This is how the store closes today:", "Así cierra la tienda hoy:");
  }
}

/** Los renglones de un resumen, siempre los mismos y en el mismo orden. */
export function renglonesDelResumen(a: Extract<AvisoDelBot, { cuentas: unknown }>, t: Traduce): { clave: string; texto: string; n: number }[] {
  const dice: Record<string, string> = a.aviso === "manana" ? {
    hoy: t("Deliveries for today", "Entregas para hoy"), listas: t("Already ready", "Ya listas"), sin_preparar: t("Not prepared yet", "Sin preparar"),
    sin_chofer: t("Without a driver", "Sin chofer"), llegan: t("Coming from another store", "Llegan de otra tienda"), atrasadas: t("Late from the last 7 days", "Atrasadas de los últimos 7 días"),
  } : {
    entregadas: t("Delivered", "Entregadas"), rechazadas: t("Refused by the customer", "Rechazadas por el cliente"), cambiaron: t("Rescheduled", "Cambiaron de día"),
    quedan: t("Left from today", "Quedan de hoy"),
    siguiente: a.lunes ? t("For Monday", "Para el lunes") : t("For tomorrow", "Para mañana"),
    siguiente_sin_preparar: a.lunes ? t("For Monday, not prepared yet", "Del lunes, sin preparar") : t("For tomorrow, not prepared yet", "De mañana, sin preparar"),
  };
  return CUENTAS[a.aviso].map((clave) => ({ clave, texto: dice[clave], n: a.cuentas[clave] }));
}

/** Bajo las fichas: las que no caben por el tope de cinco. */
export function masOrdenes(a: AvisoDelBot | null, registros: readonly Registro[], t: Traduce): string | null {
  const n = a && "n" in a ? a.n - registros.length : 0;
  return n > 0 ? (n === 1 ? t("and 1 more order", "y 1 orden más") : t(`and ${n} more orders`, `y ${n} órdenes más`)) : null;
}
