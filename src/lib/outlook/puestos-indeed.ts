/**
 * Los puestos de Reclutamiento a los que se puede asignar un candidato que llega por la extensión de Indeed, y con qué
 * conjunto de preguntas va cada uno. SOLO SERVIDOR (lee con la llave de servicio).
 *
 * En RTG Hub el «puesto» de un candidato es `recruiting.candidates.role` (la tabla `jobs` está vacía): con ese texto
 * la entrevista elige el conjunto de preguntas (`conjuntoDeEntrevista`: conjunto cuyo `role` es ese, o el que tiene
 * preguntas con ese rol). Si el rol es el título de Indeed tal cual («Inventory and Warehouse Coordinator»), no
 * coincide con nada y la ficha cae al conjunto predeterminado: preguntas equivocadas. Por eso la extensión manda el
 * puesto elegido de esta lista.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface PuestoIndeed {
  /** El texto que va a `candidates.role`. */
  puesto: string;
  /** Conjunto de preguntas que tendrá la entrevista, o null (predeterminado). */
  conjunto: string | null;
}

type Conjunto = { id: string; name: string; role: string | null };
type Pregunta = { role: string; set_id: string | null; active: boolean };

/**
 * Lista de puestos: los de Ajustes (`settings.roles`) y los puestos de los conjuntos de preguntas. Un conjunto cuyo
 * puesto no está en Ajustes pero que ya tiene preguntas con un puesto de Ajustes (p. ej. el conjunto «Sales» con
 * preguntas «Sales Representative») no se repite. PURA.
 */
export function puestosDisponibles(roles: string[], conjuntos: Conjunto[], preguntas: Pregunta[]): PuestoIndeed[] {
  const out = new Map<string, PuestoIndeed>();
  const conjuntoDe = (rol: string): Conjunto | null =>
    conjuntos.find((s) => s.role === rol) ??
    conjuntos.find((s) => preguntas.some((q) => q.active && q.role === rol && q.set_id === s.id)) ??
    null;
  for (const r of roles.map((x) => x.trim()).filter(Boolean)) out.set(r, { puesto: r, conjunto: conjuntoDe(r)?.name ?? null });
  for (const s of conjuntos) {
    if (!s.role || out.has(s.role)) continue;
    const yaCubierto = [...out.values()].some((p) => p.conjunto === s.name);
    if (!yaCubierto) out.set(s.role, { puesto: s.role, conjunto: s.name });
  }
  return [...out.values()].sort((a, b) => a.puesto.localeCompare(b.puesto));
}

export async function leePuestos(db: SupabaseClient): Promise<PuestoIndeed[]> {
  const rec = db.schema("recruiting");
  const [aj, cj, pr] = await Promise.all([
    rec.from("settings").select("roles").eq("id", 1).maybeSingle(),
    rec.from("question_sets").select("id, name, role"),
    rec.from("questions").select("role, set_id, active").eq("active", true),
  ]);
  if (aj.error || cj.error || pr.error) throw new Error(`No se pudieron leer los puestos: ${(aj.error ?? cj.error ?? pr.error)?.message}`);
  const roles = ((aj.data as { roles: string[] | null } | null)?.roles ?? []) as string[];
  return puestosDisponibles(roles, (cj.data ?? []) as Conjunto[], (pr.data ?? []) as Pregunta[]);
}

/** El puesto que siempre usan: va cuando el título de Indeed no dice nada reconocible (o no llega). */
export const PUESTO_POR_DEFECTO = "Warehouse Associate";

const REGLAS: Array<{ puesto: string; patron: RegExp }> = [
  { puesto: "Accounting Associate", patron: /\b(account(ing|ant)?|bookkeep\w*|payroll|billing|accounts? (payable|receivable)|finance|financial|contab\w*)\b/i },
  { puesto: "Sales Representative", patron: /\b(sales?|seller|selling|account executive|business development|ventas?|vendedor\w*|retail associate)\b/i },
  { puesto: "Warehouse Associate", patron: /\b(warehouse|inventory|stock\w*|coordinator|driver|deliver\w*|forklift|picker|packer|loader|material handler|logistic\w*|shipping|receiving|almac\w*|chofer|bodega)\b/i },
];

/**
 * Regla del dueño: título de Indeed → puesto de RTG Hub. Contabilidad → «Accounting Associate», ventas → «Sales
 * Representative», almacén/inventario/coordinador/chofer → «Warehouse Associate»; sin título o sin nada reconocible →
 * «Warehouse Associate». Si el título ya es un puesto de la lista, se queda. Devuelve null solo si el puesto resultante
 * no está en `puestos` (Ajustes cambió). PURA.
 */
export function puestoParaTitulo(titulo: string | null | undefined, puestos: string[]): string | null {
  const t = (titulo ?? "").trim();
  const exacto = puestos.find((p) => p.toLowerCase() === t.toLowerCase());
  if (t && exacto) return exacto;
  const puesto = REGLAS.find((r) => r.patron.test(t))?.puesto ?? PUESTO_POR_DEFECTO;
  return puestos.includes(puesto) ? puesto : null;
}
