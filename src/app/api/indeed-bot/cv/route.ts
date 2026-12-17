import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { tokenAutorizado } from "@/lib/outlook/indeed-bot";
import { MAX_CV_EXTENSION_BYTES, RE_EXTERNAL_ID, adjuntaCvDeBot, leeCuerpoConTope } from "@/lib/outlook/indeed-bot-cv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * CV que bajó la extensión de Indeed en la pestaña del usuario, DESPUÉS de `POST /api/indeed-bot/ingest`.
 * - `Authorization: Bearer <INDEED_BOT_TOKEN>` (el mismo token). Sin variable 503; token malo 401.
 * - `?externalId=` del envío anterior: la ficha sale del registro de ese envío, nunca del cliente.
 * - Cuerpo: los bytes del archivo tal cual (`application/octet-stream`), como mucho `MAX_CV_EXTENSION_BYTES`. Se mira
 *   Content-Length antes de leer y se corta la lectura al pasarse.
 * - El servidor no descarga nada: no acepta URLs.
 */
export async function POST(req: Request) {
  const esperado = process.env.INDEED_BOT_TOKEN?.trim();
  if (!esperado) return NextResponse.json({ error: "Indeed bot no configurado (falta INDEED_BOT_TOKEN)." }, { status: 503 });

  const lim = await limita(req, { clave: "indeed-bot-cv", max: 30, ventanaSeg: 60 });
  if (!lim.ok) return respuesta429(lim.reset);

  if (!tokenAutorizado(req.headers.get("authorization"), esperado)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const externalId = new URL(req.url).searchParams.get("externalId") ?? "";
  if (!RE_EXTERNAL_ID.test(externalId)) return NextResponse.json({ error: "externalId no válido." }, { status: 400 });

  const declarado = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declarado) && declarado > MAX_CV_EXTENSION_BYTES) {
    return NextResponse.json({ error: "El CV pasa de 4 MB." }, { status: 413 });
  }
  const bytes = await leeCuerpoConTope(req, MAX_CV_EXTENSION_BYTES);
  if (!bytes) return NextResponse.json({ error: "El CV pasa de 4 MB." }, { status: 413 });
  if (bytes.length === 0) return NextResponse.json({ error: "Cuerpo vacío." }, { status: 400 });

  const r = await adjuntaCvDeBot(createAdminClient(), externalId, bytes);
  console.log(`[indeed-bot] cv=${r.result}`);
  return NextResponse.json({ ok: true, ...r });
}
