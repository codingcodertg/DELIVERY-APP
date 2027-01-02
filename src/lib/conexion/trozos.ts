// Que un corte corto no llegue a ser una pantalla de error (2027-01-01).
//
// Un trozo de la app que no bajó deja su promesa rechazada guardada para siempre (en React.lazy y en el lector de Next):
// «Reintentar» la vuelve a leer y falla igual, y solo queda romper la página. Así que se reintenta ANTES de rechazarla:
//   1. los trozos: se envuelve `__webpack_require__.e`, por donde pasan los de `next/dynamic`, los `import()` y los de cada
//      ruta. Mientras no haya conexión se espera; con el sitio contestando, tres intentos y se deja caer el error;
//   2. cambiar de pantalla: si la petición de Next falla, Next se va con una navegación entera del navegador, que sin red es
//      la página de error del navegador (y en Time Tracker, el reloj desmontado). Se espera y se repite.
import { ficheroDelError, claseDeError } from "./reglas";
import { refrescaFichero } from "./sondeo";
import { escuchaLaRed, esperaAlSitio, revisaLaConexion } from "./vigia";

type Cargador = { e?: ((id: string | number, ...resto: unknown[]) => Promise<unknown>) & { __rtg?: true }; p?: string; u?: (id: string | number) => string };

export const INTENTOS_CON_SITIO = 3;
/** Un trozo que lleva esto sin llegar se pide otra vez por otro lado: una conexión colgada tarda dos minutos en rendirse. */
export const TROZO_COLGADO_MS = 15_000;
const pausa = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Lo que hace falta de fuera, aparte para poder probarlo sin navegador. */
export interface Fuera {
  espera: () => Promise<void>;
  refresca: (url: string) => Promise<"ok" | "no_esta" | "fallo">;
  pausa: (ms: number) => Promise<void>;
}
const DE_VERDAD: Fuera = { espera: esperaAlSitio, refresca: refrescaFichero, pausa };

/** Vuelve a pedir un trozo que falló. Solo gasta intentos cuando el sitio contesta; sin red, espera lo que haga falta. */
export async function recuperaTrozo(pide: () => Promise<unknown>, primero: unknown, f: Fuera = DE_VERDAD): Promise<unknown> {
  let error = primero;
  for (let intento = 1; intento <= INTENTOS_CON_SITIO;) {
    if (claseDeError(error as Error) !== "trozo") throw error;
    await f.espera();
    const url = ficheroDelError(error as Error);
    const fichero = url ? await f.refresca(url) : "ok";
    // Ya no existe: se publicó otra versión. Insistir no sirve; la pantalla recarga.
    if (fichero === "no_esta") throw error;
    if (fichero === "ok") {
      try { return await pide(); } catch (e) { error = e; }
    }
    await f.pausa(400 * 2 ** intento);
    intento++;
  }
  throw error;
}

export function envuelveTrozos(cargador: Cargador, f: Fuera = DE_VERDAD): void {
  const original = cargador.e;
  if (!original || original.__rtg) return;
  const nuevo: Cargador["e"] = (id, ...resto) => {
    const pide = () => original.call(cargador, id, ...resto);
    const primera = pide();
    const reloj = setTimeout(() => void empuja(cargador, id, f), TROZO_COLGADO_MS);
    const para = () => clearTimeout(reloj);
    primera.then(para, para);
    return primera.catch((e: unknown) => recuperaTrozo(pide, e, f));
  };
  nuevo!.__rtg = true;
  cargador.e = nuevo;
}

/** El trozo llega por otra etiqueta: al ejecutarse se apunta él mismo en webpack y cumple la promesa que seguía esperando. */
async function empuja(cargador: Cargador, id: string | number, f: Fuera): Promise<void> {
  if (typeof cargador.p !== "string" || !cargador.u) return;
  const url = cargador.p + cargador.u(id);
  await f.espera();
  if ((await f.refresca(url)) !== "ok") return;
  const s = document.createElement("script");
  s.src = url;
  s.async = true;
  document.head.appendChild(s);
}

/** ¿Es la petición con la que Next cambia de pantalla? */
export function esDeNavegar(init?: RequestInit): boolean {
  return /^get$/i.test(init?.method ?? "GET") && new Headers(init?.headers).get("rsc") === "1";
}

/** Un fetch que, si es de navegar y no hay red, espera y repite en vez de fallar. Lo demás pasa igual, y avisa al vigía. */
export function fetchQueEspera(original: typeof fetch, f: Pick<Fuera, "espera">, avisa: () => void): typeof fetch {
  return async (input, init) => {
    const navega = esDeNavegar(init);
    for (let intento = 1; ; intento++) {
      try {
        const res = await original(input, init);
        // 502-504: el servidor no contestó. Dejarla pasar lleva a una página en blanco de quien lo aloja.
        if (!navega || intento > 1 || res.status < 502 || res.status > 504) return res;
      } catch (e) {
        if (init?.signal?.aborted || (e as Error)?.name === "AbortError") throw e;
        if (!navega) { avisa(); throw e; }
        if (intento > INTENTOS_CON_SITIO) throw e;
      }
      await f.espera();
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    }
  };
}

export function instalaLaRecuperacion(cargador: Cargador | null): void {
  try {
    escuchaLaRed();
    if (cargador) envuelveTrozos(cargador);
    window.fetch = fetchQueEspera(window.fetch.bind(window), DE_VERDAD, revisaLaConexion);
  } catch { /* sin esto la app funciona como antes */ }
}
