/**
 * Reintentos de la carga del proveedor de datos con espera creciente (auditoría de caídas de Supabase, D-NEXT carga de Supabase).
 *
 * Antes: tres intentos fijos al arrancar (0,4 / 1,5 / 4 s) y un latido cada 15 s, con tope de cinco por racha; y
 * volver a la ventana, recuperar la red o cambiar de pestaña (que disparan juntos) ponían el contador a cero y
 * reintentaban AL INSTANTE. Con la base caída (Micro, 1 GB) eso era cada sesión abierta machacándola al mismo ritmo.
 *
 * Ahora: espera que se dobla en cada intento (1 s, 2 s, 4 s… hasta 60 s), con jitter (cada sesión espera algo
 * distinto y no llegan todas juntas), vuelta al ritmo normal en cuanto una carga sale bien, y un error que no se
 * arregla reintentando (un 4xx que no sea 408/429) no se reintenta solo.
 */

/** Primera espera, en ms. */
export const ESPERA_BASE_MS = 1_000;
/** Tope de una espera, en ms. */
export const ESPERA_TOPE_MS = 60_000;
/** Intentos automáticos por racha; volver a la ventana o recuperar la red da una racha nueva. */
export const INTENTOS_MAX = 8;
/** Separación mínima entre dos «intentos nuevos» por foco/red/pestaña (esos eventos llegan de tres en tres). */
export const SEPARACION_MIN_MS = 5_000;

/**
 * Cuánto esperar antes del intento `intento` (1 = el primero). Exponencial con tope y jitter "igual": entre la
 * mitad y el total de la espera, para que no coincidan las sesiones pero nunca se reintente casi al instante.
 */
export function esperaDeReintento(intento: number, azar: () => number = Math.random): number {
  const n = Math.max(1, Math.floor(intento));
  const cruda = Math.min(ESPERA_TOPE_MS, ESPERA_BASE_MS * 2 ** (n - 1));
  const r = Math.min(1, Math.max(0, azar()));
  return Math.round(cruda / 2 + (cruda / 2) * r);
}

/** Lo que devuelve supabase-js (o lo que se lanzó). */
export interface ErrorDeConsulta {
  status?: number | null;
  error?: { code?: string | null; message?: string | null } | null;
}

/**
 * ¿Vale la pena reintentar? Sí: sin respuesta (red, cancelada), 5xx, 408, 429, tiempo agotado de la base (57014),
 * conexión caída (08xxx), 401 o un mensaje de tiempo/red. No: el resto de los 4xx (un permiso, una columna que no
 * existe), que van a fallar igual dentro de un minuto.
 */
export function esReintentable(r: ErrorDeConsulta): boolean {
  const code = String(r.error?.code ?? "");
  const msg = String(r.error?.message ?? "").toLowerCase();
  if (code === "57014" || code.startsWith("08")) return true;
  if (/timeout|timed out|fetch|network|abort|canceling statement/.test(msg)) return true;
  const s = typeof r.status === "number" ? r.status : 0;
  if (!s) return true;
  // 401: la sesión pudo caducar a mitad de la carga; `ensureSession` la renueva antes del siguiente intento, y si murió
  // de verdad el reintentador ya está bloqueado (authGone).
  if (s >= 500 || s === 401 || s === 408 || s === 429) return true;
  return !(s >= 400 && s < 500);
}

/** De los resultados de una carga: `null` si todo salió bien; si no, si al menos un fallo es reintentable. */
export function fallosDeLaCarga(resultados: readonly unknown[]): null | { reintentable: boolean } {
  const fallos = resultados.filter((r): r is ErrorDeConsulta => !!r && typeof r === "object" && "error" in r && !!(r as ErrorDeConsulta).error);
  if (!fallos.length) return null;
  return { reintentable: fallos.some(esReintentable) };
}

/**
 * Una carga entera a la vez, sin perder la última petición. Mientras una corre, la primera llamada que llega deja
 * UNA ejecución en cola (con la versión de `fn` más reciente, por si cambiaron las consultas) y las siguientes
 * comparten esa misma cola. Así quien llama tras guardar algo recibe una carga que empezó DESPUÉS de su escritura,
 * y diez llamadas seguidas son, como mucho, dos cargas.
 */
export function crearColaDeCarga() {
  let enVuelo: Promise<void> | null = null;
  let siguiente: { fn: () => Promise<void>; p: Promise<void> } | null = null;
  const correr = (fn: () => Promise<void>): Promise<void> => {
    const p = fn().finally(() => { if (enVuelo === p) enVuelo = null; });
    enVuelo = p;
    return p;
  };
  return {
    pedir(fn: () => Promise<void>): Promise<void> {
      if (!enVuelo) return correr(fn);
      if (siguiente) { siguiente.fn = fn; return siguiente.p; }
      const cola: { fn: () => Promise<void>; p: Promise<void> } = { fn, p: Promise.resolve() };
      cola.p = enVuelo.catch(() => {}).then(() => { siguiente = null; return correr(cola.fn); });
      siguiente = cola;
      return cola.p;
    },
    get ocupada() { return enVuelo !== null; },
  };
}

export interface OpcionesDelReintentador {
  /** La carga entera (`reloadAll`). */
  cargar: () => Promise<void>;
  /** El estado de la última carga: `null` = salió bien. */
  fallo: () => null | { reintentable: boolean };
  /** Sin sesión no se reintenta (cada intento sería un 401); lo destraba volver a entrar. */
  bloqueado: () => boolean;
  /** Hay una carga en vuelo: no se arma ni se dispara nada hasta que termine (su resultado decide). */
  ocupado?: () => boolean;
  azar?: () => number;
  ahora?: () => number;
}

/**
 * El programador de reintentos. `revisar()` es barato (no toca la red): se puede llamar en un latido y solo
 * arma UN temporizador si la última carga falló. `nuevo()` es el gesto de volver (foco, red, pestaña): racha
 * nueva e intento inmediato, pero como mucho uno cada `SEPARACION_MIN_MS`.
 */
export function crearReintentador(o: OpcionesDelReintentador) {
  const azar = o.azar ?? Math.random;
  const ahora = o.ahora ?? (() => Date.now());
  const ocupado = o.ocupado ?? (() => false);
  let intentos = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let parado = false;
  let ultimoNuevo = -Infinity;

  const trasCargar = () => {
    if (!o.fallo()) intentos = 0;
    revisar();
  };
  const intentar = () => {
    intentos += 1;
    void o.cargar().catch(() => { /* la marca de fallo la pone la carga */ }).then(trasCargar);
  };
  function revisar() {
    if (parado || timer || ocupado()) return;
    const f = o.fallo();
    if (!f) { intentos = 0; return; }
    if (!f.reintentable || o.bloqueado() || intentos >= INTENTOS_MAX) return;
    timer = setTimeout(() => {
      timer = null;
      if (parado || !o.fallo() || o.bloqueado()) return;
      // Otra carga (la de una pantalla, la de un guardado) ya está preguntando: su resultado decide; el latido
      // vuelve a mirar después. No cuenta como intento.
      if (ocupado()) return;
      intentar();
    }, esperaDeReintento(intentos + 1, azar));
  }
  return {
    revisar,
    nuevo(): boolean {
      if (parado) return false;
      const t = ahora();
      if (t - ultimoNuevo < SEPARACION_MIN_MS) return false;
      ultimoNuevo = t;
      intentos = 0;
      if (timer) { clearTimeout(timer); timer = null; }
      if (!o.fallo() || o.bloqueado()) return true;
      intentar();
      return true;
    },
    parar() {
      parado = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    /** Para las pruebas. */
    get intentos() { return intentos; },
  };
}
