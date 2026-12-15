import { NextResponse } from "next/server";
import { cronAutorizadoORBoleto } from "@/lib/cron-boleto-base";
import { createAdminClient } from "@/lib/supabase/admin";
import { BUSINESS_TZ, shiftDateISO } from "@/lib/utils";
import { fechaEnZona } from "@/lib/route-plan/llegadas";
import { cargaDias, esErrorDeCarga } from "@/lib/reportes-choferes/carga";
import { filasDeEficiencia, guardaHistorico } from "@/lib/reportes-choferes/eficiencia-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * El histórico de «Eficiencia del día» (`driver_day_efficiency`, migración 413): calcula AYER (o `?date=YYYY-MM-DD`,
 * hasta 7 días atrás) para todos los choferes y lo guarda. pg_cron la llama una vez al día, de madrugada en Texas,
 * después de que `truck-tracks` guardó los rastros. Hoy no se guarda: la pantalla lo calcula al vuelo.
 *
 * `?dry=1`: devuelve las filas SIN escribir.
 */
export async function GET(req: Request) {
  if (!(await cronAutorizadoORBoleto(req, "/api/cron/eficiencia-diaria"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  if (q.get("verify") === "1") return NextResponse.json({ ok: true, verify: true });
  const hoy = fechaEnZona(new Date().toISOString(), BUSINESS_TZ);
  const fecha = q.get("date") ?? shiftDateISO(hoy, -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha >= hoy || fecha < shiftDateISO(hoy, -7)) return NextResponse.json({ error: "date: one of the last 7 days" }, { status: 400 });
  try {
    const admin = createAdminClient();
    const cargado = await cargaDias({ supabase: admin, yo: { role: "admin", store: null, permissions: [] } as never, desde: fecha, hasta: fecha, todasLasTiendas: true });
    if (esErrorDeCarga(cargado)) return NextResponse.json({ ok: false, error: cargado.error }, { status: 502 });
    const filas = await filasDeEficiencia(admin, cargado);
    if (q.get("dry") === "1") return NextResponse.json({ ok: true, seco: true, fecha, filas });
    const g = await guardaHistorico(admin, filas);
    return NextResponse.json({ ok: !g.error, fecha, choferes: filas.length, ...g });
  } catch {
    console.error("[cron eficiencia-diaria] falló");
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
