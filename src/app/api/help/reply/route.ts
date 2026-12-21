import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireUser } from "@/lib/api-auth";
import { errorAlCliente } from "@/lib/api-error";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { cuerpoDelMensaje } from "@/lib/help-thread";
import { quienEscribeDeVerdad } from "@/lib/admin-detras-servidor";
import { NO_SE_PUDO_COMPROBAR, RESPONDE_DESDE_TU_CUENTA } from "@/lib/admin-detras";

/**
 * Contestar en un hilo de ayuda DENTRO de «Cambiar usuario» (ayuda 99f9d90f, D-NEXT). La respuesta queda a nombre del
 * admin y a la otra persona no le suena nada. Fuera de «Cambiar usuario» no se usa: `HiloDeAyuda` escribe con la sesión.
 *
 * Necesita la migración 433 (`help_reply_while_viewing`, solo con la llave de servicio): un insert normal dispararía el
 * aviso y el teléfono de la otra persona. Sin ella no se manda nada y se le dice al admin que vuelva a su cuenta.
 */
export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const lim = await limita(req, { clave: "help-reply", max: 20, ventanaSeg: 60 });
  if (!lim.ok) return respuesta429(lim.reset);

  const b = (await req.json().catch(() => null)) as { request_id?: unknown; body?: unknown } | null;
  const cuerpo = cuerpoDelMensaje(typeof b?.body === "string" ? b.body : "");
  if (!cuerpo.ok || typeof b?.request_id !== "string") return NextResponse.json({ error: "A message is required." }, { status: 400 });

  const quien = await quienEscribeDeVerdad(auth);
  // Comprobado que es la propia persona (una cookie vieja decía «viendo como»): que escriba con su sesión, como siempre.
  if (quien.tipo === "normal") return NextResponse.json({ normal: true });
  if (quien.tipo === "dudoso") {
    return NextResponse.json({ error: NO_SE_PUDO_COMPROBAR.en, suplantacion: NO_SE_PUDO_COMPROBAR }, { status: 409 });
  }

  // Se lee con la SESIÓN: solo los hilos que esa persona ve. En uno eliminado no se escribe (262).
  const { data: s, error: e1 } = await auth.supabase.from("help_requests").select("id, deleted_at").eq("id", b.request_id).maybeSingle();
  if (e1) return errorAlCliente("help-reply", e1, 500, "could not read the request");
  if (!s || (s as { deleted_at?: string | null }).deleted_at) return NextResponse.json({ error: "Request not found." }, { status: 404 });

  const { error } = await createAdminClient().rpc("help_reply_while_viewing", {
    p_id: randomUUID(), p_request: b.request_id, p_admin: quien.id, p_body: cuerpo.body,
  });
  // Sin la 433 aplicada la función no existe: se dice, y no se intenta de otra forma.
  if (error?.code === "PGRST202" || error?.code === "42883") {
    return NextResponse.json({ error: RESPONDE_DESDE_TU_CUENTA.en, suplantacion: RESPONDE_DESDE_TU_CUENTA }, { status: 409 });
  }
  if (error) return errorAlCliente("help-reply", error, 500, "could not save the reply");
  return NextResponse.json({ ok: true });
}
