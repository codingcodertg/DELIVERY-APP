import { clavePublica, dejaPaso, queHaceEstaPestana, rutaDelAviso } from "@/lib/avisos-web/estado";

/**
 * La suscripción Web Push de este navegador: encender, apagar, probar y ponerla al día al arrancar. Sin React y con todo
 * lo del navegador por parámetro (`Navegador`), para probar el ciclo entero en node.
 *
 * Lo que la persona eligió vive en este dispositivo (`rtg_avisos_web`), no se deduce del permiso: Time Tracker también
 * pide permiso de notificaciones, y quien apagó los avisos aquí sigue con el permiso concedido.
 */
export const SW_DE_AVISOS = "/avisos-sw.js";
export const RUTA_DE_AVISOS_WEB = "/api/push/web";
export const CLAVE_MARCA = "rtg_avisos_web";
/**
 * Con el permiso dado, se vuelve a guardar cada 10 minutos: si el servidor la borró y la sesión sigue, vuelve sola. Si nada
 * cambió, el servidor no vuelve a escribir la suscripción, pero cada POST sí se apunta en el límite de peticiones (20 por
 * minuto y persona): por eso no se hace más a menudo.
 */
export const CADA_CUANTO_SE_GUARDA_MS = 10 * 60_000;
/** Lo mínimo entre dos intentos que fallan: ni volver a la pestaña ni el reloj insisten antes. El botón «Encender», sí. */
export const ESPERA_TRAS_FALLO_MS = 60_000;

export interface Marca { quiere: boolean; de: string | null; endpoint: string | null; guardado: number; /** Cuándo falló el último intento; 0 si salió bien. */ fallo?: number; /** A nombre de quién era ese intento. */ falloDe?: string | null }
type Almacen = Pick<Storage, "getItem" | "setItem">;

export interface Navegador {
  sw: ServiceWorkerContainer;
  permiso: () => NotificationPermission;
  pidePermiso: () => Promise<NotificationPermission>;
  almacen: Almacen;
  fetch: typeof fetch;
  clave: string | undefined;
  /** El demo no tiene servidor: guardar siempre va bien y la prueba la enseña el propio navegador. */
  demo?: boolean;
  ahora?: () => number;
}

export type Resultado = { ok: true } | { ok: false; motivo: "permiso" | "clave" | "navegador" | "servidor" | "caducada" };

export function leeMarca(a: Almacen): Marca | null {
  try {
    const m = JSON.parse(a.getItem(CLAVE_MARCA) ?? "null") as Partial<Marca> | null;
    if (!m || typeof m.quiere !== "boolean") return null;
    return { quiere: m.quiere, de: typeof m.de === "string" ? m.de : null, endpoint: typeof m.endpoint === "string" ? m.endpoint : null, guardado: Number(m.guardado) || 0, fallo: Number(m.fallo) || 0, falloDe: typeof m.falloDe === "string" ? m.falloDe : null };
  } catch {
    return null;
  }
}
function escribeMarca(a: Almacen, m: Marca) {
  try { a.setItem(CLAVE_MARCA, JSON.stringify(m)); } catch { /* sin almacén: se vuelve a guardar la próxima vez */ }
}

/** ¿Suena ya por push este dispositivo? Lo miran los avisos que pinta la propia página, para no salir dos veces. */
export function avisosWebEncendidos(a: Almacen | null | undefined): boolean {
  const m = a ? leeMarca(a) : null;
  return !!m?.quiere && !!m.de;
}

const esElNuestro = (r: ServiceWorkerRegistration) =>
  [r.active, r.waiting, r.installing].some((s) => s && new URL(s.scriptURL).pathname === SW_DE_AVISOS);

async function registroActual(n: Navegador): Promise<ServiceWorkerRegistration | null> {
  return (await n.sw.getRegistrations()).find(esElNuestro) ?? null;
}

async function registra(n: Navegador): Promise<ServiceWorkerRegistration> {
  const r = await n.sw.register(SW_DE_AVISOS, { scope: "/", updateViaCache: "none" });
  const s = r.active ? null : r.installing ?? r.waiting;
  if (s) await new Promise<void>((bien, mal) => {
    const mira = () => { if (s.state === "activated") bien(); else if (s.state === "redundant") mal(new Error("sw")); };
    s.addEventListener("statechange", mira);
    mira();
  });
  return r;
}

/** ¿La suscripción se hizo con la clave de ahora? Con otra, el servicio de push rechaza cada envío: cuenta como caducada. */
export function mismaClave(sub: PushSubscription, clave: Uint8Array): boolean {
  const k = sub.options?.applicationServerKey;
  if (!k) return false;
  const b = new Uint8Array(k);
  return b.length === clave.length && b.every((x, i) => x === clave[i]);
}

/** Da de baja el service worker de la app de fichaje vieja. Devuelve si tenía avisos encendidos (la persona ya dijo que sí). */
export async function limpiaRegistrosViejos(n: Navegador): Promise<boolean> {
  let tenia = false;
  for (const r of await n.sw.getRegistrations()) {
    const s = r.active ?? r.waiting ?? r.installing;
    if (!s || !new URL(s.scriptURL).pathname.endsWith("/clockin-sw.js")) continue;
    const sub = await r.pushManager?.getSubscription().catch(() => null);
    if (sub) { tenia = true; await sub.unsubscribe().catch(() => false); }
    await r.unregister().catch(() => false);
  }
  return tenia;
}

async function suscribe(n: Navegador, clave: Uint8Array<ArrayBuffer>, deNuevo = false): Promise<PushSubscription> {
  const r = await registra(n);
  const vieja = await r.pushManager.getSubscription();
  if (vieja && !deNuevo && mismaClave(vieja, clave)) return vieja;
  if (vieja) await vieja.unsubscribe();
  return r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clave });
}

const cuerpo = (sub: PushSubscription) => {
  const j = sub.toJSON();
  return { endpoint: sub.endpoint, p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" };
};

async function pide(n: Navegador, method: "POST" | "DELETE", body: unknown): Promise<{ ok: boolean; estado: number; caducada?: boolean }> {
  if (n.demo) return { ok: true, estado: 200 };
  try {
    const r = await n.fetch(RUTA_DE_AVISOS_WEB, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(method === "DELETE" ? 4000 : 15_000) });
    const j = (await r.json().catch(() => ({}))) as { caducada?: boolean };
    return { ok: r.ok, estado: r.status, caducada: j.caducada === true };
  } catch {
    return { ok: false, estado: 0 }; // no llegó o no contestó
  }
}

/**
 * Que el servidor olvide este navegador (la fila de su cookie). Se reintenta una vez; si tampoco, se quita la suscripción
 * del navegador: sin ella nada suena aquí, y el servidor borra la fila en el siguiente envío.
 */
async function olvida(n: Navegador): Promise<boolean> {
  const ok = (await pide(n, "DELETE", {})).ok || (await pide(n, "DELETE", {})).ok;
  if (!ok) await (await registroActual(n))?.pushManager.getSubscription().then((s) => s?.unsubscribe());
  return ok;
}

/** El servidor dijo que no a esta persona o a este dispositivo. Lo demás (sin red, 429, 5xx) es de un momento. */
const RECHAZOS = [401, 403, 409];

async function guarda(n: Navegador, sub: PushSubscription, userId: string): Promise<boolean> {
  const antes = leeMarca(n.almacen);
  const { ok, estado } = await pide(n, "POST", cuerpo(sub));
  const ahora = (n.ahora ?? Date.now)();
  // Se lee otra vez: mientras el POST iba y venía pudieron tocar «Apagar», y eso manda.
  const marca = leeMarca(n.almacen);
  if (marca?.quiere === false) {
    await olvida(n).catch(() => false);
    await sub.unsubscribe().catch(() => false);
    return false;
  }
  // Apagaron y encendieron otra vez en ese rato: la marca ya es de otra suscripción (o la está esperando) y esta es vieja.
  // Solo se pide guardar la nueva pronto: la cookie de este navegador puede haberse quedado con la fila vieja.
  if (marca && marca.endpoint !== sub.endpoint && marca.endpoint !== (antes?.endpoint ?? null)) {
    if (ok && marca.de) escribeMarca(n.almacen, { ...marca, guardado: 0 });
    return ok;
  }
  if (ok) escribeMarca(n.almacen, { quiere: true, de: userId, endpoint: sub.endpoint, guardado: ahora });
  // Ya estaba guardada así y falló un momento: sigue encendida, y se reintenta en la siguiente vuelta.
  else if (marca?.de === userId && marca.endpoint === sub.endpoint && !RECHAZOS.includes(estado)) escribeMarca(n.almacen, { ...marca, fallo: ahora, falloDe: userId });
  // Un alta que no llegó, o un rechazo: «la quiere, pero sin dueño». El control sale apagado y se reintenta.
  else escribeMarca(n.almacen, { quiere: true, de: null, endpoint: sub.endpoint, guardado: 0, fallo: ahora, falloDe: userId });
  return ok;
}

/** El botón «Encender». El permiso se pide lo PRIMERO, sin esperar a nada antes: Safari solo lo deja dentro del toque. */
export async function enciende(n: Navegador, userId: string): Promise<Resultado> {
  const permiso = await n.pidePermiso().catch(() => "default" as const);
  if (permiso !== "granted") return { ok: false, motivo: "permiso" };
  const clave = clavePublica(n.clave);
  if (!clave) return { ok: false, motivo: "clave" };
  try {
    await limpiaRegistrosViejos(n);
    // Tras un «Apagar», que la marca diga ya que la quiere: `guarda` no pisa un «no».
    if (leeMarca(n.almacen)?.quiere === false) escribeMarca(n.almacen, { quiere: true, de: null, endpoint: null, guardado: 0 });
    return (await guarda(n, await suscribe(n, clave), userId)) ? { ok: true } : { ok: false, motivo: "servidor" };
  } catch {
    return { ok: false, motivo: "navegador" };
  }
}

/** «Apagar»: aunque el servidor no conteste, sin suscripción este navegador ya no recibe nada. */
export async function apaga(n: Navegador): Promise<void> {
  const sub = await (await registroActual(n))?.pushManager.getSubscription();
  escribeMarca(n.almacen, { quiere: false, de: null, endpoint: null, guardado: 0 });
  await olvida(n).catch(() => false);
  await sub?.unsubscribe().catch(() => false);
}

/** «Mándame una prueba»: la guarda otra vez y la manda solo a este dispositivo. Si estaba caducada, la renueva. */
export async function prueba(n: Navegador, userId: string, textoDelDemo: { title: string; body: string }): Promise<Resultado> {
  const clave = clavePublica(n.clave);
  if (!clave) return { ok: false, motivo: "clave" };
  try {
    const sub = await suscribe(n, clave);
    if (n.demo) {
      await (await registra(n)).showNotification(textoDelDemo.title, { body: textoDelDemo.body, icon: "/icon-192.png", data: { url: "/home" } });
      return { ok: true };
    }
    const r = await pide(n, "POST", { ...cuerpo(sub), prueba: true });
    if (r.ok) return { ok: true };
    if (!r.caducada) return { ok: false, motivo: "servidor" };
    await guarda(n, await suscribe(n, clave, true), userId);
    return { ok: false, motivo: "caducada" };
  } catch {
    return { ok: false, motivo: "navegador" };
  }
}

/** La suscripción de este dispositivo si está encendida, viva y hecha con la clave de ahora. */
async function laViva(n: Navegador): Promise<PushSubscription | null> {
  const clave = clavePublica(n.clave);
  if (!clave || !avisosWebEncendidos(n.almacen)) return null;
  try {
    const sub = await (await registroActual(n))?.pushManager.getSubscription();
    return sub && mismaClave(sub, clave) ? sub : null;
  } catch {
    return null;
  }
}

/** ¿Está suscrito y guardado este dispositivo? */
export const estaSuscrito = async (n: Navegador): Promise<boolean> => !!(await laViva(n));

/** Quién dice auth-js que está dentro. Con error no dice «nadie»: dice que no lo sabe. */
export function quienDice(r: { data: { session: { user: { id: string } } | null }; error: unknown }): string | null | undefined {
  return r.data.session?.user.id ?? (r.error ? undefined : null);
}

/**
 * «Cerrar sesión en todos los dispositivos»: primero se intenta quitar los avisos (dos veces, con la sesión todavía
 * viva) y DESPUÉS se cierran las sesiones, pase lo que pase con lo primero. Devuelve si los avisos se quitaron.
 */
export async function cierraEnTodos(quitaAvisos: () => Promise<boolean>, cierraSesiones: () => Promise<void>, limiteMs = 5000): Promise<boolean> {
  const intenta = () => Promise.race([
    Promise.resolve().then(quitaAvisos).catch(() => false),
    new Promise<boolean>((r) => { setTimeout(() => r(false), limiteMs); }),
  ]);
  const quitados = (await intenta()) || (await intenta());
  await cierraSesiones();
  return quitados;
}

/** Antes de una salida que no pasa por `/auth/signout`. Nunca lanza. */
export async function olvidaEsteNavegadorAlSalir(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  await olvida({ sw: navigator.serviceWorker, fetch: window.fetch.bind(window) } as Navegador).catch(() => false);
}

/**
 * Al arrancar, sin preguntar nada a nadie: si aquí se encendieron los avisos y el permiso sigue dado, la suscripción se
 * renueva si caducó o cambió la clave, y pasa a nombre de quien entró. Sin sesión (se cerró aquí, la
 * cerró un admin, caducó) el servidor olvida este navegador, por si no lo hizo ya, y quien entre la guarda a su nombre.
 *
 * `puede` se pregunta solo cuando hay algo que guardar: dentro de «Cambiar usuario» o en modo enseñanza dice que no.
 */
export async function ponAlDia(n: Navegador, userId: string | null | undefined, puede: () => Promise<boolean>): Promise<void> {
  // No se pudo leer la sesión: ni se guarda ni se olvida nada. Un teléfono sin señal no ha cerrado sesión.
  if (userId === undefined) return;
  const marca = leeMarca(n.almacen);
  if (!userId) {
    // La espera tras un fallo era de la sesión que se fue: quien entre no la hereda.
    if (!marca?.de) { if (marca?.fallo) escribeMarca(n.almacen, { ...marca, fallo: 0 }); return; }
    escribeMarca(n.almacen, { ...marca, de: null, guardado: 0, fallo: 0 });
    await olvida(n).catch(() => false);
    return;
  }
  const clave = clavePublica(n.clave);
  if (!clave || n.permiso() !== "granted" || marca?.quiere === false) return;
  try {
    const registros = await n.sw.getRegistrations();
    if (!marca && !registros.length) return;
    const ahora = (n.ahora ?? Date.now)();
    const desdeElFallo = ahora - (marca?.fallo || -Infinity);
    // La espera es de quien falló: si entró otra persona, la suya se guarda ya.
    if (marca?.falloDe === userId && desdeElFallo >= 0 && desdeElFallo < ESPERA_TRAS_FALLO_MS) return;
    const reciente = marca?.de === userId && ahora - marca.guardado < CADA_CUANTO_SE_GUARDA_MS;
    // Con otra dirección que la guardada (el navegador la cambió solo), se guarda ya: a la vieja no llega nada.
    if (reciente && (await laViva(n))?.endpoint === marca.endpoint) return;
    if (!(await puede())) return;
    const teniaVieja = await limpiaRegistrosViejos(n);
    if (!marca?.quiere && !teniaVieja) return;
    if (leeMarca(n.almacen)?.quiere === false) return; // «Apagar» mientras se preguntaba
    await guarda(n, await suscribe(n, clave), userId);
  } catch { /* se reintenta en la próxima carga */ }
}

/**
 * Cuánto falta para volver a guardar. Si estaba guardada y falló un momento, lo que quede de la espera corta. Sin dueño (un
 * alta que no llegó, un rechazo), otra vuelta entera: un navegador rechazado no pregunta cada minuto.
 */
export function esperaDelReloj(marca: Marca | null, ahora: number): number {
  const trasElFallo = marca?.de && marca.fallo ? marca.fallo + ESPERA_TRAS_FALLO_MS - ahora : 0;
  if (trasElFallo > 0 && trasElFallo <= ESPERA_TRAS_FALLO_MS) return trasElFallo + 1000;
  const falta = marca?.de ? marca.guardado + CADA_CUANTO_SE_GUARDA_MS - ahora : 0;
  return falta > 0 && falta <= CADA_CUANTO_SE_GUARDA_MS ? falta + 1000 : CADA_CUANTO_SE_GUARDA_MS;
}

/**
 * Un trabajo que no corre dos veces a la vez. Quien llama mientras corre hace que se repita al terminar, y espera también a
 * eso: el que entra rápido no se queda con la vuelta que todavía vio «nadie».
 */
export function unaALaVez(trabajo: () => Promise<void>): () => Promise<void> {
  let corre: Promise<void> | null = null;
  let otra = false;
  return () => {
    if (corre) { otra = true; return corre; }
    corre = (async () => {
      do { otra = false; await trabajo().catch(() => {}); } while (otra);
    })().finally(() => { corre = null; });
    return corre;
  };
}

/**
 * La página contesta al worker cuando se toca un aviso (ver `notificationclick` en public/avisos-sw.js): dice qué puede, y
 * solo se mueve si es la elegida. `libre` se mira en ese momento.
 */
export function oyeLosToques(sw: Pick<ServiceWorkerContainer, "addEventListener" | "removeEventListener">, p: {
  aqui: () => { origin: string; pathname: string; search: string };
  libre: () => boolean;
  ve: (ruta: string, conPaso: boolean) => void;
  /** Fue la elegida: el respaldo del toque (`destino-guardado.ts`) ya no hace falta. */
  atendido?: () => void;
}): () => void {
  const oye = (e: Event) => {
    const { data, ports } = e as MessageEvent<{ tipo?: unknown; ruta?: unknown } | null>;
    const puerto = ports?.[0];
    if (data?.tipo !== "rtg:abre-aviso" || !puerto) return;
    const aqui = p.aqui();
    const ruta = rutaDelAviso(data.ruta, aqui.origin);
    const puede = queHaceEstaPestana(ruta, aqui, p.libre());
    puerto.onmessage = () => { puerto.close(); p.atendido?.(); if (puede === "aqui" || puede === "menu") p.ve(ruta, dejaPaso(ruta, aqui)); };
    puerto.postMessage(puede);
  };
  sw.addEventListener("message", oye);
  return () => sw.removeEventListener("message", oye);
}
