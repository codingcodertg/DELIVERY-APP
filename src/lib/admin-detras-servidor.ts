import "server-only";
import { cookies } from "next/headers";
import { createAdminClient } from "./supabase/admin";
import type { requireUser } from "./api-auth";
import { COOKIE_RETORNO, desempaquetar } from "./impersonation-cookie";
import { EVENTO_ENTRAR } from "./impersonation";
import { MARGEN_ANTES_MS, MARGEN_DESPUES_MS, decideQuienEstaDetras, horaDeEntrarComo, type FilaDeEntrada } from "./admin-detras";

type Sesion = Extract<Awaited<ReturnType<typeof requireUser>>, { ok: true }>;

export type QuienDeVerdad =
  | { tipo: "normal" }
  | { tipo: "dudoso" }
  | { tipo: "admin"; id: string; nombre: string | null; correo: string | null; /** En quién está: el nombre, de la base. */ como: string };

/**
 * Quién escribe de verdad, con lo que el servidor puede comprobar (ver `admin-detras.ts`). Nada de lo que mande el
 * navegador cuenta. `auth` viene de `requireUser`, que ya validó la sesión contra Supabase.
 */
export async function quienEscribeDeVerdad(auth: Sesion): Promise<QuienDeVerdad> {
  const { data: { session } } = await auth.supabase.auth.getSession();
  const horaMs = session?.user?.id === auth.user.id ? horaDeEntrarComo(session.access_token) : null;
  if (horaMs === null) return { tipo: "normal" };

  const guardado = desempaquetar((await cookies()).get(COOKIE_RETORNO)?.value ?? null);
  try {
    const admin = createAdminClient();
    const { data: filas, error } = await admin.from("security_events").select("actor_id, created_at")
      .eq("kind", EVENTO_ENTRAR).eq("target_id", auth.user.id)
      .gte("created_at", new Date(horaMs - MARGEN_ANTES_MS).toISOString())
      .lte("created_at", new Date(horaMs + MARGEN_DESPUES_MS).toISOString());
    if (error) return { tipo: "dudoso" };
    const entradas = (filas ?? []) as FilaDeEntrada[];
    const ids = [...new Set([auth.user.id, ...entradas.map((f) => f.actor_id).filter((x): x is string => !!x)])];
    const { data: perfiles, error: e2 } = await admin.from("profiles").select("id, full_name, role").in("id", ids);
    if (e2) return { tipo: "dudoso" };
    const de = new Map(((perfiles ?? []) as { id: string; full_name: string | null; role: string | null }[]).map((p) => [p.id, p]));
    const r = decideQuienEstaDetras({
      horaMs, filas: entradas, rolDe: (id) => de.get(id)?.role,
      adminDeLaCookie: guardado?.comoId === auth.user.id ? guardado.adminId : null,
    });
    if (r.tipo !== "admin") return r;
    const { data: cuenta } = await admin.auth.admin.getUserById(r.adminId);
    return {
      tipo: "admin", id: r.adminId, nombre: de.get(r.adminId)?.full_name?.trim() || null, correo: cuenta?.user?.email ?? null,
      como: de.get(auth.user.id)?.full_name?.trim() || auth.user.email || "?",
    };
  } catch {
    return { tipo: "dudoso" };
  }
}
