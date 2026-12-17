import type { InterviewAnswer, RecruiterRecommendation } from "@/lib/recruiting/types";

/* ---- Borrador de la entrevista (localStorage) ----
 * La entrevista se llena en vivo, en la llamada. Cada cambio se copia aquí y se restaura al reabrir.
 * Misma clave y forma que antes («recruit_interview_draft_<id>»): un borrador escrito por la versión
 * anterior se sigue leyendo (el del 16-dic del dueño, entre otros).
 *
 * El borrador solo se borra cuando la base CONFIRMA el guardado. Antes se borraba aunque la escritura
 * fallara, y además el render siguiente lo borraba solo (la fecha optimista de la entrevista lo hacía
 * «viejo»): si el guardado no llegaba a la base, no quedaba nada en ningún lado.
 */
export const DRAFT_PREFIX = "recruit_interview_draft_";

export type InterviewDraft = {
  answers: Record<string, InterviewAnswer>;
  notes: string;
  at: string;
  recruiterScore?: number | null;
  recommendation?: RecruiterRecommendation | null;
};

type Almacen = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const almacen = (): Almacen | null => {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
};

export function readDraft(id: string, s: Almacen | null = almacen()): InterviewDraft | null {
  try {
    const raw = s?.getItem(DRAFT_PREFIX + id);
    if (!raw) return null;
    const d = JSON.parse(raw) as InterviewDraft;
    return d && typeof d === "object" && d.answers ? d : null;
  } catch { return null; }
}

export function writeDraft(id: string, d: InterviewDraft, s: Almacen | null = almacen()): void {
  try { s?.setItem(DRAFT_PREFIX + id, JSON.stringify(d)); } catch { /* sin espacio: se sigue */ }
}

export function clearDraft(id: string, s: Almacen | null = almacen()): void {
  try { s?.removeItem(DRAFT_PREFIX + id); } catch { /* nada */ }
}

/** ¿El borrador tiene algo escrito o calificado? Uno vacío no merece aviso ni guardado. */
export function borradorConContenido(d: InterviewDraft | null | undefined): boolean {
  if (!d) return false;
  return (d.notes ?? "").trim().length > 0 ||
    d.recruiterScore != null ||
    d.recommendation != null ||
    Object.values(d.answers ?? {}).some((a) => a?.grade != null || (a?.note ?? "").trim().length > 0);
}

/**
 * El borrador que manda sobre la entrevista guardada: solo si es más nuevo que ella. Uno más viejo es
 * resto de antes de un guardado y se descarta. Se llama UNA vez al abrir la entrevista, nunca en cada
 * render (ver arriba).
 */
export function freshDraft(id: string, savedAt: string | null | undefined, s: Almacen | null = almacen()): InterviewDraft | null {
  const d = readDraft(id, s);
  if (!d) return null;
  if (savedAt && new Date(d.at).getTime() <= new Date(savedAt).getTime()) {
    clearDraft(id, s);
    return null;
  }
  return d;
}

/** Hay una entrevista a medias de este candidato en este navegador (para avisar fuera del diálogo). */
export function entrevistaSinGuardar(id: string, savedAt: string | null | undefined, s: Almacen | null = almacen()): boolean {
  const d = readDraft(id, s);
  if (!borradorConContenido(d)) return false;
  return !savedAt || new Date(d!.at).getTime() > new Date(savedAt).getTime();
}
