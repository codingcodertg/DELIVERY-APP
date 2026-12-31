import { createClient } from "@/lib/supabase/client";
import { ErrorDeChat, type CodigoDeError } from "./contrato";
import { API_REPORTE, type AccionDeReporte, type PersonaReportable, type RenglonDeReporte, type Reporte } from "./reportes";
import { reportesDeMemoria } from "./reportes-memoria";
import { TEXTO_DEL_ERROR, traduceError } from "./servidor/errores";

/**
 * De dónde salen los reportes de órdenes (476). Leer es una función de la base con la sesión de quien mira, que contesta solo a los
 * miembros del canal; lo que cambia algo pasa por la ruta, que además avisa en vivo a los demás.
 */
export interface FuenteDeReportes {
  /** El canal, si soy miembro. null: no lo soy, o la base no tiene la 476; entonces no se enseña nada de esto. */
  canal(): Promise<string | null>;
  /** A quién puedo reportar yo. */
  gente(): Promise<PersonaReportable[]>;
  /** Por el id del reporte, el de su tarjeta o el del mensaje que lo pidió. */
  ver(ids: readonly string[]): Promise<Reporte[]>;
  lista(f: { desde?: string; hasta?: string; pendientes?: boolean }): Promise<RenglonDeReporte[]>;
  hace(a: AccionDeReporte): Promise<void>;
}

type Contestacion = { data: unknown; error: { code?: string; message?: string } | null };
async function pide<T>(llama: (b: ReturnType<typeof createClient>) => PromiseLike<Contestacion>): Promise<T> {
  let r: Contestacion;
  try { r = await llama(createClient()); } catch { throw new ErrorDeChat("sin-conexion"); }
  if (r.error) throw new ErrorDeChat(traduceError(r.error).codigo);
  return r.data as T;
}
const deSupabase = (): FuenteDeReportes => ({
  async canal() {
    try { return (await pide<string | null>((b) => b.rpc("chat_reportes_canal_id"))) ?? null; }
    catch (e) { if ((e as { codigo?: CodigoDeError }).codigo === "no-disponible") return null; throw e; }
  },
  gente: async () => (await pide<PersonaReportable[] | null>((b) => b.rpc("chat_reportes_gente"))) ?? [],
  ver: async (ids) => (await pide<Reporte[] | null>((b) => b.rpc("chat_reportes_ver", { p_ids: [...ids] }))) ?? [],
  lista: async (f) => (await pide<RenglonDeReporte[] | null>((b) => b.rpc("chat_reportes_lista", { p_desde: f.desde ?? null, p_hasta: f.hasta ?? null, p_pendientes: !!f.pendientes }))) ?? [],
  async hace(a) {
    let r: Response;
    try { r = await fetch(API_REPORTE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(a), signal: AbortSignal.timeout?.(20_000) }); } catch { throw new ErrorDeChat("sin-conexion"); }
    if (r.ok) return;
    const c = ((await r.json().catch(() => null)) as { codigo?: unknown } | null)?.codigo;
    throw new ErrorDeChat(typeof c === "string" && Object.hasOwn(TEXTO_DEL_ERROR, c) ? (c as CodigoDeError) : "sin-conexion");
  },
});

let unica: FuenteDeReportes | null = null;
export function fuenteDeReportes(): FuenteDeReportes {
  if (!unica) unica = process.env.NEXT_PUBLIC_LOCAL_MODE === "true" ? reportesDeMemoria() : deSupabase();
  return unica;
}
