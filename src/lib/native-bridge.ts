// ============================================================
// Bridge to the Android shell (Capacitor).
//
// The same web app runs in three places: a desktop browser, a phone browser,
// and inside the driver APK. Only the last one can report position with the
// screen off, so the app asks here whether the native bridge is present and
// degrades to the browser's own geolocation when it isn't.
//
// Nothing from Capacitor is bundled into the web build — the shell injects
// `window.Capacitor` into the WebView at runtime. That's what keeps the web
// deploy independent of the APK.
// ============================================================

import type { EstadoDePlay } from "@/lib/actualizacion-obligatoria";

/** One position fix, normalised to the shape the app stores. */
export interface NativeFix {
  lat: number;
  lng: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  heading: number | null;
  recorded_at: string;
}

interface BackgroundGeolocationPlugin {
  addWatcher(
    options: {
      backgroundMessage?: string;
      backgroundTitle?: string;
      requestPermissions?: boolean;
      stale?: boolean;
      distanceFilter?: number;
    },
    callback: (position: RawPosition | undefined, error?: { code?: string; message?: string }) => void,
  ): Promise<string>;
  removeWatcher(options: { id: string }): Promise<void>;
  openSettings(): Promise<void>;
}

interface RawPosition {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  speed?: number | null;
  bearing?: number | null;
  time?: number | null;
}

/** Custom plugin (see BatteryGuardPlugin.java) — keeps the location service
 * alive on phones whose battery managers would otherwise kill it. */
/**
 * Everything that has to be true before a shift can be tracked.
 *
 * Tri-state on purpose. `undefined` means "this phone has no such setting, or
 * this APK is too old to read it" — and that must NEVER be treated as denied.
 * Blocking a driver over something we can't verify would leave them unable to
 * work, which is a worse failure than the one this guards against.
 */
export interface DriverPermissionState {
  location?: boolean;
  backgroundLocation?: boolean;
  notifications?: boolean;
  battery?: boolean;
  hibernation?: boolean;
  manufacturer?: string;
  hasOemSettings?: boolean;
  sdk?: number;
}

/** One fix from the native time-based reporter. */
export interface TimedFix {
  lat: number; lng: number;
  accuracy?: number | null; speed?: number | null; bearing?: number | null;
  /** Epoch ms when the position was CAPTURED, not when it reached us. */
  time?: number | null;
}

interface BatteryGuardPlugin {
  startTimedPositions?(opts: { intervalMs: number; watcherId?: string }): Promise<{ started: boolean }>;
  stopTimedPositions?(): Promise<{ stopped: boolean }>;
  addListener?(event: "timedPosition" | "directFix", cb: (f: TimedFix) => void): Promise<{ remove: () => void }>;
  /** D-838 (APK 7): Android sube las posiciones solo. Otra llamada con la subida en marcha solo renueva la llave. */
  startDirectUpload?(opts: { url: string; token: string; intervalMs: number; watcherId?: string }): Promise<{ started: boolean; renewed?: boolean }>;
  stopDirectUpload?(): Promise<{ stopped: boolean }>;
  directUploadState?(): Promise<{ active: boolean; pending: number; lastOkAt: number; lastError: string | null }>;
  permissionState?(): Promise<DriverPermissionState>;
  requestLocation?(): Promise<DriverPermissionState>;
  requestBackgroundLocation?(): Promise<DriverPermissionState>;
  requestNotifications?(): Promise<DriverPermissionState>;
  openAppSettingsPage?(): Promise<{ opened: boolean }>;
  isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean; manufacturer: string; hasOemSettings: boolean; hibernationExempt?: boolean }>;
  requestIgnoreBatteryOptimizations(): Promise<{ ignoring: boolean; opened?: boolean }>;
  requestHibernationExemption?(): Promise<{ exempt: boolean; opened?: boolean }>;
  openOemSettings(): Promise<{ opened: boolean }>;
}

/** @capacitor/push-notifications, present only in an APK built with Firebase. */
interface PushPlugin {
  /** No enseña nada: solo dice cómo está el permiso. */
  checkPermissions?(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  createChannel?(c: { id: string; name: string; description?: string; importance?: number; visibility?: number; vibration?: boolean }): Promise<void>;
  listChannels?(): Promise<{ channels: { id: string; importance?: number }[] }>;
  addListener(event: "pushNotificationReceived", cb: (n: unknown) => void): Promise<{ remove: () => void }> | { remove: () => void };
  addListener(event: "registration", cb: (t: { value: string }) => void): Promise<{ remove: () => void }> | { remove: () => void };
  addListener(event: "registrationError", cb: (e: unknown) => void): Promise<{ remove: () => void }> | { remove: () => void };
  addListener(event: "pushNotificationActionPerformed", cb: (accion: unknown) => void): Promise<{ remove: () => void }> | { remove: () => void };
}

/** APK 18 (PlayUpdatePlugin.java): lo que ofrece Google Play y su pantalla de actualización. */
export type ResultadoDePlay = "ok" | "cancelado" | "fallo" | "no_disponible" | "ocupado";
interface PlayUpdatePlugin {
  state(): Promise<{ estado: EstadoDePlay; version: number }>;
  start(): Promise<{ resultado: ResultadoDePlay }>;
  addListener(event: "resumed", cb: () => void): Promise<{ remove: () => void }> | { remove: () => void };
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    BackgroundGeolocation?: BackgroundGeolocationPlugin;
    BatteryGuard?: BatteryGuardPlugin;
    PushNotifications?: PushPlugin;
    PlayUpdate?: PlayUpdatePlugin;
  };
}

function capacitor(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null;
}

/** True when running inside the driver APK rather than a browser. */
export function isNativeApp(): boolean {
  const c = capacitor();
  return !!c && (c.isNativePlatform?.() ?? false);
}

/** The background-location plugin, or null in a plain browser. */
export function backgroundGeolocation(): BackgroundGeolocationPlugin | null {
  return capacitor()?.Plugins?.BackgroundGeolocation ?? null;
}

// Los vigilantes que este WebView tiene abiertos en Android. Recargar la página (cada versión publicada la recarga) no los quita:
// el plugin los sigue teniendo, con su notificación, y solo se quitan por su id. Por eso el id se apunta donde sobrevive a la
// recarga y muere con el WebView: sessionStorage. Con localStorage quedarían ids de otro proceso, y pedirle al plugin que quite
// uno antes de que su servicio arranque tumba la app.
const VIGILANTES_KEY = "rtg_gps_vigilantes_v1";
function vigilantesAbiertos(): string[] {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(VIGILANTES_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}
function apuntaVigilantes(ids: string[]): void {
  try { sessionStorage.setItem(VIGILANTES_KEY, JSON.stringify(ids)); } catch { /* sin almacén: solo se conoce el de esta página */ }
}
/** Quita uno. Si falla, su id queda apuntado para la próxima vez. */
function quitaVigilante(plugin: BackgroundGeolocationPlugin, id: string): void {
  void plugin.removeWatcher({ id }).then(() => apuntaVigilantes(vigilantesAbiertos().filter((x) => x !== id)), () => { /* sigue apuntado */ });
}

/**
 * Apaga TODO lo que Android siga leyendo, también lo que dejó una página anterior: cada vigilante apuntado, el reloj y la subida
 * directa (lo pendiente de subir sale igual). Repetirlo no hace nada. Fuera de la app, tampoco.
 */
export function apagaElGpsNativo(): void {
  const plugin = backgroundGeolocation();
  if (plugin) for (const id of vigilantesAbiertos()) quitaVigilante(plugin, id);
  paraElRelojNativo();
  void batteryGuard()?.stopDirectUpload?.().catch(() => { /* ya no estaba */ });
}

/**
 * Start reporting position from the native foreground service. Android shows
 * a permanent notification for the whole time this runs, so the driver can
 * always see that sharing is on — and it is torn down on clock-out.
 *
 * Returns a stop function, or null if there's no native bridge.
 */
export async function startNativeWatch(
  onFix: (fix: NativeFix) => void,
  onError: (message: string, denied: boolean) => void,
  labels: { title: string; message: string },
  distanceFilterM = 40,
): Promise<((() => void) & { watcherId?: string }) | null> {
  const plugin = backgroundGeolocation();
  if (!plugin) return null;

  let watcherId: string | null = null;
  let stopped = false;

  const deAntes = vigilantesAbiertos();
  try {
    watcherId = await plugin.addWatcher(
      {
        backgroundTitle: labels.title,
        backgroundMessage: labels.message,
        requestPermissions: true,
        // Skip the cached last-known fix — on a truck that's often the depot
        // from hours ago, which would put the driver in the wrong place.
        stale: false,
        distanceFilter: distanceFilterM,
      },
      (position, error) => {
        if (stopped) return;
        if (error) {
          // El plugin usa el mismo código para «sin permiso» y para «la Ubicación del teléfono está apagada»; el arreglo es otro.
          onError(error.message || "Location error", error.code === "NOT_AUTHORIZED" && !/services disabled/i.test(error.message ?? ""));
          return;
        }
        if (!position) return;
        onFix({
          lat: position.latitude,
          lng: position.longitude,
          accuracy_m: position.accuracy ?? null,
          speed_mps: position.speed ?? null,
          heading: position.bearing ?? null,
          recorded_at: new Date(position.time ?? Date.now()).toISOString(),
        });
      },
    );
  } catch (e) {
    onError(e instanceof Error ? e.message : "Could not start location sharing", false);
    return null;
  }
  if (watcherId) apuntaVigilantes([...vigilantesAbiertos(), watcherId]);
  // Uno a la vez: fuera los de la página anterior a la recarga. DESPUÉS de abrir el nuevo: sin ninguno, el servicio deja el
  // primer plano, y con el teléfono bloqueado Android puede no dejarlo volver.
  for (const id of deAntes) quitaVigilante(plugin, id);

  const stop = () => {
    stopped = true;
    if (watcherId) quitaVigilante(plugin, watcherId);
  };
  return Object.assign(stop, { watcherId: watcherId ?? undefined });
}

/** Open the OS settings page, so a driver who denied the permission can fix it. */
export async function openLocationSettings(): Promise<void> {
  await backgroundGeolocation()?.openSettings().catch(() => { /* not fatal */ });
}

// ---- Battery-optimisation guard --------------------------------------------
// A foreground service is the strongest guarantee stock Android gives, but
// Doze and the OEM battery managers (Samsung, Xiaomi, Oppo…) still cut work
// off on top of it. These expose the two things an app is allowed to do:
// request the standard exemption, and open the vendor's own screen.

function batteryGuard(): BatteryGuardPlugin | null {
  return capacitor()?.Plugins?.BatteryGuard ?? null;
}

export interface BatteryGuardState {
  /** Exempt from Doze — background location is safe. */
  ignoring: boolean;
  manufacturer: string;
  /** This phone has a vendor auto-start screen worth pointing the driver at. */
  hasOemSettings: boolean;
  /**
   * Exempt from hibernation ("Pause app activity if unused") — a SEPARATE
   * Android 11+ setting from battery optimisation, which is why a driver can
   * grant everything and still be paused.
   *
   * `undefined` on an APK built before this check existed: unknown, so the app
   * says nothing rather than nagging about a setting it cannot read.
   */
  hibernationExempt?: boolean;
}

/** Current exemption state, or null outside the APK. */
export async function batteryGuardState(): Promise<BatteryGuardState | null> {
  const p = batteryGuard();
  if (!p) return null;
  try {
    return await p.isIgnoringBatteryOptimizations();
  } catch {
    return null;
  }
}

/** Show Android's "allow this app to run in the background?" dialog. */
export async function requestBatteryExemption(): Promise<void> {
  await batteryGuard()?.requestIgnoreBatteryOptimizations().catch(() => { /* not fatal */ });
}

/**
 * Read every permission the driver app depends on, or null when there's no
 * native bridge / the APK predates this check. Null means "don't gate" — see
 * DriverPermissionState.
 */
export async function driverPermissionState(): Promise<DriverPermissionState | null> {
  const p = batteryGuard();
  if (!p?.permissionState) return null;
  try {
    return await p.permissionState();
  } catch {
    return null;
  }
}

/** Which requirements are readable AND denied. Empty = nothing to block on. */
export function missingPermissions(s: DriverPermissionState | null): Array<keyof DriverPermissionState> {
  if (!s) return [];
  const keys: Array<keyof DriverPermissionState> = ["location", "backgroundLocation", "notifications", "battery", "hibernation"];
  return keys.filter((k) => s[k] === false);
}

export async function requestLocationPermission(): Promise<DriverPermissionState | null> {
  const p = batteryGuard();
  if (!p?.requestLocation) return null;
  return p.requestLocation().catch(() => null);
}

export async function requestBackgroundLocationPermission(): Promise<DriverPermissionState | null> {
  const p = batteryGuard();
  if (!p?.requestBackgroundLocation) return null;
  return p.requestBackgroundLocation().catch(() => null);
}

export async function requestNotificationPermission(): Promise<DriverPermissionState | null> {
  const p = batteryGuard();
  if (!p?.requestNotifications) return null;
  return p.requestNotifications().catch(() => null);
}

/** Last resort for a permission Android refuses to ask for again. */
export async function openAppSettingsPage(): Promise<void> {
  await batteryGuard()?.openAppSettingsPage?.().catch(() => { /* not fatal */ });
}

/** Open Android's "pause app activity if unused" screen for this app. */
export async function requestHibernationExemption(): Promise<void> {
  const p = batteryGuard();
  if (!p?.requestHibernationExemption) return;
  await p.requestHibernationExemption().catch(() => { /* not fatal */ });
}

/** Open the manufacturer's auto-start / protected-apps screen. */
export async function openOemBatterySettings(): Promise<void> {
  await batteryGuard()?.openOemSettings().catch(() => { /* not fatal */ });
}

// ---- Push registration ------------------------------------------------------

/**
 * Ask Firebase for this phone's token and hand it to `onToken`, now and every
 * time Firebase changes it.
 *
 * `pidePermiso` decides whether Android may show its permission dialog. With
 * false it only registers a phone that already said yes, and nobody sees
 * anything: that is what every screen outside Deliveries uses.
 *
 * Returns false everywhere push isn't available — a browser, no permission, or
 * an APK built before Firebase was wired in. Never throws: the in-app bell is
 * the record either way. Listens on every call that returns true, so call it
 * until it does and not again.
 */
export async function registerForPush(onToken: (token: string) => void, pidePermiso: boolean): Promise<boolean> {
  const p = capacitor()?.Plugins?.PushNotifications;
  if (!p) return false;
  const oidos: { remove: () => unknown }[] = [];
  try {
    const perm = pidePermiso ? await p.requestPermissions() : await p.checkPermissions?.();
    if (perm?.receive !== "granted") return false;
    await creaElCanal(p);
    // El puente devuelve `{ remove }` sin promesa (ver `alVolverAlFrente`): solo `await`, nunca `.then`.
    oidos.push(await p.addListener("registration", (t) => { if (t?.value) onToken(t.value); }));
    oidos.push(await p.addListener("registrationError", () => { /* nothing to do; bell still works */ }));
    await p.register();
    return true;
  } catch {
    // Que el próximo intento no escuche dos veces.
    for (const o of oidos) try { await o?.remove(); } catch { /* ya no estaba */ }
    return false;
  }
}

/**
 * Escucha los toques en los avisos del teléfono, mientras viva la página: no se quita, así que se llama una vez. Android
 * guarda el toque que abrió la app y se lo da al primero que escucha. False sin plugin (un navegador) o si falló. Nunca lanza.
 */
export async function escuchaToquesDeAvisos(cb: (accion: unknown) => void): Promise<boolean> {
  try {
    const p = capacitor()?.Plugins?.PushNotifications;
    if (!p) return false;
    // `{ remove }` directo o en promesa (ver `alVolverAlFrente`): solo `await`, nunca `.then`.
    await p.addListener("pushNotificationActionPerformed", cb);
    return true;
  } catch {
    return false;
  }
}

/** El canal que nombra `src/lib/fcm.ts`. Ninguna APK lo crea: sin él, Android usa uno genérico que no asoma arriba. */
export const CANAL_DE_AVISOS = "assignments";
/** Importancia alta (4): suena y asoma. Si ya existe, manda lo que la persona eligió en los ajustes del teléfono. */
async function creaElCanal(p: PushPlugin): Promise<void> {
  try {
    // visibility -1000: en la pantalla bloqueada, lo que tenga puesto el teléfono.
    await p.createChannel?.({ id: CANAL_DE_AVISOS, name: "Avisos / Notices", importance: 4, visibility: -1000, vibration: true });
  } catch { /* Android 7 no tiene canales */ }
}

export interface PermisoDeAvisos {
  permiso: "si" | "no" | "sin-pedir";
  /** La importancia del canal en el teléfono: 0 apagado, 1-2 sin sonido, 3 suena, 4 además asoma. `null`: no se sabe. */
  canal: number | null;
}
/** Qué deja hacer Android con los avisos de esta app. `null`: esta APK no tiene avisos. Por debajo de Android 13 el permiso sale siempre «sí». */
export async function permisoDeAvisos(): Promise<PermisoDeAvisos | null> {
  try {
    const p = capacitor()?.Plugins?.PushNotifications;
    if (!p?.checkPermissions) return null;
    const r = (await p.checkPermissions()).receive;
    const canales = await (async () => (await p.listChannels?.())?.channels)().catch(() => undefined);
    const canal = canales?.find((c) => c.id === CANAL_DE_AVISOS)?.importance;
    return { permiso: r === "granted" ? "si" : r === "denied" ? "no" : "sin-pedir", canal: typeof canal === "number" ? canal : null };
  } catch {
    return null;
  }
}

/** Con la app delante, Android no enseña el aviso: se lo da a la página. Nunca lanza. */
export async function escuchaAvisosConLaAppDelante(cb: (aviso: unknown) => void): Promise<boolean> {
  try {
    const p = capacitor()?.Plugins?.PushNotifications;
    if (!p) return false;
    await p.addListener("pushNotificationReceived", cb);
    return true;
  } catch {
    return false;
  }
}

// ---- Time-based position reporting -----------------------------------------

/**
 * Ask the native side to report a position every `intervalMs`, moving or not.
 *
 * The GPS plugin reports on DISTANCE, so a parked truck says nothing and hours
 * of a day come back unaccounted for. This fills those in. The fixes arrive
 * late when the app is backgrounded — Android suspends the WebView — but each
 * carries its own capture time, so the track is right even though the upload
 * is bursty.
 *
 * Returns a stop function, or null where it isn't available (a browser, or an
 * APK built before this existed).
 */
/** D-838: ¿sabe esta APK subir las posiciones sola? (APK 7 en adelante.) */
export function directUploadAvailable(): boolean {
  return !!batteryGuard()?.startDirectUpload;
}

let ultimaSubida = 0;
/**
 * D-838: arranca la subida directa desde Android. `renueva(token)` cambia la llave sin parar nada (la página la pide al
 * volver al frente). null si esta APK no la tiene o no arrancó: la página sigue subiendo como antes.
 */
export async function startDirectUpload(
  url: string, token: string, onFix: (fix: TimedFix) => void, intervalMs = 5_000,
  /** El vigilante de `startNativeWatch`: las APK posteriores a la 17 lo quitan ellas en el corte del GPS. */
  watcherId?: string,
): Promise<{ stop: () => void; renueva: (token: string) => void } | null> {
  const p = batteryGuard();
  if (!p?.startDirectUpload || !p.addListener) return null;
  // En Android hay UNA subida. Si el rastreo se apagó y se volvió a encender mientras esta arrancaba, la que corre es la nueva: esta
  // suelta lo suyo y no la toca.
  const esta = ++ultimaSubida;
  const para = () => { if (esta === ultimaSubida) void p.stopDirectUpload?.().catch(() => { /* cerrando */ }); };
  let handle: { remove: () => void } | null = null;
  const suelta = () => { try { handle?.remove(); } catch { /* cerrando */ } };
  try {
    handle = await p.addListener("directFix", (f) => { if (typeof f?.lat === "number" && typeof f?.lng === "number") onFix(f); });
    if (esta !== ultimaSubida) { suelta(); return null; }
    await p.startDirectUpload({ url, token, intervalMs, watcherId });
    return {
      stop: () => { suelta(); para(); },
      renueva: (t: string) => { void p.startDirectUpload?.({ url, token: t, intervalMs, watcherId }).catch(() => { /* la siguiente vuelta al frente lo intenta */ }); },
    };
  } catch {
    // Que no siga subiendo una anterior a la vez que la página.
    suelta(); para();
    return null;
  }
}

/** Apaga el reloj de Android aunque lo encendiera una página anterior a la recarga. Sin reloj, no hace nada. */
export function paraElRelojNativo(): void {
  void batteryGuard()?.stopTimedPositions?.().catch(() => { /* ya no estaba */ });
}

export async function startTimedPositions(
  onFix: (fix: TimedFix) => void,
  intervalMs = 120_000,
  /** Como en `startDirectUpload`: las APK posteriores a la 17 lo quitan en el corte, aunque la página esté congelada. */
  watcherId?: string,
): Promise<(() => void) | null> {
  const p = batteryGuard();
  if (!p?.startTimedPositions || !p.addListener) return null;
  try {
    const handle = await p.addListener("timedPosition", (f) => {
      if (typeof f?.lat === "number" && typeof f?.lng === "number") onFix(f);
    });
    await p.startTimedPositions({ intervalMs, watcherId });
    return () => {
      try { handle.remove(); } catch { /* shutting down */ }
      void p.stopTimedPositions?.().catch(() => { /* shutting down */ });
    };
  } catch {
    return null;
  }
}

// ---- Actualización de Google Play (APK 18) ------------------------------------

/** Si Play no contesta en esto, se toma como que no se sabe: no se exige nada. */
const ESPERA_DE_PLAY_MS = 10_000;

/** Qué ofrece Play, o null si esta app no sabe preguntarlo, falló o no contestó a tiempo. */
export async function estadoDePlay(): Promise<{ estado: EstadoDePlay; version: number } | null> {
  const p = capacitor()?.Plugins?.PlayUpdate;
  if (!p) return null;
  try {
    return await Promise.race([p.state(), new Promise<null>((r) => setTimeout(() => r(null), ESPERA_DE_PLAY_MS))]);
  } catch {
    return null;
  }
}

/** Abre la pantalla de actualización de Play y espera a que se cierre. */
export async function actualizaConPlay(): Promise<ResultadoDePlay> {
  const p = capacitor()?.Plugins?.PlayUpdate;
  if (!p) return "no_disponible";
  try { return (await p.start()).resultado; } catch { return "fallo"; }
}

/** La app vuelve al frente. Devuelve cómo dejar de escuchar. */
export function alVolverAlFrente(cb: () => void): () => void {
  let vivo = true;
  let quita: (() => void) | null = null;
  // El puente que Android inyecta devuelve el `{ remove }` tal cual, NO una promesa: un `.then` aquí tumbaba la app entera al
  // abrirla (18 y 19 de Google Play). `await` vale para las dos formas, y dentro del try nada de esto llega a la pantalla.
  void (async () => {
    try {
      const h = await capacitor()?.Plugins?.PlayUpdate?.addListener("resumed", () => { if (vivo) cb(); });
      if (!h) return;
      if (vivo) quita = () => { void h.remove(); }; else void h.remove();
    } catch { /* queda visibilitychange */ }
  })();
  return () => { vivo = false; try { quita?.(); } catch { /* cerrando */ } };
}

/** ¿Está Android subiendo posiciones, y cuántas le quedan? Ceros si esta app no lo sabe decir. */
export async function subidaDeGps(): Promise<{ activa: boolean; pendientes: number }> {
  try {
    const s = await batteryGuard()?.directUploadState?.();
    return { activa: s?.active ?? false, pendientes: s?.pending ?? 0 };
  } catch {
    return { activa: false, pendientes: 0 };
  }
}
