/**
 * Enlace directo a la ficha de un candidato: `/recruiting?candidato=<id>` (lo usa la extensión de Indeed, «Abrir perfil
 * en RTG Hub»). El id NO da acceso por sí mismo: la página sigue detrás del login y del permiso de Reclutamiento, y la
 * ficha solo se abre si ese candidato está en la lista que el usuario ya puede leer (RLS). Si no está, se avisa.
 */
export const PARAM_FICHA = "candidato";

const ID_VALIDO = /^[A-Za-z0-9-]{1,64}$/;

/** El id de candidato pedido en la URL (`?candidato=`), o null si no hay o no tiene forma de id. */
export function idDeFichaEnUrl(search: string): string | null {
  let v: string | null;
  try {
    v = new URLSearchParams(search).get(PARAM_FICHA);
  } catch {
    return null;
  }
  v = v?.trim() ?? null;
  return v && ID_VALIDO.test(v) ? v : null;
}

/** La misma búsqueda sin `candidato` (para limpiar la URL una vez abierta la ficha). */
export function sinParamFicha(search: string): string {
  const p = new URLSearchParams(search);
  p.delete(PARAM_FICHA);
  const s = p.toString();
  return s ? `?${s}` : "";
}
