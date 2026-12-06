import { NextResponse } from "next/server";
import { cronAutorizadoORBoleto } from "@/lib/cron-boleto-base";
import { createAdminClient } from "@/lib/supabase/admin";
import { barreAvisos, escalaPendientes } from "@/lib/push-de-avisos-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Los avisos importantes al teléfono, desde el servidor (2026-12-05, migración 381).
 * Lo llaman el trigger de `public.notifications` (al insertar un aviso que suena) y pg_cron cada minuto, siempre por
 * `llama_cron` con un boleto de un solo uso; también acepta el CRON_SECRET.
 *  1. Escala las órdenes que siguen «pending» pasada la hora de corte (antes solo con una pestaña abierta).
 *  2. Empuja lo nuevo sin empujar (`pushed_at` null, menos de 5 min), cada uno una vez.
 */
export async function GET(req: Request) {
  if (!(await cronAutorizadoORBoleto(req, "/api/cron/avisos-al-telefono"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (new URL(req.url).searchParams.get("verify") === "1") return NextResponse.json({ ok: true, verify: true });
  try {
    const admin = createAdminClient();
    const corte = await escalaPendientes(admin);
    const push = await barreAvisos(admin);
    return NextResponse.json({ ok: true, corte, push });
  } catch {
    console.error("[cron avisos-al-telefono] falló");
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
