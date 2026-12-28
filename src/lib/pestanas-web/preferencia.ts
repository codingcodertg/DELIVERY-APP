import { filaDelHub } from "@/lib/entrada-al-app";
import { CLAVE_AQUI, CLAVE_ENCENDIDAS } from "./estado";
import type { ClienteDePrefs } from "@/lib/user-prefs";

/**
 * El interruptor de las pestañas, por persona: `pestanas` en la fila `hub_order` de `user_prefs`, junto a `modules` y
 * `entrada` (sin migración). El navegador guarda una copia porque hay que decidir antes de pintar.
 */
export const encendidasEnLaFila = (valor: unknown): boolean =>
  !!valor && typeof valor === "object" && (valor as Record<string, unknown>).pestanas === true;

/** `null`: no se pudo leer. */
export async function leePestanas(supabase: ClienteDePrefs, userId: string): Promise<boolean | null> {
  const fila = await filaDelHub(supabase, userId);
  return fila ? encendidasEnLaFila(fila) : null;
}

export async function guardaPestanas(supabase: ClienteDePrefs, userId: string, encendidas: boolean): Promise<boolean> {
  const fila = await filaDelHub(supabase, userId);
  if (!fila) return false;
  const value = { ...fila };
  delete value.pestanas;
  if (encendidas) value.pestanas = true;
  try {
    const { data, error } = await supabase.from("user_prefs").upsert({ user_id: userId, key: "hub_order", value }, { onConflict: "user_id,key" }).select("user_id");
    return !error && !!data && data.length === 1;
  } catch { return false; }
}

/** La copia de este navegador. */
export function marcaEnEsteNavegador(que: "1" | "pausa" | null): void {
  try {
    if (que) localStorage.setItem(CLAVE_ENCENDIDAS, que); else localStorage.removeItem(CLAVE_ENCENDIDAS);
    if (que !== "1") sessionStorage.removeItem(CLAVE_AQUI);
  } catch { /* sin almacén no hay pestañas */ }
}

/** La última vuelta sola al marco. El marco la borra al abrirse: si llegó, no hay saltos que frenar. */
export const CLAVE_VUELTA = "rtg_pestanas_vuelta";
/** Lo que se espera tras una vuelta que no llegó: si el servidor sigue diciendo que no, la página no se queda dando saltos. */
export const ENTRE_VUELTAS_MS = 10 * 60_000;

type Vuelta = { local: Storage; sesion: Storage; ahora: number; libre: boolean; recarga: () => void };

/** En el inicio del hub, con la fila de la persona recién leída: este navegador se pone como ella eligió, también uno nuevo. */
export function comoEnLaFila(p: Vuelta & { fila: unknown }): boolean {
  if (!encendidasEnLaFila(p.fila)) {
    try { p.local.removeItem(CLAVE_ENCENDIDAS); } catch { /* sin almacén */ }
    return false;
  }
  return vuelveDeLaPausa(p, [null, "pausa"]);
}

/**
 * Se vuelve a estar en la cuenta propia de administrador: si las pestañas estaban en pausa, se regresa a ellas. Solo con la
 * página sin nada a medias (`libre`).
 */
export function vuelveDeLaPausa(p: Vuelta, desde: (string | null)[] = ["pausa"]): boolean {
  try {
    if (!desde.includes(p.local.getItem(CLAVE_ENCENDIDAS)) || !p.libre) return false;
    if (p.ahora - Number(p.sesion.getItem(CLAVE_VUELTA) ?? 0) < ENTRE_VUELTAS_MS) return false;
    p.sesion.setItem(CLAVE_VUELTA, String(p.ahora));
    p.local.setItem(CLAVE_ENCENDIDAS, "1");
  } catch { return false; }
  p.recarga();
  return true;
}
