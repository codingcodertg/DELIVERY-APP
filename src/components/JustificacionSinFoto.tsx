"use client";

import { MAXIMO_DE_LA_JUSTIFICACION, RAZONES_SIN_FOTO, type Justificacion } from "@/lib/foto-o-justificacion";

/**
 * «No puedo tomar la foto», debajo de los botones de foto de la prueba de entrega. Cerrada es un botón; abierta, las razones
 * rápidas y un texto. Lo que vale lo decide `textoDeLaJustificacion`; aquí solo se elige y se escribe.
 */
export function JustificacionSinFoto({ valor, onChange, hayFotoSinSubir, disabled, t }: {
  valor: Justificacion | null;
  onChange: (j: Justificacion | null) => void;
  /** Hay una foto tomada que no se pudo subir: se dice que con la justificación no se guarda. */
  hayFotoSinSubir: boolean;
  disabled?: boolean;
  t: (en: string, es: string) => string;
}) {
  if (!valor) {
    return (
      <button type="button" className="btn btn-ghost" data-sin-foto disabled={disabled}
        style={{ width: "100%", minHeight: 44, marginTop: 8, justifyContent: "center" }}
        onClick={() => onChange({ razon: null, texto: "" })}>
        {hayFotoSinSubir ? t("Deliver without the photo", "Entregar sin la foto") : t("I can't take a photo", "No puedo tomar la foto")}
      </button>
    );
  }
  return (
    <div data-justificacion style={{ marginTop: 10, padding: 12, borderRadius: 10, border: "1px solid var(--line)" }}>
      <div id="titulo-sin-foto" style={{ fontWeight: 700, marginBottom: 8 }}>{t("Why is there no photo?", "¿Por qué no hay foto?")}</div>
      <div role="group" aria-labelledby="titulo-sin-foto" style={{ display: "grid", gap: 6 }}>
        {RAZONES_SIN_FOTO.map((r) => {
          const elegida = valor.razon === r.id;
          return (
            <button key={r.id} type="button" className={`btn ${elegida ? "btn-primary" : "btn-ghost"}`} aria-pressed={elegida} data-razon-sin-foto={r.id}
              disabled={disabled} style={{ minHeight: 44, justifyContent: "flex-start", textAlign: "left", whiteSpace: "normal" }}
              onClick={() => onChange({ ...valor, razon: elegida ? null : r.id })}>
              {elegida ? "✓ " : ""}{t(r.en, r.es)}
            </button>
          );
        })}
      </div>
      <textarea rows={2} maxLength={MAXIMO_DE_LA_JUSTIFICACION} value={valor.texto} disabled={disabled} data-texto-sin-foto
        style={{ marginTop: 8 }}
        aria-label={t("Explain why there is no photo", "Explique por qué no hay foto")}
        placeholder={valor.razon && valor.razon !== "otro" ? t("Add details (optional)", "Agregue detalles (opcional)") : t("Write the reason", "Escriba el motivo")}
        onChange={(e) => onChange({ ...valor, texto: e.target.value })} />
      {hayFotoSinSubir && (
        <div className="hint" style={{ marginTop: 6 }}>{t("With a reason, the photo above is not saved.", "Con una justificación, la foto de arriba no se guarda.")}</div>
      )}
      <button type="button" className="btn btn-ghost btn-sm" data-volver-a-la-foto disabled={disabled} style={{ marginTop: 8 }} onClick={() => onChange(null)}>
        {hayFotoSinSubir ? t("Try the photo again", "Intentar otra vez con la foto") : t("Add a photo instead", "Mejor poner la foto")}
      </button>
    </div>
  );
}
