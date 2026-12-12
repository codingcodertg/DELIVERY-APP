/**
 * ¿Quién marcó «Recogido» / «Entregado»? (D-NEXT, 2026-12-12: el negocio va a pagar un bono a los choferes según lo
 * usen). Si la etapa actual de una orden es `picked_up` o `delivered` y la marcó alguien que NO es el chofer asignado,
 * la etapa se pinta en ROJO donde se vea, con «Marcado por <nombre>, no por el chofer».
 *
 * DE DÓNDE SALE QUIÉN. No hay columna nueva: `order_events` ya guarda cada cambio de etapa con `created_by`, y la
 * política «order_events insert self» (migración 100) obliga a que `created_by = auth.uid()`: nadie puede firmar por otro.
 * `setStage` escribe el evento con `kind` = la etapa nueva (o un nombre propio: «received», «Dejar en tienda»…).
 *
 * TRES ESTADOS, nunca dos: «chofer», «otro» y «desconocido». Rojo SOLO con «otro»: el evento existe, tiene autor, el
 * chofer asignado se reconoce en la lista de usuarios, y no son la misma persona. Todo lo demás —sin evento cargado,
 * evento sin autor, chofer que no es usuario, una etapa a la que se llegó por otro camino (Recibido, relevo…)— es
 * «desconocido» y se pinta como siempre.
 *
 * QUÉ EVENTO. El PRIMERO de la racha actual de esa etapa, no el último: «Agregar material» deja una nota con `kind` =
 * la etapa en curso (data-provider, `agregarMaterial`) y no es quien la marcó. Una racha empieza cuando aparece un
 * evento de etapa distinto del anterior (deshacer a «Listo» y volver a recoger abre una racha nueva).
 *
 * Puro: sin base, sin React.
 */
import { STAGES } from "./constants";

export const ETAPAS_CON_MARCA = ["picked_up", "delivered"] as const;
export type EtapaConMarca = (typeof ETAPAS_CON_MARCA)[number];

/** Las claves de etapa: un evento con una de estas como `kind` es un cambio de etapa (o una nota en ella). */
const CLAVES_DE_ETAPA: ReadonlySet<string> = new Set(STAGES.map((s) => s.key));

export interface EventoDeMarca {
  id?: string;
  delivery_id: string;
  kind: string;
  created_by: string | null;
  created_at: string;
}

export interface PersonaDeMarca { id: string; full_name: string }

export type EstadoDeMarca = "chofer" | "otro" | "desconocido";

export interface MarcaDeEtapa {
  estado: EstadoDeMarca;
  etapa: EtapaConMarca;
  /** Quién la marcó (id y nombre), si se sabe. */
  porId: string | null;
  porNombre: string | null;
  at: string | null;
}

export const COLOR_MARCADO_POR_OTRO = "#dc2626";

export const normNombre = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** El id del chofer asignado (`assigned_driver` es su nombre). `null` si no hay o si dos usuarios se llaman igual. */
export function idDelChofer(nombre: string | null | undefined, personas: readonly PersonaDeMarca[]): string | null {
  const n = normNombre(nombre);
  if (!n) return null;
  const ids = personas.filter((p) => normNombre(p.full_name) === n).map((p) => p.id);
  return ids.length === 1 ? ids[0] : null;
}

const ms = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? t : NaN; };

/** Los eventos agrupados por orden, de más viejo a más nuevo (sin repetir ids). */
export function eventosPorOrden(eventos: readonly EventoDeMarca[]): Map<string, EventoDeMarca[]> {
  const vistos = new Set<string>();
  const out = new Map<string, EventoDeMarca[]>();
  for (const e of eventos) {
    if (e.id) { if (vistos.has(e.id)) continue; vistos.add(e.id); }
    const l = out.get(e.delivery_id);
    if (l) l.push(e); else out.set(e.delivery_id, [e]);
  }
  for (const l of out.values()) l.sort((a, b) => ms(a.created_at) - ms(b.created_at));
  return out;
}

/**
 * El evento que abrió CADA racha de etapa (uno por cambio de etapa real), de más viejo a más nuevo.
 *  - Un evento con el mismo `kind` que la racha en curso (la nota de «Agregar material», un repetido) no abre racha:
 *    cuenta el PRIMERO tras entrar en la etapa, de quien sea.
 *  - REAPROPIARSE (revisión de seguridad, 2026-12-12): X por A → K por B → X por B, con A ≠ B, se lee como X por A.
 *    Un evento falso de otra etapa seguido de volver a marcar X no le quita la marca a quien la puso primero. Es
 *    conservador: si la oficina marca Recogido por error y el chofer lo deshace y vuelve a recoger, sigue en rojo.
 *    (Desde la 398 la base ni siquiera acepta un evento de etapa que no sea la etapa real de la orden.)
 */
export function iniciosDeRachas(eventosDeLaOrden: readonly EventoDeMarca[]): EventoDeMarca[] {
  const out: EventoDeMarca[] = [];
  for (const e of eventosDeLaOrden) {
    if (!CLAVES_DE_ETAPA.has(e.kind)) continue;
    if (out.length && out[out.length - 1].kind === e.kind) continue;
    const n = out.length;
    if (n >= 2 && out[n - 2].kind === e.kind && out[n - 1].created_by != null && out[n - 1].created_by === e.created_by
        && out[n - 2].created_by !== e.created_by) {
      out.pop();          // el falso K: fuera, y la racha X de A sigue
      continue;
    }
    out.push(e);
  }
  return out;
}

/** El evento que abrió la racha actual de etapas (`null` si no hay ningún evento de etapa). */
export function inicioDeLaRacha(eventosDeLaOrden: readonly EventoDeMarca[]): EventoDeMarca | null {
  const r = iniciosDeRachas(eventosDeLaOrden);
  return r[r.length - 1] ?? null;
}

/**
 * Quién marcó la etapa actual de UNA orden. `null` si la orden no está en Recogido/Entregado (no hay nada que juzgar).
 * `eventosDeLaOrden` ya ordenados de más viejo a más nuevo (`eventosPorOrden`).
 */
export function marcaDeLaEtapa(
  d: { stage: string; assigned_driver: string | null },
  eventosDeLaOrden: readonly EventoDeMarca[] | undefined,
  personas: readonly PersonaDeMarca[],
): MarcaDeEtapa | null {
  if (!(ETAPAS_CON_MARCA as readonly string[]).includes(d.stage)) return null;
  const etapa = d.stage as EtapaConMarca;
  const desconocido: MarcaDeEtapa = { estado: "desconocido", etapa, porId: null, porNombre: null, at: null };
  const inicio = inicioDeLaRacha(eventosDeLaOrden ?? []);
  // La racha que se ve no es la de la etapa actual: se llegó por otro camino, o no están todos los eventos.
  if (!inicio || inicio.kind !== etapa) return desconocido;
  const porId = inicio.created_by;
  const porNombre = porId ? personas.find((p) => p.id === porId)?.full_name ?? null : null;
  const con = { ...desconocido, porId, porNombre, at: inicio.created_at };
  const chofer = idDelChofer(d.assigned_driver, personas);
  if (!porId || !chofer) return con;
  return { ...con, estado: porId === chofer ? "chofer" : "otro" };
}

/** El aviso de la etapa marcada por otra persona. */
export function textoMarcadoPor(m: Pick<MarcaDeEtapa, "porNombre">, lang: "en" | "es"): string {
  const quien = m.porNombre?.trim() || (lang === "es" ? "otra persona" : "someone else");
  return lang === "es" ? `Marcado por ${quien}, no por el chofer` : `Marked by ${quien}, not by the driver`;
}
