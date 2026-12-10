"use client";
/**
 * «Vendedores» del Panel (junta con Roberto, 2026-12-08): por vendedor, cuánto cobró de tarifa de entrega, cuánto debió
 * cobrar según la tabla vigente y cuánto se perdió. Mismo rango y tiendas que el resto del Panel. Las reglas, en
 * `lib/tarifa-por-vendedor.ts`.
 */
import { useMemo } from "react";
import { usePrefs } from "@/lib/prefs";
import { TablaEstandar } from "@/components/TablaEstandar";
import { TituloPlegable } from "@/components/TituloPlegable";
import { fmtMoney, downloadCSV, toCSV, nombresPorId } from "@/lib/utils";
import { tarifaPorVendedor, totalDeVendedores, TARIFA_VIGENTE_DESDE, type FilaVendedor } from "@/lib/tarifa-por-vendedor";
import type { Delivery, Profile, Settings } from "@/lib/types";

export function VendedoresDelPanel({ ordenes, usuarios, settings, desde, hasta, tienda }: {
  ordenes: readonly Delivery[];
  usuarios: readonly Pick<Profile, "id" | "full_name">[];
  settings: Settings;
  desde: string;
  hasta: string;
  tienda: string;
}) {
  const { t, lang } = usePrefs();
  const filas = useMemo(
    () => tarifaPorVendedor(ordenes, nombresPorId(usuarios), { reglas: settings.order_type_rules, settings }),
    [ordenes, usuarios, settings],
  );
  const total = useMemo(() => totalDeVendedores(filas), [filas]);
  const num1 = (n: number) => n.toLocaleString(lang === "es" ? "es-MX" : "en-US", { maximumFractionDigits: 1 });

  const exportar = () => {
    const headers = ["Sales rep", "Stores", "Orders", "Charged", "Checked orders", "Charged (checked)", "Should have charged", "Lost", "Extra charged",
      "Orders under the table", "Discounted orders", "No price (no miles/address)", "Before current rate", "Miles"];
    const fila = (f: FilaVendedor) => [f.vendedor, f.tiendas.join(" / "), f.ordenes, f.cobrado, f.evaluadas, f.cobradoEvaluado, f.debio, f.perdido, f.deMas,
      f.bajoTabla, f.conDescuento, f.sinCalculo, f.antes, f.millas];
    downloadCSV(`sales_rep_fees_${tienda || "all-stores"}_${desde}_to_${hasta}.csv`, toCSV(headers, [...filas.map(fila), fila(total)]));
  };

  return (
    <div className="card" data-panel-vendedores>
      <TituloPlegable>💲 {t("Delivery fees by sales rep", "Tarifas de entrega por vendedor")}</TituloPlegable>
      <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>
        {t(
          `Orders that charge a delivery fee, not canceled or rejected. "Should have" = the current fee table (zone × miles; discounted price only when the order is marked discounted; no same-day surcharge). It started ${TARIFA_VIGENTE_DESDE}: older orders are only counted. "Lost" adds up only the orders charged below the table; "Extra charged" (over the table) is shown apart and never offsets it.`,
          `Órdenes que cobran tarifa, sin canceladas ni rechazadas. «Debió» = la tabla vigente (zona × millas; precio con descuento solo si la orden lo tiene marcado; sin recargo de mismo día). Entró el ${TARIFA_VIGENTE_DESDE}: las órdenes anteriores solo se cuentan. «Perdido» suma solo las órdenes cobradas por debajo de la tabla; lo «cobrado de más» va aparte y nunca lo compensa.`,
        )}
      </p>
      {filas.length > 0 && (
        <>
          <div className="kpi-grid" style={{ marginBottom: 6 }} data-vendedores-resumen>
            {/* Ayuda 92ef5e9d (Roberto): «they charge more than what's suggested and Lost isn't an accurate difference». Se
                comparaba lo cobrado en TODAS las órdenes con lo que debió cobrarse solo en las evaluadas. Ahora las cuatro
                cifras son de las mismas órdenes: cobrado − debió = extra − perdido. */}
            <div className="kpi"><b>{fmtMoney(total.cobradoEvaluado)}</b><span>{t("Charged (checked orders)", "Cobrado (órdenes evaluadas)")}</span></div>
            <div className="kpi"><b>{fmtMoney(total.debio)}</b><span>{t("Should have charged", "Debió cobrar")}</span></div>
            <div className="kpi"><b style={{ color: total.perdido > 0 ? "var(--red)" : "var(--green)" }}>{fmtMoney(total.perdido)}</b><span>{t("Lost (charged under the table)", "Perdido (cobrado bajo la tabla)")}</span></div>
            <div className="kpi"><b style={total.deMas > 0 ? { color: "var(--amber, #b45309)" } : undefined}>{fmtMoney(total.deMas)}</b><span>{t("Extra charged (over the table)", "Cobrado de más (sobre la tabla)")}</span></div>
            <div className="kpi"><b>{total.bajoTabla}/{total.evaluadas}</b><span>{t("Orders under the table", "Órdenes bajo la tabla")}</span></div>
          </div>
          <p className="hint" style={{ marginBottom: 12 }} data-vendedores-todas>
            {t(
              `All ${total.ordenes} fee orders charged ${fmtMoney(total.cobrado)}. Only ${total.evaluadas} can be checked against the table (${total.antes} are before ${TARIFA_VIGENTE_DESDE}, ${total.sinCalculo} have no miles or address).`,
              `Las ${total.ordenes} órdenes con tarifa cobraron ${fmtMoney(total.cobrado)}. Solo ${total.evaluadas} se pueden comparar con la tabla (${total.antes} son de antes del ${TARIFA_VIGENTE_DESDE}, ${total.sinCalculo} sin millas o dirección).`,
            )}
          </p>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 6 }}>
            <button className="btn btn-ghost btn-sm" onClick={exportar} data-exportar-vendedores>⬇ {t("Export CSV", "Exportar CSV")}</button>
          </div>
        </>
      )}
      {filas.length === 0 ? (
        <div className="empty">{t("No fee-charging orders in this range.", "Sin órdenes con tarifa en este rango.")}</div>
      ) : (
        <TablaEstandar id="dash-vendedores-tarifa" sinCaja data-tabla="dash-vendedores-tarifa" filas={filas} claveDe={(f) => f.id ?? "—"}
          columnas={[
            { key: "vendedor", en: "Sales rep", es: "Vendedor", ancho: 180, fija: true, valor: (f) => f.vendedor, celda: (f) => <strong>{f.vendedor}</strong> },
            { key: "tiendas", en: "Stores", es: "Tiendas", ancho: 140, valor: (f) => f.tiendas.join(" / ") },
            { key: "ordenes", en: "Orders", es: "Órdenes", ancho: 90, numerico: true, valor: (f) => f.ordenes },
            { key: "cobrado", en: "Charged (all)", es: "Cobrado (todas)", ancho: 150, numerico: true, valor: (f) => f.cobrado, celda: (f) => fmtMoney(f.cobrado) },
            { key: "evaluadas", en: "Checked", es: "Evaluadas", ancho: 90, numerico: true, valor: (f) => f.evaluadas, celda: (f) => f.evaluadas || "—" },
            { key: "cobradoEval", en: "Charged (checked)", es: "Cobrado (evaluadas)", ancho: 190, numerico: true, valor: (f) => f.cobradoEvaluado, celda: (f) => (f.evaluadas ? fmtMoney(f.cobradoEvaluado) : "—") },
            { key: "debio", en: "Should have", es: "Debió", ancho: 110, numerico: true, valor: (f) => f.debio, celda: (f) => (f.evaluadas ? fmtMoney(f.debio) : "—") },
            { key: "perdido", en: "Lost", es: "Perdido", ancho: 110, numerico: true, valor: (f) => f.perdido, celda: (f) => (
              <strong style={f.perdido > 0 ? { color: "var(--red)" } : undefined}>{f.evaluadas ? fmtMoney(f.perdido) : "—"}</strong>
            ) },
            { key: "demas", en: "Extra charged", es: "Cobrado de más", ancho: 165, numerico: true, valor: (f) => f.deMas, celda: (f) => (f.deMas ? fmtMoney(f.deMas) : "—") },
            { key: "bajo", en: "Under table", es: "Bajo tabla", ancho: 110, numerico: true, valor: (f) => f.bajoTabla, celda: (f) => (f.evaluadas ? `${f.bajoTabla}/${f.evaluadas}` : "—") },
            { key: "desc", en: "Discounted", es: "Con desc.", ancho: 100, numerico: true, valor: (f) => f.conDescuento },
            { key: "sincalc", en: "No price", es: "Sin cálculo", ancho: 100, numerico: true, valor: (f) => f.sinCalculo, celda: (f) => f.sinCalculo || "—" },
            { key: "antes", en: "Before rate", es: "Antes de tabla", ancho: 120, numerico: true, valor: (f) => f.antes, celda: (f) => f.antes || "—" },
            { key: "millas", en: "Miles", es: "Millas", ancho: 90, numerico: true, valor: (f) => f.millas, celda: (f) => num1(f.millas) },
          ]}
          totales={{
            vendedor: t("Total", "Total"), ordenes: total.ordenes, cobrado: fmtMoney(total.cobrado), evaluadas: total.evaluadas, cobradoEval: fmtMoney(total.cobradoEvaluado), debio: fmtMoney(total.debio),
            perdido: <strong>{fmtMoney(total.perdido)}</strong>, bajo: `${total.bajoTabla}/${total.evaluadas}`, demas: fmtMoney(total.deMas),
            desc: total.conDescuento, sincalc: total.sinCalculo, antes: total.antes, millas: num1(total.millas),
          }} />
      )}
    </div>
  );
}
