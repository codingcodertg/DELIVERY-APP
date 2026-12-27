import { NextResponse } from "next/server";
import { AJUSTES_DE_LA_COOKIE, COOKIE_DE_LA_APP, olvidaTokenDeApp, tokenDeApp } from "@/lib/avisos-web/olvida";
import { puertaDeAvisos } from "@/lib/avisos-web/puerta";
import { dispositivoRevocado, guardaTokenDeApp } from "@/lib/avisos-web/servidor";
import { dispositivoDeLaPeticion } from "@/lib/security/reglas";

// ============================================================
// Los avisos en la app de Android: a nombre de quién está ESTE teléfono (`public.device_tokens`).
//   POST   { token }  lo pone a nombre de quien tiene la sesión, aunque antes fuera de otra persona. Con la llave de
//          servicio: la política de la tabla no deja tocar la fila de otro, y por eso el teléfono no cambiaba de dueño.
//   DELETE { token }  lo borra. Solo ese, y solo quien lo presenta: el token lo conoce el teléfono y nadie más.
//
// Las dos piden sesión y se niegan dentro de «Cambiar usuario» y en modo enseñanza. Salir NO depende de esta ruta: el POST
// deja el token en una cookie httpOnly y cada salida del servidor lo borra con ella (`olvidaEsteNavegador`).
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const elToken = async (req: Request) => tokenDeApp(((await req.json().catch(() => null)) as { token?: unknown } | null)?.token);

export async function POST(req: Request) {
  const p = await puertaDeAvisos(req, "push-app");
  if (!p.ok) return p.response;
  const token = await elToken(req);
  if (!token) return NextResponse.json({ error: "token" }, { status: 400 });
  try {
    const dispositivo = dispositivoDeLaPeticion({ cabecera: req.headers.get("x-rtg-device"), cookie: req.headers.get("cookie") })?.id ?? null;
    if (await dispositivoRevocado(dispositivo)) return NextResponse.json({ error: "revocado" }, { status: 403 });
    if (!(await guardaTokenDeApp(p.user.id, token))) return NextResponse.json({ error: "no-guardado" }, { status: 503 });
  } catch {
    return NextResponse.json({ error: "no-guardado" }, { status: 503 });
  }
  // Firebase le cambió el token a este teléfono: el de antes ya no es de nadie.
  const anterior = tokenDeApp(p.galletas.get(COOKIE_DE_LA_APP)?.value);
  if (anterior && anterior !== token) await olvidaTokenDeApp(anterior);
  p.galletas.set(COOKIE_DE_LA_APP, token, AJUSTES_DE_LA_COOKIE);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const p = await puertaDeAvisos(req, "push-app-salir");
  if (!p.ok) return p.response;
  const token = await elToken(req);
  if (!token) return NextResponse.json({ error: "token" }, { status: 400 });
  const ok = await olvidaTokenDeApp(token);
  if (ok && p.galletas.get(COOKIE_DE_LA_APP)?.value === token) p.galletas.delete(COOKIE_DE_LA_APP);
  return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
}
