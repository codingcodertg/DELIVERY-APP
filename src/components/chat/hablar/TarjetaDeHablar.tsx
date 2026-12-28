"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LARGO_MAXIMO_DE_MENSAJE, urlDeConversacion, type CodigoDeError, type FilaDeResumen, type Persona } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { buscaDestinos, claveDeDestino, deEntrada, noVeraLaOrden, sugeridos, type Destino, type Papel, type Sugerido } from "@/lib/chat/hablar";
import { detalleDePersona, textoDeError, type Traduce } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import type { Delivery, Settings } from "@/lib/types";
import { fmtDateShort, nombreDeLaOrden } from "@/lib/utils";
import { delDemo } from "./demo";

type Listo = { yo: string; soyAdmin: boolean; personas: Persona[]; filas: FilaDeResumen[]; lista: Sugerido[] };
const PAPELES: Record<Papel, (t: Traduce) => string> = {
  vendedor: (t) => t("Salesperson of this order", "Vendedor de la orden"), creador: (t) => t("Created this order", "Creó la orden"),
  chofer: (t) => t("Driver", "Chofer"), tienda: (t) => t("Store channel", "Canal de la tienda"),
};
const nombreDe = (d: Destino) => (d.tipo === "canal" ? "#" : "") + d.nombre;

/** El cuadro, encima de la ficha: a quién (sale marcado el vendedor), la orden ya puesta y el mensaje. */
export function TarjetaDeHablar({ orden: deVerdad, stores: deAjustes, texto, onTexto, onCerrar }: {
  orden: Delivery; stores: Settings["stores"]; texto: string; onTexto: (x: string) => void; onCerrar: () => void;
}) {
  const { t, lang } = usePrefs();
  const { orden, stores } = delDemo(deVerdad, deAjustes);
  const id = useId();
  const caja = useRef<HTMLDivElement>(null);
  const [todo, setTodo] = useState<Listo | "leyendo" | "fallo">("leyendo");
  const [destino, setDestino] = useState<Destino | null>(null);
  const [busca, setBusca] = useState<string | null>(null);
  const [cerrado, setCerrado] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviado, setEnviado] = useState<string | null>(null);
  /** El id del mensaje se conserva al reintentar lo MISMO (no se duplica) y cambia si cambia el texto o el destino. */
  const intento = useRef<{ que: string; id: string } | null>(null);

  const listo = typeof todo === "object" ? todo : null, soyAdmin = !!listo?.soyAdmin;

  const lee = () => {
    setTodo("leyendo");
    const f = fuenteDelChat();
    Promise.all([f.acceso(), f.personas(), f.resumen()]).then(([a, personas, filas]) => {
      if (!a.yo || !a.puedo) { setTodo("fallo"); return; }
      const lista = sugeridos(orden, { yo: a.yo, personas, filas, stores });
      setTodo({ yo: a.yo, soyAdmin: a.soy_admin, personas, filas, lista });
      setDestino(deEntrada(lista));
      if (!lista.length) setBusca("");
    }, () => setTodo("fallo"));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- una vez, al abrir
  useEffect(() => { lee(); caja.current?.focus(); }, []);
  // Un canal de anuncios: se dice al elegirlo, no después de escribir. Si no se puede saber, lo dirá la base al enviar.
  useEffect(() => {
    setCerrado(null); setError(null);
    if (destino?.tipo !== "canal" || soyAdmin) return;
    let vivo = true;
    fuenteDelChat().conversacion(destino.id).then((c) => { if (vivo && c?.solo_admin_publica) setCerrado(destino.id); }, () => {});
    return () => { vivo = false; };
  }, [destino, soyAdmin]);

  const largo = [...texto.trim()].length, sobra = largo - LARGO_MAXIMO_DE_MENSAJE;
  const puede = !!listo && !!destino && largo > 0 && sobra <= 0 && !enviando && cerrado !== destino.id;
  const persona = destino?.tipo === "persona" ? listo?.personas.find((p) => p.id === destino.id) : undefined;
  const fuera = destino && listo && !listo.lista.some((x) => claveDeDestino(x.destino) === claveDeDestino(destino));

  const envia = async () => {
    if (!puede || !destino) return;
    setEnviando(true); setError(null);
    const que = claveDeDestino(destino) + "|" + texto.trim();
    if (intento.current?.que !== que) intento.current = { que, id: crypto.randomUUID() };
    let abierto = destino.tipo === "canal";
    try {
      const f = fuenteDelChat(), c = destino.tipo === "canal" ? destino.id : await f.abrirDirecto([destino.id]);
      abierto = true;
      await f.enviar({ conversacion_id: c, cuerpo: texto.trim(), id: intento.current.id, menciones: [], registros: [{ t: "orden", id: orden.id }] });
      setEnviado(c); onTexto("");
    } catch (e) {
      const codigo = (e as { codigo?: CodigoDeError }).codigo ?? "sin-conexion";
      setError(!abierto && codigo === "no-valido" ? t(`${destino.nombre} doesn't use the chat yet. Choose someone else.`, `${destino.nombre} todavía no usa el chat. Elige a otra persona.`) : textoDeError(codigo, t));
    } finally { setEnviando(false); }
  };
  const tecla = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape" && !enviando) { e.preventDefault(); onCerrar(); return; }
    if (e.key !== "Tab" || !caja.current) return;
    const todos = [...caja.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), textarea")].filter((x) => x.offsetParent !== null);
    const primero = todos[0], ultimo = todos.at(-1), aqui = document.activeElement;
    if (e.shiftKey ? aqui === primero || aqui === caja.current : aqui === ultimo) { e.preventDefault(); (e.shiftKey ? ultimo : primero)?.focus(); }
  };
  const opcion = (d: Destino, detalle: string) => (
    <label key={claveDeDestino(d)} className="hablar-opcion">
      <input type="radio" name={id + "a"} checked={!!destino && claveDeDestino(destino) === claveDeDestino(d)} onChange={() => { setDestino(d); setBusca(null); }} />
      <span><strong>{nombreDe(d)}</strong> <small>{detalle}</small></span>
    </label>
  );

  return (
    <div className="overlay" style={{ zIndex: 60 }} data-hablar-de-esto onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget && !enviando) onCerrar(); }}>
      <div ref={caja} className="modal hablar" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={tecla}>
        <div className="hablar-cabeza">
          <h3 id={id}>{t("Talk about this order", "Hablar de esta orden")}</h3>
          <button type="button" className="btn btn-ghost" aria-label={t("Close", "Cerrar")} disabled={enviando} onClick={onCerrar}>✕</button>
        </div>
        {enviado ? (
          <div className="hablar-hecho" role="status">
            <p>{t(`Sent to ${nombreDe(destino!)}`, `Enviado a ${nombreDe(destino!)}`)}</p>
            <div className="hablar-pie">
              <a className="btn btn-ghost" href={urlDeConversacion(enviado)}>{t("Open conversation", "Abrir conversación")}</a>
              <button type="button" className="btn btn-primary" autoFocus onClick={onCerrar}>{t("Back to the order", "Volver a la orden")}</button>
            </div>
          </div>
        ) : todo === "leyendo" ? <p className="hint">{t("Loading…", "Cargando…")}</p>
          : !listo ? <p role="alert">{t("The chat couldn't be opened.", "No se pudo abrir el chat.")} <button type="button" className="btn btn-ghost btn-sm" onClick={lee}>{t("Try again", "Reintentar")}</button></p>
          : <>
            <fieldset className="hablar-para">
              <legend>{t("To", "Para")}</legend>
              {listo.lista.map((x) => opcion(x.destino, PAPELES[x.papel](t)))}
              {fuera && opcion(destino, destino.tipo === "canal" ? t("Channel", "Canal") : persona ? detalleDePersona(persona) : "")}
              {busca === null ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBusca("")}>{t("Another person or channel", "Otra persona o canal")}</button> : (
                <div>
                  <input type="search" autoFocus={listo.lista.length > 0} value={busca} aria-label={t("Search for a person or channel", "Buscar una persona o un canal")} placeholder={t("Search for a person or channel", "Buscar una persona o un canal")} onChange={(e) => setBusca(e.target.value)} />
                  {busca.trim() && <ul className="hablar-lista">{buscaDestinos(busca, listo).map((d) => {
                    const p = d.tipo === "persona" ? listo.personas.find((x) => x.id === d.id) : null;
                    return <li key={claveDeDestino(d)}><button type="button" onClick={() => { setDestino(d); setBusca(null); }}><strong>{nombreDe(d)}</strong> <small>{p ? detalleDePersona(p) : t("Channel", "Canal")}</small></button></li>;
                  })}</ul>}
                  {busca.trim() && !buscaDestinos(busca, listo).length && <p className="hint">{t("Nobody by that name.", "Nadie con ese nombre.")}</p>}
                </div>
              )}
            </fieldset>
            <p className="hablar-orden"><strong>{t("Order", "Orden")} {nombreDeLaOrden(deVerdad)}</strong> <small>{[deVerdad.account, deVerdad.delivery_date && fmtDateShort(deVerdad.delivery_date, lang)].filter(Boolean).join(" · ")}</small></p>
            {persona && noVeraLaOrden(persona, orden)
              ? <p className="hablar-aviso" role="status">{t(`${persona.full_name} can't open this order: they will read your message, but not the card.`, `${persona.full_name} no puede abrir esta orden: leerá tu mensaje, pero no la ficha.`)}</p>
              : <p className="hint">{t("The card is only visible to people who can open the order.", "La ficha solo la ve quien puede abrir la orden.")}</p>}
            {destino && cerrado === destino.id && <p className="hablar-aviso" role="status">{t("Only an admin can write in this channel.", "En este canal solo escribe un admin.")}</p>}
            <textarea rows={3} value={texto} aria-label={t("Your message", "Tu mensaje")} placeholder={t("Write your message", "Escribe tu mensaje")} onChange={(e) => onTexto(e.target.value)} />
            {sobra > 0 && <p className="hablar-aviso" role="alert">{t(`Too long: remove ${sobra} characters.`, `Demasiado largo: quita ${sobra} caracteres.`)}</p>}
            {error && <p className="hablar-aviso" role="alert">{error}</p>}
            <div className="hablar-pie">
              <button type="button" className="btn btn-ghost" disabled={enviando} onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
              <button type="button" className="btn btn-primary" disabled={!puede} onClick={() => void envia()}>{enviando ? t("Sending…", "Enviando…") : t("Send", "Enviar")}</button>
            </div>
          </>}
      </div>
    </div>
  );
}
