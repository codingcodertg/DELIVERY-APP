import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { BUSINESS_TZ } from "@/lib/utils";
import { fechaEnZona } from "@/lib/route-plan/llegadas";
import type { Profile } from "@/lib/types";
import { cargaDias, esErrorDeCarga } from "@/lib/reportes-choferes/carga";
import { filasDeEficiencia, leeHistorico } from "@/lib/reportes-choferes/eficiencia-servidor";

// ============================================================
// GET /api/driver-efficiency?date=YYYY-MM-DD — «Eficiencia del día» (KPIs de choferes): una fila por chofer.
//
// Hoy se calcula AL VUELO con el mismo motor que «Reportes de choferes» (`cargaDias` + `eficienciaDelDia`). Un día
// pasado sale del histórico (`driver_day_efficiency`, 413) si está; si no (sin la 413, o el cron aún no corrió), al vuelo.
// QUIÉN: admin y logística (las mismas que ven el tab KPIs de choferes).
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const { supabase, user } = auth;
  const { data: yo, error } = await supabase.from("profiles").select("role, store, permissions").eq("id", user.id).maybeSingle();
  if (error) return NextResponse.json({ error: "Could not check your access." }, { status: 503 });
  if (!yo || !["admin", "logistics"].includes(String((yo as { role?: string }).role))) {
    return NextResponse.json({ error: "Only admin or logistics can see driver efficiency." }, { status: 403 });
  }
  const hoy = fechaEnZona(new Date().toISOString(), BUSINESS_TZ);
  const fecha = new URL(req.url).searchParams.get("date") ?? hoy;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > hoy) return NextResponse.json({ error: "date: YYYY-MM-DD, not in the future" }, { status: 400 });

  if (fecha < hoy) {
    const guardadas = await leeHistorico(supabase, fecha);
    if (guardadas) return NextResponse.json({ ok: true, fecha, origen: "historico", filas: guardadas }, { headers: { "Cache-Control": "no-store" } });
  }
  const cargado = await cargaDias({ supabase, yo: yo as Pick<Profile, "role" | "store" | "permissions">, desde: fecha, hasta: fecha, todasLasTiendas: true,
    rastro: fecha === hoy ? { refrescoDeHoyMs: 3 * 60_000, aceptaViejo: true } : undefined });
  if (esErrorDeCarga(cargado)) return NextResponse.json({ error: cargado.error }, { status: cargado.status });
  const filas = await filasDeEficiencia(supabase, cargado);
  return NextResponse.json({ ok: true, fecha, origen: "al_vuelo", filas, tiendas: cargado.tiendas, avisos: cargado.avisos }, { headers: { "Cache-Control": "no-store" } });
}
