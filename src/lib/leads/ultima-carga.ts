/**
 * «Last updated» del Leads Pool (D-NEXT). Roberto, junta del 2026-12-08 [00:40:56]: «can you make a note here, maybe,
 * like last update and the date? because I don't know if you have stuff from the 30th». La fecha es la de la última
 * carga que trajo leads: el mayor `last_seen_at` (cada import lo pone a los que trae) o, si falta, `imported_at`.
 */
export function ultimaCarga(leads: readonly { last_seen_at?: string | null; imported_at?: string | null }[]): string | null {
  let max: string | null = null;
  for (const l of leads) {
    const f = l.last_seen_at ?? l.imported_at ?? null;
    if (f && (max === null || new Date(f).getTime() > new Date(max).getTime())) max = f;
  }
  return max;
}

/** «Dec 1, 2026, 8:48 AM» / «1 dic 2026, 8:48 a. m.» en la hora local. */
export function textoDeUltimaCarga(iso: string | null, lang: "en" | "es"): string {
  if (!iso) return lang === "es" ? "sin cargas" : "no imports yet";
  return new Date(iso).toLocaleString(lang === "es" ? "es-MX" : "en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}
