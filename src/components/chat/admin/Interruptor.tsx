"use client";

import { usePrefs } from "@/lib/prefs";

/** El interruptor de los ajustes del chat. «etiqueta» es el id del texto que lo nombra. */
export function Interruptor({ puesto, etiqueta, disabled, onClick }: { puesto: boolean; etiqueta: string; disabled: boolean; onClick: () => void }) {
  const { t } = usePrefs();
  return (
    <button type="button" role="switch" aria-checked={puesto} aria-labelledby={etiqueta} className="chat-admin-switch" disabled={disabled} onClick={onClick}>
      <span aria-hidden className="chat-admin-switch-riel" />
      <span aria-hidden>{puesto ? t("On", "Encendido") : t("Off", "Apagado")}</span>
    </button>
  );
}
