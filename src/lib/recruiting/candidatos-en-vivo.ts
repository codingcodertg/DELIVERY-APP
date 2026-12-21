// ============================================================
// Candidatos en vivo (D-NEXT): lo que llega por realtime se funde en la lista por id, sin recargar RR. HH.
//
// Del evento solo se usan el tipo y el id; la fila se LEE por `in(id, …)`, como en Entregas (D-564). Motivos:
//   · el eco puede venir incompleto (columnas TOAST sin cambiar, o recortado si pasa de 1 MB);
//   · la lectura pasa por la RLS y por la práctica del modo enseñanza (`fetch-de-practica`); el eco, no.
// Una ráfaga es una sola lectura. Las lecturas van de una en una, así una vieja nunca pisa a una nueva.
//
// Nada de aquí toca Supabase ni React: los puertos los pone el proveedor.
// ============================================================

import { fusionarFilas, porCreatedAtDesc } from "@/lib/recarga-por-fila";
import type { Candidate } from "@/lib/recruiting/types";

export type Ligera = { id: string; updated_at: string };

export interface PuertosDeCandidatos {
  /** false = no hay sesión: no se lee nada (una lectura sin sesión no dice qué filas existen). */
  sesion: () => Promise<boolean>;
  /** Las filas de esos ids, o null si la lectura falló. */
  leeFilas: (ids: string[]) => Promise<Candidate[] | null>;
  /** id + updated_at de todo lo visible; `completa` = vinieron todas (sin tope de filas). null si falló. */
  leeLigera: () => Promise<{ filas: Ligera[]; completa: boolean } | null>;
  actuales: () => readonly Candidate[];
  cambia: (fn: (prev: Candidate[]) => Candidate[]) => void;
}

/** Ids por lectura: cada uuid ocupa ~37 caracteres de la URL. */
export const IDS_POR_LECTURA = 100;
export const ESPERA_RAFAGA_MS = 250;
export const MIN_ENTRE_PUESTAS_AL_DIA_MS = 10_000;
const REINTENTO_MS = 5_000;
const MAX_FALLOS = 3;

/** Funde lo leído. Devuelve el MISMO arreglo si nada cambió, y el mismo objeto en las filas iguales. */
export function fundeCandidatos(prev: Candidate[], leidas: readonly Candidate[], pedidas: readonly string[], quitar: readonly string[] = []): Candidate[] {
  const antes = new Map(prev.map((c) => [c.id, c]));
  const filas = leidas.map((f) => {
    const a = antes.get(f.id);
    return a && JSON.stringify(a) === JSON.stringify(f) ? a : f;
  });
  const out = fusionarFilas(prev, filas, { leer: [...pedidas], quitar: [...quitar] }, () => true, porCreatedAtDesc);
  return out.length === prev.length && out.every((c, i) => c === prev[i]) ? prev : out;
}

export type CandidatosEnVivo = ReturnType<typeof creaCandidatosEnVivo>;

export function creaCandidatosEnVivo(p: PuertosDeCandidatos) {
  let seq = 0;
  /** Última vez (en `seq`) que un evento o una escritura local tocó ese id. */
  const tocado = new Map<string, number>();
  /** Escrituras locales sin respuesta todavía, por id. */
  const pendientes = new Map<string, number>();
  /** Ids por leer cuando termine su escritura local. */
  const aplazadas = new Set<string>();
  const cola = new Set<string>();
  let cargado = false;
  let leyendo = false;
  let fallos = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timerAlDia: ReturnType<typeof setTimeout> | null = null;
  let ultimaAlDia = -Infinity;
  let alDiaTrasCargar = false;

  const toca = (id: string) => { tocado.set(id, ++seq); };
  const libreDesde = (id: string, desde: number) => !pendientes.get(id) && (tocado.get(id) ?? 0) <= desde;

  const programa = (ms: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void vacia(); }, ms);
  };
  const encola = (ids: Iterable<string>, ms = ESPERA_RAFAGA_MS) => {
    for (const id of ids) cola.add(id);
    if (cola.size) programa(ms);
  };

  async function vacia(): Promise<void> {
    if (leyendo || !cargado) return;
    leyendo = true;
    try {
      while (cola.size) {
        const ids = [...cola].slice(0, IDS_POR_LECTURA);
        for (const id of ids) cola.delete(id);
        const leer: string[] = [];
        for (const id of ids) { if (pendientes.get(id)) aplazadas.add(id); else leer.push(id); }
        if (!leer.length) continue;
        const desde = seq;
        const filas = (await p.sesion().catch(() => false)) ? await p.leeFilas(leer).catch(() => null) : null;
        if (!filas) {
          // Un fallo no quita nada de la pantalla. Tras varios, se deja para la próxima puesta al día.
          if (++fallos < MAX_FALLOS) encola(leer, REINTENTO_MS);
          else { fallos = 0; cola.clear(); }
          return;
        }
        fallos = 0;
        // Lo que se tocó mientras se leía no se aplica: se vuelve a leer.
        const buenas = new Set(leer.filter((id) => libreDesde(id, desde)));
        for (const id of leer) {
          if (buenas.has(id)) continue;
          if (pendientes.get(id)) aplazadas.add(id); else cola.add(id);
        }
        if (buenas.size) p.cambia((prev) => fundeCandidatos(prev, filas.filter((f) => buenas.has(f.id)), [...buenas]));
      }
    } finally {
      leyendo = false;
    }
  }

  async function alDia(): Promise<void> {
    if (!cargado) { alDiaTrasCargar = true; return; }
    ultimaAlDia = Date.now();
    if (!(await p.sesion().catch(() => false))) return;
    const habia = p.actuales();
    const desde = seq;
    const r = await p.leeLigera().catch(() => null);
    if (!r) return;
    const mias = new Map(habia.map((c) => [c.id, c.updated_at]));
    const hay = new Set(r.filas.map((f) => f.id));
    if (r.completa) {
      const fuera = habia.filter((c) => !hay.has(c.id) && libreDesde(c.id, desde)).map((c) => c.id);
      if (fuera.length) p.cambia((prev) => fundeCandidatos(prev, [], [], fuera));
    }
    encola(r.filas.filter((f) => mias.get(f.id) !== f.updated_at).map((f) => f.id), 0);
  }

  return {
    /** Un `postgres_changes` de recruiting.candidates. */
    evento(tipo: "INSERT" | "UPDATE" | "DELETE", id: unknown) {
      if (typeof id !== "string" || !id) return;
      toca(id);
      if (tipo === "DELETE") {
        cola.delete(id);
        p.cambia((prev) => (prev.some((c) => c.id === id) ? prev.filter((c) => c.id !== id) : prev));
      } else if (cargado) encola([id]);
      // Sin la primera carga terminada no se lee: `trasRecargar` recoge lo tocado entretanto.
    },
    /** Empieza una escritura local; la función devuelta la termina. Entretanto nadie pisa esa fila. */
    escribe(id: string): () => void {
      toca(id);
      pendientes.set(id, (pendientes.get(id) ?? 0) + 1);
      let hecha = false;
      return () => {
        if (hecha) return;
        hecha = true;
        toca(id);
        const n = (pendientes.get(id) ?? 1) - 1;
        if (n > 0) { pendientes.set(id, n); return; }
        pendientes.delete(id);
        if (aplazadas.delete(id)) encola([id]);
      };
    },
    /** Un alta local: si una recarga estaba a medias, se vuelve a leer esa fila después. */
    toca,
    marca: () => seq,
    /** Tras aplicar la lista entera: lo tocado desde `marca`, o con una escritura en curso, pudo quedar viejo y se relee. */
    trasRecargar(marca: number) {
      cargado = true;
      encola([...[...tocado].filter(([, s]) => s > marca).map(([id]) => id), ...pendientes.keys()]);
      if (alDiaTrasCargar) { alDiaTrasCargar = false; this.ponteAlDia(); }
    },
    /** Una consulta ligera (id + updated_at) y solo las filas que difieran. Como mucho una cada 10 s. */
    ponteAlDia() {
      if (timerAlDia) return;
      const falta = ultimaAlDia + MIN_ENTRE_PUESTAS_AL_DIA_MS - Date.now();
      if (falta <= 0) { void alDia(); return; }
      timerAlDia = setTimeout(() => { timerAlDia = null; void alDia(); }, falta);
    },
    para() {
      if (timer) clearTimeout(timer);
      if (timerAlDia) clearTimeout(timerAlDia);
      timer = timerAlDia = null;
    },
  };
}
