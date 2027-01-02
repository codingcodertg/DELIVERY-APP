// Las tres preguntas a la red (reglas en `reglas.ts`). No llevan nada de nadie: ni cookies, ni de dónde vienen, ni parámetros.
import { esNuestraVersion, NUESTRA_CABECERA, PROVEEDORES, TOPE_DE_SONDA_MS, type QuienContesta, type Sonda, type Sondeo } from "./reglas";

/** El `fetch` del navegador tal como venía: el que envuelve `trozos.ts` avisa de los fallos, y preguntarle daría vueltas. */
const fetchDeVerdad: typeof fetch | null = typeof window === "undefined" ? null : window.fetch.bind(window);

async function sonda(quien: QuienContesta, pide: (senal: AbortSignal) => Promise<Pick<Sonda, "r" | "http">>): Promise<Sonda> {
  const control = new AbortController();
  const desde = performance.now();
  let vencida = false;
  const reloj = setTimeout(() => { vencida = true; control.abort(); }, TOPE_DE_SONDA_MS);
  const ms = () => Math.round(performance.now() - desde);
  try {
    const r = await pide(control.signal);
    return { quien, ms: ms(), ...r };
  } catch {
    return { quien, r: vencida ? "tiempo" : "fallo", ms: ms() };
  } finally {
    clearTimeout(reloj);
  }
}

export function sondeaElSitio(): Promise<Sonda> {
  return sonda("sitio", async (signal) => {
    const res = await fetchDeVerdad!("/api/version", { cache: "no-store", credentials: "omit", signal });
    if (res.status < 500 && res.headers.has(NUESTRA_CABECERA)) return { r: "ok", http: res.status };
    if (!res.ok) return { r: "fallo", http: res.status };
    return { r: esNuestraVersion(await res.json().catch(() => null)) ? "ok" : "raro", http: res.status };
  });
}

/** Las tres a la vez. Si nuestro sitio contesta no hace falta esperar a las otras: quedan con lo que dé tiempo a saber. */
export async function sondea(completo = false): Promise<Sondeo> {
  const sitio = sondeaElSitio();
  const internet = Promise.all(PROVEEDORES.map((p) => sonda(p.quien, async (signal) => {
    // `no-cors`: no se puede leer la respuesta, pero llegar o no llegar es justo lo que se pregunta. Por https un portal de
    // Wi-Fi no puede hacerse pasar por ellos: el certificado no cuadra y la petición falla.
    await fetchDeVerdad!(p.url, { mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal });
    return { r: "ok" };
  })));
  const s = await sitio;
  if (s.r === "ok" && !completo) return { sitio: s, internet: [] };
  return { sitio: s, internet: await internet };
}

/** Vuelve a bajar un fichero nuestro saltándose la copia guardada, y la deja buena: la recarga siguiente ya lee esta. */
export async function refrescaFichero(url: string, tope = 20_000): Promise<"ok" | "no_esta" | "fallo"> {
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), tope);
  try {
    const res = await fetchDeVerdad!(url, { cache: "reload", signal: control.signal });
    if (res.status === 404 || res.status === 410) return "no_esta";
    if (!res.ok) return "fallo";
    await res.arrayBuffer(); // entero: uno a medias falla aquí
    return "ok";
  } catch {
    return "fallo";
  } finally {
    clearTimeout(reloj);
  }
}
