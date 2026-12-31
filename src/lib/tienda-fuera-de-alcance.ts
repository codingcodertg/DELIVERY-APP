import type { Profile } from "@/lib/types";
import { normalizaTienda, tiendasMarcadas, veTodasLasTiendas } from "@/lib/visibilidad-tienda";

/**
 * Una orden nueva de una tienda que quien la captura no tiene marcada en «Tiendas que ve» (131): la base la rechaza al
 * guardar. Aquí solo se AVISA antes, con el nombre de la tienda; quien decide sigue siendo la política de `deliveries`, así
 * que esto nunca impide guardar.
 */
type Yo = Pick<Profile, "role" | "visible_stores"> | null | undefined;
type Tiendas = { store?: string | null; pickup_name?: string | null; delivery_name?: string | null };

/** La tienda que falta (la que vende), o null si la orden queda a la vista de quien la captura. Mira lo mismo que la política. */
export function tiendaFueraDeAlcance(yo: Yo, orden: Tiendas): string | null {
  const vende = (orden.store ?? "").trim();
  if (!vende || veTodasLasTiendas(yo)) return null;
  const mias = new Set(tiendasMarcadas(yo).map(normalizaTienda));
  return [vende, orden.pickup_name, orden.delivery_name].some((x) => mias.has(normalizaTienda(x))) ? null : vende;
}

export function avisoTiendaFueraDeAlcance(tienda: string): { en: string; es: string } {
  return {
    en: `Your account doesn't have access to ${tienda}, so this order can't be saved. Ask an admin to add that store to your account.`,
    es: `Tu cuenta no tiene acceso a ${tienda}, así que esta orden no se va a poder guardar. Pide a un admin que agregue esa tienda a tu cuenta.`,
  };
}

/** El rechazo de la base al CREAR una orden, dicho en claro. Null si el error es otro. */
export function rechazoAlCrear(mensaje: string | null | undefined, yo: Yo, orden: Tiendas): { en: string; es: string } | null {
  if (!/row-level security policy for table "deliveries"/.test(mensaje ?? "")) return null;
  const tienda = tiendaFueraDeAlcance(yo, orden);
  return tienda ? avisoTiendaFueraDeAlcance(tienda) : {
    en: "Not saved: your account doesn't have access to the stores of this order. Ask an admin to check your stores.",
    es: "No se guardó: tu cuenta no tiene acceso a las tiendas de esta orden. Pide a un admin que revise tus tiendas.",
  };
}
