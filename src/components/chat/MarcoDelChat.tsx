"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { BarraDeApp, HUECO_DE_LA_BARRA } from "@/components/BarraDeApp";
import { MenuDeCuenta, OpcionPersonalizar, OpcionSalir } from "@/components/MenuDeCuenta";
import { EVENTO_ABRIR_MENU } from "@/lib/boton-general";
import { NOMBRE_DEL_CHAT } from "@/lib/chat/contrato";
import { usePrefs } from "@/lib/prefs";
import type { UserRole } from "@/lib/types";
import { Icono } from "./Comunes";

/**
 * El marco de todo /home/chat: la barra de arriba de siempre (`BarraDeApp`) y debajo la pantalla, a alto completo. Lo
 * comparten el chat, sus ajustes y la vista de administrador; por eso aquí NO se decide quién puede usarlo. El chat le
 * presta a la barra su «saltar a» y, en el teléfono, el nombre de la conversación abierta.
 */
interface Marco { ponSaltar: (f: (() => void) | null) => void; ponEnConversacion: (si: boolean) => void }
const Contexto = createContext<Marco | null>(null);
const NADA: Marco = { ponSaltar: () => {}, ponEnConversacion: () => {} };
export const useMarco = (): Marco => useContext(Contexto) ?? NADA;

export function MarcoDelChat({ deliveriesRole, moduleAccess, persona, children }: {
  deliveriesRole: UserRole; moduleAccess: string[] | null | undefined; persona: string; children: React.ReactNode;
}) {
  const { t } = usePrefs();
  const [saltar, setSaltar] = useState<{ f: () => void } | null>(null);
  const [enConversacion, ponEnConversacion] = useState(false);
  const ponSaltar = useCallback((f: (() => void) | null) => setSaltar(f && { f }), []);
  const marco = useMemo(() => ({ ponSaltar, ponEnConversacion }), [ponSaltar]);

  // Con el teclado del teléfono abierto, la pantalla mide lo que queda a la vista: el cuadro de escribir no se tapa.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const raiz = document.documentElement;
    const mide = () => {
      if (vv.scale === 1 && window.innerHeight - vv.height > 80) { raiz.style.setProperty("--chat-alto", Math.round(vv.height) + "px"); window.scrollTo(0, 0); }
      else raiz.style.removeProperty("--chat-alto");
    };
    vv.addEventListener("resize", mide);
    return () => { vv.removeEventListener("resize", mide); raiz.style.removeProperty("--chat-alto"); };
  }, []);

  const rotulo = t("Go to a channel or person", "Ir a un canal o persona");
  return (
    <Contexto.Provider value={marco}>
      <div className="chat-marco">
        <BarraDeApp nombre={enConversacion ? "" : NOMBRE_DEL_CHAT} deliveriesRole={deliveriesRole} moduleAccess={moduleAccess}>
          {saltar && (
            <button type="button" className="chat-barra-saltar" aria-label={rotulo} title={rotulo + " (Ctrl+K)"} onClick={saltar.f}>
              <Icono de="buscar" /><span className="chat-barra-texto">{t("Go to…", "Ir a…")}</span><kbd className="chat-barra-texto">Ctrl K</kbd>
            </button>
          )}
          {/* Solo en el teléfono (chat.css): abre el menú de la burbuja general, que en la computadora sale abajo a la derecha. */}
          <button type="button" className="chat-barra-boton chat-barra-menu" aria-haspopup="menu" aria-label={t("Help and more", "Ayuda y más")} title={t("Help and more", "Ayuda y más")}
            onClick={(e) => window.dispatchEvent(new CustomEvent(EVENTO_ABRIR_MENU, { detail: Math.round((e.currentTarget.closest(".topbar") ?? e.currentTarget).getBoundingClientRect().bottom) }))}>?</button>
          <MenuDeCuenta nombre={persona}>
            {(cierra) => <><OpcionPersonalizar alPulsar={cierra} /><OpcionSalir /></>}
          </MenuDeCuenta>
        </BarraDeApp>
        <div className="chat-cuerpo">{children}</div>
      </div>
    </Contexto.Provider>
  );
}

/** Pinta algo en el hueco de la barra, junto a la casa (en el teléfono: «atrás» y el nombre de la conversación). */
export function EnLaBarra({ children }: { children: React.ReactNode }) {
  const { ponEnConversacion } = useMarco();
  const [hueco, setHueco] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHueco(document.getElementById(HUECO_DE_LA_BARRA));
    ponEnConversacion(true);
    return () => ponEnConversacion(false);
  }, [ponEnConversacion]);
  return hueco && createPortal(children, hueco);
}
