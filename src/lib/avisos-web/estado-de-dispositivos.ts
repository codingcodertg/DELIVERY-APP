import { idDeDispositivoValido } from "@/lib/security/reglas";

/**
 * En qué dispositivo de Security está cada registro de avisos, y si se le puede mandar AHORA. Se mira en cada envío
 * (`repartePush`, por donde pasan todos), así que una fila que sobre no enseña nada: borrarlas es limpieza.
 *
 * El id va en la propia fila, sin una columna nueva: en el fragmento del `endpoint` web (`#web.<id>`, `#android.<id>`) y en
 * `device_tokens.platform` (`android.<id>`), que solo escribe el servidor. Las filas de antes no lo llevan.
 */
export const marcaDeLaApp = (dispositivo: string) => "android." + dispositivo;

/** El id que lleva una marca (`web.<id>`), o null. */
export function idDeLaMarca(marca: string | null | undefined): string | null {
  const id = (marca ?? "").split(".").slice(1).join(".");
  return idDeDispositivoValido(id) ? id : null;
}

/**
 *  · entero: Security lo conoce y no está revocado.
 *  · neutro: el registro no lleva id, o Security no tiene ese dispositivo. El chat sale sin su texto; las órdenes y rutas, como
 *    siempre: un teléfono bueno de los de antes no se queda sin ellas.
 *  · generico: lleva id y no se pudo leer su estado. Podría estar revocado: sale `AVISO_GENERICO`, sea del tipo que sea.
 *  · nada: revocado.
 */
export type Trato = "entero" | "neutro" | "generico" | "nada";
export const AVISO_GENERICO = { title: "iFloor", body: "You have a new notification · Tienes un aviso nuevo" };

const LIMITE_MS = 1500;
async function leeEstados(ids: string[]): Promise<Map<string, string> | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return null;
  try {
    const r = await fetch(`${url}/rest/v1/security_devices?select=id,status&id=in.(${ids.join(",")})`, {
      headers: { apikey: llave, Authorization: `Bearer ${llave}` }, cache: "no-store", signal: AbortSignal.timeout(LIMITE_MS),
    });
    return r.ok ? new Map(((await r.json()) as { id: string; status: string }[]).map((d) => [d.id, d.status])) : null;
  } catch {
    return null;
  }
}

/** Una lectura por envío, por la llave primaria (dos si la primera falla), y ninguna si no hay ids. Nunca lanza. */
export async function tratoDeCada(ids: (string | null)[]): Promise<(id: string | null) => Trato> {
  const buenos = [...new Set(ids.filter((x): x is string => !!x))];
  const estados = buenos.length ? (await leeEstados(buenos)) ?? (await leeEstados(buenos)) : new Map<string, string>();
  if (!estados) console.error("[push] no se pudo leer el estado de los dispositivos: sale el aviso genérico");
  return (id) => {
    if (!id) return "neutro";
    if (!estados) return "generico";
    const s = estados.get(id);
    return s === "revoked" ? "nada" : s === "approved" || s === "pending" ? "entero" : "neutro";
  };
}
