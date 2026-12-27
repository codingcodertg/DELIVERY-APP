"use client";

import { usePrefs } from "@/lib/prefs";
import { DOMINIO_NUEVO } from "@/lib/sitio";
import type { NavegadorIos, Plataforma } from "@/lib/avisos-web/estado";
import { useAvisosWeb, type AvisosWeb } from "@/components/avisos-web/useAvisosWeb";

/** «Notificaciones en este dispositivo», en Personalizar. Fuera de un navegador (apps) o sin clave en el servidor, no sale. */
export function AvisosEnEsteDispositivo() {
  return <VistaDeAvisos a={useAvisosWeb()} />;
}

/** Sin estado propio, para pintar cada caso en una prueba. */
export function VistaDeAvisos({ a }: { a: AvisosWeb }) {
  const { t } = usePrefs();
  if (a.estado === "cargando" || a.estado === "oculto") return null;
  return (
    <div className="card" data-personalizar="avisos" data-avisos-web={a.estado}>
      <h2>{t("Notifications on this device", "Notificaciones en este dispositivo")}</h2>
      <Cuerpo a={a} />
      <Resultado a={a} />
    </div>
  );
}

function Cuerpo({ a }: { a: AvisosWeb }) {
  const { t } = usePrefs();
  const fuerte = (texto: string) => <p style={{ margin: "0 0 4px", fontWeight: 600 }}>{texto}</p>;
  const pista = (texto: string) => <p className="hint" style={{ margin: 0 }}>{texto}</p>;
  switch (a.estado) {
    case "encendido":
      return (
        <>
          <p className="avisos-web-on">✓ {t("On", "Encendidas")}</p>
          <div className="avisos-web-botones">
            <button type="button" className="btn btn-ghost" disabled={a.ocupado}
              onClick={() => a.probar({ title: "iFloor", body: t("All set: notifications work on this device.", "Listo: las notificaciones funcionan en este dispositivo.") })}>
              {t("Send me a test", "Mándame una prueba")}
            </button>
            <button type="button" className="btn btn-ghost" disabled={a.ocupado} onClick={a.apagar}>{t("Turn off", "Apagar")}</button>
          </div>
          {a.plataforma === "android" && (
            <p className="hint" style={{ margin: "10px 0 0" }}>
              {t("If Chrome marks a notice as possible spam, open it and choose to always allow this site.", "Si Chrome marca un aviso como posible spam, ábrelo y elige permitir siempre este sitio.")}
            </p>
          )}
        </>
      );
    case "apagado":
      return (
        <>
          {a.quitadas && fuerte(t("They were on, but this browser no longer has permission. Turn them on again.", "Estaban encendidas, pero este navegador ya no tiene permiso. Enciéndelas otra vez."))}
          <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
            {t("Get your notices here even when the iFloor page is closed. On a computer, the browser has to be running.", "Recibe tus avisos aquí aunque la página de iFloor esté cerrada. En una computadora, el navegador tiene que seguir abierto.")}
          </p>
          <button type="button" className="btn btn-primary" disabled={a.ocupado} data-avisos-encender onClick={a.encender}>
            {a.ocupado ? t("Turning on…", "Encendiendo…") : t("Turn on", "Encender")}
          </button>
        </>
      );
    case "ios-pestana":
      return <GuiaDelIphone navegador={a.navegador} />;
    case "ios-viejo":
      return pista(t(
        "This iPhone needs iOS 16.4 or newer. Open Settings → General → Software Update, install it, and come back here.",
        "Este iPhone necesita iOS 16.4 o más nuevo. Abre Ajustes → General → Actualización de software, instálala y vuelve aquí.",
      ));
    case "bloqueado":
      return (
        <>
          {fuerte(a.quitadas
            ? t("They were on, but this browser blocked them.", "Estaban encendidas, pero este navegador las bloqueó.")
            : t("Notifications are blocked on this device.", "Las notificaciones están bloqueadas en este dispositivo."))}
          <PasosParaDesbloquear plataforma={a.plataforma} safariDeMac={a.safariDeMac} />
        </>
      );
    case "suplantando":
      return pista(t(
        "This device rings for your own account. Go back to your user to change it.",
        "Este dispositivo suena con tu propia cuenta. Vuelve a tu usuario para cambiarlo.",
      ));
    case "ensenanza":
      return pista(t("Exit teaching mode to change this.", "Sal del modo enseñanza para cambiar esto."));
    default:
      return pista(t(
        "This browser can't receive notifications. Open iFloor in Chrome, Edge or Safari.",
        "Este navegador no puede recibir notificaciones. Abre iFloor en Chrome, Edge o Safari.",
      ));
  }
}

function Resultado({ a }: { a: AvisosWeb }) {
  const { t } = usePrefs();
  if (!a.resultado) return null;
  const { accion, r } = a.resultado;
  // Con el permiso negado, la tarjeta ya explica cómo desbloquear.
  if (!r.ok && a.estado === "bloqueado") return null;
  const texto = r.ok
    ? accion === "probar" ? t("Test sent. It should ring in a few seconds.", "Prueba enviada. Debe sonar en unos segundos.") : null
    : r.motivo === "permiso" ? t("Notifications were not allowed. Tap Turn on again and choose Allow.", "No se permitieron las notificaciones. Toca Encender otra vez y elige Permitir.")
    : r.motivo === "caducada" ? t("This device's registration had expired and was renewed. Send the test again.", "El registro de este dispositivo había caducado y se renovó. Manda la prueba otra vez.")
    : r.motivo === "servidor" ? t("It didn't go through. Check your connection and try again.", "No se pudo. Revisa tu conexión e inténtalo otra vez.")
    : t("This browser didn't allow it. Close iFloor, open it again and retry.", "Este navegador no lo permitió. Cierra iFloor, ábrelo de nuevo e inténtalo otra vez.");
  return texto && <p className="hint" role="status" style={{ color: r.ok ? undefined : "var(--red)" }}>{texto}</p>;
}

const TRAZO = { width: 26, height: 26, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
/** El icono de Compartir del iPhone: un cuadro con una flecha hacia arriba. */
const IconoCompartir = () => <svg {...TRAZO}><path d="M8 9H6.5A1.5 1.5 0 0 0 5 10.5v9A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 17.5 9H16M12 15V3M8.5 6.5 12 3l3.5 3.5" /></svg>;
/** El de «Agregar a inicio»: un cuadro con un más. */
const IconoAgregar = () => <svg {...TRAZO}><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8.5v7M8.5 12h7" /></svg>;

/** Los tres pasos del iPhone. Apple no deja pedir el permiso en una pestaña: primero hay que poner el icono y abrir desde ahí. */
export function GuiaDelIphone({ navegador }: { navegador: NavegadorIos }) {
  const { t } = usePrefs();
  const otraDireccion = typeof window !== "undefined" && window.location.hostname.endsWith(".vercel.app");
  const compartir = navegador === "chrome"
    ? t("Tap Share, to the right of the address bar.", "Toca Compartir, a la derecha de la barra de direcciones.")
    : navegador === "safari"
      ? t("Tap Share. If you don't see it, tap ••• next to the address first.", "Toca Compartir. Si no lo ves, toca primero ••• junto a la dirección.")
      : t("Open this page in Safari, then tap Share.", "Abre esta página en Safari y toca Compartir.");
  return (
    <>
      <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
        {t("On iPhone, notifications only work from the iFloor icon on your Home Screen:", "En iPhone, las notificaciones solo funcionan desde el icono de iFloor en tu pantalla de inicio:")}
      </p>
      {otraDireccion && (
        <p className="hint" style={{ marginBottom: 10 }}>
          {t("First open the main address:", "Primero abre la dirección principal:")} <a href={DOMINIO_NUEVO + "/home/personalizar"}><b>{new URL(DOMINIO_NUEVO).host}</b></a>
        </p>
      )}
      <ol className="avisos-web-pasos">
        <li><span className="avisos-web-icono"><IconoCompartir /></span><span><b>1.</b> {compartir}</span></li>
        <li>
          <span className="avisos-web-icono"><IconoAgregar /></span>
          <span><b>2.</b> {t("Choose Add to Home Screen, then Add. If you see Open as Web App, leave it on.", "Elige Agregar a inicio y luego Agregar. Si ves Abrir como app web, déjalo encendido.")}</span>
        </li>
        <li>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className="avisos-web-icono"><img src="/icon-192.png" alt="" width={34} height={34} /></span>
          <span><b>3.</b> {t("Open iFloor from that icon, sign in, and tap Turn on.", "Abre iFloor desde ese icono, inicia sesión y toca Encender.")}</span>
        </li>
      </ol>
    </>
  );
}

/** Cómo quitar el bloqueo en cada aparato. Lo usan Personalizar y la tarjeta. */
export function PasosParaDesbloquear({ plataforma, safariDeMac }: { plataforma: Plataforma; safariDeMac: boolean }) {
  const { t } = usePrefs();
  return (
    <p className="hint" style={{ margin: 0 }}>
      {plataforma === "ios"
        ? t("Open the iPhone's Settings → Notifications → iFloor and turn on Allow Notifications. Then come back here.", "Abre Ajustes del iPhone → Notificaciones → iFloor y enciende Permitir notificaciones. Luego vuelve aquí.")
        : plataforma === "android"
          ? t("Tap the icon to the left of the address → Permissions → Notifications → Allow. Then reload the page.", "Toca el icono a la izquierda de la dirección → Permisos → Notificaciones → Permitir. Luego recarga la página.")
          : safariDeMac
            ? t("In the menu at the top of the screen, open Safari → Settings → Websites → Notifications and set this site to Allow. Then reload the page.", "En el menú de arriba de la pantalla, abre Safari → Ajustes → Sitios web → Notificaciones y pon este sitio en Permitir. Luego recarga la página.")
            : t("Click the icon to the left of the address, set Notifications to Allow, and reload the page.", "Haz clic en el icono a la izquierda de la dirección, pon Notificaciones en Permitir y recarga la página.")}
    </p>
  );
}
