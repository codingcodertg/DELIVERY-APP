"use client";

import { fmtMoney } from "@/lib/utils";

/**
 * La tarifa sugerida, como botón que la pone, y la casilla «Discounted delivery fee» (v4, dueño 2026-12-03).
 *
 * Vivía escrita dos veces en la ficha —el alta paso a paso y la tarjeta de zona— y el diálogo de «Comenzar
 * preparación» (D-450) la necesita otra vez. Un solo componente para los tres: el día que cambie cómo se
 * ofrece un precio, cambia en todos o en ninguno.
 *
 * Antes eran dos botones, Lista y Descuento (D-303, D-317). Desde la tabla v4 el descuento solo vale cuando el vendedor
 * lo ELIGE en la orden, y la elección se guarda (`deliveries.fee_discounted`, migración 374): la casilla. El botón pone
 * el precio de la fila elegida; pulsarlo cuando ya está puesto lo quita (vuelve a vacío). La casilla solo se pinta si
 * hay precio de descuento que ofrecer (`discount` null = escondida, D-546) y quien llama deja cambiarla (`alDescontar`).
 *
 * Al marcar o desmarcar, la tarifa se cambia a la de la otra fila solo si estaba vacía o era la sugerencia de la fila
 * anterior: un precio tecleado a mano no se pisa.
 */
export function BotonesDeTarifa({ tarifa, list, discount, descontada = false, alDescontar, elegir, t }: {
  tarifa: number | null | undefined;
  list: number | null | undefined;
  discount: number | null | undefined;
  /** La orden lleva la tarifa con descuento (`fee_discounted`). */
  descontada?: boolean;
  /** Sin esto la casilla no se pinta (el diálogo de comenzar solo lee la elección de ventas). */
  alDescontar?: (v: boolean) => void;
  elegir: (v: number | null) => void;
  t: (en: string, es: string) => string;
}) {
  if (list == null && discount == null) return null;
  const conDescuento = descontada && discount != null;
  const sugerida = conDescuento ? discount : list;
  const cambia = (v: boolean) => {
    alDescontar?.(v);
    const antes = v ? list : discount;
    const ahora = v ? discount : list;
    if (ahora != null && (tarifa == null || tarifa === antes)) elegir(ahora);
  };
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
      <span className="hint" style={{ margin: 0 }}>{t("Suggested fee:", "Tarifa sugerida:")}</span>
      {sugerida != null && (
        <button type="button" data-campo="tarifa-sugerida" className={"btn btn-sm " + (tarifa === sugerida ? "btn-primary" : "btn-ghost")} onClick={() => elegir(tarifa === sugerida ? null : sugerida)}>
          {tarifa === sugerida ? "✓ " : ""}{conDescuento ? t("Discounted", "Con descuento") : t("List", "Lista")} {fmtMoney(sugerida)}
        </button>
      )}
      {alDescontar && discount != null && (
        <label className="hint" style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", textTransform: "none", letterSpacing: "normal", fontSize: 13, whiteSpace: "nowrap" }}>
          <input type="checkbox" data-campo="tarifa-con-descuento" style={{ width: "auto", minWidth: 0, height: "auto", margin: 0, padding: 0, flex: "none" }} checked={descontada} onChange={(e) => cambia(e.target.checked)} />
          {t("Discounted delivery fee", "Tarifa con descuento")}
          {!descontada && <span style={{ opacity: 0.75 }}>({fmtMoney(discount)})</span>}
        </label>
      )}
    </div>
  );
}
