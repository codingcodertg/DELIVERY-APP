"use client";

import { useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { mensajeDeError } from "@/lib/mensaje-de-error";
import { voidSalesFault } from "@/app/(app)/faltas-de-ventas-actions";
import { MAX_MOTIVO_BORRADO, motivoDeBorrado } from "@/lib/faltas-de-ventas";

export interface FaltaBorrada { voided_at: string; voided_by_name: string | null; voided_reason: string }

/**
 * «¿Borrar esta falta?» (rama kpi-borrar-falta, migración 368): confirmación con MOTIVO OBLIGATORIO para una falta de
 * ventas puesta por error. Borrado suave: la fila se queda en el expediente marcada; los KPIs dejan de contarla. El
 * servidor vuelve a comprobar que quien borra es admin del hub. Se usa desde la tarjeta de faltas de «Sales KPIs» y
 * desde la fila del historial del expediente. Los clics no salen de esta capa (no cierran la tarjeta de debajo).
 */
export function BorrarFalta({ faltaId, resumen, onCerrar, onBorrada }: {
  faltaId: string; resumen: string; onCerrar: () => void; onBorrada: (b: FaltaBorrada) => void;
}) {
  const { t } = usePrefs();
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valido = !!motivoDeBorrado(motivo);

  const borrar = async () => {
    if (!valido || enviando) return;
    setEnviando(true); setError(null);
    try {
      const r = await voidSalesFault({ id: faltaId, reason: motivo });
      if (r.ok) onBorrada({ voided_at: r.voided_at, voided_by_name: r.voided_by_name, voided_reason: r.voided_reason });
      else setError(r.message);
    } catch (e) { setError(mensajeDeError(e)); }
    setEnviando(false);
  };

  return (
    <div className="overlay" data-borrar-falta onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget && !enviando) onCerrar(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="borrar-falta-titulo" style={{ maxWidth: 460 }}>
        <h3 id="borrar-falta-titulo" style={{ marginTop: 0 }}>🗑️ {t("Delete this fault?", "¿Borrar esta falta?")}</h3>
        <p style={{ margin: "4px 0" }}><b>{resumen}</b></p>
        <p className="hint">
          {t("Use this only for a fault reported by mistake. It stops counting in the KPIs; the HR file keeps it, marked as deleted, with your name and reason.",
            "Úsalo solo para una falta reportada por error. Deja de contar en los KPIs; el expediente la conserva, marcada como borrada, con tu nombre y el motivo.")}
        </p>
        <label className="hint" htmlFor="borrar-falta-motivo" style={{ display: "block", marginBottom: 4 }}>{t("Reason (required)", "Motivo (obligatorio)")}</label>
        <textarea id="borrar-falta-motivo" data-motivo-borrado rows={3} maxLength={MAX_MOTIVO_BORRADO} autoFocus value={motivo}
          onChange={(e) => setMotivo(e.target.value)} placeholder={t("e.g. Wrong salesperson; the order was fine", "p. ej. Vendedor equivocado; la orden estaba bien")} style={{ width: "100%" }} />
        {error && <div className="hint" role="alert" style={{ color: "var(--red)" }}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10 }}>
          <button type="button" className="btn btn-ghost" onClick={onCerrar} disabled={enviando}>{t("Cancel", "Cancelar")}</button>
          <button type="button" className="btn btn-danger" data-confirmar-borrado onClick={() => void borrar()} disabled={!valido || enviando}>
            {enviando ? t("Deleting…", "Borrando…") : t("Delete fault", "Borrar falta")}
          </button>
        </div>
      </div>
    </div>
  );
}
