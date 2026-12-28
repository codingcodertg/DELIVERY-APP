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
 *  · neutro: sin id, sin fila en Security, o no se pudo leer. El aviso sale, pero sin su texto privado: un teléfono bueno no se
 *    queda sin sus órdenes y rutas por esto.
 *  · nada: revocado.
 */
export type Trato = "entero" | "neutro" | "nada";

/** Una lectura por envío, por la llave primaria, y ninguna si no hay ids. Nunca lanza. */
export async function tratoDeCada(ids: (string | null)[]): Promise<(id: string | null) => Trato> {
  const buenos = [...new Set(ids.filter((x): x is string => !!x))];
  const estados = new Map<string, string>();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (buenos.length && url && llave) {
    try {
      const r = await fetch(`${url}/rest/v1/security_devices?select=id,status&id=in.(${buenos.join(",")})`, {
        headers: { apikey: llave, Authorization: `Bearer ${llave}` }, cache: "no-store", signal: AbortSignal.timeout(3000),
      });
      if (r.ok) for (const d of (await r.json()) as { id: string; status: string }[]) estados.set(d.id, d.status);
      else console.error("[push] no se pudo leer el estado de los dispositivos:", r.status);
    } catch (e) {
      console.error("[push] no se pudo leer el estado de los dispositivos:", (e as Error).name);
    }
  }
  return (id) => {
    const s = id ? estados.get(id) : undefined;
    return s === "revoked" ? "nada" : s === "approved" || s === "pending" ? "entero" : "neutro";
  };
}
