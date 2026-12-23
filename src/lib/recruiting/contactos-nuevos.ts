// ============================================================
// Contactos al día (2026-12-22): los que registró otra pestaña u otra persona entran en la lista sin recargar RR. HH.
//
// `recruiting.contacts` no está en `supabase_realtime` (la 431 publicó solo `candidates`), así que ningún evento avisa.
// Se leen solo los creados desde la última lectura: al llegar un evento de candidatos, al volver a la ventana y con un
// latido lento mientras se ve la página. Un contacto solo se añade (nadie los edita), por eso basta con `created_at`.
//
// Nada de aquí toca Supabase ni React: los puertos los pone el proveedor.
// ============================================================

import type { Contact } from "@/lib/recruiting/types";

export const LATIDO_DE_CONTACTOS_MS = 60_000;
export const ESPERA_DE_CONTACTOS_MS = 250;
/** Se relee un poco hacia atrás: `created_at` es el inicio de la transacción, y una puede confirmarse después que otra. */
export const SOLAPE_MS = 2 * 60_000;

export interface PuertosDeContactos {
  sesion: () => Promise<boolean>;
  /** Los creados desde ese instante, o null si la lectura falló. */
  leeDesde: (iso: string) => Promise<Contact[] | null>;
  cambia: (fn: (prev: Contact[]) => Contact[]) => void;
}

/** Añade los que falten, sin repetir. El MISMO arreglo si no había ninguno nuevo (no repinta). */
export function fundeContactos(prev: Contact[], leidos: readonly Contact[]): Contact[] {
  const hay = new Set(prev.map((k) => k.id));
  const nuevos = leidos.filter((k) => !hay.has(k.id) && hay.add(k.id));
  return nuevos.length ? [...nuevos, ...prev].sort((a, b) => b.created_at.localeCompare(a.created_at)) : prev;
}

const ultimo = (filas: readonly Contact[], desde: number) =>
  filas.reduce((m, k) => Math.max(m, Date.parse(k.created_at) || 0), desde);

export function creaContactosNuevos(p: PuertosDeContactos) {
  /** El último creado que se LEYÓ de la base. Un alta de esta pestaña no lo mueve: taparía las ajenas anteriores. */
  let cursor: number | null = null;
  let leyendo = false;
  let otra = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function lee(): Promise<void> {
    if (cursor === null) return;
    if (leyendo) { otra = true; return; }
    leyendo = true;
    try {
      do {
        otra = false;
        if (!(await p.sesion().catch(() => false))) return;
        const filas = await p.leeDesde(new Date(Math.max(0, cursor - SOLAPE_MS)).toISOString()).catch(() => null);
        if (!filas) return; // se queda el cursor: lo recoge la siguiente
        cursor = ultimo(filas, cursor);
        p.cambia((prev) => fundeContactos(prev, filas));
      } while (otra);
    } finally {
      leyendo = false;
    }
  }

  return {
    /** Tras la carga entera, con lo que trajo. */
    cargados(filas: readonly Contact[]) { cursor = ultimo(filas, 0); },
    /** Pide lo nuevo; una ráfaga es una sola lectura. Antes de la primera carga no hace nada. */
    pide() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void lee(); }, ESPERA_DE_CONTACTOS_MS);
    },
    para() { if (timer) clearTimeout(timer); timer = null; },
  };
}
