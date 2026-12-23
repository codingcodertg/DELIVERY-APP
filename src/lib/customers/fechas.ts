import { diaEnBrownsville, paredDeInstante } from "@/lib/recruiting/hora-de-brownsville";

/** El día («AAAA-MM-DD») en Texas de un instante; una fecha sin hora, tal cual. "" si no hay o no es una fecha. */
export function diaDe(iso: string | null | undefined): string {
  const s = iso ?? "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return !s || Number.isNaN(Date.parse(s)) ? "" : diaEnBrownsville(s);
}

/** «MM/DD/AAAA HH:MM» de un instante, en la hora de Texas. */
export function momentoDe(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(paredDeInstante(iso));
  return m ? `${m[2]}/${m[3]}/${m[1]} ${m[4]}` : iso;
}
