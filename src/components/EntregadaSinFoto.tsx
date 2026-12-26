"use client";

import { useEffect, useState } from "react";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/supabase/client";
import { KINDS_DE_ENTREGA, entregadaSinFoto, pideFotoDeLaEntrega, ultimaEntrega } from "@/lib/foto-o-justificacion";
import { fmtDateTime } from "@/lib/utils";
import type { Delivery, OrderEvent } from "@/lib/types";

const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/**
 * «Entregada sin foto: <motivo>», con quién y cuándo, en la ficha de una orden entregada. Sale de la nota del evento de
 * entrega. El proveedor solo guarda los últimos 1000 eventos: si el de esta orden ya no está, se lee ese, y solo ese.
 */
export function EntregadaSinFoto({ pedido }: { pedido: Delivery }) {
  const { eventsFor, users, settings } = useData();
  const { t } = usePrefs();
  const [leido, setLeido] = useState<OrderEvent | null>(null);
  const eventos = eventsFor(pedido.id);
  const falta = !SIN_BASE && pedido.stage === "delivered" && pideFotoDeLaEntrega(pedido, settings.order_type_rules) && !ultimaEntrega(eventos);
  useEffect(() => {
    if (!falta) return;
    let vivo = true;
    void createClient().from("order_events").select("*").eq("delivery_id", pedido.id).in("kind", [...KINDS_DE_ENTREGA])
      .order("created_at", { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => { if (vivo) setLeido((data as OrderEvent | null) ?? null); });
    return () => { vivo = false; };
  }, [falta, pedido.id]);

  const x = entregadaSinFoto(pedido, falta && leido?.delivery_id === pedido.id ? [leido] : eventos, t);
  if (!x) return null;
  const quien = users.find((u) => u.id === x.por)?.full_name;
  return (
    <div className="card" data-entregada-sin-foto style={{ marginTop: 14, background: "var(--amber-soft)", borderColor: "var(--amber)", overflowWrap: "anywhere" }}>
      <b style={{ color: "var(--amber-text)" }}>📷 {t("Delivered without a photo:", "Entregada sin foto:")}</b> {x.justificacion}
      <div className="hint" style={{ marginTop: 4 }}>{[quien, fmtDateTime(x.cuando)].filter(Boolean).join(" · ")}</div>
    </div>
  );
}
