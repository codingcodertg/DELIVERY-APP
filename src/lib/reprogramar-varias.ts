/**
 * «📅 Reprogramar» VARIAS a la vez desde el Gestor de Rutas (D-994). Roberto, 2026-11-11 (Gestor → Rutas): «Would like to be
 * able to reschedule multiple at a time». El 📅 de cada fila (D-500) hacía una por una. Ahora, con varias marcadas, una sola
 * fecha nueva (o «Fecha pendiente», D-972) para todas; las que no se pueden se saltan y se dice por qué.
 *
 * La regla de quién puede es la MISMA de una sola (`puedeReprogramar`): entregada o anulada no; lo demás según el rol.
 */
import { MINIMO_NOTA_REPROGRAMAR, puedeReprogramar } from "./reprogramar-orden";

export interface ParaReprogramar {
  id: string;
  stage: string;
  delivery_date?: string | null;
}

export type MotivoDeNoReprogramar = "etapa" | "misma_fecha";

/** Cuáles de las marcadas se reprograman a `fecha` (`null` = «Fecha pendiente», sin día) y cuáles se saltan, con su motivo. */
export function separaParaReprogramar<T extends ParaReprogramar>(
  marcadas: readonly T[], fecha: string | null, rol: string | null | undefined, esSuya: (d: T) => boolean = () => false,
): { pueden: T[]; saltadas: { d: T; motivo: MotivoDeNoReprogramar }[] } {
  const pueden: T[] = [];
  const saltadas: { d: T; motivo: MotivoDeNoReprogramar }[] = [];
  for (const d of marcadas) {
    if (!puedeReprogramar(rol, d.stage, esSuya(d))) saltadas.push({ d, motivo: "etapa" });
    else if ((d.delivery_date || null) === fecha) saltadas.push({ d, motivo: "misma_fecha" });
    else pueden.push(d);
  }
  return { pueden, saltadas };
}

/**
 * ¿La nota sirve? La MISMA regla que la base (173, `reprogramar_orden`): 3 letras o más tras juntar espacios. El
 * 2026-12-06 el formulario aceptaba 1 letra y la base rechazaba todas («Reprogramadas 0 … 5 no se pudieron guardar»).
 */
export const notaValidaParaVarias = (nota: string): boolean => nota.trim().replace(/\s+/g, " ").length >= MINIMO_NOTA_REPROGRAMAR;

/** El motivo legible de un rechazo de la base (173); lo que no se reconoce se deja tal cual. */
export function motivoDeRechazo(mensaje: string, lang: "en" | "es"): string {
  const m = mensaje.replace(/^Error:\s*/, "");
  const tabla: [RegExp, string, string][] = [
    [/REPROGRAMAR_SIN_NOTA/, "the reason is too short (3 letters or more)", "el motivo es muy corto (3 letras o más)"],
    [/REPROGRAMAR_NO_PERMITIDO/, "your role can't reschedule it in this stage", "su rol no puede reprogramarla en esta etapa"],
    [/REPROGRAMAR_FECHA_PASADA/, "the date is in the past", "la fecha ya pasó"],
    [/REPROGRAMAR_MISMA_FECHA/, "it already has that date", "ya tiene esa fecha"],
    [/REPROGRAMAR_NO_EXISTE/, "the order no longer exists", "la orden ya no existe"],
    [/REPROGRAMAR_SIN_SESION/, "you are signed out", "su sesión se cerró"],
  ];
  const t = tabla.find(([re]) => re.test(m));
  return t ? (lang === "es" ? t[2] : t[1]) : m || (lang === "es" ? "error desconocido" : "unknown error");
}

/** El aviso al terminar: cuántas se movieron, cuántas fallaron (y POR QUÉ cada una) y cuántas se saltaron. */
export function resumenDeReprogramarVarias(
  n: { movidas: number; fallidas: number; porEtapa: number; mismaFecha: number; fallos?: { orden: string; en: string; es: string }[] }, destino: string | null,
): { en: string; es: string } {
  const a = destino ? { en: `to ${destino}`, es: `al ${destino}` } : { en: "to Pending Delivery Date", es: "a Fecha pendiente" };
  const en = [`Rescheduled ${n.movidas} ${a.en}.`];
  const es = [`Reprogramadas ${n.movidas} ${a.es}.`];
  if (n.fallidas) {
    const f = n.fallos ?? [];
    en.push(`${n.fallidas} could not be saved${f.length ? ": " + f.map((x) => `${x.orden} (${x.en})`).join("; ") : ""}.`);
    es.push(`${n.fallidas} no se pudieron guardar${f.length ? ": " + f.map((x) => `${x.orden} (${x.es})`).join("; ") : ""}.`);
  }
  if (n.porEtapa) { en.push(`${n.porEtapa} skipped (delivered, canceled or not allowed for your role).`); es.push(`${n.porEtapa} saltadas (entregadas, anuladas o no permitidas para su rol).`); }
  if (n.mismaFecha) { en.push(`${n.mismaFecha} already had that date.`); es.push(`${n.mismaFecha} ya tenían esa fecha.`); }
  return { en: en.join(" "), es: es.join(" ") };
}

/**
 * D-1018: el orden en que se guardan las marcadas cuando entre ellas hay pasos de un relevo. Si el día se ATRASA (o se
 * quita), primero los pasos posteriores (b antes que a); si se ADELANTA, primero los anteriores. Así cada escritura es
 * válida por sí sola para la regla «el paso b nunca antes que el a». Lo que no es relevo conserva su orden.
 */
export function enOrdenDeRelevo<T extends ParaReprogramar & { relay_step?: number | null }>(pueden: readonly T[], fecha: string | null): T[] {
  const peso = (d: T) => {
    const n = d.relay_step ?? 0;
    if (!n) return 0;
    const seAtrasa = fecha === null || (d.delivery_date ?? "").slice(0, 10) < fecha;
    return seAtrasa ? -n : n;
  };
  return pueden.map((d, i) => ({ d, i })).sort((x, y) => peso(x.d) - peso(y.d) || x.i - y.i).map((x) => x.d);
}
