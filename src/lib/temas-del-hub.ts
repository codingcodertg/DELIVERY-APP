/* ---- Temas de temporada del hub (la página principal, /home) ----
 * El dueño (nov 2026): adornos de temporada SOLO en la página principal del hub, encima de lo que ya hay, sin mover
 * filas ni nada. Se encienden por fechas (huso del negocio, `ahoraDelNegocio`) y el admin tiene un interruptor de tres
 * posiciones: auto (por fechas), forzar encendido, apagado. Nadie lo apaga para sí mismo.
 *
 * Registro pequeño a propósito: Navidad (1–25 dic) y Año Nuevo (26 dic – 5 ene, con cuenta regresiva hasta el 1), los dos «fiesta». Un tema más se añade aquí
 * con su ventana de fechas, y sus piezas en `components/hub/AdornosDelTema.tsx`. */

export type ModoDelTema = "auto" | "on" | "off";
export const MODOS_DEL_TEMA: readonly ModoDelTema[] = ["auto", "on", "off"];

export type IdDeTema = "navidad" | "ano-nuevo";

export type Tema = {
  id: IdDeTema;
  /** Ventana (inclusive) por mes y día, en el huso del negocio. Puede cruzar el fin de año (desde > hasta). */
  desde: { mes: number; dia: number };
  hasta: { mes: number; dia: number };
  es: string;
  en: string;
  emoji: string;
};

export const TEMAS: readonly Tema[] = [
  { id: "navidad", desde: { mes: 12, dia: 1 }, hasta: { mes: 12, dia: 25 }, es: "Navidad", en: "Christmas", emoji: "🎄" },
  { id: "ano-nuevo", desde: { mes: 12, dia: 26 }, hasta: { mes: 1, dia: 5 }, es: "Año Nuevo", en: "New Year", emoji: "🎉" },
];

/** Lo que el hub necesita para pintarse: qué tema y su dato. Navidad, cuántos días faltan (0 = es el día); Año Nuevo, el
 *  año que empieza y cuántos días faltan (0 = ya empezó). */
export type TemaActivo =
  | { id: "navidad"; diasQueFaltan: number; anio?: undefined }
  | { id: "ano-nuevo"; anio: number; diasQueFaltan: number };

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
  return TEMAS.find((t) => {
    const a = clave(t.desde.mes, t.desde.dia), b = clave(t.hasta.mes, t.hasta.dia);
    return a <= b ? hoy >= a && hoy <= b : hoy >= a || hoy <= b;
  }) ?? null;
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

/** El año que se celebra: el de la fecha hasta que cierra la ventana (5 de enero); después (forzado), el que viene. */
export function anioNuevo(fecha: string): number {
  const p = partes(fecha);
  if (!p) return 0;
  const { hasta } = TEMAS.find((t) => t.id === "ano-nuevo")!;
  return clave(p.mes, p.dia) <= clave(hasta.mes, hasta.dia) ? p.anio : p.anio + 1;
}

/** Días hasta el 1 de enero que se celebra; 0 desde ese día hasta que cierra la ventana. */
export function diasHastaAnioNuevo(fecha: string): number {
  const p = partes(fecha);
  if (!p) return 0;
  return Math.max(0, Math.round((Date.UTC(anioNuevo(fecha), 0, 1) - Date.UTC(p.anio, p.mes - 1, p.dia)) / 86_400_000));
}

/** La cuenta en vivo hacia el 1 de enero de `anio` a medianoche de Texas (en enero siempre es UTC-6). Con más de dos días se cuentan
 *  días; en los dos últimos corre al segundo: el 30, un día más horas, minutos y segundos (el dueño: «dice 2 días pero solo es 1»); el 31,
 *  sin el día y con la bola. `caida`: por dónde va la bola, 0 arriba y 1 abajo:
 *  baja despacio todo el día hasta 0,6 y el resto en el último minuto, como la de Times Square. */
export function cuentaDelAnio(anio: number, ahoraMs: number) {
  const DIA = 86_400_000, MIN = 60_000;
  const falta = Date.UTC(anio, 0, 1, 6) - ahoraMs;
  const s = Math.max(0, Math.ceil(falta / 1000));
  const caida = falta <= 0 ? 1 : falta >= DIA ? 0 : falta > MIN ? 0.6 * (1 - (falta - MIN) / (DIA - MIN)) : 0.6 + 0.4 * (1 - falta / MIN);
  return {
    llego: falta <= 0,
    enVivo: falta > 0 && falta <= 2 * DIA,
    /** La bola se queda encendida abajo la primera hora del año. */
    conBola: falta <= DIA && falta > -3_600_000,
    dias: Math.max(0, Math.ceil(falta / DIA)),
    /** Los días enteros que le quedan al reloj: 1 el 30, 0 el 31. */
    diasDelReloj: Math.floor(s / 86_400),
    horas: Math.floor(s / 3600) % 24, minutos: Math.floor(s / 60) % 60, segundos: s % 60,
    caida,
  };
}

/** Qué enseña «siempre encendido»: el tema de hoy o, si no toca ninguno, el próximo que empieza (dando la vuelta al año). */
export function temaForzado(fecha: string): Tema {
  const deHoy = temaPorFecha(fecha);
  const p = partes(fecha);
  if (deHoy || !p) return deHoy ?? TEMAS[0];
  const hoy = clave(p.mes, p.dia);
  // Lo que ya empezó este año pasa detrás de todo lo que falta.
  const turno = (t: Tema) => { const c = clave(t.desde.mes, t.desde.dia); return c > hoy ? c : c + 10_000; };
  return TEMAS.reduce((a, b) => (turno(b) < turno(a) ? b : a));
}

const MESES = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
};

/** La ventana de un tema, escrita: «Dec 1–25» / «1–25 dic». */
export function ventanaEnTexto({ desde, hasta }: Tema, lang: "en" | "es"): string {
  const dia = (f: Tema["desde"]) => (lang === "es" ? `${f.dia} ${MESES.es[f.mes - 1]}` : `${MESES.en[f.mes - 1]} ${f.dia}`);
  if (desde.mes !== hasta.mes) return `${dia(desde)} – ${dia(hasta)}`;
  return lang === "es" ? `${desde.dia}–${dia(hasta)}` : `${dia(desde)}–${hasta.dia}`;
}

/** La regla entera: `off` apaga, `on` fuerza el tema de hoy o el próximo, `auto` sigue las fechas. */
export function temaActivo(fecha: string, modo: ModoDelTema = "auto"): TemaActivo | null {
  if (modo === "off") return null;
  const tema = modo === "on" ? temaForzado(fecha) : temaPorFecha(fecha);
  if (!tema) return null;
  return tema.id === "navidad" ? { id: "navidad", diasQueFaltan: diasHastaNavidad(fecha) } : { id: "ano-nuevo", anio: anioNuevo(fecha), diasQueFaltan: diasHastaAnioNuevo(fecha) };
}

/** Dónde se guarda el interruptor: una fila propia en `timetracker.settings` (la tabla de ajustes con `data jsonb` que
 *  ya existe), id `hub_theme`. No en la fila `app` de Time Tracker: su proveedor la reescribe entera al guardar. */
export const FILA_DEL_TEMA = "hub_theme";
/** En el demo (sin base) el interruptor vive en esta cookie. */
export const COOKIE_TEMA_DEMO = "rtg_tema_demo";
