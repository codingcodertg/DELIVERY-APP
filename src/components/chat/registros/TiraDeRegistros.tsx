"use client";

import "./elegir.css";
import { claveDeRegistro } from "@/lib/chat/registros";
import { usePrefs } from "@/lib/prefs";
import { Icono } from "../Comunes";
import type { RegistroElegido } from "./elegidos";

/** Las órdenes y rutas elegidas y sin enviar: una ficha pequeña por cada una, con su ✕. */
export function TiraDeRegistros({ elegidos, onQuita }: { elegidos: readonly RegistroElegido[]; onQuita: (clave: string) => void }) {
  const { t } = usePrefs();
  if (!elegidos.length) return null;
  return (
    <ul className="chat-tira-registros" aria-label={t("Orders and routes to send", "Órdenes y rutas por enviar")}>
      {elegidos.map(({ registro, etiqueta }) => {
        const clave = claveDeRegistro(registro);
        return (
          <li key={clave} data-registro={clave}>
            <span title={etiqueta}>{etiqueta}</span>
            <button type="button" className="chat-icono" aria-label={t(`Remove ${etiqueta}`, `Quitar ${etiqueta}`)} title={t("Remove", "Quitar")}
              onMouseDown={(e) => e.preventDefault() /* como en Enviar: el campo no pierde el foco */} onClick={() => onQuita(clave)}><Icono de="cerrar" tam={16} /></button>
          </li>
        );
      })}
    </ul>
  );
}
