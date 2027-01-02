import type { Delivery, NoteRole } from "./types";

/** Para quién es una nota por rol: su nombre, su emoji y sus colores. */
export const NOTE_ROLE_META: Record<NoteRole, { en: string; es: string; emoji: string; bg: string; fg: string }> = {
  everyone:  { en: "Everyone",  es: "Todos",     emoji: "🗣", bg: "#eef1f5", fg: "#3a4a5a" },
  sales:     { en: "Sales",     es: "Ventas",    emoji: "💼", bg: "#e8f0fe", fg: "#1a56c4" },
  warehouse: { en: "Warehouse", es: "Almacén",   emoji: "📦", bg: "#fff3e0", fg: "#b26a00" },
  logistics: { en: "Logistics", es: "Logística", emoji: "🧭", bg: "#e7f6ec", fg: "#1a7f37" },
  driver:    { en: "Driver",    es: "Chofer",    emoji: "🚚", bg: "#f0e9fb", fg: "#6b3fb5" },
};

/**
 * Las notas de una orden que escribió una PERSONA, para el icono de nota del Gestor de rutas (D-NEXT).
 *
 * Son las notas por rol (`role_notes`) y las líneas de `delivery_notes` que no puso la app. Partir una orden y pasarla a
 * relevo apuntan solas una línea («Split of #…», «Relay transfer Tr-…»): con ellas el icono saldría en todos los relevos y
 * dejaría de decir nada. El motivo de una devolución sí cuenta: lo escribió alguien.
 */
const LINEA_DE_LA_APP = [
  /^Relay transfer \S+: .+\.$/,
  /^Split of #\S+ at planning: [\d.]+ of [\d.]+ pallets\.$/,
  /^Split of #\S+ — [\d.]+ pallets left behind\.$/,
  /^División de #\S+ — quedaron [\d.]+ pallets\.$/,
];

export function notasDeLaOrden(d: Pick<Delivery, "delivery_notes" | "role_notes">, es: boolean): string[] {
  const sueltas = (d.delivery_notes ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !LINEA_DE_LA_APP.some((r) => r.test(l)));
  const porRol = (Array.isArray(d.role_notes) ? d.role_notes : []).filter((n) => n?.text?.trim()).map((n) => {
    const meta = NOTE_ROLE_META[n.role as NoteRole] ?? NOTE_ROLE_META.everyone;
    return `${es ? meta.es : meta.en}: ${n.text.trim()}${n.by_name ? ` (${n.by_name})` : ""}`;
  });
  return [...(sueltas.length ? [sueltas.join("\n")] : []), ...porRol];
}
