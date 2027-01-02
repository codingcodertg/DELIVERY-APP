"use client";

import { useEffect, useState } from "react";
import { Bar, pill, reloadNow, reloadSola } from "@/components/AppUpdateBanner";
import { markSoftReload, softReloadTried, type VersionInfo } from "@/lib/app-update";
import { vigila } from "@/lib/atras-android/pagina";
import { pestanaTapada } from "@/lib/identidad-de-la-pestana";
import { estaEnUnMarco } from "@/lib/mobile-preview";
import { pestanaOcupada } from "@/lib/pestana-ocupada";
import { CANAL_DE_ACTUALIZAR, EVENTO_MIRA_LA_VERSION, avisaALasDemas, esDeOtraPestana, esperaDeEstaPestana, queVersionToca, tocaRecargar } from "@/lib/pestanas-juntas";
import { usePrefs } from "@/lib/prefs";

const CADA_MS = 3_000;

/**
 * Alguien pulsó «Actualizar» en otra pestaña: esta se actualiza también, en segundo plano y donde estaba. Va en el layout
 * raíz: vale también en las apps que no tienen la barra de la versión (Clientes, ERP, Leads…). Las reglas, en `pestanas-juntas`.
 */
export function ActualizaConLasDemas() {
  const { t } = usePrefs();
  const [espera, setEspera] = useState(false);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined" || estaEnUnMarco(window)) return;
    const dejaDeVigilar = vigila();
    let pendiente = false, volvio = false, estuvoOcupada = false, preguntando = false;
    let ultimoToque = Date.now();
    let reloj: ReturnType<typeof setTimeout> | null = null;

    const delante = () => !document.hidden && (document.hasFocus() || volvio);
    const momento = () => {
      const d = delante(), o = pestanaOcupada(d);
      if (o) estuvoOcupada = true;
      return tocaRecargar({ delante: d, ocupada: o, estuvoOcupada, quietaMs: Date.now() - ultimoToque });
    };
    const luego = (ms: number) => { if (reloj !== null) clearTimeout(reloj); reloj = setTimeout(() => void intenta(), ms); };
    const suelta = () => { pendiente = false; setEspera(false); };

    async function intenta() {
      reloj = null;
      if (!pendiente || preguntando || pestanaTapada()) return;
      if (!momento()) { setEspera(true); luego(CADA_MS); return; }
      preguntando = true;
      try {
        // Sin respuesta no se recarga: sin conexión, la página que hay es mejor que ninguna.
        const r = await fetch("/api/version", { cache: "no-store" });
        const { vieja, marca } = queVersionToca(window.location.pathname, r.ok ? ((await r.json()) as VersionInfo).versions : null);
        if (!r.ok) { luego(CADA_MS * 10); return; }
        // Si ya se recargó hacia esta versión y sigue igual, no hay bucle: se queda la barra con su botón.
        if (!vieja || softReloadTried(marca)) { suelta(); return; }
        if (!momento()) { setEspera(true); luego(CADA_MS); return; }   // pudo cambiar mientras contestaba
        markSoftReload(marca);
        reloadSola();
      } catch {
        luego(CADA_MS * 10);
      } finally { preguntando = false; }
    }

    const canal = new BroadcastChannel(CANAL_DE_ACTUALIZAR);
    canal.onmessage = (e) => {
      if (!esDeOtraPestana(e.data)) return;
      window.dispatchEvent(new Event(EVENTO_MIRA_LA_VERSION));
      if (pendiente) return;
      pendiente = true; volvio = false; estuvoOcupada = false;
      luego(esperaDeEstaPestana());
    };
    const alVolver = () => { ultimoToque = Date.now(); volvio = !document.hidden; };
    const toca = () => { ultimoToque = Date.now(); };
    const TOQUES = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("focus", alVolver);
    for (const x of TOQUES) window.addEventListener(x, toca, { passive: true, capture: true });
    return () => {
      dejaDeVigilar();
      canal.close();
      if (reloj !== null) clearTimeout(reloj);
      document.removeEventListener("visibilitychange", alVolver);
      window.removeEventListener("focus", alVolver);
      for (const x of TOQUES) window.removeEventListener(x, toca, { capture: true });
    };
  }, []);

  // Las apps con barra de la versión enseñan la suya; las demás, esta, solo mientras esperan a que quede libre.
  if (!espera || document.querySelector("[data-barra-de-version]")) return null;
  return (
    <Bar>
      <span>✨ {t("A new version is available", "Hay una versión nueva")}</span>
      <button onClick={() => { avisaALasDemas(); reloadNow(); }} style={{ ...pill, border: "none", cursor: "pointer" }}>{t("Update", "Actualizar")}</button>
    </Bar>
  );
}
