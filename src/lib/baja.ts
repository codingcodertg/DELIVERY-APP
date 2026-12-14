// D-707 · Un dado de baja ya no sale en ninguna app.
// El dueño: «una vez se le da de baja, ya no tiene que volver a salir en ninguna de las aplicaciones».
//
// `public.profiles.left_at` (migración 205) copia la `date_left` del expediente de RR. HH. Nula = activo. Una fecha
// futura sigue activa hasta ese día: la baja cuenta desde el día que dice, en hora de Brownsville (D-632), no del
// aparato ni UTC. Esta es la ÚNICA regla; `estadoEmpleado` de RR. HH. la usa también.
//
// Qué se esconde y qué no: solo las listas y selectores de gente *actual* (elegir chofer, vendedor, contacto, a quién
// asignar). Lo histórico —el nombre del chofer de una orden vieja, una nómina de un periodo pasado— sigue buscando
// en la lista completa: por eso los proveedores cargan a todos y los selectores pasan por `soloActivos`.

import { hoyEnBrownsville } from "@/lib/recruiting/hora-de-brownsville";

/** ¿Está de baja hoy? `left_at` es «AAAA-MM-DD» o nula; `hoy`, el día de Brownsville. */
export function estaDadoDeBaja(leftAt: string | null | undefined, hoy: string = hoyEnBrownsville()): boolean {
  const fecha = (leftAt ?? "").trim().slice(0, 10);
  return fecha !== "" && fecha <= hoy;
}

/** Los que siguen activos hoy. */
export function soloActivos<T extends { left_at?: string | null }>(filas: readonly T[], hoy: string = hoyEnBrownsville()): T[] {
  return filas.filter((f) => !estaDadoDeBaja(f.left_at, hoy));
}

/**
 * 2026-12-14 (Maximo Garza): las tablas y rankings que se arman POR NOMBRE desde las órdenes (KPI de choferes,
 * puntualidad, el tablero) tampoco enseñan a quien ya está de baja. Se quita la fila si el nombre es de alguien de baja
 * y de ningún activo (dos personas con el mismo nombre: no se esconde al activo). Las órdenes no se tocan.
 */
export function sinLosDeBaja<T>(filas: readonly T[], nombreDe: (f: T) => string | null | undefined,
  users: readonly { full_name?: string | null; left_at?: string | null }[], hoy: string = hoyEnBrownsville()): T[] {
  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const activos = new Set(users.filter((u) => !estaDadoDeBaja(u.left_at, hoy)).map((u) => norm(u.full_name)));
  const deBaja = new Set(users.filter((u) => estaDadoDeBaja(u.left_at, hoy)).map((u) => norm(u.full_name)).filter((n) => n && !activos.has(n)));
  if (!deBaja.size) return [...filas];
  return filas.filter((f) => !deBaja.has(norm(nombreDe(f))));
}

/** El mismo filtro para PostgREST: `.or(filtroActivos())` deja fuera a quien ya está de baja hoy. */
export function filtroActivos(hoy: string = hoyEnBrownsville()): string {
  return `left_at.is.null,left_at.gt.${hoy}`;
}
