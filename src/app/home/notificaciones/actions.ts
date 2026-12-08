"use server";

import { createClient } from "@/lib/supabase/server";
import { COLUMNAS_DE_PUESTO } from "@/lib/avisos-config";

/**
 * Las escrituras del Notification Center (387). Doble puerta: aquí se comprueba que sea admin, y la RLS de la base
 * (`public.is_admin()`, columnas `encendido` / `campana` / `push` solamente) dice lo mismo.
 */
type Resultado = { ok: true } | { ok: false; error: string };

async function comoAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, error: "Sign in first" } as const;
  const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (data?.role !== "admin") return { supabase, error: "Only an admin can change notifications" } as const;
  return { supabase, error: null } as const;
}

export async function guardaRenglonDeAviso(fila: number, encendido: boolean): Promise<Resultado> {
  if (!Number.isInteger(fila) || typeof encendido !== "boolean") return { ok: false, error: "Bad request" };
  const { supabase, error } = await comoAdmin();
  if (error) return { ok: false, error };
  const r = await supabase.from("avisos_config").update({ encendido }).eq("fila", fila).eq("controlable", true).select("fila");
  if (r.error) return { ok: false, error: r.error.message };
  if (!r.data?.length) return { ok: false, error: "Not saved (row not found or not switchable)" };
  return { ok: true };
}

export async function guardaCeldaDeAviso(fila: number, columna: string, campana: boolean, push: boolean): Promise<Resultado> {
  if (!Number.isInteger(fila) || !(COLUMNAS_DE_PUESTO as readonly string[]).includes(columna) || typeof campana !== "boolean" || typeof push !== "boolean") {
    return { ok: false, error: "Bad request" };
  }
  const { supabase, error } = await comoAdmin();
  if (error) return { ok: false, error };
  const r = await supabase.from("avisos_config_celdas").update({ campana, push }).eq("fila", fila).eq("columna", columna).select("fila");
  if (r.error) return { ok: false, error: r.error.message };
  if (!r.data?.length) return { ok: false, error: "Not saved (cell not found or not switchable)" };
  return { ok: true };
}
