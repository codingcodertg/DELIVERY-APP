import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { requireUser } from "@/lib/api-auth";
import { COOKIE_ENSENANZA, valorDeEnsenanza } from "@/lib/ensenanza-general";
import { sesionDeEntrarComo } from "@/lib/impersonation";
import { COOKIE_RETORNO } from "@/lib/impersonation-cookie";
import { mismoOrigen, respuestaCsrf } from "@/lib/csrf";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { dispositivoDeLaPeticion } from "@/lib/security/reglas";
import { sendToSub, webListo } from "@/lib/web-push-envio";
import { AJUSTES_DE_LA_COOKIE, COOKIE_DEL_DISPOSITIVO, olvidaEsteNavegador } from "@/lib/avisos-web/olvida";
import { borraPorId, dispositivoRevocado, guardaSuscripcion, suscripcionValida } from "@/lib/avisos-web/servidor";

// ============================================================
// Los avisos en ESTE navegador (iPhone con el icono en la pantalla de inicio, computadora, Android sin la app).
//   POST   { endpoint, p256dh, auth, prueba? }  guarda la suscripción a nombre de quien tiene la sesión; con `prueba`,
//          además manda un aviso de prueba SOLO a ella.
//   DELETE borra la fila que nombra la cookie httpOnly de este navegador, y nada más. No mira el cuerpo.
//
// Dentro de «Cambiar usuario» la sesión es la de la OTRA persona: guardar aquí pondría el dispositivo del admin a su
// nombre. Se niega en el servidor (409), por la cookie de retorno y por el propio token; la pantalla no es la barrera.
// En modo enseñanza el POST lo corta el middleware y, por si acaso, aquí. El DELETE no: dejar de recibir avisos al salir
// vale siempre, también dentro de otra persona, en práctica o cuando la sesión ya no existe (`/login` lo reintenta).
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function puerta(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false as const, response: auth.response };
  const galletas = await cookies();
  const no = (error: string, status: number) => ({ ok: false as const, response: NextResponse.json({ error }, { status }) });
  const { data: { session } } = await auth.supabase.auth.getSession();
  if (galletas.get(COOKIE_RETORNO)?.value || sesionDeEntrarComo(session?.access_token)) return no("suplantando", 409);
  if (valorDeEnsenanza(galletas.get(COOKIE_ENSENANZA)?.value)) return no("ensenanza", 403);
  const lim = await limita(req, { clave: "push-web", max: 20, ventanaSeg: 60, usuario: auth.user.id });
  if (!lim.ok) return { ok: false as const, response: respuesta429(lim.reset) };
  return { ok: true as const, user: auth.user, supabase: auth.supabase, galletas };
}

export async function POST(req: Request) {
  const p = await puerta(req);
  if (!p.ok) return p.response;
  if (!webListo()) return NextResponse.json({ error: "no-disponible" }, { status: 503 });
  const cuerpo = (await req.json().catch(() => null)) as { prueba?: unknown } | null;
  const sub = suscripcionValida(cuerpo);
  if (!sub) return NextResponse.json({ error: "suscripcion" }, { status: 400 });

  // El id de este dispositivo en Security (el mismo que mira la puerta de dispositivo): revocado, no se apunta.
  const dispositivo = dispositivoDeLaPeticion({ cabecera: req.headers.get("x-rtg-device"), cookie: req.headers.get("cookie") })?.id ?? null;
  if (await dispositivoRevocado(dispositivo)) return NextResponse.json({ error: "revocado" }, { status: 403 });
  const id = await guardaSuscripcion(p.user.id, sub, req.headers.get("user-agent"), dispositivo);
  if (!id) return NextResponse.json({ error: "no-guardada" }, { status: 503 });
  p.galletas.set(COOKIE_DEL_DISPOSITIVO, id, AJUSTES_DE_LA_COOKIE);
  if (cuerpo?.prueba !== true) return NextResponse.json({ ok: true });

  const { data } = await p.supabase.from("profiles").select("language").eq("id", p.user.id).maybeSingle();
  const es = (data as { language?: string | null } | null)?.language === "es";
  const r = await sendToSub(sub, {
    title: "iFloor",
    body: es ? "Listo: las notificaciones funcionan en este dispositivo." : "All set: notifications work on this device.",
    url: "/home", tag: "prueba",
  });
  if (r.gone) await borraPorId(id);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "no-enviada", caducada: r.gone }, { status: 502 });
}

export async function DELETE(req: Request) {
  if (!mismoOrigen(req)) return respuestaCsrf();
  const lim = await limita(req, { clave: "push-web-salir", max: 30, ventanaSeg: 60 });
  if (!lim.ok) return respuesta429(lim.reset);
  const galletas = await cookies();
  const ok = await olvidaEsteNavegador(galletas, galletas);
  return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
}
