import { describe, expect, it } from "vitest";
import type { Candidate, Contact } from "./types";
import { pestanasDeLlamadas } from "./ya-contactados";
import { notaDeLaCita } from "./seguimiento-de-llamadas";

const S = [
  { key: "registered", type: "active" },
  { key: "hired", type: "won" },
  { key: "discarded", type: "lost" },
] as const;
const AHORA = new Date("2026-12-10T12:00:00Z");
const cand = (p: Partial<Candidate> = {}) =>
  ({ id: "c1", name: "Ana", status: "registered", archived: false, interview: null, inperson_date: null, phone_date: null, tags: [], created_at: "2026-12-01T00:00:00Z", ...p }) as Candidate;
let n = 0;
const k = (type: string, result: string | null, at = "2026-12-02T00:00:00Z", note = "") =>
  ({ id: String(n++), candidate_id: "c1", type, result, note, created_by: null, created_at: at }) as Contact;
const run = (c: Candidate, ks: Contact[]) => pestanasDeLlamadas([c], ks, S as never, AHORA);
const donde = (c: Candidate, ks: Contact[]) => {
  const r = run(c, ks);
  if (r.porContactar.length || r.agendadas.length) return "pendientes";
  if (r.contactados.length) return "contactados";
  return null;
};

describe("pestanasDeLlamadas", () => {
  it("nuevo sin contacto → pendientes", () => expect(donde(cand(), [])).toBe("pendientes"));
  it("solo texto «¿te puedo llamar?» → sigue pendiente", () => expect(donde(cand(), [k("SMS", "sent · can I call?")])).toBe("pendientes"));
  it("buzón → ya contactados, con resultado y hora", () => {
    const r = run(cand(), [k("Call", "Buzón de voz", "2026-12-03T15:00:00Z")]);
    expect(r.porContactar).toHaveLength(0);
    expect(r.contactados[0].ultimo).toMatchObject({ resultado: "buzon", en: "2026-12-03T15:00:00Z" });
  });
  it("sin respuesta → ya contactados", () => expect(run(cand(), [k("Call", "No answer")]).contactados[0].ultimo?.resultado).toBe("sin-respuesta"));
  it("«📞 Llamar» sin resultado → ya contactados", () => expect(donde(cand(), [k("Call", "")])).toBe("contactados"));
  it("«Ya le llamé» → ya contactados (antes desaparecía)", () =>
    expect(run(cand(), [k("Call", "called · follow-up done")]).contactados[0].ultimo?.resultado).toBe("ya-llamado"));
  it("varios intentos: muestra el último", () =>
    expect(run(cand(), [k("Call", "Voicemail", "2026-12-02T00:00:00Z"), k("Call", "called · follow-up done", "2026-12-04T00:00:00Z")]).contactados[0].ultimo?.resultado).toBe("ya-llamado"));
  it("contestó (otro cierre) → fuera de las dos", () => expect(donde(cand(), [k("Call", "Answered")])).toBeNull());
  it("quitado de la lista → fuera de las dos", () => expect(donde(cand(), [k("Call", "Voicemail", "2026-12-02T00:00:00Z"), k("Follow-up", "dismissed from follow-up", "2026-12-03T00:00:00Z")])).toBeNull());
  it("con entrevista guardada → fuera", () => expect(donde(cand({ interview: { date: "2026-12-05T00:00:00Z" } as never }), [k("Call", "Voicemail")])).toBeNull());
  it("descartado → fuera", () => expect(donde(cand({ status: "discarded" }), [k("Call", "Voicemail")])).toBeNull());
  it("agendado sin intento → pendientes (una sola vez)", () => {
    const r = run(cand({ phone_date: "2026-12-09T15:00:00Z" }), []);
    expect(r.agendadas).toHaveLength(1);
    expect(r.porContactar).toHaveLength(0);
    expect(r.contactados).toHaveLength(0);
  });
  it("agendado + buzón después de la cita → ya contactados", () =>
    expect(donde(cand({ phone_date: "2026-12-09T15:00:00Z" }), [k("Call", "Voicemail", "2026-12-09T15:05:00Z")])).toBe("contactados"));
  it("agendado + «📞 Llamar» después de la cita → ya contactados", () =>
    expect(donde(cand({ phone_date: "2026-12-09T15:00:00Z" }), [k("Call", "", "2026-12-09T15:05:00Z")])).toBe("contactados"));
  it("agendado + «Ya le llamé» antes de la hora (nota de la cita) → ya contactados", () =>
    expect(donde(cand({ phone_date: "2026-12-11T15:00:00Z" }), [k("Call", "called · follow-up done", "2026-12-10T10:00:00Z", notaDeLaCita("2026-12-11T15:00:00Z"))])).toBe("contactados"));
  it("reagendado a futuro tras un buzón → vuelve a pendientes como agendada", () => {
    const r = run(cand({ phone_date: "2026-12-12T15:00:00Z" }), [k("Call", "Voicemail", "2026-12-05T00:00:00Z")]);
    expect(r.agendadas).toHaveLength(1);
    expect(r.agendadas[0].intentos).toBe(1);
    expect(r.contactados).toHaveLength(0);
  });
});
