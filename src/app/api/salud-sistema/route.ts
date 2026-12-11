import { NextResponse } from "next/server";
import { correChequeos } from "@/lib/salud-sistema-servidor";
import { adminConSesion, botAutorizado } from "@/lib/salud-sistema-puerta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Salud del sistema completa (D-NEXT). La pide el bot de la laptop cada 5 minutos (cabecera `x-salud-secreto`) o un
 * admin desde el navegador. `/api/salud-base` sigue pública y mínima para el monitor de fuera.
 *
 * Contesta 200 aunque algo falle: el nivel de cada chequeo va en el cuerpo. Así el bot distingue «la base falla»
 * (200 con base: fail) de «el hub no contesta» (sin respuesta). Solo lee; la única escritura es la caché de Google Maps.
 */
export async function GET(req: Request) {
  if (!botAutorizado(req) && !(await adminConSesion())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const l = await correChequeos();
  return NextResponse.json({ ok: true, ...l }, { headers: { "Cache-Control": "no-store" } });
}
