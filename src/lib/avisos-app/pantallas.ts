/**
 * Los avisos de Time Tracker no salen de la campana de Entregas: no tienen una fila que leer al tocarlos. El aviso dice cuál de
 * ESTAS pantallas abre, por su clave; la app de Android nunca recibe una dirección. Una clave que no esté aquí no abre nada.
 */
export const PANTALLAS = {
  tt: "/timetracker",
  "tt-en-vivo": "/timetracker/live",
  "tt-horas": "/timetracker/payroll",
  ajustes: "/home/personalizar",
  avisos: "/home/notificaciones",
  "tt-solicitudes": "/timetracker/team-requests",
} as const satisfies Record<string, string>;
export type Pantalla = keyof typeof PANTALLAS;

export const rutaDePantalla = (clave: unknown): string | null =>
  (typeof clave === "string" && Object.hasOwn(PANTALLAS, clave) ? PANTALLAS[clave as Pantalla] : null);

/** La clave de una dirección de Time Tracker; si no es ninguna de las de arriba, su portada. */
export const pantallaDeTt = (url: string | undefined): Pantalla =>
  (Object.keys(PANTALLAS) as Pantalla[]).find((k) => PANTALLAS[k] === url) ?? "tt";
