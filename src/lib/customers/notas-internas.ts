/**
 * D-NEXT (427): las NOTAS INTERNAS de un cliente (`erp.customer_notes`). Ayuda de Robert: «a separate button for internal
 * notes that have nothing to do with requests, it's just so they can write down things like last time they called to
 * charge their open balance». No son solicitudes ni pasan por el admin: cada nota es texto, autor y fecha/hora. Solo se
 * agregan (no se editan ni se borran); autor y fecha los pone la base. Las lee y escribe quien ve la fila del cliente.
 */
export interface NotaInterna {
  id: number;
  customer_id: number;
  body: string;
  created_by: string | null;
  /** Su nombre, puesto por el almacén (`perfiles_publicos`); no se escribe. */
  created_by_name: string | null;
  created_at: string;
}

/** Lo que la base acepta (check `customer_notes_body`): de 1 a 4000 caracteres sin los espacios de los lados. */
export const MAX_NOTA = 4000;

export function notaValida(texto: string): boolean {
  const s = texto.trim();
  return s.length > 0 && s.length <= MAX_NOTA;
}

export function notaDeLaBase(f: Record<string, unknown>): NotaInterna {
  return {
    id: Number(f.id),
    customer_id: Number(f.customer_id),
    body: String(f.body ?? ""),
    created_by: (f.created_by as string | null | undefined) ?? null,
    created_by_name: (f.created_by_name as string | null | undefined) ?? null,
    created_at: String(f.created_at ?? ""),
  };
}

/** Lo más nuevo primero (por fecha y, a igual fecha, por id). */
export function notasEnOrden(notas: readonly NotaInterna[]): NotaInterna[] {
  return [...notas].sort((a, b) => (a.created_at === b.created_at ? b.id - a.id : a.created_at < b.created_at ? 1 : -1));
}

/** «MM/DD/AAAA HH:MM» en la hora local de quien mira. */
export function cuandoDeNota(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const COLUMNAS_DE_NOTA = "id, customer_id, body, created_by, created_at";
