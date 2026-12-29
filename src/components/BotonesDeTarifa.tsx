"use client";

import { fmtMoney } from "@/lib/utils";

/**
 * La tarifa sugerida, como botones que la ponen: «Lista» y «Descuento». Un solo componente para el alta, la tarjeta de zona y
 * el diálogo de «Comenzar preparación» (D-450): el día que cambie cómo se ofrece un precio, cambia en todos o en ninguno.
 *
 * Los dos botones vuelven (Roberto, 2026-12-28, «wasn't this a bubble before?»); desde la tabla v4 el segundo era una casilla.
 * Lo guardado no cambia: `deliveries.fee_discounted` (migración 374) dice si se eligió el descuento. Pulsar el que ya está puesto
 * lo quita (vuelve a vacío). «Descuento» solo se pinta si hay precio que ofrecer (`discount` null = escondido, D-546) y quien
 * llama deja cambiarlo (`alDescontar`); sin eso se ofrece solo el precio de la fila ya elegida.
 */
export function BotonesDeTarifa({ tarifa, list, discount, descontada = false, alDescontar, elegir, t }: {
  tarifa: number | null | undefined;
  list: number | null | undefined;
  discount: number | null | undefined;
  /** La orden lleva la tarifa con descuento (`fee_discounted`). */
  descontada?: boolean;
  /** Sin esto no se elige entre los dos (el diálogo de comenzar solo lee la elección de ventas). */
  alDescontar?: (v: boolean) => void;
  elegir: (v: number | null) => void;
  t: (en: string, es: string) => string;
}) {
  if (list == null && discount == null) return null;
  const conDescuento = descontada && discount != null;
  const eligeEntreDos = !!alDescontar && discount != null;
  const boton = (precio: number, esDescuento: boolean, campo: string) => {
    const puesto = tarifa === precio && (!eligeEntreDos || descontada === esDescuento);
    return (
      <button type="button" data-campo={campo} aria-pressed={puesto} className={"btn btn-sm " + (puesto ? "btn-primary" : "btn-ghost")}
        onClick={() => { if (eligeEntreDos) alDescontar?.(puesto ? false : esDescuento); elegir(puesto ? null : precio); }}>
        {puesto ? "✓ " : ""}{esDescuento ? t("Discounted", "Con descuento") : t("List", "Lista")} {fmtMoney(precio)}
      </button>
    );
  };
  const sola = conDescuento ? discount : list;
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
      <span className="hint" style={{ margin: 0 }}>{t("Suggested fee:", "Tarifa sugerida:")}</span>
      {eligeEntreDos ? (
        <>
          {list != null && boton(list, false, "tarifa-sugerida")}
          {boton(discount, true, "tarifa-con-descuento")}
        </>
      ) : sola != null && boton(sola, conDescuento, "tarifa-sugerida")}
    </div>
  );
}
