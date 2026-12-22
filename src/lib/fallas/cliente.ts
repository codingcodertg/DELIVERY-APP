// Captura de fallas del NAVEGADOR. Informar nunca lanza ni vuelve a informar: si el envío falla, se olvida (una falla
// perdida es mejor que un bucle de fallas que se reportan a sí mismas). Las huellas repetidas se mandan una vez por
// minuto (`Desduplicador`), y lo que sale va en lotes a /api/fallas.
//
// 2026-11-29: además, un `fetch` envuelto (`instalarRastreoDeRed`) recuerda qué petición falló (la ruta, y el id de la
// acción de servidor si la había) para rotular la falla; y una acción que Next ya no conoce (pestaña con un despliegue
// viejo) recarga la página una vez y no se vuelve a registrar.

import { enAppDeEscritorio } from "@/lib/desktop-shell";
import { safeToReload } from "@/lib/app-update";
import { canAutoReload, markAutoReload } from "@/lib/stale-chunk";
import {
  CABECERA_ACCION_NO_ENCONTRADA,
  conRotulo,
  descripcionDePeticion,
  esAccionNoEncontrada,
  esCorteDeRed,
  esRuidoDeRed,
  type PeticionRastreada,
  VENTANA_DE_CORTE_MS,
} from "./red";
import { cabeEnElCuerpo, Desduplicador, LIMITES, normalizarFalla, type OrigenDeFalla } from "./reglas";

const RETRASO_DE_ENVIO_MS = 1500;
const desduplicador = new Desduplicador();
let cola: Record<string, unknown>[] = [];
let temporizador: ReturnType<typeof setTimeout> | null = null;

/** Clave de sessionStorage: cuándo recargó esta pestaña por una versión nueva. Sobrevive a la recarga, que es el punto. */
export const RECARGA_DE_VERSION_KEY = "rdz.recarga-de-version";
/** Clave de sessionStorage: que esta pestaña ya registró una acción no encontrada (solo la primera vez). */
export const ACCION_VISTA_KEY = "rdz.accion-no-encontrada-vista";

/** Ruidos del navegador que no son fallas de la app. */
const RUIDO = [/ResizeObserver loop/i, /^Script error\.?$/i];

let descargandoDesde: number | null = null;
let ultimaAccion: PeticionRastreada | null = null;
let ultimaFallaDeRed: PeticionRastreada | null = null;
let accionVistaEnPagina = false;
let enVuelo = 0;

/** Peticiones que escriben (todo menos GET y HEAD) y aún no tienen respuesta. Lo mira la actualización obligatoria. */
export function escriturasEnVuelo(): number {
  return enVuelo;
}

function esEscritura(input: RequestInfo | URL, init?: RequestInit): boolean {
  const metodo = init?.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET");
  return !/^(GET|HEAD)$/i.test(metodo);
}

function enviarCola(): void {
  temporizador = null;
  const lote = cola.splice(0, LIMITES.lote);
  if (lote.length === 0) return;
  try {
    const cuerpo = JSON.stringify({ fallas: lote });
    if (!cabeEnElCuerpo(cuerpo)) return;
    // keepalive: que el envío sobreviva si la pestaña se cierra o cambia de página.
    void fetch("/api/fallas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: cuerpo,
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => undefined);
  } catch {
    // Sin red o sin fetch: se pierde esta tanda, nada más.
  }
  // Si quedan más fallas que el lote, la siguiente tanda sale en otro envío.
  if (cola.length > 0) programarEnvio();
}

function programarEnvio(): void {
  if (temporizador !== null) return;
  temporizador = setTimeout(enviarCola, RETRASO_DE_ENVIO_MS);
}

/** ¿Se puede leer sessionStorage? Sin él no hay guardián, y por eso no se recarga. */
function almacenDisponible(): boolean {
  try {
    sessionStorage.getItem(ACCION_VISTA_KEY);
    return true;
  } catch {
    return false;
  }
}

function leerNumero(clave: string): number | null {
  try {
    const v = sessionStorage.getItem(clave);
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function marcarRecargaDeVersion(): void {
  try {
    sessionStorage.setItem(RECARGA_DE_VERSION_KEY, String(Date.now()));
  } catch {
    /* sin almacén: el ruido de la recarga se registra, nada más */
  }
}

function estadoDePagina(ahora: number) {
  return {
    oculta: document.visibilityState === "hidden",
    sinRed: navigator.onLine === false,
    descargandoDesde,
    recargaDeVersionEn: leerNumero(RECARGA_DE_VERSION_KEY),
    ahora,
  };
}

/** La petición reciente que explica el mensaje: un corte de red → el último fetch que falló; un error de acción o una
 * promesa sin manejar → la última acción de servidor. Solo si pasó hace poco. */
function rotuloDeLaFalla(mensaje: string, componente: string | null, ahora: number): string | null {
  const reciente = (p: PeticionRastreada | null): p is PeticionRastreada => p !== null && ahora - p.en < VENTANA_DE_CORTE_MS;
  if (esCorteDeRed(mensaje) && reciente(ultimaFallaDeRed)) return descripcionDePeticion(ultimaFallaDeRed);
  if ((componente === "promesa" || esAccionNoEncontrada(mensaje)) && reciente(ultimaAccion)) {
    return descripcionDePeticion(ultimaAccion);
  }
  return null;
}

/**
 * La primera vez que esta pestaña ve una acción no encontrada, se registra. Y se recarga la página UNA vez (el guardián
 * es `canAutoReload`, de la recarga por bundle viejo: como mucho una cada diez minutos). Si no hay sessionStorage, no
 * se recarga: sin guardián, un bucle no tiene freno. Si la pantalla tiene algo a medio hacer, no se recarga ahora; el
 * siguiente aviso lo intenta otra vez. Devuelve si esta vez hay que registrarla.
 */
function atenderAccionNoEncontrada(): boolean {
  const almacen = almacenDisponible();
  const primera = !accionVistaEnPagina && !(almacen && sessionStorage.getItem(ACCION_VISTA_KEY) !== null);
  accionVistaEnPagina = true;
  if (primera && almacen) {
    try {
      sessionStorage.setItem(ACCION_VISTA_KEY, String(Date.now()));
    } catch {
      /* sin almacén: se registra solo esta página */
    }
  }
  if (almacen && canAutoReload() && safeToReload(document)) {
    markAutoReload();
    marcarRecargaDeVersion();
    window.dispatchEvent(new Event("rtg:before-reload"));
    // Dar tiempo a que la falla salga en la cola (RETRASO_DE_ENVIO_MS) antes de dejar la página.
    setTimeout(() => window.location.reload(), RETRASO_DE_ENVIO_MS + 200);
  }
  return primera;
}

/**
 * Informa una falla del navegador. `origen` es «cliente» (excepción no capturada, error de un componente) o «accion»
 * (una escritura que la base rechazó). Nunca lanza.
 */
export function informarFalla(
  error: unknown,
  extra: { origen?: OrigenDeFalla; componente?: string | null } = {},
): void {
  try {
    if (typeof window === "undefined") return;
    const e = error instanceof Error ? error : null;
    const mensaje = e?.message || (typeof error === "string" ? error : "") || "Error desconocido";
    if (RUIDO.some((r) => r.test(mensaje))) return;
    const ahora = Date.now();
    if (esAccionNoEncontrada(mensaje)) {
      // Pestaña con un despliegue viejo: se recarga (una vez) y solo la primera vez se cuenta.
      if (!atenderAccionNoEncontrada()) return;
    } else if (esRuidoDeRed(mensaje, estadoDePagina(ahora))) {
      return;
    }
    const componente = extra.componente ?? null;
    const rotulo = rotuloDeLaFalla(mensaje, componente, ahora);
    const falla = normalizarFalla(
      {
        origen: extra.origen ?? "cliente",
        ruta: window.location.pathname,
        mensaje: conRotulo(mensaje, rotulo),
        pila: e?.stack ?? "",
        componente,
      },
      {
        navegador: navigator.userAgent,
        escritorio: enAppDeEscritorio(window),
      },
    );
    if (!falla) return;
    if (!desduplicador.debeEnviarse(falla.huella)) return;
    cola.push({
      origen: falla.origen,
      ruta: falla.ruta,
      mensaje: falla.mensaje,
      pila: falla.pila,
      componente: falla.componente,
      escritorio: falla.escritorio,
    });
    if (cola.length > LIMITES.lote * 4) cola = cola.slice(-LIMITES.lote * 4);
    programarEnvio();
  } catch {
    // Informar una falla no puede causar otra.
  }
}

/** Una escritura que la base rechazó (el mismo error que ya muestra el aviso rojo). Nunca lanza. */
export function informarErrorDeEscritura(tabla: string, error: { message?: string } | null | undefined): void {
  if (!error) return;
  informarFalla(new Error(`No se pudo guardar en ${tabla}: ${error.message ?? "error"}`), {
    origen: "accion",
    componente: tabla,
  });
}

/** Envía lo que quede al salir de la página (pestaña oculta o cerrada). */
export function vaciarAlSalir(): void {
  if (temporizador !== null) {
    clearTimeout(temporizador);
    temporizador = null;
  }
  while (cola.length > 0) enviarCola();
}

/** Las peticiones de un fetch: la ruta de la página y, si es una acción de servidor, su id. Null para /api/fallas. */
function datosDePeticion(input: RequestInfo | URL, init?: RequestInit): PeticionRastreada | null {
  try {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(url, window.location.href);
    if (u.pathname === "/api/fallas") return null;
    const cabeceras = new Headers(init?.headers ?? (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined));
    const accion = cabeceras.get("next-action");
    return { accion: accion ? accion : null, ruta: u.pathname.slice(0, 300), en: Date.now() };
  } catch {
    return { accion: null, ruta: "?", en: Date.now() };
  }
}

/**
 * Envuelve `window.fetch` UNA vez: recuerda la última petición que falló y la última acción de servidor, y detecta la
 * respuesta «acción no encontrada» aunque quien llama la capture sin dejarla llegar al detector. La respuesta que ve
 * quien llama es la misma; esta capa nunca lanza ni cambia nada.
 */
export function instalarRastreoDeRed(): void {
  try {
    if (typeof window === "undefined" || typeof window.fetch !== "function") return;
    const marca = window as unknown as Record<symbol, boolean>;
    const clave = Symbol.for("rtg.rastreo-de-red");
    if (marca[clave]) return;
    marca[clave] = true;
    const original = window.fetch;
    window.fetch = function rastreado(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const datos = datosDePeticion(input, init);
      const pendiente = original.call(window, input, init);
      if (!datos) return pendiente;
      if (esEscritura(input, init)) {
        enVuelo++;
        const baja = () => { enVuelo--; };
        pendiente.then(baja, baja);
      }
      return pendiente.then(
        (res) => {
          try {
            if (datos.accion) {
              ultimaAccion = { ...datos, en: Date.now() };
              if (res.headers.get(CABECERA_ACCION_NO_ENCONTRADA) === "1") {
                informarFalla(new Error(`Server Action "${datos.accion}" was not found on the server.`), { componente: "accion" });
              }
            }
          } catch {
            /* observar nunca cambia la respuesta */
          }
          return res;
        },
        (err: unknown) => {
          try {
            ultimaFallaDeRed = { ...datos, en: Date.now() };
            if (datos.accion) ultimaAccion = { ...datos, en: Date.now() };
          } catch {
            /* ídem */
          }
          throw err;
        },
      );
    } as typeof window.fetch;
    window.addEventListener("pagehide", () => {
      descargandoDesde = Date.now();
    });
    window.addEventListener("pageshow", () => {
      descargandoDesde = null;
    });
    // Toda recarga que pide la propia app (banner de actualización, cronómetro…) pasa por aquí antes de salir.
    window.addEventListener("rtg:before-reload", marcarRecargaDeVersion);
  } catch {
    // Sin rastreo no hay falla: la app sigue igual.
  }
}
