"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { borraDelDispositivo, borraSusAparatos, personasConLaApp } from "@/lib/avisos-web/servidor";
import type { EstadoDeDispositivo, TipoDeDispositivo } from "@/lib/security/reglas";

/**
 * Lo que el admin hace en Security (D-811). Con SU sesión, no con la llave de servicio: la RLS de la 229 es la que
 * decide, y aquí solo se comprueba el rol para contestar con un mensaje en vez de con cero filas.
 */
/** El demo (D-931) no escribe en ningún sitio: cada acción contesta con este aviso en vez de tocar la base. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

async function admin() {
  if (LOCAL_MODE) return { ok: false as const, message: "Not available in the demo." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, message: "Not signed in." };
  const { data: p } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (p?.role !== "admin") return { ok: false as const, message: "Only an admin can change security." };
  return { ok: true as const, supabase, user };
}

/** `ok` con `message`: se hizo, con una advertencia. */
type R = { ok: true; message?: string } | { ok: false; message: string };

/** La revocación va primero y no depende de esto: si no se pudieron quitar las notificaciones, se advierte. */
const conAviso = (quitadas: boolean) => (quitadas ? {} : { message: "Done, but notifications could not be removed from the device. · Hecho, pero no se pudieron quitar las notificaciones del dispositivo." });

/** Aprobar (con nombre), revocar o volver a pendiente. Siempre queda quién y cuándo. */
export async function cambiaEstadoDeDispositivo(id: string, estado: Exclude<EstadoDeDispositivo, "none">, label?: string): Promise<R> {
  const a = await admin();
  if (!a.ok) return a;
  const ahora = new Date().toISOString();
  const parche: Record<string, unknown> = { status: estado };
  if (estado === "approved") Object.assign(parche, { approved_by: a.user.id, approved_at: ahora, revoked_by: null, revoked_at: null });
  if (estado === "revoked") Object.assign(parche, { revoked_by: a.user.id, revoked_at: ahora });
  if (label !== undefined) parche.label = label.trim() || null;
  const { error, data } = await a.supabase.from("security_devices").update(parche).eq("id", id).select("id");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "The database refused the change." };
  revalidatePath("/security");
  return { ok: true, ...(estado === "revoked" ? conAviso(await borraDelDispositivo(id)) : {}) };
}

/** Aprobar VARIOS dispositivos de un tiro (D-940, selección en bloque en la tabla). Una sola escritura con `.in`,
 *  la misma RLS y el mismo rastro (quién y cuándo) que aprobar uno. Devuelve cuántos quedaron aprobados. */
export async function apruebaDispositivos(ids: string[]): Promise<{ ok: true; aprobados: number } | { ok: false; message: string }> {
  const a = await admin();
  if (!a.ok) return a;
  const limpias = [...new Set(ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (limpias.length === 0) return { ok: true, aprobados: 0 };
  const ahora = new Date().toISOString();
  // Solo aprueba los que SIGUEN pendientes: si uno se revocó entre que se marcó y se envió (TOCTOU), no se
  // «re-aprueba» sin querer. Re-aprobar un revocado es una acción aparte, con su propio botón por fila.
  const { error, data } = await a.supabase.from("security_devices")
    .update({ status: "approved", approved_by: a.user.id, approved_at: ahora, revoked_by: null, revoked_at: null })
    .in("id", limpias).eq("status", "pending").select("id");
  if (error) return { ok: false, message: error.message };
  revalidatePath("/security");
  return { ok: true, aprobados: data?.length ?? 0 };
}

/** El nombre y el tipo: «Sales McAllen 1», computadora o teléfono. */
export async function renombraDispositivo(id: string, label: string, kind: TipoDeDispositivo, notes?: string): Promise<R> {
  const a = await admin();
  if (!a.ok) return a;
  const { error, data } = await a.supabase.from("security_devices")
    .update({ label: label.trim() || null, kind, ...(notes !== undefined ? { notes: notes.trim() || null } : {}) }).eq("id", id).select("id");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "The database refused the change." };
  revalidatePath("/security");
  return { ok: true };
}

/**
 * Borrar un dispositivo que nunca se aprobó (ruido): sus filas de uso se van con él (on delete cascade). Uno revocado no se
 * borra: esa fila es lo único que recuerda que está revocado, y sin ella volvería como pendiente en cuanto se usara.
 */
export async function borraDispositivo(id: string): Promise<R> {
  const a = await admin();
  if (!a.ok) return a;
  const personas = await personasConLaApp(id);
  const { error, data } = await a.supabase.from("security_devices").delete().eq("id", id).eq("status", "pending").select("id");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "Only a pending device can be deleted. A revoked one stays on the list so it cannot come back. · Solo se borra un dispositivo pendiente. Uno revocado se queda en la lista para que no pueda volver." };
  revalidatePath("/security");
  return { ok: true, ...conAviso(await borraDelDispositivo(id, personas)) };
}

/**
 * D-828: cerrar TODAS las sesiones de una persona («perdió el teléfono», «sospecho de esa cuenta»). La RPC de la 236
 * borra sus filas de auth.sessions (los refresh tokens caen en cascada) y deja rastro en security_events. En cualquier
 * app que tuviera abierta, la siguiente petición la manda al login. Devuelve cuántas cerró.
 */
export async function cierraSesionesDe(userId: string): Promise<{ ok: true; cerradas: number; message?: string } | { ok: false; message: string }> {
  const a = await admin();
  if (!a.ok) return a;
  const { data, error } = await a.supabase.rpc("security_sign_out_user", { p_user: userId });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/security");
  return { ok: true, cerradas: Number(data ?? 0), ...conAviso(await borraSusAparatos(userId)) };
}

/** El interruptor. Encender es lo que activa la regla para todo el mundo; se deja quién y cuándo. */
/** D-826: la lista de excepciones de la web bloqueada (235): personas que entran por la web aunque su rol esté bloqueado. */
export async function cambiaExcepcionesWeb(ids: string[]): Promise<R> {
  const a = await admin();
  if (!a.ok) return a;
  const limpias = [...new Set(ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  const { error, data } = await a.supabase.from("security_policy")
    .update({ web_exempt: limpias, changed_by: a.user.id, changed_at: new Date().toISOString() }).eq("id", 1).select("id");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "The database refused the change (is migration 235 applied?)." };
  revalidatePath("/security");
  return { ok: true };
}

/** D-816: el interruptor de la web bloqueada (231). */
export async function cambiaPoliticaWeb(web_blocked: boolean): Promise<R> {
  const a = await admin();
  if (!a.ok) return a;
  const { error, data } = await a.supabase.from("security_policy")
    .update({ web_blocked, changed_by: a.user.id, changed_at: new Date().toISOString() }).eq("id", 1).select("id");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "The database refused the change (is migration 231 applied?)." };
  revalidatePath("/security");
  return { ok: true };
}

export async function cambiaPolitica(enforced: boolean): Promise<R> {
  const a = await admin();
  if (!a.ok) return a;
  const { error, data } = await a.supabase.from("security_policy")
    .update({ enforced, changed_by: a.user.id, changed_at: new Date().toISOString() }).eq("id", 1).select("id");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "The database refused the change (is migration 229 applied?)." };
  revalidatePath("/security");
  return { ok: true };
}
