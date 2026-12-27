import { cambiosEntre, type Cambio } from "./edicion-como-solicitud";
import type { Cliente } from "./reglas";

/**
 * Guardar un cliente sin pisar a otra persona (el mismo candado que las órdenes, `guardado-con-candado.ts`): el guardado lleva
 * el `updated_at` que tenía la ficha y solo entra si la fila sigue igual. Si cambió, no se escribe nada y se devuelve cómo está.
 */

/** No son datos que alguien escriba: los pone la base o la pantalla. */
const NO_CUENTAN = new Set(["updated_at", "updated_by", "rep_name", "rep2_name"]);

const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/** Vacío es vacío, y un instante es el mismo aunque venga con «Z» o con «+00:00». */
function normal(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string" && INSTANTE.test(v)) { const n = Date.parse(v); if (!Number.isNaN(n)) return String(n); }
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** Los campos que cambiaron entre la fila que tenía la ficha y la de ahora. Vacío: solo se movió la fecha, no se pisa a nadie. */
export function camposCambiados(antes: Cliente, ahora: Cliente): string[] {
  const a = antes as unknown as Record<string, unknown>, b = ahora as unknown as Record<string, unknown>;
  return Object.keys(b).filter((k) => !NO_CUENTAN.has(k) && normal(a[k]) !== normal(b[k]));
}

/** Lo mismo, con su rótulo y lo que había y lo que hay, para decírselo a quien guarda. El vendedor, por su nombre. */
export function cambiosDeOtraPersona(antes: Cliente, ahora: Cliente): Cambio[] {
  const de = (c: Cliente) => {
    const f = c as unknown as Record<string, unknown>;
    return Object.fromEntries(camposCambiados(antes, ahora).map((k) => [k, k === "rep_id" ? c.rep_name ?? f[k] : k === "rep2_id" ? c.rep2_name ?? f[k] : f[k]]));
  };
  return cambiosEntre(de(antes), de(ahora));
}
