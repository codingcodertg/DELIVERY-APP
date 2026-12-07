import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { tokenAutorizado } from "@/lib/outlook/indeed-bot";
import { leePuestos } from "@/lib/outlook/puestos-indeed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Los puestos de Reclutamiento para el selector «Puesto» de la extensión de Indeed. Mismo token que la ingesta
 * (`Authorization: Bearer <INDEED_BOT_TOKEN>`). Solo lectura.
 */
export async function GET(req: Request) {
  const esperado = process.env.INDEED_BOT_TOKEN?.trim();
  if (!esperado) return NextResponse.json({ error: "Indeed bot no configurado (falta INDEED_BOT_TOKEN)." }, { status: 503 });
  const lim = await limita(req, { clave: "indeed-bot-puestos", max: 60, ventanaSeg: 60 });
  if (!lim.ok) return respuesta429(lim.reset);
  if (!tokenAutorizado(req.headers.get("authorization"), esperado)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const puestos = await leePuestos(createAdminClient());
  return NextResponse.json({ ok: true, puestos });
}
