import type { Candidate, Contact, Stage } from "./types";
import {
  MARGEN_DE_LA_CITA_MS,
  RESULTADOS_FALLIDOS,
  RESULTADO_DESCARTADO,
  RESULTADO_SEGUIR,
  RESULTADO_YA_LLAMADO,
  TIPO_LLAMADA,
  TIPO_SEGUIMIENTO,
  listaDeSeguimiento,
  type ItemDeSeguimiento,
} from "./seguimiento-de-llamadas";
import { listasDeContacto } from "./pendientes-de-contacto";
import { RESULTADO_SEGUIMIENTO } from "./texto-de-seguimiento";

/* ---- Pestañas «Pendientes» / «Ya contactados» de Llamadas (2026-12-15) ----
 * El dueño: «una vez le dé Buzón de voz o lo marque así (Ya le llamé, Sin respuesta, etc.) tiene que irse a otro tab de
 * que ya se contactó; aquí solo están los pendientes de contactar».
 *
 * Todo se DERIVA de `recruiting.contacts` (sin migración), encima de las dos reglas que ya existen:
 *   · Pendientes = los que NO tienen ningún intento registrado desde que quedaron pendientes / agendados:
 *       - «Pendiente de contactar» (pendientes-de-contacto.ts) que no estén agendados, y
 *       - las llamadas agendadas (seguimiento-de-llamadas.ts) sin intento desde la cita (con la hora de margen).
 *   · Ya contactados = los que sí tienen intento: buzón, sin respuesta, volver a llamar, «📞 Llamar» sin resultado,
 *     texto de seguimiento, o «Ya le llamé» — con el último resultado y su hora. Siguen ahí hasta que se guarda la
 *     entrevista, se descarta / contrata / archiva, pasa a presencial o se quita de la lista.
 *   · Reagendar a futuro (decisión 2026-12-15): una cita NUEVA cuenta como pendiente nueva — el candidato vuelve a
 *     «Pendientes» como agendada (con «N sin conectar antes»), porque hay que hacer esa llamada; los intentos viejos no
 *     la resuelven. Si se le intenta desde la nueva cita (o una hora antes), vuelve a «Ya contactados». */

export type ResultadoDeContacto =
  | "buzon"
  | "sin-respuesta"
  | "volver-a-llamar"
  | "ya-llamado"
  | "llamado-sin-resultado"
  | "texto-seguimiento"
  | "seguir"
  | "otro";

export type Contactado = {
  c: Candidate;
  /** El item de seguimiento para los botones (si la regla vieja lo tenía). */
  item: ItemDeSeguimiento | null;
  ultimo: { resultado: ResultadoDeContacto; texto: string; en: string } | null;
};

export type PestanasDeLlamadas = {
  porContactar: Candidate[];
  agendadas: Extract<ItemDeSeguimiento, { tipo: "agendada" }>[];
  contactados: Contactado[];
};

/** Cómo se lee un contacto como intento; null si no es intento (notas, «¿te puedo llamar?», descartes…). */
export function resultadoDelContacto(k: Pick<Contact, "type" | "result">): ResultadoDeContacto | null {
  const r = (k.result ?? "").trim();
  if (k.type === TIPO_LLAMADA) {
    if (!r) return "llamado-sin-resultado";
    const m = RESULTADOS_FALLIDOS.get(r);
    if (m) return m;
    if (r === RESULTADO_YA_LLAMADO) return "ya-llamado";
    return "otro";
  }
  if (k.type === "SMS" && r === RESULTADO_SEGUIMIENTO) return "texto-seguimiento";
  if (k.type === TIPO_SEGUIMIENTO && r === RESULTADO_SEGUIR) return "seguir";
  return null;
}

/** ¿Este contacto es un intento de contactar? «Seguir llamando» deja constancia de una decisión, no de una llamada. */
export function esIntento(k: Pick<Contact, "type" | "result">): boolean {
  const r = resultadoDelContacto(k);
  return r !== null && r !== "seguir";
}

const activo = (c: Candidate, terminales: ReadonlySet<string>) =>
  !c.archived && !terminales.has(c.status) && !c.interview && !c.inperson_date;

/** ¿El último desenlace del candidato es «Ya le llamé»? (los demás cierres lo sacan de todo). */
function cerradoConYaLlamado(contactos: readonly Contact[]): boolean {
  let ultimo: { en: number; ya: boolean } | null = null;
  for (const k of contactos) {
    const r = (k.result ?? "").trim();
    const cierre =
      (k.type === TIPO_LLAMADA && r && !RESULTADOS_FALLIDOS.has(r)) ||
      (k.type === TIPO_SEGUIMIENTO && r === RESULTADO_DESCARTADO) ||
      k.type === "In person";
    if (!cierre) continue;
    const en = Date.parse(k.created_at);
    if (Number.isNaN(en)) continue;
    if (!ultimo || en >= ultimo.en) ultimo = { en, ya: k.type === TIPO_LLAMADA && r === RESULTADO_YA_LLAMADO };
  }
  return !!ultimo?.ya;
}

/** Las dos pestañas de Llamadas; usa `listaDeSeguimiento` y `listasDeContacto` por dentro. */
export function pestanasDeLlamadas(
  candidatos: readonly Candidate[],
  contactos: readonly Contact[],
  stages: readonly Pick<Stage, "key" | "type">[],
  ahora: Date = new Date(),
): PestanasDeLlamadas {
  const terminales = new Set(stages.filter((s) => s.type !== "active").map((s) => s.key));
  const porCandidato = new Map<string, Contact[]>();
  for (const k of contactos) {
    const l = porCandidato.get(k.candidate_id);
    if (l) l.push(k);
    else porCandidato.set(k.candidate_id, [k]);
  }
  const suyos = (id: string) => porCandidato.get(id) ?? [];
  const intentos = (id: string, desde = -Infinity) =>
    suyos(id)
      .map((k) => ({ k, r: resultadoDelContacto(k), en: Date.parse(k.created_at) }))
      .filter((x) => esIntento(x.k) && !Number.isNaN(x.en) && x.en >= desde);

  const { agendadas, fallidas } = listaDeSeguimiento(candidatos, contactos, stages, ahora);
  const { porContactar, callback } = listasDeContacto(candidatos, contactos, terminales);

  const items = new Map<string, ItemDeSeguimiento>();
  const agendadasPendientes: PestanasDeLlamadas["agendadas"] = [];
  const contactadosIds = new Set<string>();
  const conCita = new Set<string>();
  for (const a of agendadas) {
    conCita.add(a.c.id);
    items.set(a.c.id, a);
    // Un «📞 Llamar» o texto de seguimiento desde la cita ya es intento (la regla vieja no lo cuenta como desenlace).
    if (intentos(a.c.id, Date.parse(a.cuando) - MARGEN_DE_LA_CITA_MS).length) contactadosIds.add(a.c.id);
    else agendadasPendientes.push(a);
  }
  for (const f of fallidas) {
    items.set(f.c.id, f);
    if (!conCita.has(f.c.id)) contactadosIds.add(f.c.id);
  }
  for (const c of callback) if (!conCita.has(c.id)) contactadosIds.add(c.id);
  for (const c of candidatos) {
    if (contactadosIds.has(c.id) || conCita.has(c.id) || !activo(c, terminales)) continue;
    if (cerradoConYaLlamado(suyos(c.id))) contactadosIds.add(c.id);
  }

  const contactados: Contactado[] = candidatos
    .filter((c) => contactadosIds.has(c.id))
    .map((c) => {
      const u = intentos(c.id).sort((a, b) => b.en - a.en)[0];
      return {
        c,
        item: items.get(c.id) ?? null,
        ultimo: u ? { resultado: u.r!, texto: (u.k.result ?? "").trim(), en: u.k.created_at } : null,
      };
    })
    // El intento más reciente arriba.
    .sort((a, b) => (b.ultimo?.en ?? "").localeCompare(a.ultimo?.en ?? ""));

  return {
    porContactar: porContactar.filter((c) => !conCita.has(c.id) && !contactadosIds.has(c.id)),
    agendadas: agendadasPendientes,
    contactados,
  };
}
