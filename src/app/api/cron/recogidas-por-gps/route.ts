import { NextResponse } from "next/server";
import { cronAutorizadoORBoleto } from "@/lib/cron-boleto-base";
import { createAdminClient } from "@/lib/supabase/admin";
import { revisaRecogidas } from "@/lib/reportes-choferes/eficiencia-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Recogidas que el chofer no marcó (Eficiencia del día, decisión 3 del dueño, 2026-12-15). Lo llama pg_cron cada 5 min
 * (migración 413, `llama_cron` con boleto de un solo uso); también acepta el CRON_SECRET.
 *
 * `?dry=1`: dice qué marcaría, SIN escribir ni avisar (para probar contra producción sin tocar nada).
 * `?verify=1`: solo comprueba la llave.
 */
export async function GET(req: Request) {
  if (!(await cronAutorizadoORBoleto(req, "/api/cron/recogidas-por-gps"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  if (q.get("verify") === "1") return NextResponse.json({ ok: true, verify: true });
  try {
    const r = await revisaRecogidas(createAdminClient(), { seco: q.get("dry") === "1" });
    return NextResponse.json({
      ok: true, hoy: r.hoy, seco: r.seco, listas: r.listas, choferes: r.choferes, marcadas: r.marcadas, avisos: r.avisos, sinEvento: r.sinEvento,
      decisiones: r.decisiones.map((d) => ({ orden: d.ordenId, chofer: d.chofer, tienda: d.tienda, salida: new Date(d.salida).toISOString() })),
    });
  } catch {
    console.error("[cron recogidas-por-gps] falló");
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
