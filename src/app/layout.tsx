import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PrefsSegunRuta, SoloEnHub } from "@/components/HubSegunRuta";
import { VigilaLaIdentidad } from "@/components/VigilaLaIdentidad";
import { VersionStamp } from "@/components/VersionStamp";
import { CierreDiario } from "@/components/CierreDiario";
import { HelpButton } from "@/components/HelpButton";
import { ChatFlotante } from "@/components/ChatFlotante";
import { BotonGeneral } from "@/components/BotonGeneral";
import { BarraDeCompartir } from "@/components/chat/pantalla/BarraDeCompartir";
import { FichajeDelHub } from "@/components/FichajeDelHub";
import { ActualizaConLasDemas } from "@/components/ActualizaConLasDemas";
import { AvisoDeEnsenanza } from "@/components/AvisoDeEnsenanza";
import { AvisosDeEscritorio } from "@/components/avisos-escritorio/AvisosDeEscritorio";
import { AvisosWebAlArrancar } from "@/components/avisos-web/AvisosWebAlArrancar";
import { PushRegistrar } from "@/components/PushRegistrar";
import { IdentidadDelDispositivo } from "@/components/IdentidadDelDispositivo";
import { AvisoDeEscritorio } from "@/components/AvisoDeEscritorio";
import { ActualizacionDePlay } from "@/components/ActualizacionDePlay";
import { AbreDesdeAviso } from "@/components/AbreDesdeAviso";
import { AtrasDeAndroid } from "@/components/AtrasDeAndroid";
import { DetectorDeFallas } from "@/components/DetectorDeFallas";
import { PruebaDeFallas } from "@/components/PruebaDeFallas";
import { GUION_DE_TEMA } from "@/lib/tema";
import { GUION_DE_PESTANAS } from "@/lib/pestanas-web/guion";
import { GUION_DE_CONEXION } from "@/lib/conexion/guion";
import { GUION_DE_HOST_DE_TARJETAS } from "@/lib/tarjetas/host";

// Runs before paint to apply the saved theme immediately (no flash). The
// timetracker desktop shell (window.ttDesktop, injected by its Electron
// preload script — available synchronously here, before any page script)
// has no way to have ever saved a preference of its own the first time it
// runs, so it defaulted to light unconditionally like every other fresh
// browser profile — wrong for a dedicated, always-dark-by-design client
// (D-080). Defaults to dark there when nothing's been explicitly chosen yet;
// an explicit choice (light or dark, saved once toggled) always wins.
// D-490: el guion vive en `lib/tema.ts` (GUION_DE_TEMA) porque ahora hay una tercera opción, «el del
// equipo» (`system`), que pregunta a `matchMedia`; allí una prueba lo ejecuta contra `temaEfectivo`.
const themeScript = GUION_DE_TEMA;

export const metadata: Metadata = {
  title: "RTG Hub | Order & Dispatch",
  description: "Delivery order management: sales create orders, the office manager approves, the warehouse fulfills.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "iFloor" },
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico", sizes: "48x48" }], apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#152238",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/* La franja de «sin conexión» y el reintento de los ficheros con los que arranca la app: antes que nada que los pida. */}
        <script dangerouslySetInnerHTML={{ __html: GUION_DE_CONEXION }} />
        {/* El dominio de las tarjetas NFC marca el <html> antes de pintar: el CSS esconde el marco del hub (burbujas y avisos). */}
        <script dangerouslySetInnerHTML={{ __html: GUION_DE_HOST_DE_TARJETAS }} />
        {/* Las pestañas de la web: con el interruptor puesto lleva al marco antes de pintar. Apagado, lee una clave y termina. */}
        <script dangerouslySetInnerHTML={{ __html: GUION_DE_PESTANAS }} />
        {/* `crossOrigin` en los dos, y no por costumbre (D-513): la foto rápida de Ayuda clona la
            página e incrusta las fuentes leyendo las reglas `@font-face` de esta hoja. Una hoja de
            otro dominio cargada SIN crossorigin no deja leer sus reglas, y entonces la foto sale con
            la fuente del sistema, más ancha: medido en el demo, las pastillas partían el texto en dos
            líneas («57 with no / plan») donde la pantalla lo tenía en una. Google Fonts manda
            `Access-Control-Allow-Origin: *` en la hoja y en los .woff2 (medido el 2026-10-10). El
            preconnect lo lleva también porque una conexión anónima y una con credenciales van por
            piscinas distintas: sin él, el preconnect no serviría a esta hoja. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Archivo:wght@500;600;700;800&family=Inter:wght@400;500;600;700&display=swap"
          rel="stylesheet"
          crossOrigin="anonymous"
        />
      </head>
      <body>
        {/* Aquí iba la franja de «Entrar como» (`ImpersonationBanner`, D-243). Desde D-859 no hay franja: el aviso
            («Estás como…», burbuja naranja) y la vuelta (botón rojo) viven en la burbuja general, abajo. El dueño:
            «ya no quiero esa línea de arriba cuando cambio de usuario; es ineficiente». */}
        <PrefsSegunRuta>
          {/* El detector de fallas (2026-11-25): una vez, aquí, porque es el único layout por el que pasan todas las apps. No pinta nada. */}
          <DetectorDeFallas />
          <PruebaDeFallas />
          {/* El aviso del modo enseñanza (D-626), encima de todo en las apps que no tienen el suyo: el mismo interruptor
              de la burbuja vale para todas. Dentro de `PrefsProvider` porque habla en el idioma de la persona. */}
          {/* La huella del dispositivo (D-811): una vez, aquí, porque es el único layout por el que pasan todas las apps.
              No pinta ni bloquea nada; registra el dispositivo y la hora para la app Security. */}
          <SoloEnHub><div className="marco-hub" style={{ display: "contents" }}>
          <IdentidadDelDispositivo />
          {/* Los avisos en este navegador (2026-12-26): renueva la suscripción y la pasa a quien entró. No pinta ni pregunta nada. */}
          <AvisosWebAlArrancar />
          {/* Y en la app de Windows, que no tiene Web Push: escucha mientras está abierta o minimizada. Fuera de ella no hace nada. */}
          <AvisosDeEscritorio />
          {/* Lo mismo para la app de Android: a nombre de quién está este teléfono. Tampoco pinta ni pregunta nada. */}
          <PushRegistrar />
          {/* «Tu app de escritorio tiene versión nueva» (D-813): solo lo ve la app vieja (la 1.1.1 no se actualiza sola). */}
          <AvisoDeEscritorio />
          {/* La actualización obligatoria de la app Android de Google Play: tapa la pantalla, o franja si hay ruta en curso. */}
          <ActualizacionDePlay />
          {/* El botón «Atrás» de Android (APK 20): cierra lo de arriba o deja que la app retroceda. Fuera de ella no hace nada. */}
          <AtrasDeAndroid />
          {/* Tocar un aviso del chat en la app de Android abre su conversación. Fuera de ella no hace nada. */}
          <AbreDesdeAviso />
          </div></SoloEnHub>
          {/* «Actualizar» en una pestaña actualiza todas (2026-12-27). Solo pinta la barra en las apps que no tienen la suya, mientras espera. */}
          <SoloEnHub><ActualizaConLasDemas /></SoloEnHub>
          {/* Si en otra pestaña cambian de usuario o cierran la sesión, esta se tapa y se recarga, y no guarda nada (2026-12-27). */}
          <SoloEnHub><VigilaLaIdentidad /></SoloEnHub>
          <SoloEnHub><AvisoDeEnsenanza /></SoloEnHub>
          {children}
          <SoloEnHub><div className="marco-hub" style={{ display: "contents" }}>
          {/* El aviso del cierre de las 20:00 (D-248), aquí por lo mismo que `VersionStamp`:
              es el único layout por el que pasan las cinco apps. No cierra nada — la barrera
              es el middleware.

              DENTRO de `PrefsProvider` y no al lado, que fue mi primer intento: usa `usePrefs`
              para hablar en los dos idiomas, y colgado fuera reventaba el prerender de
              `/recruiting` y `/erp/analytics` con «usePrefs must be used within PrefsProvider».
              No es un detalle de estilo: el build entero fallaba. */}
          <CierreDiario />
          {/* La burbuja de Ayuda (D-530), aquí por lo mismo: es el único layout por el que pasan todas las
              apps, así que es UNA burbuja —el mismo componente, en el mismo sitio y con el mismo
              comportamiento— en Entregas, el hub, Time Tracker, RR. HH., el ERP, Quote Builder, Leads,
              Encuestas y Promociones. Hasta D-530 solo la montaba Entregas. Dentro de `PrefsProvider`
              porque habla en el idioma de la persona; dónde no sale (login, el enlace del cliente…) lo
              decide ella con `ayudaEnLaRuta`. */}
          <HelpButton sinBurbuja />
          {/* La burbuja del chat interno (D-609, 2026-10-20), por lo mismo que la de Ayuda: una en todas las apps, arriba a la
              derecha; dónde no sale lo decide `chatEnLaRuta` (las mismas pantallas sin sesión). Dentro de `PrefsProvider`. */}
          <ChatFlotante sinBurbuja />
          {/* La burbuja GENERAL (D-623, 2026-10-21): la única que se ve abajo a la derecha, en las mismas pantallas que la
              Ayuda. Al pulsarla salen hacia arriba Ayuda y Chat (para todos) y, solo para el admin real, Cambiar usuario,
              Vista móvil y Modo enseñanza. Por eso las dos de arriba van `sinBurbuja`: ella las abre por evento. */}
          <BotonGeneral />
          {/* Fichar desde el hub (2026-11-25): solo en la app de escritorio, con el interruptor de la persona. Encima de la burbuja de Ayuda. */}
          <FichajeDelHub />
          {/* «Estás compartiendo tu pantalla» (chat): en todas las apps mientras dure. Sin compartir no pinta nada. */}
          <BarraDeCompartir />
          </div></SoloEnHub>
        </PrefsSegunRuta>
        {/* Una sola vez, aquí: es el único layout por el que pasan las cinco apps y el hub. */}
        <SoloEnHub><div className="marco-hub" style={{ display: "contents" }}>
          <VersionStamp />
        </div></SoloEnHub>
      </body>
    </html>
  );
}
