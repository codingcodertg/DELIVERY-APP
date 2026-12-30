import type { Delivery, Stage } from "@/lib/types";

/**
 * Qué día queda una orden entregada, y qué se limpia al entrar y salir de «entregada» (D-NEXT).
 *
 * El dueño, 2026-12-30: «si le marco como entregada que se marque en el dia que estaba programada no el dia que se puso
 * delivered». Cuando la marca la oficina (no el chofer con su cuenta), el día es el PROGRAMADO; sin fecha, o programada para
 * después, hoy. En la base lo decide `entregada_fija_fecha` (473); aquí se repite para que la pantalla diga lo mismo con y sin ella.
 *
 * La oficina no sabe a qué hora se entregó: `pod_delivered_at` queda vacío. Poner la hora del clic contaría la entrega como
 * tarde al chofer, y le encendería el GPS como si hubiera trabajado hoy. Quién y cuándo la marcó está en el historial.
 */

/** ¿La marca alguien que no es el chofer con su cuenta? Con el rol de VERDAD, no el de «Ver como»: es el que ve la base. */
export const marcaLaOficina = (rolReal: string | null | undefined): boolean => !!rolReal && rolReal !== "driver";

/** El día que queda al marcar entregada desde la oficina: el programado si ya llegó; si no hay o es futuro, hoy. */
export function diaAlMarcarEntregada(programada: string | null | undefined, hoy: string): string {
  const dia = (programada ?? "").slice(0, 10);
  return dia && dia <= hoy ? dia : hoy;
}

/**
 * Lo que la escritura de la etapa tiene que vaciar:
 *   - al SALIR de entregada (deshacer): la hora de la entrega y la dirección donde se dejó. Con la hora vieja puesta, volver a
 *     entregarla la mandaba a su primer día. También su puesto a mano, que solo el admin puede tocar (340).
 *   - al marcarla la oficina sin hora propia: la hora que hubiera de una entrega deshecha antes de este arreglo.
 * Firma, quien recibió, fotos y GPS se quedan: son la constancia de lo que pasó (D-361).
 */
export function loQueSeVacia(
  actual: Partial<Delivery> | null | undefined, etapa: Stage, extra: Partial<Delivery> | null | undefined, rolReal: string | null | undefined,
): Partial<Delivery> {
  if (!actual) return {};
  const vacia: Partial<Delivery> = {};
  const pon = (k: "pod_delivered_at" | "delivered_address" | "done_sort_at" | "delivery_date") => { if (actual[k] != null && !(extra && k in extra)) vacia[k] = null; };
  if (actual.stage === "delivered" && etapa !== "delivered") {
    pon("pod_delivered_at");
    pon("delivered_address");
    if (actual.customer_pickup) pon("delivery_date"); // 474: sin día hasta que la recojan
    if (rolReal === "admin") pon("done_sort_at");
  } else if (etapa === "delivered" && actual.stage !== "delivered" && marcaLaOficina(rolReal)) pon("pod_delivered_at");
  return vacia;
}

/** El cliente de Supabase, lo justo. */
interface Base {
  leeDia: () => PromiseLike<{ data: { delivery_date?: string | null } | null; error: unknown }>;
  ponDia: (dia: string) => PromiseLike<{ data: unknown[] | null; error: unknown }>;
}

/**
 * Tras marcarla la oficina: deja la orden en `dia` y contesta en cuál quedó. Con la 473 la base ya lo puso y aquí solo se
 * lee. Sin ella, la base la movió a hoy y se corrige con otra escritura, que funciona porque no lleva hora de entrega; con
 * hora (la oficina llenó la prueba de entrega) la regla vieja la devolvería, así que no se intenta.
 */
export async function dejaEnSuDia(base: Base, dia: string, conHora: boolean): Promise<string> {
  try {
    const { data, error } = await base.leeDia();
    if (error || !data?.delivery_date) return dia;
    const queda = data.delivery_date.slice(0, 10);
    if (queda === dia || conHora) return queda;
    const r = await base.ponDia(dia);
    return !r.error && r.data?.length ? dia : queda;
  } catch {
    return dia; // sin señal: la etapa ya se guardó; la próxima carga dirá el día
  }
}
