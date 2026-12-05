import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { errorAlCliente } from "@/lib/api-error";
import { todasLasFilas } from "@/lib/puntualidad";
import { palletsDeLaOrden } from "@/lib/pallets";
import { veElEquipo, type EventoDeAlmacen, type OrdenDeAlmacen } from "@/lib/kpi-metas";

// ============================================================
// Metas personales, parte de ALMACÉN: GET ?from=YYYY-MM-DD (rama kpi-metas).
// Devuelve los eventos `ready` / `fulfilling` / `picked_up` y, de esas órdenes, `approved_at` y pallets. El cálculo
// es de `lib/kpi-metas.ts` (`seriesDeAlmacen`).
//
// SOLO LEE, con la SESIÓN de quien pide (su RLS manda). Quien no es de gerencia (`veElEquipo`) recibe SOLO sus propios
// `ready` y `fulfilling` (`created_by = él`), y la recogida de esas órdenes: nunca las cifras de otra persona.
// ============================================================

export const runtime = "nodejs";
export const maxDuration = 60;

const TROZO = 150;
const trozos = <T,>(xs: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
/** Tope del rango: 13 semanas + margen. */
const DIAS_MAX = 100;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const { supabase, user } = auth;
  const desde = new URL(req.url).searchParams.get("from") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || (Date.now() - Date.parse(desde + "T00:00:00Z")) / 86_400_000 > DIAS_MAX) {
    return NextResponse.json({ error: `from (YYYY-MM-DD) within the last ${DIAS_MAX} days is required.` }, { status: 400 });
  }
  const { data: yo, error: e0 } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (e0) return NextResponse.json({ error: "Could not check your access." }, { status: 503 });
  if (!yo) return NextResponse.json({ error: "Profile not found." }, { status: 403 });
  const equipo = veElEquipo(String(yo.role ?? ""));
  const inicio = new Date(Date.parse(desde + "T00:00:00Z") - 86_400_000).toISOString();

  const propios = await todasLasFilas<EventoDeAlmacen>((a, b) => {
    let q = supabase.from("order_events").select("delivery_id, kind, created_by, created_at").in("kind", ["ready", "fulfilling"]).gte("created_at", inicio);
    if (!equipo) q = q.eq("created_by", user.id);
    return q.order("created_at").range(a, b);
  });
  if (propios.error) return errorAlCliente("kpi-metas", { message: propios.error }, 500, "Could not read the order history.");
  const ids = [...new Set(propios.filas.map((e) => e.delivery_id))];

  const recogidas: EventoDeAlmacen[] = [];
  const ordenes: OrdenDeAlmacen[] = [];
  for (const t of trozos(ids, TROZO)) {
    const [r, o] = await Promise.all([
      supabase.from("order_events").select("delivery_id, kind, created_by, created_at").eq("kind", "picked_up").in("delivery_id", t),
      supabase.from("deliveries").select("id, approved_at, created_at, actual_pallets, est_pallets, is_training").in("id", t),
    ]);
    if (r.error) return errorAlCliente("kpi-metas", r.error, 500, "Could not read the order history.");
    if (o.error) return errorAlCliente("kpi-metas", o.error, 500, "Could not read the deliveries.");
    // Solo la hora de la recogida: quién la hizo no le hace falta a nadie aquí.
    recogidas.push(...((r.data ?? []) as EventoDeAlmacen[]).map((e) => ({ ...e, created_by: null })));
    for (const d of (o.data ?? []) as { id: string; approved_at: string | null; created_at: string | null; actual_pallets: number | null; est_pallets: number | null; is_training?: boolean | null }[]) {
      if (!d.is_training) ordenes.push({ id: d.id, approved_at: d.approved_at, created_at: d.created_at, pallets: palletsDeLaOrden(d) });
    }
  }
  const validas = new Set(ordenes.map((o) => o.id));
  return NextResponse.json({ ok: true, equipo, cortado: propios.cortado, eventos: [...propios.filas, ...recogidas].filter((e) => validas.has(e.delivery_id)), ordenes });
}
