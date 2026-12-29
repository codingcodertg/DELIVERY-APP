import { elegirTienda } from "@/lib/timetracker/tienda-y-puesto";
import { estaDadoDeBaja } from "@/lib/baja";

// ============================================================
// A quién le llegan los avisos de puntualidad del Time Tracker (el dueño, 2026-12-28): «ahorita nos caen notificaciones a
// mí y a Robert de los que están tarde […] que eso se nos quite y que le caigan a los store manager de cada tienda».
//
// Parte pura: la usan el cron del fichaje (quién recibe) y el Notification Center del admin (a quién le toca cada tienda).
//
// Gerente de una tienda es:
//  · en el hub, rol `manager` con esa tienda en `profiles.store` (o entre sus `visible_stores`), la misma regla que ya usan el
//    resumen de merma y Operaciones de Almacén; o
//  · en Time Tracker, nivel `manager` con esa tienda en su ficha (o entre las extra, 089). Sin tienda, de ninguna (D-237).
// Nunca un admin, ni alguien de baja, ni la propia persona que llega tarde.
// ============================================================

/** Los avisos de puntualidad: llegó tarde, no volvió a su hora, no marcó salida al acabar. Los demás siguen como estaban. */
export const AVISOS_DE_PUNTUALIDAD = ["mgr_late", "mgr_away_overdue", "mgr_forgot_clockout"] as const;
export type AvisoDePuntualidad = (typeof AVISOS_DE_PUNTUALIDAD)[number];

export interface PersonaDelFichaje {
  id: string;
  /** Nivel de Time Tracker (`clockin.profiles.role`): owner, manager o employee. */
  nivel: string | null;
  /** La tienda de su ficha de Time Tracker (id de `job_sites`) y las extra. */
  storeId: string | null;
  extraStoreIds: readonly string[] | null;
  /** Lo del hub (`public.profiles`). */
  rolDelHub: string | null;
  tiendaDelHub: string | null;
  tiendasVisibles: readonly string[] | null;
  leftAt: string | null;
}

export type SinDestinatario = "sin_tienda" | "sin_gerente" | "es_el_gerente";
export type DestinoDePuntualidad =
  | { tienda: string; gerentes: string[]; motivo: null }
  | { tienda: string | null; gerentes: []; motivo: SinDestinatario };

/** «RDZ Pharr» y «Pharr» son la misma; «RDZ Mission» es «Palmhurst (Mission)», como en `tiendaDeRH`. Vacío: ninguna. */
export function claveDeTienda(nombre: string | null | undefined): string {
  const t = (nombre ?? "").trim().toLowerCase().replace(/^rdz\s+/, "");
  return /mission|palmhurst/.test(t) ? "mission" : t;
}

/** Las tiendas de las que esta persona es gerente (claves). Vacío: no es gerente de ninguna. */
export function tiendasQueLleva(p: PersonaDelFichaje, sitios: ReadonlyMap<string, string>, hoy?: string): Set<string> {
  const claves = new Set<string>();
  if (p.nivel === "owner" || p.rolDelHub === "admin" || estaDadoDeBaja(p.leftAt, hoy)) return claves;
  if (p.rolDelHub === "manager") for (const s of [p.tiendaDelHub, ...(p.tiendasVisibles ?? [])]) claves.add(claveDeTienda(s));
  if (p.nivel === "manager" && p.storeId) for (const id of [p.storeId, ...(p.extraStoreIds ?? [])]) claves.add(claveDeTienda(sitios.get(id)));
  claves.delete("");
  return claves;
}

/** La tienda de una persona: la de su ficha de Time Tracker y, sin ella, la del hub (`elegirTienda`, D-493). */
export const tiendaDe = (p: PersonaDelFichaje, sitios: ReadonlyMap<string, string>): string | null =>
  elegirTienda(p.storeId ? sitios.get(p.storeId) : null, p.tiendaDelHub);

/** Quién recibe el aviso de puntualidad de esta persona, o por qué nadie. `personas` son solo las activas en Time Tracker. */
export function gerentesDelQueLlegaTarde(empleadoId: string, personas: readonly PersonaDelFichaje[], sitios: ReadonlyMap<string, string>, hoy?: string): DestinoDePuntualidad {
  const el = personas.find((p) => p.id === empleadoId);
  const tienda = el ? tiendaDe(el, sitios) : null;
  const clave = claveDeTienda(tienda);
  if (!tienda || !clave) return { tienda: null, gerentes: [], motivo: "sin_tienda" };
  const todos = personas.filter((p) => tiendasQueLleva(p, sitios, hoy).has(clave)).map((p) => p.id);
  const gerentes = todos.filter((id) => id !== empleadoId);
  if (gerentes.length) return { tienda, gerentes, motivo: null };
  return { tienda, gerentes: [], motivo: todos.length ? "es_el_gerente" : "sin_gerente" };
}

export interface CoberturaDeTardanzas {
  tiendas: { tienda: string; gerentes: string[] }[];
  sinDestinatario: { nombre: string; tienda: string | null; motivo: SinDestinatario }[];
}

/** Lo que ve el admin: el gerente de cada tienda, y de la gente con turno, quién no tiene a nadie que reciba su aviso. */
export function coberturaDeTardanzas(args: {
  personas: readonly (PersonaDelFichaje & { nombre: string })[];
  sitios: ReadonlyMap<string, string>;
  conTurno: ReadonlySet<string>;
  hoy?: string;
}): CoberturaDeTardanzas {
  const { personas, sitios, conTurno, hoy } = args;
  const tiendas = [...sitios.values()].sort((a, b) => a.localeCompare(b)).map((tienda) => ({
    tienda, gerentes: personas.filter((p) => tiendasQueLleva(p, sitios, hoy).has(claveDeTienda(tienda))).map((p) => p.nombre),
  }));
  const sinDestinatario = personas.filter((p) => conTurno.has(p.id)).flatMap((p) => {
    const d = gerentesDelQueLlegaTarde(p.id, personas, sitios, hoy);
    return d.motivo ? [{ nombre: p.nombre, tienda: d.tienda, motivo: d.motivo }] : [];
  });
  return { tiendas, sinDestinatario };
}
