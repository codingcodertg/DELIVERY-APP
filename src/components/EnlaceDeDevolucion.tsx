"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { OrdenEnTarjeta } from "@/components/OrdenEnTarjeta";
import { OrderModal } from "@/components/OrderModalLazy";
import { stageInfo, stageLabel } from "@/lib/constants";
import { useData } from "@/lib/data-provider";
import { devolucionesDe, textoDelMotivo } from "@/lib/devolucion";
import { esDevolucion } from "@/lib/devolucion-etiqueta";
import { usePrefs } from "@/lib/prefs";
import type { Delivery } from "@/lib/types";
import { fmtDate, nombreDeLaOrden, orderLabel } from "@/lib/utils";

/**
 * El enlace entre una orden y sus devoluciones (440), en las dos fichas: en la devolución, la original; en la original, sus
 * DE-… con la etapa de cada una. Se abre EN SU SITIO, encima. Un chofer que no ve la original lee su número, sin botón.
 */
export function EnlaceDeDevolucion({ pedido }: { pedido: Delivery }) {
  const { me, deliveries } = useData();
  const { lang, t } = usePrefs();
  const [abierta, setAbierta] = useState<{ id: string; nombre: string } | null>(null);
  const soyDevolucion = esDevolucion(pedido);
  const hijas = soyDevolucion ? [] : devolucionesDe(pedido.id, deliveries);
  if (!me || (!soyDevolucion && !hijas.length)) return null;

  const original = soyDevolucion && pedido.devolucion_de ? deliveries.find((d) => d.id === pedido.devolucion_de) ?? null : null;
  const visible = abierta ? deliveries.find((d) => d.id === abierta.id) ?? null : null;
  const cerrar = () => setAbierta(null);
  const pastilla = (d: Delivery) => <span className="sema sema-etapa" data-etapa-enlazada={d.stage} style={{ background: stageInfo(d.stage).color }}>{stageLabel(d.stage, lang)}</span>;
  // El número de la original va escrito en la devolución: «Return of INV 170059», sin leer la original.
  const deQuien = original ? nombreDeLaOrden(original) : (pedido.devolucion_factura ?? "").trim() || `#${(pedido.order_code ?? "").replace(/^DE-/, "").replace(/-\d+$/, "")}`;

  return (
    <div className="card" data-enlace-de-devolucion={soyDevolucion ? "original" : "devoluciones"} style={{ marginTop: 14, padding: "12px 14px" }}>
      {soyDevolucion ? (
        <>
          <b>↩ {t("Return of order", "Devolución de la orden")} {deQuien}</b>{original && <> {pastilla(original)}</>}
          <div style={{ marginTop: 4 }}>{pedido.pickup_name ?? "?"} → {pedido.delivery_name ?? "?"}</div>
          <div className="hint" style={{ margin: "4px 0 0" }}>
            {t("Reason", "Motivo")}: {textoDelMotivo(pedido.devolucion_motivo, lang) || "—"}{pedido.devolucion_nota ? ` · ${pedido.devolucion_nota}` : ""}
          </div>
          {pedido.devolucion_de && (original || me.role !== "driver") && (
            <button type="button" className="btn btn-ghost btn-sm" data-abre-la-original style={{ marginTop: 8 }} onClick={() => setAbierta({ id: pedido.devolucion_de as string, nombre: deQuien })}>
              {t("Open the original order", "Abrir la orden original")}
            </button>
          )}
        </>
      ) : (
        <>
          <b>↩ {t("Returns of this order", "Devoluciones de esta orden")}</b>
          {hijas.map((h) => (
            <div key={h.id} data-devolucion-enlazada={h.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierta({ id: h.id, nombre: orderLabel(h) })}>{nombreDeLaOrden(h)}</button>
              {pastilla(h)}
              <span className="hint" style={{ margin: 0 }}>
                {[`${h.pickup_name ?? "?"} → ${h.delivery_name ?? "?"}`, `${h.actual_pallets ?? h.est_pallets ?? "?"} pallets`, h.delivery_date ? fmtDate(h.delivery_date) : null,
                  h.assigned_driver || t("not assigned", "sin asignar"), textoDelMotivo(h.devolucion_motivo, lang)].filter(Boolean).join(" · ")}
              </span>
            </div>
          ))}
        </>
      )}
      {abierta && createPortal(
        <div onClick={(e) => e.stopPropagation()}>
          {visible ? <OrderModal me={me} existing={visible} startEditing={false} onClose={cerrar} /> : <OrdenEnTarjeta deliveryId={abierta.id} etiqueta={abierta.nombre} onCerrar={cerrar} />}
        </div>, document.body)}
    </div>
  );
}
