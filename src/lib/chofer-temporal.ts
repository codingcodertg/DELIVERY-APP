/**
 * Chofer temporal o ruta sin chofer (D-NEXT). El dueño, 2026-12-30: «me sigue tratando a [un chofer temporal] como una ruta y no como un
 * driver». Los dos viven en `settings.route_buckets` y se distinguen SOLO por el nombre: el automático («Route 2», «Ruta 2»)
 * es una ruta que aún no tiene quién la lleve; cualquier otro es una PERSONA, un chofer sin cuenta en la app.
 *
 * Sin cuenta sigue sin tener «Mi ruta», avisos ni posición: nunca sale como alguien en línea.
 */

/** El nombre que pone «＋ Ruta» (`addBucket`): «Route N», y «Ruta N» por si se escribió a mano. */
const NOMBRE_DE_RUTA = /^(route|ruta)\s*#?\s*\d+$/i;
/** «Warehouse Pharr»: lo que propone «No fue este chofer» cuando la entregó el almacén. No es una persona ni una ruta. */
const NOMBRE_DE_ALMACEN = /^warehouse(\s|$)/i;

/** ¿Es una persona? Quien llama descarta antes a los choferes con cuenta: aquí solo se mira el nombre. */
export function esChoferTemporal(nombre: string | null | undefined): boolean {
  const n = (nombre ?? "").trim();
  return n !== "" && !NOMBRE_DE_RUTA.test(n) && !NOMBRE_DE_ALMACEN.test(n);
}

const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Los choferes temporales que se pueden elegir en un menú: los de la lista que no son un chofer con cuenta (ni de baja). */
export function choferesTemporales(rutas: readonly string[] | null | undefined, usuarios: readonly { full_name: string; role: string }[]): string[] {
  return (rutas ?? []).filter((n) => esChoferTemporal(n) && !usuarios.some((u) => u.role === "driver" && igual(u.full_name ?? "", n)))
    .sort((a, b) => a.localeCompare(b));
}

/** ¿Ese nombre ya lo lleva otro? También el de un chofer dado de baja, y sin mirar mayúsculas: las órdenes van por nombre, y
 *  dos con el mismo se mezclarían en una sola lista. */
export function nombreOcupado(nombre: string, rutas: readonly string[], choferes: readonly string[]): boolean {
  return [...rutas, ...choferes].some((x) => igual(x, nombre));
}
