"use client";

import { useCallback, useEffect, useState } from "react";
import { pideYRegistra, pruebaEnEsteTelefono } from "@/components/PushRegistrar";
import { enPractica } from "@/components/avisos-web/useAvisosWeb";
import { estaSuplantando } from "@/components/SuplantacionEnBurbuja";
import { estadoEnLaApp, type EstadoEnLaApp } from "@/lib/avisos-app/estado";
import type { ResultadoDePrueba } from "@/lib/avisos-app/registro";
import { driverPermissionState, isNativeApp, openAppSettingsPage, permisoDeAvisos, requestBatteryExemption } from "@/lib/native-bridge";
import { usePrefs } from "@/lib/prefs";

/** «Notificaciones en este teléfono», en Personalizar de la app de Android. En un navegador no sale: ahí está la otra. */
export function AvisosEnLaApp() {
  const [estado, setEstado] = useState<EstadoEnLaApp | "ajeno" | null>(null);
  const [ahorro, setAhorro] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [prueba, setPrueba] = useState<ResultadoDePrueba | null>(null);
  const mira = useCallback(async () => {
    if (!isNativeApp()) return;
    if (enPractica() || (await estaSuplantando())) { setEstado("ajeno"); return; }
    const [p, s] = await Promise.all([permisoDeAvisos(), driverPermissionState()]);
    setEstado(estadoEnLaApp(p));
    setAhorro(s?.battery === false);
  }, []);
  useEffect(() => {
    void mira();
    // Al volver de los ajustes del teléfono ya es otro.
    const otra = () => { if (!document.hidden) void mira(); };
    window.addEventListener("focus", otra);
    document.addEventListener("visibilitychange", otra);
    return () => { window.removeEventListener("focus", otra); document.removeEventListener("visibilitychange", otra); };
  }, [mira]);
  if (!estado) return null;
  const haz = async (f: () => Promise<unknown>) => { setOcupado(true); setPrueba(null); try { await f(); await mira(); } finally { setOcupado(false); } };
  return (
    <VistaDeLaApp estado={estado} ahorro={ahorro} ocupado={ocupado} prueba={prueba}
      onPermitir={() => void haz(pideYRegistra)}
      onProbar={() => void haz(async () => setPrueba(await pruebaEnEsteTelefono().catch(() => "fallo" as const)))}
      onAjustes={() => void openAppSettingsPage()}
      onAhorro={() => void haz(requestBatteryExemption)} />
  );
}

/** Sin estado propio, para pintar cada caso en una prueba. */
export function VistaDeLaApp({ estado, ahorro, ocupado, prueba, onPermitir, onProbar, onAjustes, onAhorro }: {
  estado: EstadoEnLaApp | "ajeno"; ahorro: boolean; ocupado: boolean; prueba: ResultadoDePrueba | null;
  onPermitir: () => void; onProbar: () => void; onAjustes: () => void; onAhorro: () => void;
}) {
  const { t } = usePrefs();
  const ajustes = <button type="button" className="btn btn-ghost" onClick={onAjustes}>{t("Open phone settings", "Abrir ajustes del teléfono")}</button>;
  const fuerte = (texto: string) => <p style={{ margin: "0 0 4px", fontWeight: 600 }}>{texto}</p>;
  const pista = (texto: string) => <p className="hint" style={{ margin: "0 0 10px" }}>{texto}</p>;
  const puedeProbar = estado === "listos" || estado === "callados";
  return (
    <div className="card" data-personalizar="avisos-app" data-avisos-app={estado}>
      <h2>{t("Notifications on this phone", "Notificaciones en este teléfono")}</h2>
      {estado === "listos" && <p className="avisos-web-on">✓ {t("Allowed", "Permitidas")}</p>}
      {estado === "pedir" && (<>
        {pista(t("Get your notices on this phone even when the app is closed.", "Recibe tus avisos en este teléfono aunque la app esté cerrada."))}
        <button type="button" className="btn btn-primary" disabled={ocupado} onClick={onPermitir}>{t("Allow", "Permitir")}</button>
      </>)}
      {estado === "bloqueados" && (<>
        {fuerte(t("Android is blocking this app's notifications.", "Android tiene bloqueadas las notificaciones de esta app."))}
        {pista(t("Open the phone settings, tap Notifications, and turn them on. Then come back here.", "Abre los ajustes del teléfono, toca Notificaciones y enciéndelas. Luego vuelve aquí."))}
        {ajustes}
      </>)}
      {estado === "callados" && (<>
        {fuerte(t("Notifications arrive without sound.", "Las notificaciones llegan sin sonido."))}
        {pista(t("Open the phone settings, tap Notifications, then Avisos / Notices, and choose the option with sound.", "Abre los ajustes del teléfono, toca Notificaciones, luego Avisos / Notices, y elige la opción con sonido."))}
      </>)}
      {estado === "sin-app" && pista(t("This version of the app can't receive notifications. Update it from Google Play.", "Esta versión de la app no puede recibir notificaciones. Actualízala desde Google Play."))}
      {estado === "ajeno" && pista(t("This phone rings for your own account. Go back to your user to change it.", "Este teléfono suena con tu propia cuenta. Vuelve a tu usuario para cambiarlo."))}
      {puedeProbar && (<>
        <div className="avisos-web-botones">
          <button type="button" className="btn btn-ghost" disabled={ocupado} onClick={onProbar}>{t("Send me a test", "Mándame una prueba")}</button>
          {ajustes}
        </div>
        <p className="hint" role="status" style={{ margin: ocupado || prueba ? "10px 0 0" : 0, color: prueba && prueba !== "enviada" ? "var(--red)" : undefined }}>
          {ocupado ? t("Leave the app now: it rings in about 5 seconds.", "Sal de la app ahora: suena en unos 5 segundos.")
            : prueba === "enviada" ? t("Test sent. If it didn't ring, open the phone settings and check Notifications and the volume.", "Prueba enviada. Si no sonó, abre los ajustes del teléfono y revisa Notificaciones y el volumen.")
            : prueba === "sin-registro" ? t("This phone isn't registered yet. Check your connection, close the app and open it again.", "Este teléfono todavía no está registrado. Revisa tu conexión, cierra la app y ábrela de nuevo.")
            : prueba === "fallo" ? t("It didn't go through. Check your connection and try again.", "No se pudo. Revisa tu conexión e inténtalo otra vez.")
            : null}
        </p>
        {ahorro && (
          <div className="avisos-app-nota">
            {fuerte(t("Battery saver can delay your notices.", "El ahorro de batería puede retrasar tus avisos."))}
            <button type="button" className="btn btn-ghost" disabled={ocupado} onClick={onAhorro}>{t("Let it run in the background", "Dejarla en segundo plano")}</button>
          </div>
        )}
      </>)}
    </div>
  );
}
