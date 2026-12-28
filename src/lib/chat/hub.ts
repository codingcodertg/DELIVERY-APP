import { createClient } from "@/lib/supabase/client";
import type { ClaveDeBot } from "./bot";
import { ErrorDeChat, type CodigoDeError } from "./contrato";
import { hubDeMemoria } from "./hub-memoria";
import { traduceError } from "./servidor/errores";

/** Los canales que lleva el hub y los avisos que publica iFloor (migración 455), vistos por un admin. La base lo comprueba en cada llamada. */
export interface BotDelHub { clave: ClaveDeBot; activo: boolean; encendido_en: string | null; error: string | null; error_en: string | null; ultimo_en: string | null }
export interface CanalDelHub {
  clave: string; nombre: string; tiendas: string[];
  /** null: todavía no existe. */
  conversacion_id: string | null;
  archivado: boolean; miembros: number;
  /** Quién entraría y quién saldría si se aplica ahora (ids). */
  entran: string[]; salen: string[];
}
export interface EstadoDelHub {
  bots: BotDelHub[]; canales: CanalDelHub[]; tiendas_sin_gente: string[];
  /** Personas sin tienda en su perfil: fuera hasta que un admin las ponga a mano. */
  sin_tienda: string[];
  /** Personas remotas según RR. HH., sin los admins (que van en todos): no van a ningún canal de tienda. */
  remotos: string[];
  /** Resume lo que se está viendo. Al aplicar se devuelve: si algo cambió, la base no hace nada. */
  huella: string;
}
export interface FuenteDelHub {
  /** null: la base todavía no tiene la 455, y no se enseña nada. */
  estado(): Promise<EstadoDelHub | null>;
  /** Crea los canales que falten y pone la gente al día. «no-valido»: la lista cambió desde que se vio. */
  aplicaCanales(huella: string): Promise<void>;
  cambiaBots(cambios: Partial<Record<ClaveDeBot, boolean>>): Promise<void>;
}

type Respuesta = { data: unknown; error: { code?: string; message?: string } | null };
async function pide<T>(llama: (base: ReturnType<typeof createClient>) => PromiseLike<Respuesta>): Promise<T> {
  let r: Respuesta;
  try { r = await llama(createClient()); } catch { throw new ErrorDeChat("sin-conexion"); }
  if (r.error) throw new ErrorDeChat(traduceError(r.error).codigo);
  return r.data as T;
}
const deSupabase = (): FuenteDelHub => ({
  async estado() {
    try { return await pide<EstadoDelHub>((b) => b.rpc("chat_admin_hub")); }
    catch (e) { if ((e as { codigo?: CodigoDeError }).codigo === "no-disponible") return null; throw e; }
  },
  aplicaCanales: (huella) => pide((b) => b.rpc("chat_admin_hub_canales", { p_huella: huella })),
  cambiaBots: (cambios) => pide((b) => b.rpc("chat_admin_bots", { p_cambios: cambios })),
});

let unica: FuenteDelHub | null = null;
export function fuenteDelHub(): FuenteDelHub {
  if (!unica) unica = process.env.NEXT_PUBLIC_LOCAL_MODE === "true" ? hubDeMemoria() : deSupabase();
  return unica;
}

/** Cuántas personas entran y salen en total, y cuántos canales faltan por crear. */
export function pendiente(h: Pick<EstadoDelHub, "canales">): { crear: number; entran: number; salen: number } {
  return {
    crear: h.canales.filter((c) => !c.conversacion_id).length,
    entran: h.canales.reduce((n, c) => n + c.entran.length, 0), salen: h.canales.reduce((n, c) => n + c.salen.length, 0),
  };
}
