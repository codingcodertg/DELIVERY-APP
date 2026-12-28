import { NextResponse } from "next/server";
import { AJUSTES_DE_LA_COOKIE, COOKIE_DE_LA_APP, olvidaTokenDeApp, tokenDeApp } from "@/lib/avisos-web/olvida";
import { dispositivoQueSeApunta, puertaDeAvisos } from "@/lib/avisos-web/puerta";
import { guardaTokenDeApp } from "@/lib/avisos-web/servidor";
import { sendPush } from "@/lib/fcm";

// ============================================================
// Los avisos en la app de Android: a nombre de quién está ESTE teléfono (`public.device_tokens`).
//   POST   { token }  lo pone a nombre de quien tiene la sesión, aunque antes fuera de otra persona. Con la llave de
//          servicio: la política de la tabla no deja tocar la fila de otro, y por eso el teléfono no cambiaba de dueño.
//          Con `prueba: true`, además le manda un aviso SOLO a él, unos segundos después.
//   DELETE { token }  lo borra. Solo ese, y solo quien lo presenta: el token lo conoce el teléfono y nadie más.
//
// Las dos piden sesión y se niegan dentro de «Cambiar usuario» y en modo enseñanza. Salir NO depende de esta ruta: el POST
// deja el token en una cookie httpOnly y cada salida del servidor lo borra con ella (`olvidaEsteNavegador`).
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const maxDuration = 30;
/** Da tiempo a salir de la app: con ella delante, Android no enseña los avisos. */
const ESPERA_DE_LA_PRUEBA_MS = 5000;

type Cuerpo = { token?: unknown; prueba?: unknown } | null;
const elCuerpo = async (req: Request) => (await req.json().catch(() => null)) as Cuerpo;

export async function POST(req: Request) {
  const p = await puertaDeAvisos(req, "push-app");
  if (!p.ok) return p.response;
  const cuerpo = await elCuerpo(req);
  const token = tokenDeApp(cuerpo?.token);
  if (!token) return NextResponse.json({ error: "token" }, { status: 400 });
  const d = await dispositivoQueSeApunta(req, p.supabase);
  if (!d.ok) {
    // Si al revocarlo no se pudo borrar su token, se borra ahora que lo presenta.
    if (d.revocado) await olvidaTokenDeApp(token);
    return d.response;
  }
  try {
    if (!(await guardaTokenDeApp(p.user.id, token))) return NextResponse.json({ error: "no-guardado" }, { status: 503 });
  } catch {
    return NextResponse.json({ error: "no-guardado" }, { status: 503 });
  }
  const ya = await d.sigue();
  if (ya) { await olvidaTokenDeApp(token); return ya.response; }
  // Firebase le cambió el token a este teléfono: el de antes ya no es de nadie.
  const anterior = tokenDeApp(p.galletas.get(COOKIE_DE_LA_APP)?.value);
  if (anterior && anterior !== token) await olvidaTokenDeApp(anterior);
  p.galletas.set(COOKIE_DE_LA_APP, token, AJUSTES_DE_LA_COOKIE);
  if (cuerpo?.prueba !== true) return NextResponse.json({ ok: true });

  const { data } = await p.supabase.from("profiles").select("language").eq("id", p.user.id).maybeSingle();
  const es = (data as { language?: string | null } | null)?.language === "es";
  await new Promise((r) => setTimeout(r, ESPERA_DE_LA_PRUEBA_MS));
  const r = await sendPush([token], {
    title: "iFloor",
    body: es ? "Listo: las notificaciones funcionan en este teléfono." : "All set: notifications work on this phone.",
    data: { kind: "prueba", pantalla: "ajustes" },
  });
  if (r.dead.length) await olvidaTokenDeApp(token);
  return r.sent ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "no-enviada", caducada: r.dead.length > 0 }, { status: 502 });
}

export async function DELETE(req: Request) {
  const p = await puertaDeAvisos(req, "push-app-salir");
  if (!p.ok) return p.response;
  const token = tokenDeApp((await elCuerpo(req))?.token);
  if (!token) return NextResponse.json({ error: "token" }, { status: 400 });
  const ok = await olvidaTokenDeApp(token);
  if (ok && p.galletas.get(COOKIE_DE_LA_APP)?.value === token) p.galletas.delete(COOKIE_DE_LA_APP);
  return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
}
