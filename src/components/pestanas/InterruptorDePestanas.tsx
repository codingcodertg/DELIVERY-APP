"use client";

import { useEffect, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/supabase/client";
import { esPestana } from "@/lib/mobile-preview";
import { CLAVE_ENCENDIDAS } from "@/lib/pestanas-web/estado";
import { equipoConPestanas } from "@/lib/pestanas-web/guion";
import { guardaPestanas, leePestanas, marcaEnEsteNavegador } from "@/lib/pestanas-web/preferencia";
import type { ClienteDePrefs } from "@/lib/user-prefs";

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/** «Pestañas» en Personalizar: solo administradores y solo en una computadora, en el navegador. */
export function InterruptorDePestanas({ yo }: { yo: { id: string; role: string } }) {
  const { t } = usePrefs();
  const [puesto, setPuesto] = useState<boolean | null>(null);
  const [sale, setSale] = useState(false);
  const [falla, setFalla] = useState(false);
  useEffect(() => {
    if (yo.role !== "admin" || !equipoConPestanas(window)) return;
    setSale(true);
    if (DEMO) { setPuesto(localStorage.getItem(CLAVE_ENCENDIDAS) === "1"); return; }
    let vivo = true;
    void leePestanas(createClient() as unknown as ClienteDePrefs, yo.id).then((x) => { if (vivo) { setPuesto(x); setFalla(x === null); } });
    return () => { vivo = false; };
  }, [yo.id, yo.role]);
  if (!sale) return null;

  const elige = async (si: boolean) => {
    if (si === puesto) return;
    const antes = puesto;
    setPuesto(si); setFalla(false);
    if (!DEMO && !(await guardaPestanas(createClient() as unknown as ClienteDePrefs, yo.id, si))) { setPuesto(antes); setFalla(true); return; }
    marcaEnEsteNavegador(si ? "1" : null);
    // Dentro del marco se sale de él; fuera, el guion del <head> lo abre al recargar.
    (esPestana(window) ? window.parent : window).location.replace("/home");
  };
  return (
    <div className="card" data-personalizar="pestanas">
      <h2>{t("Tabs", "Pestañas")} <span className="hint">BETA</span></h2>
      <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
        {t(
          "A tab bar at the top, like the Windows app: up to 6 screens open at once, and switching keeps each one as you left it. Computers only.",
          "Una barra de pestañas arriba, como en la app de Windows: hasta 6 pantallas abiertas a la vez, y al cambiar cada una sigue como la dejaste. Solo en computadora.",
        )}
      </p>
      <div className="pers-opciones" role="radiogroup" aria-label={t("Tabs", "Pestañas")}>
        {[true, false].map((si) => (
          <button key={String(si)} type="button" role="radio" aria-checked={puesto === si} disabled={puesto === null}
            className={"pers-opcion" + (puesto === si ? " on" : "")} data-pestanas={si ? "si" : "no"} onClick={() => void elige(si)}>
            {si ? t("On", "Encendidas") : t("Off", "Apagadas")}
          </button>
        ))}
      </div>
      {falla && <p className="hint" role="status" style={{ margin: "8px 0 0", color: "var(--red, #c8102e)" }}>{t("Could not read or save your choice. Try again.", "No se pudo leer o guardar tu elección. Inténtalo de nuevo.")}</p>}
    </div>
  );
}
