import { describe, expect, it } from "vitest";
import type { Candidate, Contact } from "./types";
import { estadoDeContacto, llamarCuandoSea } from "./pendientes-de-contacto";

const T = new Set(["hired", "discarded"]);
const cand = (p: Partial<Candidate> = {}) => ({ id: "c1", status: "registered", archived: false, interview: null, inperson_date: null, phone_date: null, created_at: "2026-12-01T00:00:00Z", ...p }) as Candidate;
let n = 0;
const k = (type: string, result: string | null, at = "2026-12-02T00:00:00Z") => ({ id: String(n++), candidate_id: "c1", type, result, note: "", created_by: null, created_at: at }) as Contact;

describe("estadoDeContacto", () => {
  it("recién entrado de Indeed, sin contacto → por contactar", () => expect(estadoDeContacto(cand(), [], T)).toBe("por-contactar"));
  it("solo el texto «¿te puedo llamar?» → sigue por contactar", () => expect(estadoDeContacto(cand(), [k("SMS", "sent · can I call?")], T)).toBe("por-contactar"));
  it("Iniciar entrevista + buzón → callback", () => expect(estadoDeContacto(cand(), [k("Call", "Buzón de voz")], T)).toBe("callback"));
  it("llamada sin resultado → callback", () => expect(estadoDeContacto(cand(), [k("Call", "")], T)).toBe("callback"));
  it("texto de seguimiento → callback", () => expect(estadoDeContacto(cand(), [k("SMS", "sent · follow-up")], T)).toBe("callback"));
  it("contestó después del buzón → ninguna", () => expect(estadoDeContacto(cand(), [k("Call", "Voicemail", "2026-12-02T00:00:00Z"), k("Call", "Answered", "2026-12-03T00:00:00Z")], T)).toBeNull());
  it("buzón después de un cierre → callback", () => expect(estadoDeContacto(cand(), [k("Call", "Answered", "2026-12-02T00:00:00Z"), k("Call", "Voicemail", "2026-12-03T00:00:00Z")], T)).toBe("callback"));
  it("descartado → ninguna", () => expect(estadoDeContacto(cand({ status: "discarded" }), [k("Call", "Voicemail")], T)).toBeNull());
  it("entrevista guardada → ninguna", () => expect(estadoDeContacto(cand({ interview: { date: "2026-12-03" } as Candidate["interview"] }), [], T)).toBeNull());
  it("con cita agendada y sin intentos → ninguna (calendario)", () => expect(estadoDeContacto(cand({ phone_date: "2026-12-20T15:00:00Z" }), [], T)).toBeNull());
});

describe("llamarCuandoSea", () => {
  it("sin hora → sí", () => expect(llamarCuandoSea(cand(), T)).toBe(true));
  it("con hora → no", () => expect(llamarCuandoSea(cand({ phone_date: "2026-12-20T15:00:00Z" }), T)).toBe(false));
  it("descartado → no", () => expect(llamarCuandoSea(cand({ status: "discarded" }), T)).toBe(false));
});
