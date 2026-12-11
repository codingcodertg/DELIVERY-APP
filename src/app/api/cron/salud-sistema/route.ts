import { NextResponse } from "next/server";
import { cronAutorizadoORBoleto } from "@/lib/cron-boleto-base";
import { correChequeos, clienteDeServicio, guardaAvisados, guardaHistorial, leeAvisados } from "@/lib/salud-sistema-servidor";
import { avisaEnCampana } from "@/lib/salud-sistema-puerta";
import { cambiosDeEstado } from "@/lib/salud-sistema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Cada hora desde pg_cron (migración 397, `llama_cron` con boleto): corre los chequeos, guarda una fila en el
 * historial y pone en la campana del dueño lo que CAMBIÓ (a atención, a falla, o recuperado). Sin correo: el correo
 * lo dispara el bot de la laptop, que sigue vivo cuando la base se cae (y entonces este cron ni corre).
 */
export async function GET(req: Request) {
  if (!(await cronAutorizadoORBoleto(req, "/api/cron/salud-sistema"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (new URL(req.url).searchParams.get("verify") === "1") return NextResponse.json({ ok: true, verify: true });
  const sb = clienteDeServicio();
  if (!sb) return NextResponse.json({ ok: false, motivo: "sin-config" }, { status: 500 });
  const l = await correChequeos();
  const antes = await leeAvisados(sb);
  if (!antes) return NextResponse.json({ ok: false, nivel: l.nivel, motivo: "sin-estado" });
  const cambios = cambiosDeEstado(antes, l.chequeos);
  const campana = await avisaEnCampana(sb, cambios, l.chequeos);
  await guardaAvisados(sb, l.chequeos.filter((c) => c.nivel !== "gris" && (antes[c.id] ?? "ok") !== c.nivel));
  await guardaHistorial(sb, "cron", l);
  try {
    await sb.from("salud_sistema_historial").delete().lt("creado_en", new Date(Date.now() - 14 * 86_400_000).toISOString());
  } catch { /* retención: la próxima hora */ }
  return NextResponse.json({ ok: true, nivel: l.nivel, cambios: cambios.length, campana });
}
