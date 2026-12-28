import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorAlCliente } from "@/lib/api-error";
import { enviaAPersona } from "@/lib/push-de-avisos-servidor";
import { KIND_CHAT, cuerpoValido, llevaPush, textoDelAviso } from "@/lib/chat/chat";
import { limita, respuesta429 } from "@/lib/rate-limit";

// ============================================================
// POST /api/chat/send · { to, body } (D-609, 2026-10-20; migración 184). Manda un mensaje del chat interno:
//   1. la fila en `chat_messages`, con la SESIÓN del remitente (la RLS exige from_user = auth.uid());
//   2. el aviso en la campana del destinatario (`notifications`, kind «chat»), como cualquier otro aviso;
//   3. si quien escribe es ADMIN, además el push a sus aparatos (`enviaAPersona`: la app de Android y los navegadores con avisos).
//      El dueño: «si es un admin siempre son como que push messages, para que le caiga a la persona».
// Sin remitente con sesión no hay mensaje (`requireUser`). El rol se lee del perfil en la base, no del cuerpo.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  // Tope por usuario: cada mensaje escribe una fila y una notificación (y, si escribe un admin, un push).
  const lim = await limita(req, { clave: "chat-send", max: 60, ventanaSeg: 60, usuario: auth.user.id });
  if (!lim.ok) return respuesta429(lim.reset);
  const b = await req.json().catch(() => ({}));
  const to = typeof b?.to === "string" ? b.to : "";
  const body = cuerpoValido(typeof b?.body === "string" ? b.body : "");
  if (!to || !body) return NextResponse.json({ error: "to and body required" }, { status: 400 });
  if (to === auth.user.id) return NextResponse.json({ error: "cannot message yourself" }, { status: 400 });

  const { data: yo, error: e0 } = await auth.supabase.from("profiles").select("id, full_name, role").eq("id", auth.user.id).maybeSingle();
  if (e0 || !yo) return errorAlCliente("chat/send", e0 ?? "No profile", 503);

  // El destinatario tiene que existir en la base. Sin esto, un id inventado dejaba una fila y una campana huérfanas.
  const { data: destino, error: eDestino } = await auth.supabase.from("perfiles_publicos").select("id").eq("id", to).maybeSingle(); // D-1134: otra persona se lee por la vista (291)
  if (eDestino || !destino) return NextResponse.json({ error: "Recipient not found." }, { status: 404 });

  const { data: msg, error } = await auth.supabase.from("chat_messages")
    .insert({ from_user: auth.user.id, to_user: to, body }).select("id, created_at").single();
  // 42501: la base no deja escribir en esta sesión (442: dentro de «Cambiar usuario», o una cuenta de baja). Ni aviso ni push.
  if (error?.code === "42501") return errorAlCliente("chat/send", error, 403, "Chat is closed in this session.");
  if (error || !msg) return errorAlCliente("chat/send", error ?? "Not saved", 400, "Message not saved.");

  const admin = createAdminClient();
  const aviso = textoDelAviso(yo.full_name, body);
  // Sin `.select()`: el aviso no se pide de vuelta (regla del repo: el RETURNING de `notifications` es lo que la lectura rechaza).
  await admin.from("notifications").insert({ user_id: to, kind: KIND_CHAT, message: aviso });

  let push: { sent: number } | null = null;
  if (llevaPush(yo.role)) {
    // El mensaje ya está guardado: si el push falla, no se le dice a quien escribe que no se mandó.
    const r = await enviaAPersona(admin, to, { title: "RTG Hub", body: aviso, neutro: { title: "RTG Hub", body: "💬 New message · Mensaje nuevo" }, url: "/", tag: "chat-" + auth.user.id, data: { kind: KIND_CHAT, from: auth.user.id } })
      .catch(() => ({ enviados: 0 }));
    push = { sent: r.enviados };
  }
  return NextResponse.json({ id: msg.id, created_at: msg.created_at, push });
}
