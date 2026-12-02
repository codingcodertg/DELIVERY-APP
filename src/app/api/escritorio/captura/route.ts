import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient as createSSRClient } from "@/lib/supabase/server";
import { COOKIE_RETORNO, desempaquetar } from "@/lib/impersonation-cookie";
import { esAdmin } from "@/lib/impersonation";

/**
 * ¿Puede esta sesión capturar las pantallas protegidas en la app de escritorio? (dueño, 2026-12-01: «for admin quita la
 * restricción de share screen hidden»). La pregunta la hace el proceso principal de la ventana con las cookies de la
 * sesión (`session.fetch`), no la página: un atributo en el DOM se podría poner a mano desde las herramientas de
 * desarrollo, y esto no. Solo el admin real (sin estar dentro de otra identidad) queda exento; cualquier fallo = no.
 */
export async function GET() {
  const no = NextResponse.json({ admin: false }, { headers: { "Cache-Control": "no-store" } });
  try {
    if (desempaquetar((await cookies()).get(COOKIE_RETORNO)?.value ?? null)) return no;
    const ssr = await createSSRClient();
    const { data: { user } } = await ssr.auth.getUser();
    if (!user) return no;
    const { data: perfil } = await ssr.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (!esAdmin(perfil?.role)) return no;
    return NextResponse.json({ admin: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return no;
  }
}
