import { NextResponse } from "next/server";
import type { TipoDeConversacion } from "@/lib/chat/contrato";
import { cuerpoLlano } from "@/lib/chat/formato";
import { textoDelAviso } from "@/lib/chat/reglas";
import { ESPERA_ANTES_DE_AVISAR_MS, mandaElAviso } from "@/lib/chat/servidor/avisos";
import { puertaDelChat, respuestaDeError, responde } from "@/lib/chat/servidor/puerta";
import { createAdminClient } from "@/lib/supabase/admin";

// ============================================================
// POST /api/chat/probar-aviso → { enviados }. Un administrador se manda A SÍ MISMO el aviso de un mensaje que ya existe, el
// último de sus conversaciones: el mismo texto, el mismo destino, la misma espera y el mismo envío que una mención. No escribe
// en el chat, no se hace pasar por nadie y no recibe a quién avisar: siempre es quien tiene la sesión.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const p = await puertaDelChat(req, { clave: "chat-probar-aviso", max: 5, lee: () => ({}) });
  if (!p.ok) return p.response;
  const sb = p.auth.supabase, yo = p.auth.user.id;

  const acceso = await sb.rpc("chat_mi_acceso");
  if (acceso.error) return respuestaDeError("chat/probar-aviso", acceso.error);
  const a = (Array.isArray(acceso.data) ? acceso.data[0] : acceso.data) as { puedo?: boolean; soy_admin?: boolean } | null;
  if (!a?.puedo || !a.soy_admin) return responde("sin-permiso", 403);

  const mias = await sb.from("chat_miembros").select("conversacion_id").eq("user_id", yo).limit(200);
  if (mias.error) return respuestaDeError("chat/probar-aviso", mias.error);
  const ids = (mias.data as { conversacion_id: string }[]).map((x) => x.conversacion_id);
  if (!ids.length) return responde("no-valido", 400);
  const ultimo = await sb.from("chat_mensajes").select("id, conversacion_id, autor_nombre, cuerpo, meta").in("conversacion_id", ids)
    .is("borrado_en", null).is("hilo_de", null).order("seq", { ascending: false }).limit(1).maybeSingle();
  if (ultimo.error) return respuestaDeError("chat/probar-aviso", ultimo.error);
  const m = ultimo.data as { id: string; conversacion_id: string; autor_nombre: string; cuerpo: string; meta: unknown } | null;
  if (!m) return responde("no-valido", 400);
  const [conv, perfil] = await Promise.all([
    sb.from("chat_conversaciones").select("tipo, nombre, privado").eq("id", m.conversacion_id).maybeSingle(),
    sb.from("profiles").select("language").eq("id", yo).maybeSingle(),
  ]);
  const c = conv.data as { tipo: TipoDeConversacion; nombre: string | null; privado: boolean | null } | null;
  if (conv.error || !c) return respuestaDeError("chat/probar-aviso", conv.error);

  await new Promise((r) => setTimeout(r, ESPERA_ANTES_DE_AVISAR_MS));
  try {
    const r = await mandaElAviso(createAdminClient(), yo, textoDelAviso({
      conversacion_id: m.conversacion_id, mensaje_id: m.id, autor: m.autor_nombre, cuerpo: cuerpoLlano(m), tipo: c.tipo, nombre: c.nombre, privado: c.privado,
      es: (perfil.data as { language?: string | null } | null)?.language === "es",
    }));
    return NextResponse.json({ enviados: r.enviados });
  } catch (e) {
    return respuestaDeError("chat/probar-aviso", e as { code?: string });
  }
}
