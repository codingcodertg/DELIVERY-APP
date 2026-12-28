"use client";

import "./elegir.css";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { claveDeRegistro } from "@/lib/chat/registros";
import { usePrefs } from "@/lib/prefs";
import { todayISO } from "@/lib/utils";
import { Icono } from "../Comunes";
import { etiquetaLeida, type RegistroElegido } from "./elegidos";
import { useRegistros } from "./useRegistros";

/** Las órdenes y rutas elegidas y sin enviar: una ficha pequeña por cada una, con su ✕. */
export function TiraDeRegistros({ elegidos, onQuita }: { elegidos: readonly RegistroElegido[]; onQuita: (clave: string) => void }) {
  const { t } = usePrefs();
  if (!elegidos.length) return null;
  return (
    <ul className="chat-tira-registros" aria-label={t("Orders and routes to send", "Órdenes y rutas por enviar")}>
      {elegidos.map((x) => <Elegido key={claveDeRegistro(x.registro)} x={x} onQuita={onQuita} />)}
    </ul>
  );
}

function Elegido({ x, onQuita }: { x: RegistroElegido; onQuita: (clave: string) => void }) {
  const { t } = usePrefs();
  const clave = claveDeRegistro(x.registro), etiqueta = useEtiqueta(x, clave);
  return (
    <li data-registro={clave}>
      <span title={etiqueta}>{etiqueta}</span>
      <button type="button" className="chat-icono" aria-label={t(`Remove ${etiqueta}`, `Quitar ${etiqueta}`)} title={t("Remove", "Quitar")}
        onMouseDown={(e) => e.preventDefault() /* como en Enviar: el campo no pierde el foco */} onClick={() => onQuita(clave)}><Icono de="cerrar" tam={16} /></button>
    </li>
  );
}

const NADIE = () => () => {};
/** Lo recién elegido ya trae su nombre. Lo que volvió de lo guardado se lee de la libreta del chat, como las fichas de los mensajes. */
function useEtiqueta({ registro, etiqueta, generica }: RegistroElegido, clave: string): string {
  const { t, lang } = usePrefs();
  const hay = useRegistros();
  const libreta = generica && hay ? hay.libreta : null;
  const mira = useCallback(() => libreta?.mira(clave) ?? null, [libreta, clave]);
  const leido = useSyncExternalStore(libreta?.oye ?? NADIE, mira, mira);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- «registro» lo dice la clave
  useEffect(() => { libreta?.apunta(registro); }, [libreta, clave]);
  return (leido && etiquetaLeida(leido, todayISO(), t, lang)) ?? etiqueta;
}
