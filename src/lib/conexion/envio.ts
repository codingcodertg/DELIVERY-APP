// Mandar el diagnóstico desde el navegador, una vez, y guardarlo si ahora no se puede (2027-01-01).
//
// Lo guardado es de la persona que tenía la sesión: si al ir a mandarlo hay otra, se tira. Sin sesión se queda esperando.
import { APP_VERSIONS } from "@/lib/app-versions";
import { appForPath } from "@/lib/app-for-path";
import { dispositivoDeEsteNavegador } from "@/lib/ayuda-ubicacion";
import { enAppDeEscritorio } from "@/lib/desktop-shell";
import { identidadDeLaCookie } from "@/lib/identidad-de-la-pestana";
import { huellaDelDiagnostico, limpiaDiagnostico, rutaSinFichas, TOPES, type Diagnostico, type TipoDeDiagnostico } from "./informe";
import type { Sonda } from "./reglas";

export const CLAVE_PENDIENTES = "rdz.diagnosticos-pendientes";
export const CLAVE_ENVIADOS = "rdz.diagnosticos-enviados";
const MAX_PENDIENTES = 5;
const DIA_MS = 24 * 60 * 60_000;

export type Destino = "enviado" | "guardado" | "nada";
type Respuesta = "ok" | "otra_persona" | "sin_sesion" | "no_vale" | "luego";

/** Qué se hace con uno guardado, según quién está ahora. */
export function queHacerCon(p: { usuario: string | null; cuando: string }, yo: string | null, ahora: number): "envia" | "espera" | "tira" {
  const edad = ahora - Date.parse(p.cuando);
  if (!p.usuario || !(edad < TOPES.edadMs)) return "tira";
  if (!yo) return "espera";
  return p.usuario === yo ? "envia" : "tira";
}

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true" ? "demo" : null;
/** De quién es la sesión, sin ir a la red. `null` si no hay o no se sabe. */
export function quienSoy(): string | null {
  if (DEMO) return DEMO;
  try {
    const clave = `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0]}-auth-token`;
    return identidadDeLaCookie(document.cookie, clave) ?? null;
  } catch { return null; }
}

function lee<T>(clave: string, vacio: T): T {
  try { return (JSON.parse(localStorage.getItem(clave) ?? "null") as T | null) ?? vacio; } catch { return vacio; }
}
function guarda(clave: string, v: unknown): void {
  try { localStorage.setItem(clave, JSON.stringify(v)); } catch { /* sin almacén no se guarda */ }
}

/** ¿Ya salió hoy, de esta persona y esta falla? Lo dice también el servidor; aquí se ahorra la petición. */
function yaSalio(marca: string, ahora: number): boolean {
  const vistas = lee<Record<string, number>>(CLAVE_ENVIADOS, {});
  return ahora - (vistas[marca] ?? 0) < DIA_MS;
}
function apuntaQueSalio(marca: string, ahora: number): void {
  const vistas = Object.fromEntries(Object.entries(lee<Record<string, number>>(CLAVE_ENVIADOS, {})).filter(([, t]) => ahora - t < DIA_MS));
  guarda(CLAVE_ENVIADOS, { ...vistas, [marca]: ahora });
}

async function manda(d: Diagnostico): Promise<Respuesta> {
  try {
    const res = await fetch("/api/diagnostico", {
      method: "POST", credentials: "same-origin", keepalive: true,
      headers: { "content-type": "application/json" }, body: JSON.stringify(d), signal: AbortSignal.timeout(12_000),
    });
    if (res.ok) return "ok";
    if (res.status === 401) return "sin_sesion";
    if (res.status === 409) return "otra_persona";
    return res.status >= 500 || res.status === 429 ? "luego" : "no_vale";
  } catch { return "luego"; }
}

const marcaDe = (d: Diagnostico) => `${d.usuario}|${huellaDelDiagnostico(d)}`;
function aLaCola(d: Diagnostico): void {
  const cola = lee<Diagnostico[]>(CLAVE_PENDIENTES, []).filter((x) => marcaDe(x) !== marcaDe(d));
  guarda(CLAVE_PENDIENTES, [...cola, d].slice(-MAX_PENDIENTES));
}

const enMarcha = new Map<string, Promise<Destino>>();

/** Manda el diagnóstico de lo que acaba de pasar. Nunca lanza. */
export function informaDiagnostico(a: {
  tipo: TipoDeDiagnostico; error?: { message?: string; stack?: string } | null; componente: string; sondas: Sonda[]; intentos: number;
  /** El servidor no contesta: no se intenta, se guarda. */
  soloGuardar?: boolean;
}): Promise<Destino> {
  try {
    const usuario = quienSoy();
    if (!usuario) return Promise.resolve("nada");
    const crudo: Diagnostico = {
      usuario, tipo: a.tipo, ruta: rutaSinFichas(window.location.pathname), version: APP_VERSIONS[appForPath(window.location.pathname)],
      componente: a.componente, mensaje: a.error?.message ?? "", pila: a.error?.stack ?? "", sondas: a.sondas, intentos: a.intentos,
      escritorio: enAppDeEscritorio(window), cuando: new Date().toISOString(), dispositivo: dispositivoDeEsteNavegador(),
    };
    // Limpio desde aquí: así tampoco queda nada de más guardado en el equipo.
    const limpio = limpiaDiagnostico(crudo, Date.now());
    if (!limpio) return Promise.resolve("nada");
    const d: Diagnostico = { ...crudo, mensaje: limpio.mensaje, pila: limpio.pila, componente: limpio.componente };
    const marca = marcaDe(d);
    const yendo = enMarcha.get(marca);
    if (yendo) return yendo;
    if (yaSalio(marca, Date.now())) return Promise.resolve("enviado");
    const va = (async (): Promise<Destino> => {
      const r = a.soloGuardar ? "luego" : await manda(d);
      if (r === "ok") { apuntaQueSalio(marca, Date.now()); return "enviado"; }
      if (r === "luego" || r === "sin_sesion") { aLaCola(d); return "guardado"; }
      return "nada";
    })().finally(() => enMarcha.delete(marca));
    enMarcha.set(marca, va);
    return va;
  } catch { return Promise.resolve("nada"); }
}

let vaciando = false;
/** Manda lo que quedó guardado. Se llama al cargar la app y al volver la red. */
export async function enviaDiagnosticosPendientes(): Promise<void> {
  if (vaciando) return;
  vaciando = true;
  try {
    const cola = lee<Diagnostico[]>(CLAVE_PENDIENTES, []);
    if (!Array.isArray(cola) || !cola.length) return;
    const quedan: Diagnostico[] = [];
    for (const d of cola) {
      const ahora = Date.now();
      const que = queHacerCon(d, quienSoy(), ahora);
      if (que === "tira" || yaSalio(marcaDe(d), ahora)) continue;
      const r = que === "espera" ? "sin_sesion" : await manda(d);
      if (r === "ok") apuntaQueSalio(marcaDe(d), ahora);
      else if (r === "luego" || r === "sin_sesion") quedan.push(d);
    }
    guarda(CLAVE_PENDIENTES, quedan);
  } catch { /* se intenta la próxima vez */ } finally { vaciando = false; }
}
