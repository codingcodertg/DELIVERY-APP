import { urlDeConversacion } from "@/lib/chat/contrato";
import type { ModoDeLaEntrada } from "@/lib/chat/entrada";

/**
 * Tocar un aviso del chat en la app de Android abre su conversación. Sin React y con todo por parámetro, como `registro.ts`.
 *
 * Lo que trae el aviso no es de confianza. De él solo se leen ids, y la dirección se arma aquí: no hay forma de que un aviso
 * mande a otra parte. La conversación se abre con los permisos de quien la lee; si no es suya, el chat lo dice.
 * Un aviso que no es del chat, viejo o raro no hace nada: la app queda donde estaba.
 */

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const esId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);
const campo = (x: unknown, k: string): unknown => (typeof x === "object" && x !== null && Object.hasOwn(x, k) ? (x as Record<string, unknown>)[k] : undefined);

/** La dirección que abre este toque, o `null` si no abre ninguna. `m` es opcional; si viene mal, no vale nada. */
export function rutaDelToque(accion: unknown): string | null {
  const datos = campo(campo(accion, "notification"), "data");
  const c = campo(datos, "c"), m = campo(datos, "m");
  if (campo(datos, "kind") !== "chat" || !esId(c) || (m !== undefined && !esId(m))) return null;
  return urlDeConversacion(c, m);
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
  /** Qué chat le toca a quien está dentro. `null`: no hay sesión, o está dentro de otra cuenta. */
  modo: () => Promise<ModoDeLaEntrada | null>;
  abre: (ruta: string) => void;
}

/** Una instancia por carga de la página: escucha una sola vez, aunque la pantalla se monte y se desmonte. */
export function creaToques(e: Entorno) {
  let pagina: Pagina | null = null;
  let guardada: string | null = null;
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

  async function atiende(ruta: string, mio: number): Promise<void> {
    for (let i = 0; ; i++) {
      if (!pagina) { guardada = ruta; return; }
      const modo = await pagina.modo().catch((): ModoDeLaEntrada => "sin-saber");
      if (mio !== turno) return;   // tocó otro después: manda el último
      if (modo === "rapida" || modo === "ensayo") break;
      if (modo !== "sin-saber" || i >= PAUSAS_MS.length) return;
      await e.pausa(PAUSAS_MS[i]);
      if (mio !== turno) return;
    }
    if (pagina) pagina.abre(ruta); else guardada = ruta;
  }
  const empieza = (ruta: string) => { void atiende(ruta, turno).catch(() => { /* la app queda donde estaba */ }); };

  function llega(accion: unknown): void {
    try {
      if (esRepetido(accion)) return;
      turno++;
      guardada = null;
      const ruta = rutaDelToque(accion);
      if (ruta) empieza(ruta);
    } catch { /* la app queda donde estaba */ }
  }

  return {
    /** Devuelve cómo soltarla. Un toque que llegue sin nadie montado espera al siguiente. */
    monta(p: Pagina): () => void {
      pagina = p;
      if (!escucha) {
        escucha = true;
        void e.escucha(llega).then((si) => { escucha = si; }, () => { escucha = false; });
      }
      if (guardada) { const ruta = guardada; guardada = null; empieza(ruta); }
      return () => { if (pagina === p) pagina = null; };
    },
  };
}
