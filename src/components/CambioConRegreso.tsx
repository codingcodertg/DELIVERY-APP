"use client";

import { useState } from "react";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { numeroDePallets } from "@/lib/lista-unica";
import { palletsDelRegreso, patchDelRegreso, tiendaDelRegreso, tieneRegreso } from "@/lib/cambio-con-regreso";
import type { Delivery } from "@/lib/types";

/**
 * CAMBIO CON REGRESO (367; la regla en `lib/cambio-con-regreso`). Dos piezas:
 *   · `PastillaDeRegreso`: «🔁 Return» donde sale la orden (tabla, tarjeta, ficha).
 *   · `CambioConRegreso`: en la ficha, el interruptor + pallets que vuelven + tienda + nota. Lo ponen ventas, logística,
 *     gerente/office y admin (la base, 367, deja a ventas solo en SU orden).
 */

export const ROLES_QUE_PONEN_REGRESO: readonly string[] = ["admin", "sales", "logistics", "manager", "accounting"];

export function PastillaDeRegreso({ d, lang }: { d: Pick<Delivery, "has_return" | "return_pallets" | "return_store" | "return_dropped_at" | "store"> & { pickup_name?: string | null }; lang: "en" | "es" }) {
  if (!tieneRegreso(d)) return null;
  const n = palletsDelRegreso(d);
  const tienda = tiendaDelRegreso(d) ?? "";
  const hecho = !!d.return_dropped_at;
  return (
    <span className="sema" data-pastilla-regreso={hecho ? "hecho" : "pendiente"} style={{ background: hecho ? "var(--green-soft, #dcfce7)" : "var(--amber-soft)", color: hecho ? "var(--green, #15803d)" : "var(--amber)", whiteSpace: "nowrap", marginLeft: 4 }}
      title={lang === "es" ? `Cambio: recoger lo del cliente${n ? ` (${numeroDePallets(n)} pallets)` : ""} y dejarlo en ${tienda}${hecho ? " — ya dejado" : ""}` : `Exchange: pick up the customer's material${n ? ` (${numeroDePallets(n)} pallets)` : ""} and drop it at ${tienda}${hecho ? " — dropped" : ""}`}>
      🔁 {lang === "es" ? "Regreso" : "Return"}{hecho ? " ✓" : ""}
    </span>
  );
}

export function CambioConRegreso({ pedido }: { pedido: Delivery }) {
  const { me, updateDelivery, settings } = useData();
  const { lang } = usePrefs();
  const t = (en: string, es: string) => (lang === "es" ? es : en);
  const puede = !!me && ROLES_QUE_PONEN_REGRESO.includes(me.role) && pedido.stage !== "delivered" && pedido.stage !== "canceled";
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(tieneRegreso(pedido));
  const [pallets, setPallets] = useState(pedido.return_pallets != null ? String(pedido.return_pallets) : "");
  const [tienda, setTienda] = useState(pedido.return_store ?? "");
  const [nota, setNota] = useState(pedido.return_note ?? "");
  const [guardando, setGuardando] = useState(false);
  const porDefecto = tiendaDelRegreso({ ...pedido, return_store: null }) ?? "";
  const tiendas = (settings.stores ?? []).map((s) => s.name).filter(Boolean);

  if (!tieneRegreso(pedido) && !puede) return null;
  const guarda = async () => {
    setGuardando(true);
    try {
      await updateDelivery(pedido.id, patchDelRegreso({ activo, pallets: pallets.trim() ? Number(pallets) : null, tienda: tienda && tienda !== porDefecto ? tienda : null, nota }));
      setAbierto(false);
    } finally { setGuardando(false); }
  };
  return (
    <div data-cambio-con-regreso style={{ margin: "8px 0", padding: 8, border: "1px solid var(--line)", borderRadius: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <b>🔁 {t("Exchange / return to store", "Cambio / regreso a tienda")}</b>
        {tieneRegreso(pedido)
          ? <span className="hint" style={{ margin: 0 }}>{t("On", "Activo")} · {numeroDePallets(palletsDelRegreso(pedido))} {t("pallets back to", "pallets de regreso a")} {tiendaDelRegreso(pedido) ?? "?"}{pedido.return_dropped_at ? ` · ✓ ${t("dropped", "dejado")}` : ""}</span>
          : <span className="hint" style={{ margin: 0 }}>{t("Off", "Apagado")}</span>}
        {puede && !abierto && <button type="button" className="btn btn-sm" data-editar-regreso onClick={() => setAbierto(true)}>{t("Edit", "Editar")}</button>}
      </div>
      {pedido.return_note && !abierto && <div className="hint" style={{ margin: "4px 0 0" }}>{pedido.return_note}</div>}
      {abierto && (
        <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" data-activa-regreso checked={activo} onChange={(e) => setActivo(e.target.checked)} />
            {t("The driver brings material back and stops at the store again after delivering", "El chofer trae material de regreso y para otra vez en la tienda después de entregar")}
          </label>
          {activo && (
            <>
              <label>{t("Returned pallets (estimate)", "Pallets que regresan (estimado)")}
                <input type="number" min={0} step={0.5} data-pallets-regreso value={pallets} onChange={(e) => setPallets(e.target.value)} style={{ width: 100, marginLeft: 6 }} />
              </label>
              <label>{t("Drop at", "Dejar en")}
                <select data-tienda-regreso value={tienda || porDefecto} onChange={(e) => setTienda(e.target.value)} style={{ marginLeft: 6, width: "auto" }}>
                  {[porDefecto, ...tiendas.filter((x) => x !== porDefecto)].filter(Boolean).map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </label>
              <input type="text" data-nota-regreso placeholder={t("Note (optional)", "Nota (opcional)")} value={nota} onChange={(e) => setNota(e.target.value)} />
            </>
          )}
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn btn-primary btn-sm" data-guarda-regreso disabled={guardando} onClick={() => void guarda()}>{t("Save", "Guardar")}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(false)}>{t("Cancel", "Cancelar")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
