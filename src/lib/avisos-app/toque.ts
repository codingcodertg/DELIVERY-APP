import { rutaDelAviso } from "@/lib/avisos-web/estado";
import { urlDeConversacion } from "@/lib/chat/contrato";
import type { ModoDeLaEntrada } from "@/lib/chat/entrada";
import { destinoDelAviso } from "@/lib/destino-del-aviso";
import { rutaDePantalla } from "./pantallas";

/**
 * Tocar un aviso en la app de Android abre su pantalla. Sin React y con todo por parámetro, como `registro.ts`.
 *
 * Lo que trae el aviso no es de confianza. De él solo se leen ids (y una clave de una lista cerrada), y la dirección se arma
 * aquí: no hay forma de que un aviso mande a otra parte.
 * - Del chat: su conversación. Se abre con los permisos de quien la lee; si no es suya, el chat lo dice.
 * - De la campana: trae el id del aviso. Se lee con la sesión de la persona (la base solo da los suyos) y abre lo mismo que
 *   la campana (`destinoDelAviso`), con la misma regla de rutas que la web.
 * - Con una orden y nada más: la orden.
 * Uno viejo o raro no hace nada: la app queda donde estaba.
 */

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const esId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);
const campo = (x: unknown, k: string): unknown => (typeof x === "object" && x !== null && Object.hasOwn(x, k) ? (x as Record<string, unknown>)[k] : undefined);

export type Toque =
  | { tipo: "chat"; ruta: string }
  /** `aviso`: la fila de la campana que hay que leer. `siNo`: lo que se abre si ya no está (la orden, o nada). */
  | { tipo: "aviso"; aviso: string; siNo: string | null }
  | { tipo: "ruta"; ruta: string };

/** Qué pide este toque, o `null` si no abre nada. En el chat, `m` es opcional; si viene mal, no vale nada. */
export function leeToque(accion: unknown): Toque | null {
  const datos = campo(campo(accion, "notification"), "data");
  if (campo(datos, "kind") === "chat") {
    const c = campo(datos, "c"), m = campo(datos, "m");
    return esId(c) && (m === undefined || esId(m)) ? { tipo: "chat", ruta: urlDeConversacion(c, m) } : null;
  }
  const orden = campo(datos, "delivery_id"), aviso = campo(datos, "aviso");
  const deLaOrden = esId(orden) ? "/?order=" + orden : null;
  if (esId(aviso)) return { tipo: "aviso", aviso, siNo: deLaOrden };
  const ruta = deLaOrden ?? rutaDePantalla(campo(datos, "pantalla"));
  return ruta ? { tipo: "ruta", ruta } : null;
}

export interface FilaDeLaCampana { kind: string; delivery_id: string | null; link?: string | null }
/** A dónde lleva un aviso de la campana: a lo mismo que en la campana y en la web. `null`: ese aviso no lleva a ninguna parte. */
export function rutaDeLaFila(fila: FilaDeLaCampana): string | null {
  const destino = destinoDelAviso(fila);
  if (!destino) return null;
  const ruta = rutaDelAviso(destino, "https://hub.invalid");
  return ruta === "/" ? null : ruta;
}

/**
 * Los avisos ya abiertos. Si Android cierra la app por memoria y la persona vuelve a ella, repite el toque que la abrió, y
 * la llevaría otra vez a una conversación vieja. En localStorage, que sobrevive a eso.
 */
const VISTOS = "rtg_avisos_tocados", CUANTOS = 50;
/** Al despertar, el teléfono tarda en tener red: se vuelve a preguntar un poco y se deja. */
const PAUSAS_MS = [1000, 2000, 4000];

export interface Entorno {
  /** `escuchaToquesDeAvisos`: false si no hay plugin o falló. */
  escucha: (cb: (accion: unknown) => void) => Promise<boolean>;
  almacen: () => Pick<Storage, "getItem" | "setItem">;
  pausa: (ms: number) => Promise<void>;
}
export interface Pagina {
  /** ¿Hay alguien dentro, en su propia cuenta? */
  dentro: () => Promise<boolean>;
  /** Qué chat le toca a quien está dentro. */
  modo: () => Promise<ModoDeLaEntrada | null>;
  /** Lee un aviso de la campana con la sesión de la persona. `null`: no es suyo o ya no está. Lanza si no se pudo leer. */
  lee: (aviso: string) => Promise<FilaDeLaCampana | null>;
  abre: (ruta: string) => void;
}

/** Una instancia por carga de la página: escucha una sola vez, aunque la pantalla se monte y se desmonte. */
export function creaToques(e: Entorno) {
  let pagina: Pagina | null = null;
  let guardado: Toque | null = null;
  let escucha = false;
  let turno = 0;

  function esRepetido(accion: unknown): boolean {
    const id = campo(campo(accion, "notification"), "id");
    if (typeof id !== "string" || !id) return false;
    try {
      const v: unknown = JSON.parse(e.almacen().getItem(VISTOS) ?? "[]");
      const vistos = Array.isArray(v) ? v : [];
      if (vistos.includes(id)) return true;
      e.almacen().setItem(VISTOS, JSON.stringify([...vistos, id].slice(-CUANTOS)));
    } catch { /* sin almacén: se abre */ }
    return false;
  }

  /** La dirección, `null` si no abre nada, o lanza si no se pudo saber (sin red). */
  async function resuelve(t: Toque, p: Pagina): Promise<string | null> {
    if (!(await p.dentro())) return null;
    if (t.tipo === "ruta") return t.ruta;
    if (t.tipo === "aviso") {
      const fila = await p.lee(t.aviso);
      return fila ? rutaDeLaFila(fila) : t.siNo;
    }
    const modo = await p.modo();
    if (modo === "sin-saber") throw new Error(modo);
    return modo === "rapida" || modo === "ensayo" ? t.ruta : null;
  }

  async function atiende(t: Toque, mio: number): Promise<void> {
    for (let i = 0; ; i++) {
      if (!pagina) { guardado = t; return; }
      const r = await resuelve(t, pagina).then((ruta) => ({ ruta }), () => null);
      if (mio !== turno) return;   // tocó otro después: manda el último
      if (r) {
        if (r.ruta && pagina) pagina.abre(r.ruta); else if (r.ruta) guardado = t;
        return;
      }
      if (i >= PAUSAS_MS.length) {
        // Sin poder leer el aviso, al menos su orden.
        if (t.tipo === "aviso" && t.siNo) pagina?.abre(t.siNo);
        return;
      }
      await e.pausa(PAUSAS_MS[i]);
      if (mio !== turno) return;
    }
  }
  const empieza = (t: Toque) => { void atiende(t, turno).catch(() => { /* la app queda donde estaba */ }); };

  function llega(accion: unknown): void {
    try {
      if (esRepetido(accion)) return;
      turno++;
      guardado = null;
      const t = leeToque(accion);
      if (t) empieza(t);
    } catch { /* la app queda donde estaba */ }
  }

  return {
    /** El aviso que pintó la propia página (la app estaba delante): lo toca la persona, así que no se mira si se repite. */
    abre(notification: unknown): void {
      turno++;
      guardado = null;
      const t = leeToque({ notification });
      if (t) empieza(t);
    },
    /** Devuelve cómo soltarla. Un toque que llegue sin nadie montado espera al siguiente. */
    monta(p: Pagina): () => void {
      pagina = p;
      if (!escucha) {
        escucha = true;
        void e.escucha(llega).then((si) => { escucha = si; }, () => { escucha = false; });
      }
      if (guardado) { const t = guardado; guardado = null; empieza(t); }
      return () => { if (pagina === p) pagina = null; };
    },
  };
}
