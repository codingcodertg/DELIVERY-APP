/**
 * A nombre de quién está este teléfono (la app de Android). Sin React y con todo por parámetro, para probar el ciclo entero
 * en node. Una instancia por página: el token y el dueño se recuerdan mientras la página viva, y se vuelve a guardar en
 * cada arranque, porque Firebase cambia el token (reinstalación, teléfono nuevo, mucho tiempo sin usarlo). Y cada
 * `VIGENCIA_MS` al volver a la app o cambiar de pantalla: al revocar un dispositivo en Security se borran los registros de
 * quienes lo usaron, y un teléfono que sigue valiendo no se entera; Android puede tener la página viva muchos días.
 *
 * Nada de aquí lanza ni enseña un error: la campana de la app funciona igual sin esto.
 */
export const RUTA_DE_AVISOS_APP = "/api/push/app";
/** Olvida lo que nombran las cookies de este equipo, también sin sesión. */
const RUTA_DEL_OLVIDO = "/api/push/web";
/** «Aquí hay un teléfono registrado»: sin sesión, el servidor lo olvida una vez y no en cada carga del login. */
const MARCA = "rtg_avisos_app";
export const VIGENCIA_MS = 15 * 60_000;
const LIMITE_MS = 15_000, LIMITE_AL_SALIR_MS = 4000;
/** La prueba sale unos segundos después: da tiempo a salir de la app y verla como cualquier otro aviso. */
const LIMITE_DE_LA_PRUEBA_MS = 30_000;
export type ResultadoDePrueba = "enviada" | "sin-registro" | "fallo";

export interface Entorno {
  /** `registerForPush`: false si no hay plugin, no hay permiso o falló. */
  registra: (alLlegar: (token: string) => void, pidePermiso: boolean) => Promise<boolean>;
  /** `null`: no hay nadie dentro. `undefined`: no se pudo saber, y entonces no se toca nada. */
  quien: () => Promise<string | null | undefined>;
  /** Solo la usa la prueba, para esperar al token. */
  pausa?: (ms: number) => Promise<unknown>;
  /** Falso dentro de «Cambiar usuario» y en modo enseñanza. */
  puede: () => Promise<boolean>;
  fetch: typeof fetch;
  almacen: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

export function creaRegistro(e: Entorno) {
  let token: string | null = null;
  let de: string | null = null;
  let guardado = 0;
  let escucha = false;
  let tocaPedir = false;
  let cola: Promise<void> = Promise.resolve();

  async function pide(ruta: string, method: "POST" | "DELETE", body: unknown, limite: number): Promise<boolean> {
    // Con reloj propio: `AbortSignal.timeout` no existe en los WebView viejos.
    const corte = new AbortController();
    const reloj = setTimeout(() => corte.abort(), limite);
    try {
      return (await e.fetch(ruta, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: corte.signal })).ok;
    } catch {
      return false;
    } finally {
      clearTimeout(reloj);
    }
  }
  const marca = (hay: boolean) => { try { if (hay) e.almacen().setItem(MARCA, "1"); else e.almacen().removeItem(MARCA); } catch { /* sin almacén */ } };
  const hayMarca = () => { try { return e.almacen().getItem(MARCA) !== null; } catch { return false; } };

  async function paso(): Promise<void> {
    const yo = await e.quien();
    if (yo === undefined) return;
    if (yo === null) {
      de = null;
      // Se salió: la salida ya lo olvidó, y esto cubre la que no pudo (sin red) y la sesión que caducó sola.
      if (hayMarca() && (await pide(RUTA_DEL_OLVIDO, "DELETE", {}, LIMITE_MS))) marca(false);
      return;
    }
    const alDia = () => de === yo && Date.now() - guardado < VIGENCIA_MS;
    if ((escucha && (!token || alDia())) || !(await e.puede())) return;
    if (!escucha) {
      const conPermiso = tocaPedir;
      tocaPedir = false;
      escucha = await e.registra((t) => { if (t !== token) { token = t; de = null; } void ponAlDia(); }, conPermiso);
      // El token llega después, por el aviso de Android, y vuelve a pasar por aquí.
    }
    if (!token || alDia()) return;
    marca(true);
    const enviado = token;
    if ((await pide(RUTA_DE_AVISOS_APP, "POST", { token: enviado }, LIMITE_MS)) && token === enviado) { de = yo; guardado = Date.now(); }
  }

  /** De uno en uno: dos a la vez escucharían dos veces. */
  function ponAlDia(): Promise<void> {
    return (cola = cola.then(paso).catch(() => { /* se reintenta en la próxima pantalla */ }));
  }

  return {
    ponAlDia,
    /** Entró en Entregas: ahí, y solo ahí, Android puede preguntar por las notificaciones. Una vez por entrada. */
    entraDondeSePide(): Promise<void> { tocaPedir = true; return ponAlDia(); },
    saleDeDondeSePide(): void { tocaPedir = false; },
    /** «Mándame una prueba»: solo a este teléfono. */
    async prueba(): Promise<ResultadoDePrueba> {
      await ponAlDia();
      for (let i = 0; i < 10 && !(token && de); i++) { await (e.pausa ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(500); await ponAlDia(); }
      if (!token || !de) return "sin-registro";
      return (await pide(RUTA_DE_AVISOS_APP, "POST", { token, prueba: true }, LIMITE_DE_LA_PRUEBA_MS)) ? "enviada" : "fallo";
    },
    /** Antes de una salida que no pasa por `/auth/signout`. No espera más que su límite y nunca lanza. */
    async olvidaAlSalir(): Promise<void> {
      if (!token) return;
      de = null;
      await pide(RUTA_DE_AVISOS_APP, "DELETE", { token }, LIMITE_AL_SALIR_MS);
    },
  };
}
