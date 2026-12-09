import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { UserRole } from "@/lib/types";
import { ProfileReadError } from "@/components/ProfileReadError";
import { estadoDeLectura, puedeVerDetalle } from "@/lib/profile-read";
import { PERFIL_DEMO } from "@/lib/home/demo-data";
import { MATRIZ_DE_LA_JUNTA, renglonesDeLaBase, SEMILLA_DE_AVISOS, type RenglonDeAviso } from "@/lib/avisos-config";
import { NotificationCenter } from "./NotificationCenter";

export const metadata: Metadata = { title: "Notification Center" };
export const dynamic = "force-dynamic";

/** El demo (`NEXT_PUBLIC_LOCAL_MODE`): sin base; la persona del demo (admin) y la matriz sembrada, editable en memoria. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/**
 * Notification Center (D-NEXT, 2026-12-08): la app de avisos del hub, SOLO para el admin (el dueño, 2026-12-08).
 * Quien no es admin vuelve al hub. El admin ve «My notifications» y
 * «Settings» (la matriz del Excel, con su switch general y campana/push por puesto). La configuración se lee aquí con
 * la sesión (RLS de la 387: la leen los autenticados, la escribe el admin). Sin la 387, la pantalla lo dice y enseña la
 * semilla (lo que el código manda hoy) sin dejar guardar.
 */
export default async function NotificacionesPage() {
  if (LOCAL_MODE) {
    if (PERFIL_DEMO.role !== "admin") redirect("/home");
    return <NotificationCenter me={{ id: PERFIL_DEMO.id, role: PERFIL_DEMO.role, module_access: PERFIL_DEMO.module_access ?? null, nombre: PERFIL_DEMO.full_name }}
      config={MATRIZ_DE_LA_JUNTA as RenglonDeAviso[]} estado="demo" />;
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

  // El dueño, 2026-12-08: «notification center solo es para admin ahora». Los demás se quedan con su campana.
  if (role !== "admin") redirect("/home");

  const [a, c] = await Promise.all([
    supabase.from("avisos_config").select("fila, categoria, titulo_en, titulo_es, encendido, controlable, nota"),
    supabase.from("avisos_config_celdas").select("fila, columna, kinds, campana, push"),
  ]);
  const falta = (e: { code?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205");
  if (falta(a.error) || falta(c.error)) return <NotificationCenter me={me} config={SEMILLA_DE_AVISOS as RenglonDeAviso[]} estado="sin-migracion" />;
  if (a.error || c.error) return <NotificationCenter me={me} config={[]} estado="error" />;
  return <NotificationCenter me={me} config={renglonesDeLaBase(a.data ?? [], c.data ?? [])} estado="ok" />;
}
