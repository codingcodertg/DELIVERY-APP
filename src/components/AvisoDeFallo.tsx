"use client";

import { usePrefs } from "@/lib/prefs";

/** Una lectura que falló: el motivo y «Reintentar». `className` es la caja de aviso de cada app. */
export function AvisoDeFallo({ texto, onReintentar, className = "", ...resto }: {
  texto: string; onReintentar?: () => void; className?: string;
} & Record<`data-${string}`, string | boolean>) {
  const { t } = usePrefs();
  return (
    <div className={className} role="alert" {...resto}>
      {texto}{" "}
      {onReintentar && (
        <button type="button" className="btn btn-ghost btn-sm" data-reintentar onClick={onReintentar}>↻ {t("Retry", "Reintentar")}</button>
      )}
    </div>
  );
}
