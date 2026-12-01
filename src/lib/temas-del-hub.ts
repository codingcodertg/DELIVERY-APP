/* ---- Temas de temporada del hub (la página principal, /home) ----
 * El dueño (nov 2026): adornos de temporada SOLO en la página principal del hub, encima de lo que ya hay, sin mover
 * filas ni nada. Se encienden por fechas (huso del negocio, `ahoraDelNegocio`) y el admin tiene un interruptor de tres
 * posiciones: auto (por fechas), forzar encendido, apagado. Nadie lo apaga para sí mismo.
 *
 * Registro pequeño a propósito: hoy solo Navidad (1–25 dic, «fiesta»). Año Nuevo y los demás se añaden aquí con su
 * ventana de fechas y su componente. */

export type ModoDelTema = "auto" | "on" | "off";
export const MODOS_DEL_TEMA: readonly ModoDelTema[] = ["auto", "on", "off"];

export type IdDeTema = "navidad";

export type Tema = {
  id: IdDeTema;
  /** Ventana (inclusive) por mes y día, en el huso del negocio. */
  desde: { mes: number; dia: number };
  hasta: { mes: number; dia: number };
  es: string;
  en: string;
};

export const TEMAS: readonly Tema[] = [
  { id: "navidad", desde: { mes: 12, dia: 1 }, hasta: { mes: 12, dia: 25 }, es: "Navidad", en: "Christmas" },
];

/** Lo que el hub necesita para pintarse: qué tema y, para Navidad, cuántos días faltan (0 = es el día). */
export type TemaActivo = { id: IdDeTema; diasQueFaltan: number };

export function esModoDelTema(v: unknown): v is ModoDelTema {
  return typeof v === "string" && (MODOS_DEL_TEMA as readonly string[]).includes(v);
}

function partes(fecha: string): { anio: number; mes: number; dia: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!m) return null;
  return { anio: Number(m[1]), mes: Number(m[2]), dia: Number(m[3]) };
}

const clave = (mes: number, dia: number) => mes * 100 + dia;

/** El tema cuya ventana contiene `fecha` (yyyy-mm-dd del negocio), o null. */
export function temaPorFecha(fecha: string): Tema | null {
  const p = partes(fecha);
  if (!p) return null;
  const hoy = clave(p.mes, p.dia);
  return TEMAS.find((t) => hoy >= clave(t.desde.mes, t.desde.dia) && hoy <= clave(t.hasta.mes, t.hasta.dia)) ?? null;
}

/** Días hasta el 25 de diciembre desde `fecha` (yyyy-mm-dd); 0 el mismo día. Si ya pasó, hasta el del año siguiente. */
export function diasHastaNavidad(fecha: string): number {
  const p = partes(fecha);
  if (!p) return 0;
  const hoy = Date.UTC(p.anio, p.mes - 1, p.dia);
  let navidad = Date.UTC(p.anio, 11, 25);
  if (hoy > navidad) navidad = Date.UTC(p.anio + 1, 11, 25);
  return Math.round((navidad - hoy) / 86_400_000);
}

/** La regla entera: `off` apaga, `on` fuerza Navidad (el único tema que hay), `auto` sigue las fechas. */
export function temaActivo(fecha: string, modo: ModoDelTema = "auto"): TemaActivo | null {
  if (modo === "off") return null;
  const tema = modo === "on" ? TEMAS[0] : temaPorFecha(fecha);
  if (!tema) return null;
  return { id: tema.id, diasQueFaltan: diasHastaNavidad(fecha) };
}

/** Dónde se guarda el interruptor: una fila propia en `timetracker.settings` (la tabla de ajustes con `data jsonb` que
 *  ya existe), id `hub_theme`. No en la fila `app` de Time Tracker: su proveedor la reescribe entera al guardar. */
export const FILA_DEL_TEMA = "hub_theme";
/** En el demo (sin base) el interruptor vive en esta cookie. */
export const COOKIE_TEMA_DEMO = "rtg_tema_demo";
