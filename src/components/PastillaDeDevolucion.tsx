import { esDevolucion, PASTILLA_DE_DEVOLUCION } from "@/lib/devolucion-etiqueta";
import { textoDelMotivo } from "@/lib/devolucion";
import type { Delivery } from "@/lib/types";

/** «↩ Devolución» junto al número DE-…, donde un relevo lleva su «⇄ Transferencia» (440). `null` si no es una devolución. */
export function PastillaDeDevolucion({ d, lang, compacta = false, style }: { d: Pick<Delivery, "devolucion_num" | "devolucion_motivo" | "pickup_name" | "delivery_name">; lang: "en" | "es"; /** Solo «↩», para las celdas estrechas del Gestor. */ compacta?: boolean; style?: React.CSSProperties }) {
  if (!esDevolucion(d)) return null;
  const motivo = d.devolucion_motivo ? `: ${textoDelMotivo(d.devolucion_motivo, lang)}` : "";
  return (
    <span className="sema pastilla-devolucion" data-devolucion={d.devolucion_num ?? 1} style={compacta ? { padding: "1px 5px", ...style } : style}
      {...(compacta ? { role: "img", "aria-label": PASTILLA_DE_DEVOLUCION[lang] } : {})}
      title={`${PASTILLA_DE_DEVOLUCION[lang]}${motivo} · ${d.pickup_name ?? "?"} → ${d.delivery_name ?? "?"}`}>
      {compacta ? "↩" : `↩ ${PASTILLA_DE_DEVOLUCION[lang]}`}
    </span>
  );
}
