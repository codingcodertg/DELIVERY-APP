import { NextResponse } from "next/server";
import { leeAccionDeConversacion } from "@/lib/chat/reglas";
import { puertaDelChat, respuestaDeError } from "@/lib/chat/servidor/puerta";
import { senalaConversacion } from "@/lib/chat/servidor/senal";

// ============================================================
// POST /api/chat/conversacion · AccionDeConversacion → { id }. Abrir un directo, crear o cambiar un canal, sus miembros,
// unirse y salir; y señalar a los afectados que la conversación cambió.
// Con la sesión de la persona: la base decide. La llave de servicio solo sirve para la señal (ids) y el aviso.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = await puertaDelChat(req, { clave: "chat-conversacion", max: 30, lee: leeAccionDeConversacion });
  if (!p.ok) return p.response;
  const d = p.datos, sb = p.auth.supabase;

  const llama = () => {
    switch (d.accion) {
      case "abrir_directo": return sb.rpc("chat_abrir_directo", { p_otros: d.otros });
      case "crear_canal": return sb.rpc("chat_crear_canal", { p_nombre: d.nombre, p_privado: d.privado, p_descripcion: d.descripcion ?? null, p_miembros: d.miembros ?? [] });
      case "editar_canal": return sb.rpc("chat_editar_canal", { p_conv: d.conversacion_id, p_cambios: d.cambios });
      case "miembros": return sb.rpc("chat_miembros_de_canal", { p_conv: d.conversacion_id, p_agregar: d.agregar ?? [], p_quitar: d.quitar ?? [] });
      case "unirse": return sb.rpc("chat_unirse", { p_conv: d.conversacion_id });
      case "salir": return sb.rpc("chat_salir", { p_conv: d.conversacion_id });
    }
  };
  // Salir de donde no se está no cambia nada en la base, y aquí tampoco se señala a nadie: si no, cualquiera podría
  // hacer que los miembros de una conversación ajena volvieran a pedir su lista una y otra vez.
  if (d.accion === "salir") {
    const dentro = await sb.rpc("chat_es_miembro", { p_conv: d.conversacion_id });
    if (dentro.error) return respuestaDeError("chat/conversacion", dentro.error);
    if (dentro.data !== true) return NextResponse.json({ id: d.conversacion_id });
  }
  const { data, error } = await llama();
  const id = "conversacion_id" in d ? d.conversacion_id : (data as string | null);
  if (error || !id) return respuestaDeError("chat/conversacion", error);

  // Quien sale o a quien quitan ya no es miembro, y también tiene que enterarse.
  await senalaConversacion(id, d.accion === "miembros" ? d.quitar : d.accion === "salir" ? [p.auth.user.id] : []);
  return NextResponse.json({ id });
}
