"use client";

import "./elegir.css";
import { useEffect, useId, useRef, useState } from "react";
import type { CodigoDeError } from "@/lib/chat/contrato";
import { fuenteDeRegistros } from "@/lib/chat/fuente-de-registros";
import { TOPE_DE_REGISTROS } from "@/lib/chat/registros";
import type { OrdenBreve } from "@/lib/chat/registros-fuente";
import { textoDeError } from "@/lib/chat/vista";
import { stageInfo, stageLabel } from "@/lib/constants";
import { usePrefs } from "@/lib/prefs";
import { todayISO } from "@/lib/utils";
import { Dialogo } from "../Comunes";
import { codigoDe } from "../estado/useChat";
import { aLaVista } from "../SelectorDePersonas";
import { alternaMarca, claveDeBusqueda, cupoDe, diaEnPalabras, etiquetaDeOrden, yaEsta, type RegistroElegido } from "./elegidos";

const ESPERA_MS = 300;
type Leido = { clave: string } & ({ ordenes: OrdenBreve[] } | { codigo: CodigoDeError });

/** Lo que contesta la fuente a lo escrito; null mientras se busca. Lo ya buscado con el selector abierto no se lee otra vez. */
function useOrdenes(texto: string) {
  const clave = claveDeBusqueda(texto);
  const leidas = useRef(new Map<string, OrdenBreve[]>());
  const [leido, setLeido] = useState<Leido | null>(null);
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    const ya = leidas.current.get(clave);
    if (ya) { setLeido({ clave, ordenes: ya }); return; }
    let vivo = true;   // una respuesta vieja no pisa a una nueva
    const id = setTimeout(() => {
      fuenteDeRegistros().buscaOrdenes(clave).then(
        (ordenes) => { leidas.current.set(clave, ordenes); if (vivo) setLeido({ clave, ordenes }); },
        (e: unknown) => { if (vivo) setLeido({ clave, codigo: codigoDe(e) }); });
    }, clave ? ESPERA_MS : 0);
    return () => { vivo = false; clearTimeout(id); };
  }, [clave, intento]);
  return { clave, leido: leido?.clave === clave ? leido : null, reintenta: () => { setLeido(null); setIntento((n) => n + 1); } };
}

/** Elegir una o varias órdenes para el mensaje. El foco no sale del buscador: flechas para moverse, Intro marca. */
export function ElegirOrden({ elegidos, onAnade, onCerrar, una = false }: { elegidos: readonly RegistroElegido[]; /** Solo una: marcar otra la cambia. */ una?: boolean; onAnade: (nuevos: RegistroElegido[]) => void; onCerrar: () => void }) {
  const { t, lang } = usePrefs();
  const [texto, setTexto] = useState("");
  const [i, setI] = useState(0);
  // Las órdenes enteras y no sus ids: al buscar otra cosa, las marcadas ya no están en la lista.
  const [marcadas, setMarcadas] = useState<readonly OrdenBreve[]>([]);
  const { clave, leido, reintenta } = useOrdenes(texto);
  const id = useId();
  const hoy = todayISO();
  const ordenes = leido && "ordenes" in leido ? leido.ordenes : [];
  const cual = Math.min(i, ordenes.length - 1);
  const lleno = !una && marcadas.length >= cupoDe(elegidos);
  const marca = (o: OrdenBreve) => setMarcadas((m) => (una ? [o] : alternaMarca(m, o, elegidos)));
  const tecla = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && ordenes.length) { e.preventDefault(); setI((cual + (e.key === "ArrowDown" ? 1 : -1) + ordenes.length) % ordenes.length); }
    else if (e.key === "Enter") { e.preventDefault(); if (ordenes[cual]) marca(ordenes[cual]); }
  };
  const buscar = t("Invoice, order number or customer", "Factura, número de orden o cliente");
  return (
    <Dialogo titulo={una ? t("Choose the order", "Elegir la orden") : t("Add an order", "Añadir una orden")} onCerrar={onCerrar} clase="chat-elegir">
      <div data-elegir="orden">
        <input type="search" data-foco="" value={texto} role="combobox" aria-label={buscar} placeholder={buscar} autoComplete="off" enterKeyHint="enter"
          aria-expanded={ordenes.length > 0} aria-controls={id} aria-autocomplete="list" aria-activedescendant={ordenes.length ? id + cual : undefined}
          onChange={(e) => { setTexto(e.target.value); setI(0); }} onKeyDown={tecla} />
        <p className="chat-nota chat-elegir-nota" role="status">
          {!leido ? t("Searching…", "Buscando…") : "codigo" in leido ? "" : !ordenes.length ? t("No orders found", "No se encontraron órdenes")
            : lleno ? t(`${TOPE_DE_REGISTROS} per message at most`, `${TOPE_DE_REGISTROS} por mensaje como máximo`)
            : clave ? t("Results", "Resultados") : t("Recent orders", "Órdenes recientes")}
        </p>
        <div className="chat-elegir-lista">
          {leido && "codigo" in leido && (
            <div className="chat-elegir-fallo" role="alert"><p>{textoDeError(leido.codigo, t)}</p><button type="button" className="btn btn-ghost" onClick={reintenta}>{t("Retry", "Reintentar")}</button></div>
          )}
          <ul id={id} role="listbox" aria-multiselectable={!una} aria-label={t("Orders", "Órdenes")}>
            {ordenes.map((o, n) => {
              const puesta = yaEsta(elegidos, { t: "orden", id: o.id }), marcada = puesta || marcadas.some((x) => x.id === o.id);
              return (
                <li key={o.id} id={id + n} role="option" data-orden={o.id} aria-selected={marcada} aria-disabled={puesta || (lleno && !marcada) || undefined} className={n === cual ? "actual" : undefined}
                  ref={n === cual ? aLaVista : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => { setI(n); marca(o); }}>
                  <span className="chat-elegir-marca" aria-hidden>{marcada ? "✓" : ""}</span>
                  <span className="chat-elegir-datos">
                    <strong>{o.numero}{o.codigo && <small> {o.codigo}</small>}</strong>
                    <small>{[o.cliente, o.dia && diaEnPalabras(o.dia, hoy, t, lang), puesta && t("already added", "ya añadida")].filter(Boolean).join(" · ")}</small>
                  </span>
                  <span className="sema sema-etapa" style={{ background: stageInfo(o.etapa).color }}>{stageLabel(o.etapa, lang)}</span>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="chat-dialogo-pie">
          <button type="button" className="btn btn-primary" data-anadir disabled={!marcadas.length} onClick={() => onAnade(marcadas.map((o) => ({ registro: { t: "orden", id: o.id }, etiqueta: etiquetaDeOrden(o.numero, t) })))}>
            {una ? t("Choose", "Elegir") : t("Add", "Añadir")}{!una && marcadas.length > 0 && ` (${marcadas.length})`}
          </button>
        </div>
      </div>
    </Dialogo>
  );
}
