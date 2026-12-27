import type { Mensaje, MiHilo, ResumenDeHilo, Senal } from "./contrato";
import type { Traduce } from "./vista";

/**
 * iFloor Chat · las reglas de los hilos, puras: qué va en la línea principal, qué dice el pie de un hilo, cómo cambia con
 * cada señal y en qué orden sale la vista «Hilos». Un solo nivel: una respuesta nunca abre otro hilo.
 */

type SenalDeMensaje = Extract<Senal, { t: "mensaje" }>;
export type RespuestaQueLlega = Pick<SenalDeMensaje, "s" | "a">;

/** La línea principal: lo que no es respuesta, y las respuestas que además se mandaron al canal. */
export const enLineaPrincipal = (m: Pick<Mensaje, "hilo_de" | "tambien_al_canal">): boolean => !m.hilo_de || m.tambien_al_canal;
/** El mensaje que abre el hilo al que pertenece este (él mismo, si no es una respuesta). */
export const raizDe = (m: Pick<Mensaje, "id" | "hilo_de">): string => m.hilo_de ?? m.id;
export const esRespuestaSoloDeHilo = (s: SenalDeMensaje): boolean => !!s.h && !s.k;

export const AUTORES_EN_EL_PIE = 3;
/** Hasta tres personas distintas, la que respondió más tarde primero. */
const autoresDe = (respuestas: readonly Pick<Mensaje, "autor_id">[]): string[] =>
  [...new Set([...respuestas].reverse().map((m) => m.autor_id).filter((x): x is string => !!x))].slice(0, AUTORES_EN_EL_PIE);

/** El resumen de un hilo contado sobre sus respuestas. null: no le queda ninguna, y entonces no hay pie. */
export function resumeHilo(
  raiz: Pick<ResumenDeHilo, "raiz_id" | "conversacion_id" | "raiz_seq" | "raiz_creado_en" | "raiz_borrada">,
  respuestas: readonly Mensaje[],
): ResumenDeHilo | null {
  const vivas = respuestas.filter((m) => !m.borrado_en);
  const ultima = vivas.at(-1);
  if (!ultima) return null;
  return {
    raiz_id: raiz.raiz_id, conversacion_id: raiz.conversacion_id, raiz_seq: raiz.raiz_seq, raiz_creado_en: raiz.raiz_creado_en, raiz_borrada: raiz.raiz_borrada,
    respuestas: vivas.length, ultimo_seq: ultima.seq, ultima_en: ultima.creado_en, autores: autoresDe(vivas),
  };
}

/** Un hilo que nace con su primera respuesta. */
export const hiloNuevo = (raiz: Mensaje): ResumenDeHilo =>
  ({ raiz_id: raiz.id, conversacion_id: raiz.conversacion_id, raiz_seq: raiz.seq, raiz_creado_en: raiz.creado_en, raiz_borrada: false, respuestas: 0, ultimo_seq: null, ultima_en: null, autores: [] });

/** El pie después de una respuesta. Repetida (la señal y la confirmación de lo mío llegan las dos): no cuenta otra vez. */
export function trasRespuesta<H extends ResumenDeHilo>(h: H, r: RespuestaQueLlega, cuando: string): H {
  if (r.s <= (h.ultimo_seq ?? 0)) return h;
  const autores = r.a ? [r.a, ...h.autores.filter((x) => x !== r.a)].slice(0, AUTORES_EN_EL_PIE) : h.autores;
  return { ...h, respuestas: h.respuestas + 1, ultimo_seq: r.s, ultima_en: cuando, autores };
}

/** Lo mismo en un hilo que sigo: suma a lo nuevo si es de otra persona y no lo estoy mirando. */
export function miHiloTrasRespuesta(h: MiHilo, r: RespuestaQueLlega, a: { yo: string; mirando: boolean; cuando: string }): MiHilo {
  const x = trasRespuesta(h, r, a.cuando);
  if (x === h || r.a === a.yo || a.mirando || r.s <= h.leido_hasta) return x;
  return { ...x, nuevas: h.nuevas + 1 };
}

/** El puntero del hilo en «hasta». Solo avanza; con las respuestas a mano se cuenta de verdad, sin ellas solo se sabe si es todo. */
export function conHiloLeido(h: MiHilo, hasta: number, yo: string, respuestas?: readonly Mensaje[]): MiHilo {
  if (hasta <= h.leido_hasta) return h;
  const nuevas = hasta >= (h.ultimo_seq ?? 0) ? 0
    : respuestas ? respuestas.filter((m) => m.seq > hasta && m.autor_id !== yo && !m.borrado_en).length : h.nuevas;
  return { ...h, leido_hasta: hasta, nuevas };
}

export const tieneNuevas = (h: Pick<MiHilo, "nuevas">): boolean => h.nuevas > 0;
/** El número de la fila «Hilos»: cuántos hilos tienen algo nuevo, no cuántas respuestas. */
export const hilosConNuevas = (hs: readonly MiHilo[]): number => hs.filter(tieneNuevas).length;

/** La vista «Hilos»: solo los que sigo y tienen respuestas; primero los que traen algo nuevo, y dentro, lo más reciente. */
export const ordenaHilos = (hs: readonly MiHilo[]): MiHilo[] =>
  hs.filter((h) => h.sigo && h.respuestas > 0)
    .sort((a, b) => Number(tieneNuevas(b)) - Number(tieneNuevas(a)) || (b.ultimo_seq ?? 0) - (a.ultimo_seq ?? 0));

export const cuantasRespuestas = (n: number, t: Traduce): string => (n === 1 ? t("1 reply", "1 respuesta") : t(`${n} replies`, `${n} respuestas`));
export const cuantasNuevas = (n: number, t: Traduce): string => (n === 1 ? t("1 new", "1 nueva") : t(`${n} new`, `${n} nuevas`));

/** Un renglón con el principio de un mensaje, sin saltos y cortado por letras (un emoji no se parte). */
export function recorte(cuerpo: string, largo = 120): string {
  const letras = [...cuerpo.replace(/\s+/g, " ").trim()];
  return letras.length > largo ? letras.slice(0, largo - 1).join("").trimEnd() + "…" : letras.join("");
}
