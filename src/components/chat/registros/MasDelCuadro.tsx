"use client";

import "./elegir.css";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { TOPE_DE_REGISTROS } from "@/lib/chat/registros";
import { usePrefs } from "@/lib/prefs";
import { useCapacidades, useEntorno } from "../Comunes";
import { HUECOS, type ArchivoPorEnviar, type CambiaArchivos } from "../HuecosDeLaParte2";
import { entradasDelMas, type ClaveDeEntrada, type RegistroElegido } from "./elegidos";

/** El «+» del cuadro: un solo menú con los archivos (si los hay), la orden y la ruta. */
export function MasDelCuadro({ c, archivos, onArchivos, elegidos, onElegir }: {
  c: string; archivos: readonly ArchivoPorEnviar[]; onArchivos: CambiaArchivos; elegidos: readonly RegistroElegido[];
  /** Abrir el selector de órdenes o el de rutas. */
  onElegir: (que: "orden" | "ruta") => void;
}) {
  const { t } = usePrefs();
  const { telefono } = useEntorno();
  const hay = useCapacidades();
  const nombres: Record<ClaveDeEntrada, string> = {
    archivo: t("Photo or file", "Foto o archivo"), camara: t("Take a photo", "Tomar una foto"), fotos: t("Photos and videos", "Fotos y videos"), archivos: t("Files", "Archivos"),
    orden: t("Order", "Orden"), ruta: t("Route", "Ruta"),
  };
  const { BotonDeAdjuntar } = HUECOS;
  return (
    <BotonDeAdjuntar hay={hay.archivos} conversacionId={c} archivos={archivos} onCambia={onArchivos} fuente={fuenteDelChat()}
      entradas={(cierra, abre) => entradasDelMas({ archivos: hay.archivos, telefono, elegidos }).map(({ clave, activa }) => (
        // aria-disabled y no disabled: así recibe el foco y se oye el porqué.
        <button key={clave} type="button" role="menuitem" data-mas={clave} className="chat-mas-entrada" aria-disabled={!activa || undefined}
          onClick={() => { if (!activa) return; cierra(); if (clave === "orden" || clave === "ruta") onElegir(clave); else abre(clave); }}>
          <span>{nombres[clave]}</span>{!activa && <small>{t(`${TOPE_DE_REGISTROS} per message at most`, `${TOPE_DE_REGISTROS} por mensaje como máximo`)}</small>}
        </button>
      ))} />
  );
}
