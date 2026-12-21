"use client";

import { useEffect, useState } from "react";
import { AvisoDeFecha } from "@/components/AvisoDeFecha";
import { CupoDeDias } from "@/components/CupoDeDias";
import { useData } from "@/lib/data-provider";
import { maxFechaDeEntrega, problemaAlAgendar } from "@/lib/dia-de-entrega";
import { fechaDeEntregaPasada } from "@/lib/fecha-de-entrega";
import { abreCalendario, fechaPropuesta } from "@/lib/reprogramar-orden";
import type { PlanDeRestaurar } from "@/lib/restaurar-orden";
import { stageLabel } from "@/lib/constants";
import { nombreDeLaOrden, todayISO } from "@/lib/utils";
import type { Delivery } from "@/lib/types";

/**
 * La confirmación de «Restaurar orden» (solo admin, D-NEXT): dice a dónde vuelve, qué pasa con las órdenes ligadas y, si
 * la fecha ya pasó, pide otra con las reglas de siempre (domingo, días cerrados y cupo: `AvisoDeFecha` y `CupoDeDias`).
 */
export function RestaurarOrden({ pedido, rol, lang, t, onClose }: {
  pedido: Delivery; rol: string | null | undefined; lang: "en" | "es"; t: (en: string, es: string) => string; onClose: () => void;
}) {
  const { planDeRestaurarOrden, restaurarOrden, notify } = useData();
  const hoy = todayISO();
  const [plan, setPlan] = useState<PlanDeRestaurar | null>(null);
  const [fecha, setFecha] = useState(() => fechaPropuesta(pedido.delivery_date, hoy));
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    let vivo = true;
    void planDeRestaurarOrden(pedido.id).then((p) => { if (vivo) setPlan(p); });
    return () => { vivo = false; };
    // Se mira una vez, al abrir; al confirmar se vuelve a mirar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedido.id]);

  const pideFecha = !!plan?.ok && plan.pideFecha;
  const fechaMala = pideFecha && (!fecha || fechaDeEntregaPasada(fecha, hoy) || !!problemaAlAgendar(fecha, pedido.delivery_date, { rol, hoy }));
  const guardar = async () => {
    if (!plan?.ok || fechaMala || guardando) return;
    setGuardando(true);
    const ok = await restaurarOrden(pedido.id, pideFecha ? fecha : null);
    setGuardando(false);
    if (!ok) return;
    notify(t(`Order restored: ${stageLabel(plan.destino, "en")}, unassigned`, `Orden restaurada: ${stageLabel(plan.destino, "es")}, sin asignar`));
    onClose();
  };

  return (
    <div className="overlay" data-dialogo-restaurar onClick={(e) => { if (e.target === e.currentTarget && !guardando) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t("Restore order", "Restaurar orden")} style={{ maxWidth: 440 }}>
        <h3 style={{ marginTop: 0 }}>↩ {t("Restore order", "Restaurar orden")} · {nombreDeLaOrden(pedido)}</h3>
        {!plan && <div className="hint">{t("Checking linked orders…", "Revisando las órdenes ligadas…")}</div>}
        {plan && !plan.ok && (
          <p data-restaurar-bloqueo style={{ margin: "8px 0", color: "var(--red)", fontWeight: 600 }}>{t("It can't be restored.", "No se puede restaurar.")} {plan.bloqueo[lang]}</p>
        )}
        {plan?.ok && (
          <>
            <p data-restaurar-destino style={{ margin: "8px 0" }}>
              {t("It goes back to", "Vuelve a")} <b>{stageLabel(plan.destino, lang)}</b>, {t("without a driver or a place on a route.", "sin chofer ni lugar en una ruta.")}
              {!pideFecha && plan.destino !== "pending_material" && pedido.delivery_date && <> {t("It keeps its date:", "Conserva su fecha:")} <b>{pedido.delivery_date}</b>.</>}
            </p>
            {plan.avisos.map((a) => <p key={a.en} className="hint" data-restaurar-aviso style={{ color: "var(--amber-text)", fontWeight: 600 }}>⚠ {a[lang]}</p>)}
            {pideFecha && (
              <>
                <div className="field">
                  <label>{t(`New date (it was ${pedido.delivery_date}, already past)`, `Nueva fecha (era ${pedido.delivery_date}, ya pasó)`)}</label>
                  <input type="date" data-nueva-fecha value={fecha} min={hoy} max={maxFechaDeEntrega(hoy)} onChange={(e) => setFecha(e.target.value)} onClick={abreCalendario} style={{ cursor: "pointer" }} />
                </div>
                <AvisoDeFecha fecha={fecha} actual={pedido.delivery_date} rol={rol} t={t} />
                <CupoDeDias fecha={fecha} excluir={pedido.id} rol={rol} es={lang === "es"} onElige={setFecha} dias={10} orden={pedido} />
              </>
            )}
          </>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button type="button" className="btn" style={{ flex: 1, minHeight: 44, justifyContent: "center" }} disabled={guardando} onClick={onClose}>
            {plan && !plan.ok ? t("Close", "Cerrar") : t("Keep it canceled", "Dejarla anulada")}
          </button>
          {(!plan || plan.ok) && (
            <button type="button" className="btn btn-primary" data-confirmar-restaurar style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
              disabled={!plan || fechaMala || guardando} onClick={() => void guardar()}>
              {guardando ? t("Restoring…", "Restaurando…") : t("Restore order", "Restaurar orden")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
