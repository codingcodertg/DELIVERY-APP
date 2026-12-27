"use client";

import { useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { DIAS_CERRADA, claveDeCerrada, saleLaTarjeta } from "@/lib/avisos-web/estado";
import { GuiaDelIphone, PasosParaDesbloquear } from "@/components/avisos-web/AvisosEnEsteDispositivo";
import { useAvisosWeb, type AvisosWeb } from "@/components/avisos-web/useAvisosWeb";

const lee = (clave: string) => { try { return localStorage.getItem(clave); } catch { return null; } };

/**
 * «Activa las notificaciones»: en la portada del hub, en la ruta del chofer y en el chat, solo a quien usa la web y no las
 * tiene, y solo si puede hacer algo. La ✕ la quita 30 días en este dispositivo; el control sigue en Personalizar.
 */
export function TarjetaDeAvisosWeb({ donde }: { donde?: "chat" }) {
  const a = useAvisosWeb();
  const [cerradas, setCerradas] = useState<Record<string, string>>({});
  if (a.estado === "cargando") return null;
  const clave = claveDeCerrada(a.estado);
  if (!saleLaTarjeta(a.estado, cerradas[clave] ?? lee(clave), Date.now())) return null;
  const cierra = () => {
    const hasta = String(Date.now() + DIAS_CERRADA * 86400_000);
    setCerradas((c) => ({ ...c, [clave]: hasta }));
    try { localStorage.setItem(clave, hasta); } catch { /* sin almacén: vuelve a salir al recargar */ }
  };
  return <VistaDeLaTarjeta key={a.estado} a={a} donde={donde} onCerrar={cierra} />;
}

export function VistaDeLaTarjeta({ a, donde, onCerrar }: { a: AvisosWeb; donde?: "chat"; onCerrar: () => void }) {
  const { t } = usePrefs();
  const [guia, setGuia] = useState(false);
  const bloqueado = a.estado === "bloqueado";
  const fallo = !bloqueado && a.resultado && !a.resultado.r.ok;
  const texto = bloqueado ? t("Notifications are blocked on this device", "Las notificaciones están bloqueadas en este dispositivo")
    : donde === "chat" ? t("Get a notification here when someone messages you in chat", "Recibe un aviso aquí cuando te escriban en el chat")
    : a.plataforma !== "computadora" ? t("Get notifications on this phone", "Recibe notificaciones en este teléfono")
    : t("Get notifications on this computer", "Recibe notificaciones en esta computadora");
  return (
    <div className={"avisos-web-tarjeta no-print" + (donde === "chat" ? " en-chat" : "") + (bloqueado ? " bloqueado" : "")} data-avisos-tarjeta>
      <div className="avisos-web-fila">
        <span className="avisos-web-texto">{texto}</span>
        {bloqueado || a.estado === "ios-pestana"
          ? <button type="button" className="btn btn-primary btn-sm" aria-expanded={guia} onClick={() => setGuia((v) => !v)}>{guia ? t("Hide steps", "Ocultar pasos") : t("Show me how", "Ver cómo")}</button>
          : <button type="button" className="btn btn-primary btn-sm" disabled={a.ocupado} onClick={a.encender}>{a.ocupado ? t("Turning on…", "Encendiendo…") : t("Turn on", "Encender")}</button>}
        <button type="button" className="avisos-web-x" aria-label={t("Not now", "Ahora no")} title={t("Not now", "Ahora no")} onClick={onCerrar}>✕</button>
      </div>
      {guia && <div>{bloqueado ? <PasosParaDesbloquear plataforma={a.plataforma} safariDeMac={a.safariDeMac} /> : <GuiaDelIphone navegador={a.navegador} />}</div>}
      {fallo && <p className="hint" role="status" style={{ margin: 0 }}>{t("They couldn't be turned on. Try again.", "No se pudieron encender. Inténtalo otra vez.")}</p>}
    </div>
  );
}
