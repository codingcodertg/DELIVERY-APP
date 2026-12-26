"use client";

import { useMemo, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { reportSalesFault } from "@/app/(app)/faltas-de-ventas-actions";
import { FAULT_TYPES, MAX_NOTA, responsableDeLaOrden, type TipoDeFalta } from "@/lib/faltas-de-ventas";
import type { Delivery, Profile } from "@/lib/types";

/** A quién se le puede cargar, para el desplegable: ventas, gerentes y oficina, más quien ya está elegido. */
export function opcionesDeResponsable<T extends Pick<Profile, "id" | "full_name" | "role">>(users: readonly T[], elegido: string): T[] {
  return users.filter((u) => u.role === "sales" || u.role === "manager" || u.role === "accounting" || u.id === elegido)
    .sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? ""));
}

/**
 * «⚠ Reportar» una falta del vendedor sobre esta orden (rama kpi-ventas). Lo abren admin y gerente desde la
 * ficha de la orden (también la que abre una parada del Gestor de rutas). Tipo, nota opcional y el vendedor responsable
 * (el asignado o quien la creó; se puede cambiar). Va al expediente de RR. HH. de esa persona; solo el admin lo ve.
 * El vendedor NO recibe aviso de nada.
 */
export function ReportarFalta({ pedido, users, onClose, onSaved }: {
  pedido: Pick<Delivery, "id" | "order_no" | "order_code" | "delivery_date" | "account" | "delivery_name" | "assigned_sales_rep" | "created_by">;
  users: readonly Pick<Profile, "id" | "full_name" | "role">[];
  onClose: () => void;
  onSaved?: (msg: string) => void;
}) {
  const { t, lang } = usePrefs();
  const [tipo, setTipo] = useState<TipoDeFalta | "">("");
  const [nota, setNota] = useState("");
  const [vendedor, setVendedor] = useState<string>(responsableDeLaOrden(pedido) ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opciones = useMemo(() => opcionesDeResponsable(users, vendedor), [users, vendedor]);
  const orden = pedido.order_code || (pedido.order_no != null ? String(pedido.order_no) : "—");
  const cliente = pedido.account || pedido.delivery_name || "—";

  const guardar = async () => {
    if (!tipo) { setError(t("Pick a fault type.", "Elige el tipo de falta.")); return; }
    if (!vendedor) { setError(t("Pick the salesperson.", "Elige al vendedor.")); return; }
    setOcupado(true); setError(null);
    const r = await reportSalesFault({ deliveryId: pedido.id, faultType: tipo, note: nota, salespersonId: vendedor });
    setOcupado(false);
    if (!r.ok) { setError(r.message); return; }
    onSaved?.(r.sinExpediente
      ? t("Fault saved. This person has no HR file yet: it counts in Sales KPIs only.", "Falta guardada. Esta persona no tiene expediente: solo cuenta en los KPIs de ventas.")
      : t("Fault saved to the HR file.", "Falta guardada en el expediente."));
    onClose();
  };

  return (
    <div className="overlay" style={{ zIndex: 70 }} data-reportar-falta onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="reportar-falta-titulo" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <h3 id="reportar-falta-titulo" style={{ margin: "0 0 4px" }}>⚠ {t("Report a sales fault", "Reportar una falta de ventas")}</h3>
        <p className="hint" style={{ marginTop: 0 }}>
          {t("Internal: goes to the salesperson's HR file. Only admins see it; the salesperson is not notified.",
            "Interno: va al expediente del vendedor. Solo lo ven los admin; al vendedor no se le avisa.")}
        </p>
        <div className="detail-row"><span className="dk">{t("Order", "Orden")}</span><span className="dv">#{orden} · {pedido.delivery_date ?? "—"} · {cliente}</span></div>
        <label style={{ display: "block", marginTop: 10 }}>{t("Fault type", "Tipo de falta")} <span className="req-star">*</span></label>
        <div role="radiogroup" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 6, marginTop: 4 }}>
          {FAULT_TYPES.map((f) => (
            <label key={f.id} data-tipo-falta={f.id} className={"btn btn-sm " + (tipo === f.id ? "btn-primary" : "btn-ghost")} style={{ position: "relative", justifyContent: "flex-start", textAlign: "left", whiteSpace: "normal" }}>
              <input type="radio" name="tipo-falta" value={f.id} checked={tipo === f.id} onChange={() => setTipo(f.id)} style={{ position: "absolute", opacity: 0, pointerEvents: "none" }} />
              {f[lang]}
            </label>
          ))}
        </div>
        <label style={{ display: "block", marginTop: 10 }} htmlFor="falta-vendedor">{t("Responsible salesperson", "Vendedor responsable")}</label>
        <select id="falta-vendedor" value={vendedor} onChange={(e) => setVendedor(e.target.value)} style={{ width: "100%" }}>
          <option value="">{t("— pick —", "— elegir —")}</option>
          {opciones.map((u) => <option key={u.id} value={u.id}>{u.full_name ?? u.id}</option>)}
        </select>
        <label style={{ display: "block", marginTop: 10 }} htmlFor="falta-nota">{t("Note (optional)", "Nota (opcional)")}</label>
        <textarea id="falta-nota" rows={3} maxLength={MAX_NOTA} value={nota} onChange={(e) => setNota(e.target.value)} style={{ width: "100%" }}
          placeholder={t("What happened?", "¿Qué pasó?")} />
        {error && <div className="hint" style={{ color: "var(--red)" }}>{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={ocupado}>{t("Cancel", "Cancelar")}</button>
          <button type="button" className="btn btn-danger" data-guardar-falta onClick={() => void guardar()} disabled={ocupado || !tipo || !vendedor}>
            {ocupado ? "…" : t("Save fault", "Guardar falta")}
          </button>
        </div>
      </div>
    </div>
  );
}
