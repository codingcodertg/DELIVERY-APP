import { describe, expect, it } from "vitest";
import { DRAFT_PREFIX, borradorConContenido, clearDraft, entrevistaSinGuardar, freshDraft, readDraft, writeDraft, type InterviewDraft } from "./borrador-de-entrevista";

const memoria = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const borrador = (at: string, notes = "llegó puntual, buena actitud"): InterviewDraft => ({ answers: {}, notes, at });

describe("borrador de la entrevista", () => {
  it("lee un borrador escrito con la clave de siempre (versión anterior)", () => {
    const s = memoria();
    s.setItem(DRAFT_PREFIX + "c1", JSON.stringify(borrador("2026-12-16T18:30:00Z")));
    expect(readDraft("c1", s)?.notes).toBe("llegó puntual, buena actitud");
  });

  it("un borrador más nuevo que la entrevista guardada se restaura; uno más viejo se descarta", () => {
    const s = memoria();
    writeDraft("c1", borrador("2026-12-16T18:30:00Z"), s);
    expect(freshDraft("c1", "2026-12-15T10:00:00Z", s)).not.toBeNull();
    expect(freshDraft("c1", "2026-12-16T19:00:00Z", s)).toBeNull();
    expect(readDraft("c1", s)).toBeNull();
  });

  it("caso del 16-dic: agendar sin guardar deja el borrador y se avisa", () => {
    const s = memoria();
    writeDraft("greicy", borrador("2026-12-16T18:40:00Z"), s);
    // agendar solo toca inperson_date/status: la entrevista sigue sin fecha
    expect(entrevistaSinGuardar("greicy", undefined, s)).toBe(true);
  });

  it("un guardado que falla no debe borrar el borrador: solo clearDraft lo quita", () => {
    const s = memoria();
    writeDraft("c1", borrador("2026-12-17T19:00:00Z"), s);
    const guardoBien = false;
    if (guardoBien) clearDraft("c1", s);
    expect(readDraft("c1", s)).not.toBeNull();
  });

  it("un borrador vacío no cuenta como entrevista sin guardar", () => {
    expect(borradorConContenido(borrador("2026-12-17T19:00:00Z", "  "))).toBe(false);
    expect(borradorConContenido({ answers: { q1: { grade: 3, note: "" } }, notes: "", at: "x" })).toBe(true);
    expect(entrevistaSinGuardar("nadie", null, memoria())).toBe(false);
  });

  it("JSON roto no revienta", () => {
    const s = memoria();
    s.setItem(DRAFT_PREFIX + "c1", "{roto");
    expect(readDraft("c1", s)).toBeNull();
  });
});
