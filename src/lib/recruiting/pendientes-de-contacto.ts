import type { Candidate, Contact } from "./types";
import { RESULTADOS_FALLIDOS, RESULTADO_DESCARTADO, TIPO_LLAMADA, TIPO_SEGUIMIENTO } from "./seguimiento-de-llamadas";
import { RESULTADO_SEGUIMIENTO } from "./texto-de-seguimiento";

/* ---- «Pendiente de contactar» / «Pendiente de callback» y la etiqueta «Llamar cuando sea» (2026-12-13) ----
 * El dueño: «todos los candidatos que ingresaron porque decía anytime o no decía una fecha en específico van a estar en
 * azul […] si ya los pasé en Indeed y nunca los he contactado, están pending to be contacted. Si ya los llamé y tuve que
 * mandar un text […] se pone en pending callback […] si en la entrevista los descarto, ahí sí se descarta».
 *
 * Todo se DERIVA de lo que ya existe (sin migración), como «Llamadas pendientes» (D-629):
 *   · Llamar cuando sea: candidato activo, sin entrevista, SIN `phone_date`, y el bot de Indeed dejó su nota
 *     («Mensaje de Indeed…») diciendo «Cualquier hora», «Sin hora en el mensaje» u «Hora no entendida». Los registrados a
 *     mano sin hora NO la llevan (Andrés, 2026-12-13).
 *   · Pendiente de callback: desde el último cierre hay un intento de llamada (📞 Llamar), un resultado Buzón / Sin
 *     respuesta / Volver a llamar (los botones de «Iniciar entrevista»), o el texto de seguimiento («no me has contestado»).
 *   · Pendiente de contactar: activo, sin entrevista, sin presencial y sin nada de lo anterior; los agendados que nunca se
 *     contactaron TAMBIÉN salen (con la hora, solo informativa; Andrés, 2026-12-13). Un
 *     texto «¿te puedo llamar?» solo NO cuenta como contactado: sigue aquí (se marca «texto enviado»).
 *   · Sale de las dos: entrevista guardada, etapa final (contratado/descartado), archivado, presencial, un resultado de
 *     llamada que cierra (Contestó, «Ya le llamé»…) o «Descartar» de la lista. */

export type EstadoDeContacto = "por-contactar" | "callback";

type Ev = { en: number; clase: "cierre" | "intento" };

function eventos(c: Candidate, contactos: readonly Contact[]): Ev[] {
  const out: Ev[] = [];
  for (const k of contactos) {
    if (k.candidate_id !== c.id) continue;
    const en = Date.parse(k.created_at);
    if (Number.isNaN(en)) continue;
    const r = (k.result ?? "").trim();
    if (k.type === TIPO_LLAMADA) out.push({ en, clase: !r || RESULTADOS_FALLIDOS.has(r) ? "intento" : "cierre" });
    else if (k.type === "SMS" && r === RESULTADO_SEGUIMIENTO) out.push({ en, clase: "intento" });
    else if (k.type === TIPO_SEGUIMIENTO && r === RESULTADO_DESCARTADO) out.push({ en, clase: "cierre" });
    else if (k.type === "In person") out.push({ en, clase: "cierre" });
  }
  return out.sort((a, b) => a.en - b.en);
}

const activo = (c: Candidate, terminales: ReadonlySet<string>) =>
  !c.archived && !terminales.has(c.status) && !c.interview && !c.inperson_date;

/** La nota del bot de Indeed (mensaje-a-candidato.ts) cuando el mensaje no trae hora fija. */
const NOTA_DEL_BOT = /^Mensaje de Indeed/;
const SIN_HORA_FIJA = /Cualquier hora|Sin hora en el mensaje|Hora no entendida/;

/** ¿El bot de Indeed lo marcó como «anytime» / sin fecha específica? */
export function botSinHoraFija(c: Pick<Candidate, "id">, contactos: readonly Contact[]): boolean {
  return contactos.some((k) => k.candidate_id === c.id && k.type === "Note" && NOTA_DEL_BOT.test(k.note ?? "") && SIN_HORA_FIJA.test(k.note ?? ""));
}

/** ¿Etiqueta azul «Llamar cuando sea»? El bot lo marcó sin hora fija y aún no tiene cita ni entrevista. */
export function llamarCuandoSea(c: Candidate, contactos: readonly Contact[], terminales: ReadonlySet<string>): boolean {
  return activo(c, terminales) && !c.phone_date && botSinHoraFija(c, contactos);
}

/** En qué lista va el candidato, o null si en ninguna. `contactos`: los suyos (o todos; se filtran). */
export function estadoDeContacto(
  c: Candidate,
  contactos: readonly Contact[],
  terminales: ReadonlySet<string>,
): EstadoDeContacto | null {
  if (!activo(c, terminales)) return null;
  const evs = eventos(c, contactos);
  const ultimo = evs[evs.length - 1];
  if (ultimo?.clase === "cierre") return null;
  if (evs.some((e) => e.clase === "intento")) return "callback";
  return "por-contactar";
}

export function listasDeContacto(
  candidatos: readonly Candidate[],
  contactos: readonly Contact[],
  terminales: ReadonlySet<string>,
): { porContactar: Candidate[]; callback: Candidate[] } {
  const porCandidato = new Map<string, Contact[]>();
  for (const k of contactos) {
    const l = porCandidato.get(k.candidate_id);
    if (l) l.push(k);
    else porCandidato.set(k.candidate_id, [k]);
  }
  const porContactar: Candidate[] = [];
  const callback: Candidate[] = [];
  for (const c of candidatos) {
    const e = estadoDeContacto(c, porCandidato.get(c.id) ?? [], terminales);
    if (e === "por-contactar") porContactar.push(c);
    else if (e === "callback") callback.push(c);
  }
  // Lo más viejo primero: quien lleva más tiempo esperando, arriba.
  porContactar.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { porContactar, callback };
}
