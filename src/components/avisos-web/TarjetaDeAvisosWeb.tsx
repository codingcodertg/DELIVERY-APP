"use client";

import { useEffect, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { DIAS_CERRADA, saleLaTarjeta } from "@/lib/avisos-web/estado";
import { GuiaDelIphone } from "@/components/avisos-web/AvisosEnEsteDispositivo";
import { useAvisosWeb, type AvisosWeb } from "@/components/avisos-web/useAvisosWeb";

const CLAVE_CERRADA = "rtg_avisos_web_tarjeta";

/**
 * «Activa las notificaciones»: en la portada del hub y en la ruta del chofer, solo a quien usa la web y no las tiene, y
 * solo si puede hacer algo. La ✕ la quita 30 días en este dispositivo; el control sigue en Personalizar.
 */
export function TarjetaDeAvisosWeb() {
  const a = useAvisosWeb();
  const [cerradaHasta, setCerradaHasta] = useState<string | null>(null);
  useEffect(() => { try { setCerradaHasta(localStorage.getItem(CLAVE_CERRADA)); } catch { /* sin almacén: sale */ } }, []);
  if (a.estado === "cargando" || !saleLaTarjeta(a.estado, cerradaHasta, Date.now())) return null;
  const cierra = () => {
    const hasta = String(Date.now() + DIAS_CERRADA * 86400_000);
    setCerradaHasta(hasta);
    try { localStorage.setItem(CLAVE_CERRADA, hasta); } catch { /* idem */ }
  };
  return <VistaDeLaTarjeta a={a} onCerrar={cierra} />;
}

export function VistaDeLaTarjeta({ a, onCerrar }: { a: AvisosWeb; onCerrar: () => void }) {
  const { t } = usePrefs();
  const [guia, setGuia] = useState(false);
  const enTelefono = a.plataforma !== "computadora";
  const fallo = a.resultado && !a.resultado.r.ok;
  return (
    <div className="avisos-web-tarjeta no-print" data-avisos-tarjeta>
      <div className="avisos-web-fila">
        <span className="avisos-web-texto">
          {enTelefono ? t("Get notifications on this phone", "Recibe notificaciones en este teléfono") : t("Get notifications on this computer", "Recibe notificaciones en esta computadora")}
        </span>
        {a.estado === "ios-pestana"
          ? <button type="button" className="btn btn-primary btn-sm" aria-expanded={guia} onClick={() => setGuia((v) => !v)}>{guia ? t("Hide steps", "Ocultar pasos") : t("Show me how", "Ver cómo")}</button>
          : <button type="button" className="btn btn-primary btn-sm" disabled={a.ocupado} onClick={a.encender}>{a.ocupado ? t("Turning on…", "Encendiendo…") : t("Turn on", "Encender")}</button>}
        <button type="button" className="avisos-web-x" aria-label={t("Not now", "Ahora no")} title={t("Not now", "Ahora no")} onClick={onCerrar}>✕</button>
      </div>
      {guia && <div><GuiaDelIphone navegador={a.navegador} /></div>}
      {fallo && <p className="hint" role="status" style={{ margin: 0 }}>{t("They couldn't be turned on. Try again.", "No se pudieron encender. Inténtalo otra vez.")}</p>}
    </div>
  );
}
