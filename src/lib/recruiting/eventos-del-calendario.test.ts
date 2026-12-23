import { describe, expect, it } from "vitest";
import type { Candidate, Contact } from "./types";
import { eventosDelCalendario, proximasEntrevistas } from "./eventos-del-calendario";
import { notaDeLaCita } from "./seguimiento-de-llamadas";
import { pestanasDeLlamadas } from "./ya-contactados";

const S = [
  { key: "registered", type: "active" },
  { key: "phone", type: "active" },
  { key: "inperson", type: "active" },
  { key: "hired", type: "won" },
  { key: "discarded", type: "lost" },
] as const;
const CITA = "2026-12-10T17:00:00Z";
const DESPUES = "2026-12-10T17:05:00Z";
const cand = (p: Partial<Candidate> = {}) =>
  ({ id: "c1", name: "Alba Ejemplo", status: "phone", archived: false, interview: null, inperson_date: null, phone_date: CITA, tags: [], created_at: "2026-12-01T00:00:00Z", ...p }) as Candidate;
let n = 0;
const k = (type: string, result: string | null, at = DESPUES, note = "", id = "c1") =>
  ({ id: String(n++), candidate_id: id, type, result, note, created_by: null, created_at: at }) as Contact;
const ve = (c: Candidate, ks: Contact[] = []) => eventosDelCalendario([c], ks, S as never).map((e) => e.kind);
const enLlamadas = (c: Candidate, ks: Contact[] = []) => pestanasDeLlamadas([c], ks, S as never).agendadas.length;

describe("la llamada sale solo si nunca se le ha llamado", () => {
  it("sin ningún contacto, sale (también atrasada de hace meses)", () => {
    expect(ve(cand())).toEqual(["phone"]);
    expect(ve(cand({ phone_date: "2026-07-01T15:00:00Z" }))).toEqual(["phone"]);
  });
  it.each([
    "Voicemail", "Buzón de voz", "No answer", "Sin respuesta", "Call back later", "Volver a llamar",
    "called · follow-up done", "Answered", "Contestó", "Wrong number", "Número equivocado", "", null,
  ])("resultado de llamada «%s» → no sale", (r) => expect(ve(cand(), [k("Call", r)])).toEqual([]));
  it("texto de seguimiento → no sale", () => expect(ve(cand(), [k("SMS", "sent · follow-up")])).toEqual([]));
  it.each([["SMS", "sent"], ["SMS", "sent · can I call?"], ["Note", null], ["Follow-up", "keep following up"]])(
    "%s «%s» no es un intento → sigue", (t, r) => expect(ve(cand(), [k(t, r)])).toEqual(["phone"]));
  it("buzón antes de la hora, atado a la cita por la nota → no sale", () =>
    expect(ve(cand(), [k("Call", "Voicemail", "2026-12-09T10:00:00Z", notaDeLaCita(CITA))])).toEqual([]));
  it("quitada de la lista en Llamadas (sin intento) → no sale", () =>
    expect(ve(cand(), [k("Follow-up", "dismissed from follow-up", DESPUES, notaDeLaCita(CITA))])).toEqual([]));
  it("el intento de otro candidato no la quita", () => expect(ve(cand(), [k("Call", "Voicemail", DESPUES, "", "c2")])).toEqual(["phone"]));
  it("entrevista guardada, archivado, descartado o contratado → no sale", () => {
    expect(ve(cand({ interview: { date: DESPUES } as never }))).toEqual([]);
    expect(ve(cand({ archived: true }))).toEqual([]);
    expect(ve(cand({ status: "discarded" }))).toEqual([]);
    expect(ve(cand({ status: "hired" }))).toEqual([]);
  });
});

describe("reagendar", () => {
  it("nunca llamado: sale en la fecha nueva", () =>
    expect(eventosDelCalendario([cand({ phone_date: "2026-12-15T17:00:00Z" })], [], S as never)[0]).toMatchObject({ kind: "phone", dia: "2026-12-15" }));
  it("ya llamado: Llamadas lo devuelve a Pendientes, el Calendario no (diferencia a propósito)", () => {
    const c = cand({ phone_date: "2026-12-15T17:00:00Z" }), ks = [k("Call", "Voicemail")];
    expect(enLlamadas(c, ks)).toBe(1);
    expect(ve(c, ks)).toEqual([]);
  });
  it("ya llamado y con presencial: vuelve solo como presencial", () =>
    expect(ve(cand({ inperson_date: "2026-12-16T16:00:00Z", status: "inperson" }), [k("Call", "Answered")])).toEqual(["inperson"]));
});

describe("presencial", () => {
  it("con presencial agendada antes de la llamada, solo sale la presencial (Llamadas aún la lista)", () => {
    const c = cand({ inperson_date: "2026-12-16T16:00:00Z" }), ks = [k("In person", "Scheduled", "2026-12-05T00:00:00Z")];
    expect(enLlamadas(c, ks)).toBe(1);
    expect(ve(c, ks)).toEqual(["inperson"]);
  });
  it("en la etapa presencial, aún sin fecha → la llamada no sale", () => expect(ve(cand({ status: "inperson" }))).toEqual([]));
  it("no cambia: sale aunque esté archivado o descartado", () => {
    expect(ve(cand({ phone_date: null, inperson_date: CITA, archived: true }))).toEqual(["inperson"]);
    expect(ve(cand({ phone_date: null, inperson_date: CITA, status: "discarded" }))).toEqual(["inperson"]);
  });
});

it("de acuerdo con Llamadas: lo que sale está en «Agendadas», y lo que falta es de alguien ya intentado", () => {
  const cs = ["a", "b", "c", "d"].map((id) => cand({ id }));
  const ks = [k("Call", "Voicemail", DESPUES, "", "a"), k("Call", "Voicemail", "2026-11-01T00:00:00Z", "", "b"), k("SMS", "sent", DESPUES, "", "c")];
  const { agendadas, contactados } = pestanasDeLlamadas(cs, ks, S as never);
  expect(agendadas.map((x) => x.c.id)).toEqual(["b", "c", "d"]);
  expect(contactados.map((x) => x.c.id)).toEqual(["a"]);
  expect(eventosDelCalendario(cs, ks, S as never).map((e) => e.c.id)).toEqual(["c", "d"]);
});

describe("días y próximas", () => {
  it("el día es el de Brownsville: 05:59Z es la víspera, 06:00Z ya no", () => {
    const dia = (at: string) => eventosDelCalendario([cand({ phone_date: at })], [], S as never)[0].dia;
    expect(dia("2026-12-11T05:59:00Z")).toBe("2026-12-10");
    expect(dia("2026-12-11T06:00:00Z")).toBe("2026-12-11");
    expect(dia("2026-07-11T04:59:00Z")).toBe("2026-07-10"); // horario de verano
  });
  it("los ya llamados no gastan sitio entre las ocho, y las de hace más de un día no salen", () => {
    const cs = Array.from({ length: 20 }, (_, i) => cand({ id: "x" + i, phone_date: new Date(Date.parse(CITA) + i * 60_000).toISOString() }));
    const ks = cs.slice(0, 10).map((c) => k("Call", "Voicemail", DESPUES, "", c.id));
    const evs = eventosDelCalendario(cs, ks, S as never);
    expect(proximasEntrevistas(evs, new Date(CITA)).map((e) => e.c.id)).toEqual(cs.slice(10, 18).map((c) => c.id));
    expect(proximasEntrevistas(evs, new Date("2026-12-12T18:00:00Z"))).toEqual([]);
  });
});
