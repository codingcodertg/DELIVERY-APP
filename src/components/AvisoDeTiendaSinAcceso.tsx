"use client";

import { avisoTiendaFueraDeAlcance, tiendaFueraDeAlcance } from "@/lib/tienda-fuera-de-alcance";
import type { Profile } from "@/lib/types";

/** Debajo de «Store (Sold From)» de una orden nueva: la tienda elegida no está entre las que ve quien captura. */
export function AvisoDeTiendaSinAcceso({ yo, orden, t }: {
  yo: Profile; orden: { store?: string | null; pickup_name?: string | null; delivery_name?: string | null }; t: (en: string, es: string) => string;
}) {
  const tienda = tiendaFueraDeAlcance(yo, orden);
  if (!tienda) return null;
  const m = avisoTiendaFueraDeAlcance(tienda);
  return <div role="alert" data-tienda-sin-acceso className="hint" style={{ color: "var(--red)", fontWeight: 600, margin: "6px 0 10px" }}>⚠ {t(m.en, m.es)}</div>;
}
