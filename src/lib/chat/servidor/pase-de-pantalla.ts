import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { CADUCA_MS } from "../pantalla";

/**
 * Los dos pases de compartir pantalla. No se guarda nada: el servidor firma lo que él mismo puso y lo reconoce al volver.
 *
 * - TURNO: lo tiene quien presenta. Dice de quién es la sesión y desde cuándo, y se renueva en cada latido. Sin renovar durante
 *   `CADUCA_MS` pierde la antigüedad: quien se guarde uno viejo no puede volver a usarlo para quitarle el sitio a otro.
 * - RELEVO: viaja a los miembros en cada `abierta` y vale `CADUCA_MS`: tener uno es haber recibido un latido hace un momento.
 */
export interface Turno { c: string; s: string; q: string; p: string; d: number }
interface Carga extends Turno { k: "turno" | "relevo"; r: number }
const DIA_MS = 24 * 60 * 60 * 1000;

/** null: sin la llave del servidor no se firma ni se acepta nada. */
function firma(carga: string): Buffer | null {
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return llave ? createHmac("sha256", "chat-pantalla:" + llave).update(carga).digest() : null;
}
function sella(x: Carga): string | null {
  const carga = Buffer.from(JSON.stringify(x)).toString("base64url"), f = firma(carga);
  return f && carga + "." + f.toString("base64url");
}
function abre(pase: string, k: Carga["k"], edadMaxima: number, ahora: number): Carga | null {
  const [carga, f, sobra] = pase.split(".");
  const bien = carga ? firma(carga) : null, dada = Buffer.from(f ?? "", "base64url");
  if (!bien || sobra !== undefined || dada.length !== bien.length || !timingSafeEqual(dada, bien)) return null;
  try {
    const x = JSON.parse(Buffer.from(carga, "base64url").toString()) as Carga;
    return x.k === k && ahora - x.r <= edadMaxima ? x : null;
  } catch { return null; }
}

/** El turno que toca: uno nuevo, o el mismo si el pase es de esta persona, esta conversación y esta página. null: no es suyo. */
export function turnoDe(pase: string | undefined, yo: string, c: string, p: string, ahora = Date.now()): Turno | null {
  if (!pase) return { c, s: randomUUID(), q: yo, p, d: ahora };
  const x = abre(pase, "turno", DIA_MS, ahora);
  if (!x || x.q !== yo || x.c !== c || x.p !== p) return null;
  return { c, s: x.s, q: yo, p, d: ahora - x.r <= CADUCA_MS ? x.d : ahora };
}
export function pasesDe({ c, s, q, p, d }: Turno, ahora = Date.now()): { pase: string; relevo: string } | null {
  const pase = sella({ k: "turno", c, s, q, p, d, r: ahora }), relevo = sella({ k: "relevo", c, s, q, p, d, r: ahora });
  return pase && relevo ? { pase, relevo } : null;
}
/** La sesión que cierra su dueño. Vale aunque lleve rato sin latir. */
export function sesionPropia(pase: string, yo: string, c: string, ahora = Date.now()): string | null {
  const x = abre(pase, "turno", DIA_MS, ahora);
  return x && x.q === yo && x.c === c ? x.s : null;
}
/** Quién comparte ahora mismo en `c`, según el pase que llegó con su último latido. */
export function quienComparte(pase: string, c: string, ahora = Date.now()): string | null {
  const x = abre(pase, "relevo", CADUCA_MS, ahora);
  return x && x.c === c ? x.q : null;
}
