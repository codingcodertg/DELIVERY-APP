import { NextResponse } from "next/server";
import { leeAccionDeMensaje } from "@/lib/chat/reglas";
import { puertaDelChat, respuestaDeError } from "@/lib/chat/servidor/puerta";
import { emiteSenal } from "@/lib/chat/servidor/senal";

// ============================================================
// POST /api/chat/mensaje · AccionDeMensaje → { ok }. Editar, borrar o reaccionar a un mensaje, y señalar que cambió. Una reacción
// no avisa al teléfono.
// Con la sesión de la persona: la base decide. La llave de servicio solo sirve para la señal (ids) y el aviso.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = await puertaDelChat(req, { clave: "chat-mensaje", max: 30, lee: leeAccionDeMensaje });
  if (!p.ok) return p.response;
  const d = p.datos, sb = p.auth.supabase;

  // De qué conversación es, para la señal. Antes de escribir: un mensaje borrado ya no se lee.
  const { data: antes } = await sb.from("chat_mensajes").select("conversacion_id").eq("id", d.id).maybeSingle();
  const { data, error } = d.accion === "editar"
    ? await sb.rpc("chat_editar", { p_id: d.id, p_cuerpo: d.cuerpo, p_menciones: d.menciones ?? null })
    : d.accion === "reaccionar"
      ? await sb.rpc("chat_reaccionar", { p_mensaje: d.id, p_emoji: d.emoji })
      : await sb.rpc("chat_borrar", { p_id: d.id });
  if (error) return respuestaDeError("chat/mensaje", error);

  const c = (antes as { conversacion_id: string } | null)?.conversacion_id;
  if (c) await emiteSenal((data as string[] | null) ?? [], { t: "cambio", c, m: d.id, ...(d.accion === "reaccionar" ? { r: 1 as const } : {}) });
  return NextResponse.json({ ok: true });
}
