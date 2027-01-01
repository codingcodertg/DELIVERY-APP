// Un solo vigía por página: mientras algo espere a la red, pregunta con espera creciente y avisa a todos a la vez. También
// pinta la franja («Sin conexión, reintentando…» → «Conexión recuperada»), que es la del guion de arranque (`guion.ts`).
import { esperaTras, veredicto, type Veredicto } from "./reglas";
import { sondea } from "./sondeo";

type Franja = "sin_internet" | "servidor" | "vuelve";
declare global { interface Window { __rtgFranja?: (estado: Franja) => void } }

let esperando: (() => void)[] = [];
let reloj: ReturnType<typeof setTimeout> | null = null;
let preguntando = false;
let fallidos = 0;
let ultimaRevision = 0;

async function pregunta(): Promise<void> {
  if (preguntando) return;
  preguntando = true;
  if (reloj) { clearTimeout(reloj); reloj = null; }
  let v: Veredicto = "sin_internet";
  try { v = veredicto(await sondea()); } catch { /* sin respuesta: se vuelve a preguntar */ } finally { preguntando = false; }
  ultimaRevision = Date.now();
  if (v === "bien") {
    if (fallidos > 0) window.__rtgFranja?.("vuelve");
    fallidos = 0;
    const listos = esperando;
    esperando = [];
    for (const sigue of listos) sigue();
    return;
  }
  fallidos++;
  window.__rtgFranja?.(v);
  reloj = setTimeout(() => void pregunta(), esperaTras(fallidos) * 1000);
}

/** Se cumple cuando nuestro sitio contesta. No se cansa: sin red no hay nada mejor que esperar sin romper la pantalla.
 *  `ya`: lo pidió alguien con un clic, así que se pregunta ahora aunque hubiera una espera en marcha. */
export function esperaAlSitio(ya = false): Promise<void> {
  return new Promise((sigue) => { esperando.push(sigue); if (ya || !reloj) void pregunta(); });
}

/** Algo falló o el navegador dice que se fue la red: se comprueba antes de decir nada. Como mucho una vez cada 10 s. */
export function revisaLaConexion(ya = false): void {
  if (reloj || preguntando || (!ya && Date.now() - ultimaRevision < 10_000)) return;
  void pregunta();
}

export function escuchaLaRed(): void {
  window.addEventListener("offline", () => revisaLaConexion(true));
  window.addEventListener("online", () => { if (reloj) void pregunta(); });
}
