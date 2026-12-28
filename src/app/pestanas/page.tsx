import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { MarcoDePestanas } from "@/components/pestanas/MarcoDePestanas";
import { SalDelMarco } from "@/components/pestanas/SalDelMarco";
import { ProfileReadError } from "@/components/ProfileReadError";
import { COOKIE_RETORNO } from "@/lib/impersonation-cookie";
import { rutaParaElMarco } from "@/lib/mobile-preview";
import { INICIO, RUTA_PESTANAS, esPaginaNuestra, puertaDelMarco } from "@/lib/pestanas-web/estado";
import { leePestanas } from "@/lib/pestanas-web/preferencia";
import { estadoDeLectura, puedeVerDetalle } from "@/lib/profile-read";
import { createClient } from "@/lib/supabase/server";
import type { ClienteDePrefs } from "@/lib/user-prefs";

export const metadata: Metadata = { title: "RTG Hub" };

/** El demo (`NEXT_PUBLIC_LOCAL_MODE`): sin base ni sesión. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/**
 * El marco de las pestañas de la web. Aquí no hay datos de nadie: cada pestaña es una página del sitio, con su sesión y sus
 * permisos comprobados en el servidor como siempre. A quien no le toca, se le lleva a la página que pidió, sin marco.
 */
export default async function PestanasPage({ searchParams }: { searchParams: Promise<{ ir?: string | string[] }> }) {
  const pedida = (await searchParams).ir;
  const limpia = rutaParaElMarco(typeof pedida === "string" ? pedida : null, INICIO);
  const ir = esPaginaNuestra("https://x" + limpia, "https://x") ? limpia : INICIO;
  if (LOCAL_MODE) return <MarcoDePestanas yo="demo" ir={ir} />;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=" + encodeURIComponent(RUTA_PESTANAS + "?ir=" + encodeURIComponent(ir)));
  const { data: perfil, error: errorPerfil } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (estadoDeLectura({ data: perfil, error: errorPerfil }) === "fallo") {
    return <ProfileReadError error={errorPerfil!} verDetalle={puedeVerDetalle(user)} />;
  }
  const suplantando = !!(await cookies()).get(COOKIE_RETORNO)?.value;
  const encendidas = perfil?.role === "admin" && !suplantando ? await leePestanas(supabase as unknown as ClienteDePrefs, user.id) : null;
  const puerta = puertaDelMarco({ rol: perfil?.role, suplantando, encendidas });
  return puerta === "marco" ? <MarcoDePestanas yo={user.id} ir={ir} /> : <SalDelMarco motivo={puerta} ir={ir} />;
}
