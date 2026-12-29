"use client";

import { useEffect, useState } from "react";
import { pintaAviso } from "@/components/avisos-escritorio/AvisosDeEscritorio";
import { conBandeja, esIFloorDeEscritorio } from "@/lib/avisos-escritorio/oyente";
import { usePrefs } from "@/lib/prefs";

/** Lo que tarda en salir la prueba: da tiempo a minimizar iFloor. */
const ESPERA_MS = 5000;

/** «Notificaciones en esta computadora», en Personalizar. Solo en la app de Windows. */
export function PruebaDeEscritorio() {
  const { t } = usePrefs();
  const [sale, setSale] = useState(false);
  const [dicho, setDicho] = useState<string | null>(null);
  useEffect(() => { setSale(esIFloorDeEscritorio(window as never) && typeof Notification !== "undefined" && Notification.permission === "granted"); }, []);
  if (!sale) return null;
  const prueba = () => {
    setDicho(t("It comes out in 5 seconds. Minimize iFloor to see it.", "Sale en 5 segundos. Minimiza iFloor para verla."));
    setTimeout(() => {
      const bien = pintaAviso({ titulo: "iFloor", cuerpo: t("All set: notifications work on this computer.", "Listo: las notificaciones funcionan en esta computadora."), ruta: "/home/personalizar", tag: "prueba" });
      setDicho(bien
        ? t("Sent to Windows. If you didn't see it: Windows Settings → System → Notifications → iFloor on, and Do not disturb off.", "Enviada a Windows. Si no la viste: Configuración de Windows → Sistema → Notificaciones → iFloor encendido, y No molestar apagado.")
        : t("Windows didn't take it. Close iFloor, open it again and retry.", "Windows no la aceptó. Cierra iFloor, ábrelo de nuevo e inténtalo otra vez."));
    }, ESPERA_MS);
  };
  return (
    <div className="card" data-personalizar="avisos-escritorio">
      <h2>{t("Notifications on this computer", "Notificaciones en esta computadora")}</h2>
      <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
        {conBandeja(navigator.userAgent)
          ? t("They come out even with the window closed, while iFloor's icon is next to the clock.", "Salen también con la ventana cerrada, mientras el icono de iFloor esté junto al reloj.")
          : t("They come out while iFloor is open or minimized. If you close it, they don't.", "Salen mientras iFloor esté abierto o minimizado. Si lo cierras, no.")}
      </p>
      <button type="button" className="btn btn-ghost" onClick={prueba}>{t("Send me a test", "Mándame una prueba")}</button>
      {dicho && <p className="hint" role="status">{dicho}</p>}
    </div>
  );
}
