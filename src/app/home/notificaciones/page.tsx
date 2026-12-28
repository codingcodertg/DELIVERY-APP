import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { UserRole } from "@/lib/types";
import { ProfileReadError } from "@/components/ProfileReadError";
import { estadoDeLectura, puedeVerDetalle } from "@/lib/profile-read";
import { coberturaDemo, fichajeDelDemo, PERFIL_DEMO, personaDelDemo } from "@/lib/home/demo-data";
import { landingRoute } from "@/lib/constants";
import { CABECERA_DISPOSITIVO, appsEnElTelefono, dispositivoDeLaPeticion, type PuertaDeDispositivo } from "@/lib/security/reglas";
import { leeCoberturaDeTardanzas } from "@/lib/clockin/cobertura-de-tardanzas";
import { MATRIZ_DE_LA_JUNTA, renglonesDeLaBase, SEMILLA_DE_AVISOS, type RenglonDeAviso } from "@/lib/avisos-config";
import { NotificationCenter } from "./NotificationCenter";

export const metadata: Metadata = { title: "Notification Center" };
export const dynamic = "force-dynamic";

/** El demo (`NEXT_PUBLIC_LOCAL_MODE`): sin base; la persona del demo (admin) y la matriz sembrada, editable en memoria. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/**
 * Notification Center: la app de avisos del hub, para todos (el dueño, 2026-12-28: «que cada quien vea lo suyo»; antes, solo
 * el admin). Cada persona ve sus avisos y nada más: la base (RLS) no da los de otra. El admin ve además «Settings» (la matriz
 * del Excel, con su switch general y campana/push por puesto, y a quién le toca cada tienda). La configuración se lee aquí con
 * la sesión y SOLO si es admin (466: tampoco la base se la da a los demás). Sin la 387, la pantalla lo dice y enseña la
 * semilla (lo que el código manda hoy) sin dejar guardar.
 */
export default async function NotificacionesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (LOCAL_MODE) {
    const sp = await searchParams;
    const yo = personaDelDemo(sp.como) ?? PERFIL_DEMO;
    const esAdmin = yo.role === "admin";
    return <NotificationCenter me={{ id: yo.id, role: yo.role, module_access: yo.module_access ?? null, nombre: yo.full_name ?? "" }}
      config={esAdmin ? MATRIZ_DE_LA_JUNTA as RenglonDeAviso[] : []} estado="demo" cobertura={esAdmin ? coberturaDemo() : null}
      soloApps={sp.telefono === "1" ? ["timetracker"] : null} rrhhDemo={esAdmin ? undefined : fichajeDelDemo(yo, new Date())} />;
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/home/notificaciones");
  const { data: profile, error: errorPerfil } = await supabase
    .from("profiles").select("id, role, module_access, full_name").eq("id", user.id).maybeSingle();
  if (estadoDeLectura({ data: profile, error: errorPerfil }) === "fallo") {
    return <ProfileReadError error={errorPerfil!} verDetalle={puedeVerDetalle(user)} />;
  }
  if (!profile) redirect("/login?next=/home/notificaciones");
  const role = (profile.role ?? "sales") as UserRole;
  const me = { id: profile.id as string, role, module_access: (profile.module_access as string[] | null) ?? null, nombre: (profile.full_name as string | null)?.trim() || user.email || "" };

  // Sin ninguna app no hay hub, y tampoco esto (la misma puerta que `/home`).
  if (landingRoute(me) !== "/home") redirect(landingRoute(me));

  // Quien no es admin: sus avisos, sin leer nada de la configuración. En un teléfono limitado (D-811/D-816) no se le ofrece
  // abrir lo que el middleware va a rebotar; la misma puerta que mira el hub.
  if (role !== "admin") {
    const h = await headers();
    const dispositivo = dispositivoDeLaPeticion({ cabecera: h.get(CABECERA_DISPOSITIVO), cookie: h.get("cookie") })?.id ?? "";
    const { data: puerta } = await supabase.rpc("security_gate", { p_device: dispositivo }).single<PuertaDeDispositivo>();
    return <NotificationCenter me={me} config={[]} estado="ok" soloApps={appsEnElTelefono(puerta ?? null, h.get("user-agent"))} />;
  }

  const [cobertura, a, c] = await Promise.all([
    leeCoberturaDeTardanzas(supabase),
    supabase.from("avisos_config").select("fila, categoria, titulo_en, titulo_es, encendido, controlable, nota"),
    supabase.from("avisos_config_celdas").select("fila, columna, kinds, campana, push"),
  ]);
  const falta = (e: { code?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205");
  if (falta(a.error) || falta(c.error)) return <NotificationCenter me={me} config={SEMILLA_DE_AVISOS as RenglonDeAviso[]} estado="sin-migracion" cobertura={cobertura} />;
  if (a.error || c.error) return <NotificationCenter me={me} config={[]} estado="error" cobertura={cobertura} />;
  return <NotificationCenter me={me} config={renglonesDeLaBase(a.data ?? [], c.data ?? [])} estado="ok" cobertura={cobertura} />;
}
