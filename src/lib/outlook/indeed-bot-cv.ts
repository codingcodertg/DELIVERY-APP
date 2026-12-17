/**
 * CV que manda la extensión de Chrome de Indeed (`tools/indeed-extension`) DESPUÉS de enviar al candidato. SOLO SERVIDOR.
 *
 * - El servidor no descarga nada de Indeed: recibe los bytes que bajó la pestaña del usuario.
 * - La ficha sale SOLO del registro del envío anterior (`outlook_processed`, `message_id = "bot:" + externalId`): el
 *   cliente no elige a qué candidato se pega el CV.
 * - Mismas reglas que Gmail/Outlook: `validaCv` (PDF/DOC/DOCX con firma, `MAX_CV_BYTES`), bucket `resumes`,
 *   `resume_path`/`resume_name` (`guardaCv`). Nunca sobrescribe un CV que ya estaba.
 * - Si el envío coincidió SOLO por nombre con una ficha existente, no se toca esa ficha (misma regla que el correo).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { AVISO_SOLO_NOMBRE, AVISO_YA_TENIA_CV, guardaCv } from "./crear-candidato";
import { validaCv } from "./cv";

/** Vercel corta el cuerpo en ~4,5 MB: el CV de la extensión llega como mucho a 4 MB (la extensión avisa antes). */
export const MAX_CV_EXTENSION_BYTES = 4 * 1024 * 1024;

export const RE_EXTERNAL_ID = /^[\x21-\x7e]{1,200}$/;

export type ResultadoCv =
  | { result: "saved"; candidateId: string }
  | { result: "exists"; candidateId: string }
  | { result: "rejected"; error: string }
  | { result: "no-candidate"; error: string }
  | { result: "failed"; error: string };

/** Nombre de fichero con la extensión que dicen los bytes (no la que diga el cliente). null si no es PDF/DOCX/DOC. */
export function extensionPorFirma(bytes: Buffer): "pdf" | "docx" | "doc" | null {
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("latin1") === "%PDF") return "pdf";
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return "docx";
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return "doc";
  return null;
}

/**
 * Lee el cuerpo con tope: corta en cuanto pasa de `max` sin juntar el resto. null si se pasa.
 */
export async function leeCuerpoConTope(req: Request, max: number): Promise<Buffer | null> {
  if (!req.body) return Buffer.alloc(0);
  const lector = req.body.getReader();
  const trozos: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await lector.cancel().catch(() => {});
      return null;
    }
    trozos.push(value);
  }
  return Buffer.concat(trozos, total);
}

export async function adjuntaCvDeBot(db: SupabaseClient, externalId: string, bytes: Buffer): Promise<ResultadoCv> {
  const ext = extensionPorFirma(bytes);
  if (!ext) return { result: "rejected", error: "el archivo no es PDF, DOC ni DOCX" };
  const v = validaCv(`cv.${ext}`, bytes);
  if (!v.ok) return { result: "rejected", error: v.motivo };

  const { data, error } = await db
    .schema("recruiting")
    .from("outlook_processed")
    .select("candidate_id, error")
    .eq("message_id", `bot:${externalId}`)
    .maybeSingle();
  if (error) return { result: "failed", error: "no se pudo leer el envío" };
  const fila = data as { candidate_id: string | null; error: string | null } | null;
  if (!fila || !fila.candidate_id) return { result: "no-candidate", error: "este envío no dejó una ficha a la que pegar el CV" };
  if (fila.error && fila.error.includes(AVISO_SOLO_NOMBRE)) return { result: "no-candidate", error: "coincide solo por nombre con otra ficha; no se toca" };
  const candidateId = fila.candidate_id;

  const { data: c, error: eC } = await db.schema("recruiting").from("candidates").select("name, resume_path").eq("id", candidateId).maybeSingle();
  if (eC || !c) return { result: "failed", error: "no se pudo leer la ficha" };
  const ficha = c as { name: string | null; resume_path: string | null };
  if (ficha.resume_path) return { result: "exists", candidateId };

  const aviso = await guardaCv(db, candidateId, ficha.name ?? "", { nombreFichero: `cv.${ext}`, bytes }, { soloSiVacio: true });
  if (aviso === AVISO_YA_TENIA_CV) return { result: "exists", candidateId };
  if (aviso) return { result: "failed", error: aviso.slice(0, 200) };
  return { result: "saved", candidateId };
}
