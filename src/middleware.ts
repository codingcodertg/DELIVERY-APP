import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { CABECERA_DE_CORTE, COOKIE_ENSENANZA, apiQueNoSePractica, valorDeEnsenanza } from "@/lib/ensenanza-general";
import { mensajeDeLoQueNoSePractica } from "@/lib/practica/mensajes";
import { esApiMutante, mismoOrigen, respuestaCsrf, traeCookieDeSesion } from "@/lib/csrf";
import { esHostDeTarjetas, rutaEnHostDeTarjetas, RUTA_404_DE_TARJETAS } from "@/lib/tarjetas/host";
import { esHostDePosada, rutaEnHostDePosada, RUTA_404_DE_POSADA } from "@/lib/posada/host";

/**
 * EN `src/`, Y ESO ES EL ARREGLO (D-119).
 *
 * Este fichero existía en la raíz del repo. Next busca el middleware **al lado de la carpeta
 * `app`**, y aquí `app` está en `src/`, así que nunca se emitió: el manifiesto del build salía
 * literalmente vacío. Estuvo muerto todo este tiempo sin que nada lo dijera — ningún error,
 * ningún aviso, solo funciones que no ocurrían.
 *
 * Si alguien lo mueve otra vez a la raíz, vuelve el fallo de "todo sale vacío hasta que
 * recargo" y no habrá nada en pantalla que lo explique. `middleware-location.test.ts` está
 * para que eso salte en las pruebas y no en producción un lunes por la mañana.
 *
 * Desde G-29 (D-208) refresca la sesión Y aplica el guard de rutas: quien entra sin sesión a
 * una ruta protegida va a `/login?next=<ruta exacta>`; quien ya entró y pisa el login va a su
 * `next` saneado. Lo que se sirve sin sesión y lo que ni se mira está en `lib/route-guard.ts`,
 * con su tabla de pruebas.
 */
export async function middleware(request: NextRequest) {
  // El dominio de las tarjetas NFC (businesscard.rdztilegroup.com): una página pública, sin login ni guardas del
  // hub. Aquí se decide todo y no se llega a la sesión, la puerta de dispositivo ni el modo enseñanza. Ver
  // `lib/tarjetas/host.ts`: solo la tarjeta, su editor, sus ficheros y su API; lo demás es la 404 de tarjetas.
  if (esHostDeTarjetas(request.headers.get("host"))) {
    const destino = rutaEnHostDeTarjetas(request.nextUrl.pathname);
    if (destino.kind === "pasa") return NextResponse.next();
    const to = destino.kind === "reescribe" ? destino.to : RUTA_404_DE_TARJETAS;
    return NextResponse.rewrite(new URL(to + request.nextUrl.search, request.url));
  }
  // La invitación de la Posada 2026 (posada.rdztilegroup.com), igual que las tarjetas: `/` → la invitación, sus ficheros y
  // su API; cualquier otra ruta → la 404 de la posada. Nunca el login ni una página del hub. Ver `lib/posada/host.ts`.
  if (esHostDePosada(request.headers.get("host"))) {
    const destino = rutaEnHostDePosada(request.nextUrl.pathname);
    if (destino.kind === "pasa") return NextResponse.next();
    const to = destino.kind === "reescribe" ? destino.to : RUTA_404_DE_POSADA;
    return NextResponse.rewrite(new URL(to + request.nextUrl.search, request.url));
  }
  // Modo enseñanza (D-628): lo que no se puede deshacer (un correo, un SMS, una llamada, una cuenta) no se hace.
  const idioma = valorDeEnsenanza(request.cookies.get(COOKIE_ENSENANZA)?.value);
  if (idioma && apiQueNoSePractica(request.method, request.nextUrl.pathname)) {
    const mensaje = mensajeDeLoQueNoSePractica(idioma);
    return NextResponse.json({ error: mensaje, message: mensaje, code: "ENSENANZA" }, { status: 403, headers: { [CABECERA_DE_CORTE]: "cortado" } });
  }
  // CSRF (D-969): una ruta /api que cambia algo y viene CON la cookie de sesión tiene que venir del mismo origen. Lo que
  // no trae esa cookie (cron/bearer, públicos por token, descargas) no se toca: no hay sesión que forjar. Las GET, tampoco.
  if (esApiMutante(request.method, request.nextUrl.pathname) && traeCookieDeSesion(request.cookies.getAll()) && !mismoOrigen(request)) {
    return respuestaCsrf();
  }
  return await updateSession(request);
}

export const config = {
  matcher: [
    // Todo menos estáticos, imágenes y el túnel de Sentry — esa ruta transporta los sobres de
    // error del navegador y no debe pasar por aquí. Las rutas de API y los demás ficheros de
    // `public/` (el service worker, el manifest) se saltan dentro de `updateSession`, porque
    // las de API van anidadas (/timetracker/clock-in/api/...) y un lookahead anclado al
    // principio no las alcanza.
    "/((?!monitoring|_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
