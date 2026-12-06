"use client";

import { useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { useData } from "@/lib/data-provider";
import { avisosDeCorreccion, correccionDePallets } from "@/lib/corregir-pallets";
import type { Delivery } from "@/lib/types";

/**
 * «📦 Editar pallets» (D-NEXT): almacén corrige los pallets reales de una orden ya lista, sin deshacer la etapa y sin
 * abrir la ficha entera. Escribe SOLO `actual_pallets` (como «Marcar listo»); `updateDelivery` deja en el historial
 * «Cambios: Pallets Reales: 5 → 10» con quién y cuándo, y se avisa a logística y al chofer asignado.
 */
export function CorregirPallets({ pedido, onCerrar }: { pedido: Delivery; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { me, users, updateDelivery, pushNotifs, addNote, notify } = useData();
  const [valor, setValor] = useState(String(pedido.actual_pallets ?? pedido.est_pallets ?? ""));
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const guardar = async () => {
    const c = correccionDePallets(pedido, valor, motivo, me?.full_name ?? "");
    if (!c) {
      notify(Number(valor) === pedido.actual_pallets
        ? t("That is already the pallet count.", "Ese ya es el número de pallets.")
        : t("Type a number of pallets greater than 0.", "Escribe un número de pallets mayor que 0."));
      return;
    }
    setOcupado(true);
    const ok = await updateDelivery(pedido.id, c.parche);
    if (ok) {
      if (motivo.trim()) await addNote(pedido.id, t(`Pallets ${c.antes ?? "—"} → ${c.despues}: ${motivo.trim()}`, `Pallets ${c.antes ?? "—"} → ${c.despues}: ${motivo.trim()}`));
      const avisos = avisosDeCorreccion({ pedido, users, yoId: me?.id ?? null, mensaje: c.aviso });
      if (avisos.length) await pushNotifs(avisos);
      notify(t(`Pallets updated to ${c.despues}. Logistics, warehouse and the sales rep were notified.`, `Pallets cambiados a ${c.despues}. Se avisó a logística, almacén y al vendedor.`));
      onCerrar();
    }
    setOcupado(false);
  };

  return (
    <div className="overlay" style={{ zIndex: 60 }} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget && !ocupado) onCerrar(); }}>
      <div className="modal" style={{ maxWidth: 420 }} data-corregir-pallets>
        <h3 style={{ marginTop: 0 }}>{t("📦 Edit pallets", "📦 Editar pallets")}</h3>
        <p className="hint" style={{ marginTop: 0, marginBottom: 14 }}>
          {t("Office estimate", "Estimado de oficina")}: <b>{pedido.est_pallets ?? "—"}</b>
          {" · "}
          {t("Confirmed by warehouse", "Confirmado por almacén")}: <b>{pedido.actual_pallets ?? "—"}</b>
        </p>
        <div className="field">
          <label>{t("Real pallets now", "Pallets reales ahora")}</label>
          <input type="number" min={0.01} step="any" inputMode="decimal" autoFocus value={valor} onChange={(e) => setValor(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void guardar(); }} />
        </div>
        <div className="field">
          <label>{t("Why? (optional)", "¿Por qué? (opcional)")}</label>
          <input type="text" maxLength={140} value={motivo} onChange={(e) => setMotivo(e.target.value)}
            placeholder={t("e.g. office added invoice 172951", "ej. oficina agregó la factura 172951")} />
        </div>
        <p className="hint">{t("Saved in the order history. Logistics, warehouse, the sales rep and the assigned driver get a notice.", "Queda en el historial de la orden. Logística, almacén, el vendedor y el chofer asignado reciben un aviso.")}</p>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
          <button className="btn btn-ghost" onClick={onCerrar} disabled={ocupado}>{t("Cancel", "Cancelar")}</button>
          <button className="btn btn-primary" onClick={guardar} disabled={ocupado}>{t("Save pallets", "Guardar pallets")}</button>
        </div>
      </div>
    </div>
  );
}
