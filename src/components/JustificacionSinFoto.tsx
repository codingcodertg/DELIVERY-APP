"use client";

import { MAXIMO_DE_LA_JUSTIFICACION, type Justificacion } from "@/lib/foto-o-justificacion";

/**
 * «No puedo tomar la foto», debajo de los botones de foto de la prueba de entrega. Cerrada es un botón; abierta, un texto que
 * hay que escribir (sin razones rápidas, pedido del dueño). Lo que vale lo decide `textoDeLaJustificacion`.
 */
export function JustificacionSinFoto({ valor, onChange, hayFotoSinSubir, disabled, t }: {
  valor: Justificacion | null;
  onChange: (j: Justificacion | null) => void;
  /** Hay una foto tomada que no se pudo subir: se dice que con la justificación no se guarda. */
  hayFotoSinSubir: boolean;
  disabled?: boolean;
  t: (en: string, es: string) => string;
}) {
  if (valor === null) {
    return (
      <button type="button" className="btn btn-ghost" data-sin-foto disabled={disabled}
        style={{ width: "100%", minHeight: 44, marginTop: 8, justifyContent: "center" }}
        onClick={() => onChange("")}>
        {hayFotoSinSubir ? t("Deliver without the photo", "Entregar sin la foto") : t("I can't take a photo", "No puedo tomar la foto")}
      </button>
    );
  }
  return (
    <div data-justificacion style={{ marginTop: 10, padding: 12, borderRadius: 10, border: "1px solid var(--line)" }}>
      <label htmlFor="texto-sin-foto" style={{ marginTop: 0 }}>{t("Why is there no photo?", "¿Por qué no hay foto?")}</label>
      <textarea id="texto-sin-foto" rows={3} autoFocus maxLength={MAXIMO_DE_LA_JUSTIFICACION} value={valor} disabled={disabled} data-texto-sin-foto
        placeholder={t("Write the reason", "Escriba el motivo")}
        onChange={(e) => onChange(e.target.value)} />
      {hayFotoSinSubir && (
        <div className="hint" style={{ marginTop: 6 }}>{t("With a reason, the photo above is not saved.", "Con una justificación, la foto de arriba no se guarda.")}</div>
      )}
      <button type="button" className="btn btn-ghost btn-sm" data-volver-a-la-foto disabled={disabled} style={{ marginTop: 8 }} onClick={() => onChange(null)}>
        {hayFotoSinSubir ? t("Try the photo again", "Intentar otra vez con la foto") : t("Add a photo instead", "Mejor poner la foto")}
      </button>
    </div>
  );
}
