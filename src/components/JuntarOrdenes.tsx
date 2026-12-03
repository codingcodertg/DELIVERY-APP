"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { porQueNoSeJuntan, principalPropuesta, puedeJuntarOrdenes, resultadoDeJuntar } from "@/lib/juntar-ordenes";
import { stageLabel } from "@/lib/constants";
import { fmtMoney, orderLabel } from "@/lib/utils";
import type { Delivery } from "@/lib/types";

/**
 * «🔗 Juntar órdenes» en la barra de seleccionadas de Órdenes (373). Se elige cuál se queda (la principal), se ve lo que
 * quedará (facturas, pallets, cargo) y se confirma. Lo hace `juntar_ordenes` en la base, en una transacción; la regla
 * vive en `lib/juntar-ordenes` y la repite la base. Se abre en su sitio, como tarjeta.
 */
export function JuntarOrdenes({ marcadas, onListo }: { marcadas: readonly Delivery[]; onListo: () => void }) {
  const { me, settings, juntarOrdenes, notify } = useData();
  const { lang, t } = usePrefs();
  const [abierto, setAbierto] = useState(false);
  const [idPrincipal, setIdPrincipal] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  if (!puedeJuntarOrdenes(me?.role) || marcadas.length < 2) return null;

  const principal = marcadas.find((d) => d.id === idPrincipal) ?? principalPropuesta(marcadas)!;
  const otras = marcadas.filter((d) => d.id !== principal.id);
  const no = porQueNoSeJuntan(principal, otras, settings.order_type_rules);
  const r = resultadoDeJuntar(principal, otras);
  const anuladas = otras.map((d) => "#" + orderLabel(d)).join(", ");

  const confirmar = async () => {
    if (no || guardando) return;
    setGuardando(true);
    const ok = await juntarOrdenes(principal.id, otras.map((d) => d.id));
    setGuardando(false);
    if (!ok) return;
    notify(t(`Merged ${otras.length} order(s) into #${orderLabel(principal)}.`, `Se juntaron ${otras.length} orden(es) en #${orderLabel(principal)}.`));
    setAbierto(false);
    onListo();
  };

  const dialogo = (
    <div className="overlay" data-juntar-ordenes onClick={(e) => { if (e.target === e.currentTarget && !guardando) setAbierto(false); }}>
      <div className="modal" style={{ maxWidth: 560, width: "calc(100vw - 24px)" }} role="dialog" aria-modal="true" aria-labelledby="juntar-ordenes-titulo">
        <h3 id="juntar-ordenes-titulo" style={{ marginTop: 0 }}>🔗 {t(`Merge ${marcadas.length} orders`, `Juntar ${marcadas.length} órdenes`)}</h3>
        <p className="hint" style={{ marginTop: 0 }}>{t("Pick the main order. It keeps the other orders' invoices (as extra invoices), pallets and delivery fees; the others are canceled with the note «Merged into #…».",
          "Elija la orden principal. Se queda con las facturas (como facturas agregadas), pallets y cargos de envío de las otras; las otras se anulan con la nota «Merged into #…».")}</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflowY: "auto", marginBottom: 10 }}>
          {marcadas.map((d) => (
            <label key={d.id} data-elige-principal={d.id} style={{ display: "flex", gap: 8, alignItems: "center", margin: 0, textTransform: "none", letterSpacing: "normal", fontSize: 14, color: "var(--text)", cursor: "pointer", minWidth: 0 }}>
              <input type="radio" name="juntar-principal" checked={d.id === principal.id} disabled={guardando} onChange={() => setIdPrincipal(d.id)} style={{ width: 15, height: 15, flex: "0 0 auto" }} />
              <b style={{ flex: "0 0 auto" }}>#{orderLabel(d)}</b>
              <span className="hint" style={{ margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
                {t("Inv", "Fact")} {d.invoice_num || "—"} · {Number(d.actual_pallets ?? d.est_pallets ?? 0) || 0} pallets · {stageLabel(d.stage, lang)}
              </span>
              {d.id === principal.id && <span className="sema" style={{ fontSize: 10, marginLeft: "auto", flex: "0 0 auto" }}>{t("main", "principal")}</span>}
            </label>
          ))}
        </div>
        {no ? (
          <p data-juntar-bloqueo style={{ color: "var(--red-chip-text)", background: "var(--red-chip-bg)", padding: "8px 10px", borderRadius: 8, margin: "0 0 10px" }}>⛔ {t(no.en, no.es)}</p>
        ) : (
          <div data-juntar-resultado className="card" style={{ padding: "8px 10px", margin: "0 0 10px", fontSize: 14 }}>
            <div><b>{t("Result", "Resultado")}: #{orderLabel(principal)}</b></div>
            <div>{t("Invoice", "Factura")}: {principal.invoice_num || "—"}{r.facturasExtra.length ? ` + ${r.facturasExtra.join(", ")}` : ""}</div>
            <div>{t("Total pallets", "Pallets en total")}: <b>{r.pallets}</b></div>
            {r.cargo != null && <div>{t("Delivery fee (summed)", "Cargo de envío (sumado)")}: {fmtMoney(r.cargo)}</div>}
            {r.po && <div>PO: {r.po}</div>}
            <div className="hint" style={{ margin: "4px 0 0" }}>{t(`Canceled: ${anuladas}`, `Se anulan: ${anuladas}`)}</div>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button className="btn btn-ghost btn-sm" disabled={guardando} onClick={() => setAbierto(false)}>{t("Back", "Atrás")}</button>
          <button className="btn btn-primary btn-sm" data-confirma-juntar disabled={!!no || guardando} onClick={() => void confirmar()}>
            {guardando ? t("Merging…", "Juntando…") : t(`Merge into #${orderLabel(principal)}`, `Juntar en #${orderLabel(principal)}`)}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <button className="btn btn-ghost btn-sm" data-abre-juntar-ordenes onClick={() => { setIdPrincipal(null); setAbierto(true); }}
        title={t("Merge orders of the same customer, address and date into one", "Juntar en una las órdenes del mismo cliente, dirección y fecha")}>
        🔗 {t("Merge orders", "Juntar órdenes")}
      </button>
      {abierto && typeof document !== "undefined" && createPortal(dialogo, document.body)}
    </>
  );
}
