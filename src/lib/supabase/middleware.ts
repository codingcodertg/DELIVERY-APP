import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { decide, isApiPath, isPublicPath, skipsSession } from "@/lib/route-guard";
import { impersonacionCaducada, MOTIVO_MARCA_PERDIDA, rutaConSesionDeCorreo, sesionDeEntrarComo } from "@/lib/impersonation";
import { COOKIE_RETORNO, desempaquetar } from "@/lib/impersonation-cookie";
import { olvidaEsteNavegador } from "@/lib/avisos-web/olvida";
import { debeCerrarSesion } from "@/lib/session-cutoff";
import { debeCambiarContrasena, decideCambioObligatorio } from "@/lib/cambio-obligatorio";
import { RUTA_DE_ENTRADA } from "@/lib/auth-redirect";
import { choferEnLaApk, COOKIE_YA_ENTRO, destinoDeEntrada, entradaDeValor, marcaQueEntro, tipoDeEntrada, type QuienEntra } from "@/lib/entrada-al-app";
import { roleHome, tieneAccesoAEntregas } from "@/lib/constants";
import { CABECERA_DISPOSITIVO, appsEnElTelefono, decideAcceso, decideWeb, dispositivoDeLaPeticion, type PuertaDeDispositivo } from "@/lib/security/reglas";

// La lista de públicas vive ahora en lib/route-guard.ts; se reexporta para quien la importaba
// de aquí (public-paths.test.ts, D-156).
export { isPublicPath } from "@/lib/route-guard";

/**
 * Refresca la sesión, **la escribe de vuelta al navegador**, y aplica el guard de rutas.
 *
 * El refresco es el arreglo del "todo sale vacío hasta que recargo" (D-119), y conviene
 * entender por qué era del servidor y no del cliente, porque se intentó cuatro veces en el
 * cliente.
 *
 * El proyecto tiene `jwt_exp = 3600` y **rotación de refresh tokens activada**: cada refresco
 * emite uno nuevo e invalida el anterior, con 10 s de gracia. Al entrar pasada una hora:
 *
 *   1. el Server Component llama a `getUser()`, ve el token caducado y refresca con R1;
 *   2. obtiene R2 — y **R1 queda quemado**;
 *   3. intenta guardar R2 en la cookie… y un Server Component **no puede escribir cookies**,
 *      así que el `catch` de `server.ts` se lo traga (su comentario dice que es seguro
 *      "cuando el middleware refresca la sesión");
 *   4. ese middleware no existía —vivía en la raíz del repo con la app en `src/`, así que
 *      Next nunca lo emitió: el manifiesto salía vacío—, de modo que **R2 se perdía**;
 *   5. la página se pintaba (el servidor SÍ tenía usuario) pero el cliente se quedaba con R1
 *      muerto, su refresco fallaba y las listas salían vacías.
 *
 * Un middleware sí puede escribir cookies en la respuesta. Con esto, cuando el navegador
 * recibe el HTML ya trae el token nuevo, así que la primera consulta del provider sale
 * autenticada. No hay reintento, ni espera, ni recarga forzada: no hay carrera que ganar.
 *
 * **El guard (G-29, D-208).** Desde D-119 esta función estaba escrita y nadie la llamaba:
 * `src/middleware.ts` invocaba `refreshSession`, que solo refrescaba. Sin guard, cada layout
 * rebotaba al login por su cuenta y perdía la ruta exacta (`/login?next=/` en Entregas, G-2).
 * Ahora el middleware la llama, y lo que decide —qué se sirve sin sesión, qué rebota y con qué
 * `next`, y a dónde va quien ya entró y pisa el login— vive en `lib/route-guard.ts`, puro y con
 * su tabla de pruebas. `refreshSession` se retira: esta función la cubre entera (mismo refresco,
 * mismo salto de `/api/`, ampliado a los ficheros estáticos).
 *
 * **El cierre de las 20:00 (D-248).** Aquí, y no en un cron ni en la pantalla, porque este es
 * el único punto por el que pasa **cada navegación** autenticada de las cinco apps. No es «a las
 * 20:00 corre un cierre»: es que una sesión de un rol no exento **no vale** si se autenticó
 * antes del último corte que ya pasó. Escrito así cubre los tres casos con una sola condición
 * —la app abierta a esa hora, la cookie de ayer usada de noche, y la cookie de ayer usada esta
 * mañana— y no depende de que ningún proceso se despierte a la hora justa.
 *
 * Los tres datos vienen de `public.session_gate()` (migración 107), una llamada por navegación.
 * No es gratis, pero es la única que hay: la hora de autenticación vive en `auth.sessions`, que
 * no se puede leer de otra forma, y guardarla en una cookie sería dejar que la editara justo
 * quien querría alargarse el plazo.
 *
 * Y si esa llamada falla —la 107 todavía no aplicada, o el JWT sin `session_id`— **no se cierra
 * a nadie**. Un error leyendo la hora no puede dejar a la empresa entera fuera de la app.
 *
 * `deps.getUser` y `deps.gate` existen solo para las pruebas: sustituyen la consulta al servidor
 * de auth y la de la puerta por respuestas fijas, sin red. `getUser` devuelve **tres** cosas y no
 * dos —`true`, `false` y `null`— porque en producción hay tres: hay sesión, no la hay, y **no se
 * pudo preguntar**. Un stub booleano no puede expresar la tercera, y es justo la que decide si se
 * barre la cookie de retorno.
 */
export type PuertaDeSesion = {
  session_created_at: string | null;
  deliveries_role: string | null;
  clockin_role: string | null;
};

/** Tiempo total que el middleware espera a Supabase antes de cortar con 503. Auditoría lote 2 (25 nov: se colgó y las páginas daban 504 de Vercel a los ~25 s). */
export const LIMITE_SUPABASE_MS = 4000;

/** Lo que se espera a la preferencia de «a dónde caes al entrar». Es una comodidad: si tarda, el menú del hub. */
const LIMITE_ENTRADA_MS = 1200;

/** Lo que decide a dónde cae quien entra: quién es, y la app que eligió (`null` = el menú del hub). */
export type DatosDeEntrada = { me: QuienEntra; elegida: string | null };

/** Supabase no respondió: se pasó del límite, o hubo un fallo de red o del servidor de auth. No es «no hay sesión». */
export class SupabaseNoResponde extends Error {
  constructor() {
    super("Supabase no responde");
    this.name = "SupabaseNoResponde";
  }
}

/** Un error de `getUser()` que dice «no pude llegar» (red, 5xx), no «la sesión no vale» (401, token caducado…). */
function esFalloDeServicio(error: unknown): boolean {
  const e = error as { name?: string; status?: number } | null;
  return e?.name === "AuthRetryableFetchError" || (typeof e?.status === "number" && e.status >= 500);
}

/** Corta `trabajo` a los `ms` dados. El reloj se limpia siempre, para no dejar temporizadores colgados. */
function conLimite<T>(trabajo: Promise<T>, ms: number): Promise<T> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const plazo = new Promise<never>((_, rechaza) => {
    reloj = setTimeout(() => rechaza(new SupabaseNoResponde()), ms);
  });
  return Promise.race([trabajo, plazo]).finally(() => clearTimeout(reloj));
}

function escaparHtml(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * La respuesta cuando Supabase no contesta: 503, sin dejar pasar a nadie. Las rutas de API
 * reciben JSON; las páginas, un HTML sencillo en español e inglés con «Reintentar» (un enlace a
 * la misma URL, sin JavaScript). `no-store` para que ningún caché guarde el corte.
 */
export function respuestaSinServicio(request: NextRequest): NextResponse {
  const cabeceras = { "Retry-After": "30", "Cache-Control": "no-store" };
  if (isApiPath(request.nextUrl.pathname)) {
    return NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: cabeceras });
  }
  // Solo una ruta propia: «/x», nunca «//host» ni «/\host» (redirección abierta). Si no, a la portada.
  const destino = request.nextUrl.pathname + request.nextUrl.search;
  const propia = destino.startsWith("/") && destino[1] !== "/" && destino[1] !== "\\";
  const volver = escaparHtml(propia ? destino : "/");
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Servicio no disponible · Service unavailable</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;font-family:system-ui,sans-serif;background:#f6f6f4;color:#1d1d1b}
main{max-width:420px;text-align:center}
p{line-height:1.5}
a{display:inline-block;margin-top:12px;padding:10px 18px;border-radius:8px;background:#1d1d1b;color:#fff;text-decoration:none}
</style>
</head>
<body>
<main>
<h1>Servicio no disponible</h1>
<p>Servicio no disponible — la base de datos no responde. Intenta de nuevo en unos minutos.</p>
<p>Service unavailable — the database is not responding. Please try again in a few minutes.</p>
<a href="${volver}">Reintentar · Retry</a>
</main>
</body>
</html>`;
  return new NextResponse(html, {
    status: 503,
    headers: { ...cabeceras, "Content-Type": "text/html; charset=utf-8" },
  });
}

/**
 * El refresco y el guard, con un tiempo total (`LIMITE_SUPABASE_MS`). Si Supabase no responde a
 * tiempo, o falla la red, la petición NO pasa a una página protegida: 503. Las públicas que no
 * necesitan sesión (login, reset, track…) se sirven como antes, sin usuario, para que el login
 * no quede fuera por un fallo de Supabase.
 */
export async function updateSession(
  request: NextRequest,
  deps: Parameters<typeof updateSessionSinLimite>[1] = {},
) {
  try {
    return await conLimite(updateSessionSinLimite(request, deps), LIMITE_SUPABASE_MS);
  } catch (error) {
    if (!(error instanceof SupabaseNoResponde)) throw error;
    const path = request.nextUrl.pathname;
    if (!isApiPath(path) && isPublicPath(path)) return NextResponse.next({ request });
    return respuestaSinServicio(request);
  }
}

async function updateSessionSinLimite(
  request: NextRequest,
  deps: {
    getUser?: (req: NextRequest) => Promise<boolean | null>;
    gate?: (req: NextRequest) => Promise<PuertaDeSesion | null>;
    ahora?: Date;
    /** Solo pruebas: si el usuario de `getUser` lleva la marca de cambiar la contraseña. */
    debeCambiar?: boolean;
    /** Solo pruebas: la puerta de dispositivo (D-811) con una respuesta fija. */
    dispositivo?: (req: NextRequest) => Promise<PuertaDeDispositivo | null>;
    /** Solo pruebas: si la sesión de `getUser` nació de «Entrar como» (claim `amr` de magic link). */
    deEntrarComo?: boolean;
    /** Solo pruebas: quién entra y qué app eligió, con una respuesta fija. */
    entrada?: (req: NextRequest) => Promise<DatosDeEntrada | null>;
  } = {},
) {
  // Local demo mode: skip all auth — the app has no backend.
  if (process.env.NEXT_PUBLIC_LOCAL_MODE === "true") {
    return NextResponse.next({ request });
  }

  const path = request.nextUrl.pathname;

  // Rutas de datos, ficheros estáticos, internos de Next: ni refresco ni guard. Las rutas de
  // datos se autentican solas (los crons con su secreto) y una llamada sin sesión debe
  // contestar 401, no una redirección a una página de login que un `fetch` intentaría leer
  // como JSON.
  if (skipsSession(path)) {
    return NextResponse.next({ request });
  }

  // El respaldo de la caducidad de «entrar como» (D-243). Cuando la pestaña está abierta, el
  // banner devuelve al admin a su cuenta al cumplirse la hora, que es la salida buena. Esto es
  // para la que no lo está: sin JavaScript corriendo, lo único que se puede hacer desde aquí es
  // **cortar** —fuera las cookies de sesión y al login—, y eso es mejor que una sesión ajena
  // abierta y sin vigilancia en un equipo compartido.
  // La ruta que devuelve al admin a su cuenta sin que nadie pulse nada. Lleva `/api/` a
  // propósito: `skipsSession` la salta, así que no se mira a sí misma ni entra en bucle.
  const RUTA_VUELTA_AUTOMATICA = "/api/impersonate/auto-return";

  const cruda = request.cookies.get(COOKIE_RETORNO)?.value ?? null;
  const vuelta = desempaquetar(cruda);
  if (vuelta && impersonacionCaducada(vuelta.inicio, Date.now())) {
    // Se manda al restaurador, no al login (D-248, al rebasar sobre D-243). Antes esto cortaba
    // —fuera cookies y a poner la contraseña— porque el middleware no tenía forma de devolver
    // la sesión del admin; con la ruta de vuelta sí la hay, y la vuelta buena es la misma que
    // pulsando el botón. **Sin borrar nada aquí**: la cookie de retorno es lo único de donde
    // puede salir esa sesión.
    return NextResponse.redirect(
      new URL(`${RUTA_VUELTA_AUTOMATICA}?motivo=expired`, request.nextUrl.origin),
    );
  }
  // Una cookie de retorno que no se entiende se **barre**, no se ignora. Ignorarla la dejaba
  // viva hasta una hora llevando dentro el refresh token de un admin, y sin forma de usarla
  // para nada bueno: `desempaquetar` ya dijo que no vale. Lo que no se puede usar, se tira.
  const barrerHuerfana = !!cruda && !vuelta;

  let response = NextResponse.next({ request });

  let hasUser: boolean;
  // Y si el «no hay usuario» es una RESPUESTA o un «no pude preguntar», que no es lo mismo para
  // quien barre cookies. Medido en `@supabase/auth-js` 2.112.4: `_getUser` devuelve
  // `{ data: { user: null }, error }` ante cualquier `AuthError`, y un fallo de red lo es
  // (`AuthRetryableFetchError`). O sea que un parpadeo de red tiene exactamente la misma forma
  // que una sesión que no existe, y aquí el `error` se descartaba — que es cómo se sigue con
  // datos incompletos sin que nada falle.
  let sinUsuarioConfirmado: boolean;
  // La marca de «cambia tu contraseña al entrar» (D-486), leída del mismo `getUser()`: no cuesta
  // ninguna ida más al servidor.
  let debeCambiar = false;
  // Si la sesión la abrió «Entrar como» (magic link en el `amr`), leído del token y no de la cookie de retorno.
  let deEntrarComo = false;
  let leerPuerta: (() => Promise<PuertaDeSesion | null>) | null = null;
  let leerDispositivo: (() => Promise<PuertaDeDispositivo | null>) | null = null;
  let leerEntrada: (() => Promise<DatosDeEntrada | null>) | null = null;
  if (deps.getUser) {
    const v = await deps.getUser(request);
    hasUser = v === true;
    // `null` es «no pude preguntar»: ni hay usuario ni está confirmado que no lo haya.
    sinUsuarioConfirmado = v === false;
    debeCambiar = hasUser && deps.debeCambiar === true;
    deEntrarComo = hasUser && deps.deEntrarComo === true;
  } else {
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
            cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
            response = NextResponse.next({ request });
            cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
          },
        },
      },
    );
    // getUser() y no getSession(): el primero valida contra el servidor de auth, que es lo que
    // dispara el refresco. getSession() se conforma con lo que traiga la cookie y no renovaría
    // nada — justo el fallo que se está arreglando.
    const { data: { user }, error: errUsuario } = await supabase.auth.getUser();
    // Supabase no contestó (red o 5xx): no es «no hay sesión», y no se decide nada sobre ello.
    if (errUsuario && esFalloDeServicio(errUsuario)) throw new SupabaseNoResponde();
    hasUser = !!user;
    sinUsuarioConfirmado = !user && !errUsuario;
    debeCambiar = debeCambiarContrasena(user);
    if (user) {
      // Después de `getUser()`, que ya validó y (si tocaba) refrescó: el token de aquí es el bueno.
      // Un fallo al leerla vale «no es de Entrar como»: aquí solo se decide si cerrar.
      const leida = await Promise.resolve().then(() => supabase.auth.getSession()).catch(() => null);
      deEntrarComo = sesionDeEntrarComo(leida?.data?.session?.access_token);
    }
    if (user) leerPuerta = async () => {
      const { data, error } = await supabase.rpc("session_gate").single<PuertaDeSesion>();
      // Cualquier fallo —la función no existe todavía, la red, un permiso— vale `null`, y
      // `null` significa «no cerrar». Es la dirección segura y además resuelve el orden de
      // despliegue: hasta que la 107 esté aplicada, la regla simplemente no aplica.
      return error ? null : data;
    };
    // La puerta de dispositivo (D-811, 229), con la misma dirección segura: cualquier fallo vale `null` = sin regla.
    // Solo se pregunta cuando hay sesión; la cookie la pone `IdentidadDelDispositivo` y sin ella el estado es «none».
    if (user) leerDispositivo = async () => {
      // La cabecera de la app de escritorio manda sobre la cookie: es la que no se puede copiar.
      const dispositivo = dispositivoDeLaPeticion({ cabecera: request.headers.get(CABECERA_DISPOSITIVO), cookie: request.headers.get("cookie") })?.id ?? "";
      const { data, error } = await supabase.rpc("security_gate", { p_device: dispositivo }).single<PuertaDeDispositivo>();
      return error ? null : data;
    };
    // A dónde cae al entrar: solo se lee en una navegación que ES entrar, nunca en las demás.
    if (user) leerEntrada = async () => {
      const [perfil, prefs] = await Promise.all([
        supabase.from("profiles").select("role, module_access").eq("id", user.id).maybeSingle(),
        supabase.from("user_prefs").select("value").eq("user_id", user.id).eq("key", "hub_order").maybeSingle(),
      ]);
      if (perfil.error || !perfil.data) return null;
      return { me: perfil.data as QuienEntra, elegida: prefs.error ? null : entradaDeValor(prefs.data?.value) };
    };
  }

  // La suplantación HUÉRFANA: una sesión abierta por «Entrar como» sin cookie de retorno que la acompañe. Es lo que
  // le pasó al dueño (entró como Zulema, cerró el equipo, la cookie de 61 minutos caducó y la sesión de Zulema quedó
  // como suya, sin burbuja ni vuelta). Nunca se deja a nadie dentro de una cuenta ajena sin decírselo: al restaurador,
  // que sin cookie cierra esa sesión en el servidor, lo apunta y manda al login.
  if (hasUser && deEntrarComo && !vuelta && !rutaConSesionDeCorreo(path)) {
    return NextResponse.redirect(
      new URL(`${RUTA_VUELTA_AUTOMATICA}?motivo=${MOTIVO_MARCA_PERDIDA}`, request.nextUrl.origin),
    );
  }

  // El cierre diario, antes del guard: si esta sesión ya no vale, lo que decida el guard sobre
  // la ruta da igual, porque la persona va al login de todas formas.
  if (hasUser) {
    const leer = deps.gate ?? leerPuerta;
    const puerta = leer ? await leer(request).catch(() => null) : null;
    if (puerta && debeCerrarSesion({
      sesionCreadaEn: puerta.session_created_at ? new Date(puerta.session_created_at) : null,
      rolEntregas: puerta.deliveries_role,
      rolFichaje: puerta.clockin_role,
      ahora: deps.ahora,
    })) {
      // Se va al login con la ruta a la que iba, igual que cualquier otro rebote sin sesión: al
      // volver a entrar, la persona aterriza donde estaba. Las cookies de sesión se borran en
      // la respuesta; `remembered-accounts` vive en `localStorage` y esto no lo toca, que es
      // lo que hace que el login rápido siga estando (D-193).
      // …salvo si quien está dentro es un admin impersonando (D-243 + D-248). Mandarlo al
      // login **como el vendedor** sería justo lo que la decisión de «entrar como» promete que
      // no pasa: quedarse fuera de la propia cuenta por una regla que ni siquiera es suya. Se
      // le devuelve su sesión, y la fila de fin se escribe con motivo `cutoff`.
      //
      // Y aquí NO se borra ninguna cookie: la de retorno es de donde sale la sesión del admin,
      // y borrarla ahora dejaría al restaurador sin nada que restaurar.
      if (vuelta) {
        return NextResponse.redirect(
          new URL(`${RUTA_VUELTA_AUTOMATICA}?motivo=cutoff`, request.nextUrl.origin),
        );
      }
      const login = new URL(`/login?next=${encodeURIComponent(path + request.nextUrl.search)}`, request.nextUrl.origin);
      const fuera = NextResponse.redirect(login);
      for (const c of request.cookies.getAll()) {
        if (c.name.startsWith("sb-")) fuera.cookies.delete(c.name);
      }
      // Como en `/auth/signout`: sin nadie dentro, este navegador deja de recibir avisos (2026-12-26).
      await olvidaEsteNavegador(request.cookies, fuera.cookies);
      return fuera;
    }
  }

  // Y la que sobrevive a un cierre de sesión: cookie de retorno sin usuario es huérfana por
  // definición. Es la red de seguridad de los dos cierres de cliente, que no pueden borrarla
  // ellos porque es `httpOnly`.
  //
  // **Con «no hay usuario» confirmado, no con «no pude preguntar».** Si un fallo de red de un
  // instante borrara la cookie, el admin perdería la vuelta y acabaría en el login con la
  // sesión de la otra persona todavía viva. Tiene salida —el login— así que no es una trampa,
  // pero es justo lo que esta rama promete que no pasa.
  const barrer = barrerHuerfana || (!!cruda && sinUsuarioConfirmado);

  // ¿Es alguien ENTRANDO al app? (`entrada-al-app.ts`). Las dos puertas de abajo miran entonces `/entrar` y no la dirección
  // de arranque: `/` es también Órdenes, y un teléfono que solo abre Time Tracker sí puede ver el menú.
  const ua = request.headers.get("user-agent");
  const entrada = hasUser ? tipoDeEntrada(path, request.nextUrl.search, request.headers, request.cookies.has(COOKIE_YA_ENTRO)) : null;
  const pathDeLasPuertas = entrada === "raiz" ? RUTA_DE_ENTRADA : path;
  let soloApps: string[] | null = null;
  // Las dos puertas sobre UNA ruta. Se llaman con la ruta que se va a servir: lo decidido para `/entrar` no vale para `/`.
  let puertaDeDispositivo: PuertaDeDispositivo | null = null;
  const reboteDeLasPuertas = (ruta: string): NextResponse | null => {
    // D-816: la web bloqueada para manager, sales y logistics (navegador de computadora → /web-blocked). Misma puerta.
    const porDispositivo = decideAcceso(ruta, puertaDeDispositivo);
    const acceso = porDispositivo.kind === "redirect" ? porDispositivo : decideWeb(ruta, puertaDeDispositivo, ua);
    if (acceso.kind !== "redirect") return null;
    // D-818: `de` = adónde iba, para que el registro del bloqueo lo diga.
    const salto = NextResponse.redirect(new URL(`${acceso.to}?motivo=${acceso.motivo}&de=${encodeURIComponent(path)}`, request.nextUrl.origin));
    for (const c of response.cookies.getAll()) salto.cookies.set(c);
    if (barrer) salto.cookies.delete(COOKIE_RETORNO);
    return salto;
  };

  // La regla de acceso por dispositivo (D-811). Aquí por lo mismo que el cierre de las 20:00: es el único punto por el
  // que pasa cada navegación de todas las apps. Nace apagada (`security.policy.enforced = false`) y con ella apagada
  // `decideAcceso` pasa siempre; y si la puerta no se pudo leer, también. Un admin dentro de «entrar como» no se mira:
  // el rol de la sesión es el del suplantado y bloquearle sería dejar al admin sin su propia cuenta.
  if (hasUser && !vuelta) {
    const leer = deps.dispositivo ?? leerDispositivo;
    puertaDeDispositivo = leer ? await leer(request).catch(() => null) : null;
    soloApps = appsEnElTelefono(puertaDeDispositivo, ua);
    const rebote = reboteDeLasPuertas(pathDeLasPuertas);
    if (rebote) return rebote;
  }

  // Cambiar la contraseña temporal (D-486). Aquí por lo mismo que el cierre de las 20:00: es el
  // único punto por el que pasa cada navegación de todas las apps, así que no hay URL que lo salte.
  // Va después del cierre (una sesión cerrada va al login, da igual su marca) y antes del guard.
  // Un admin dentro de «Entrar como» pasa: la cookie de retorno ya se validó arriba (`vuelta`).
  const cambio = decideCambioObligatorio({
    pathWithSearch: pathDeLasPuertas + request.nextUrl.search,
    debeCambiar: hasUser && debeCambiar,
    suplantando: !!vuelta,
  });
  if (cambio.kind === "redirect") {
    const salto = NextResponse.redirect(new URL(cambio.to, request.nextUrl.origin));
    // Las cookies que acaba de renovar `getUser()` viajan en la redirección. Sin esto, un token
    // refrescado justo en esta petición se perdería (rotación: el viejo ya quedó quemado) y la
    // persona acabaría fuera, en el login, en vez de en la pantalla de cambiarla (D-119).
    for (const c of response.cookies.getAll()) salto.cookies.set(c);
    if (barrer) salto.cookies.delete(COOKIE_RETORNO);
    return salto;
  }

  const d = decide(path + request.nextUrl.search, request.nextUrl.searchParams.get("next"), hasUser);
  if (barrer) response.cookies.delete(COOKIE_RETORNO);
  if (d.kind === "redirect") {
    // La URL de destino es siempre interna (route-guard la sanea); se construye sobre el origen
    // de la petición y no sobre `nextUrl.clone()` para que el `?next=` no arrastre la query
    // anterior.
    const salto = NextResponse.redirect(new URL(d.to, request.nextUrl.origin));
    if (barrer) salto.cookies.delete(COOKIE_RETORNO);
    return salto;
  }

  // Entrar: a la app que la persona eligió, o al menú del hub. Después de todas las puertas. Sin poder leer quién es, el
  // menú si venía del login y nada si no: la dirección de arranque se sirve como siempre.
  if (entrada) {
    const leer = deps.entrada ?? leerEntrada;
    const datos = leer ? await conLimite(leer(request), LIMITE_ENTRADA_MS).catch(() => null) : null;
    // El chofer en la app de Android, siempre a Entregas. Sin su perfil vale el rol que ya leyó la puerta de dispositivo, que
    // también sale de la base: nunca se adivina por el aparato.
    const chofer = choferEnLaApk(datos ? datos.me.role : puertaDeDispositivo?.role, ua);
    const seQueda = entrada === "raiz" && chofer || !datos && entrada !== "login";
    const aSuRuta = entrada === "login" && chofer && (!datos || tieneAccesoAEntregas(datos.me));
    const destino = seQueda ? path : aSuRuta ? roleHome("driver") : datos ? destinoDeEntrada(datos.me, datos.elegida, soloApps) : "/home";
    // Si al final se sirve ESTA dirección, las puertas se miran sobre ella (arriba se miró `/entrar`). Una redirección no lo
    // necesita: el destino vuelve a pasar por aquí. El chofer no tiene límite de dispositivo: se queda con su GPS.
    if (destino === path) {
      const rebote = reboteDeLasPuertas(path);
      if (rebote) return rebote;
    }
    // Las cookies recién renovadas viajan en la redirección, como en el cambio de contraseña (D-119).
    const salida = destino === path ? response : NextResponse.redirect(new URL(destino, request.nextUrl.origin));
    if (salida !== response) for (const c of response.cookies.getAll()) salida.cookies.set(c);
    if (marcaQueEntro(ua)) salida.cookies.set(COOKIE_YA_ENTRO, "1", { path: "/", httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:" });
    return salida;
  }

  // Lo público y lo protegido con sesión se sirven con LA MISMA respuesta que preparó el
  // refresco: ahí van las cookies renovadas, y devolver otra tiraría la sesión recién renovada.
  return response;
}
