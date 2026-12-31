"use client";

import { useState } from "react";
import { useJuntarExistente } from "@/components/PreguntaJuntarExistente";
import { useConfirm } from "@/lib/confirm";
import { useData } from "@/lib/data-provider";
import { camposCapturablesEnFila, documentosPendientes, etiquetaDePendiente, otraConLaMismaFactura, valorDeDocumento } from "@/lib/documento-pendiente";
import type { DocumentoDeLaOrden } from "@/lib/order-document";
import { usePrefs } from "@/lib/prefs";
import { orderLabel } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { facturaEnOtraOrden } from "@/lib/factura-en-otra-orden";
import { problemaDeNumeroDeFactura } from "@/lib/factura-no-es-so";
import type { Delivery } from "@/lib/types";

/**
 * La pastilla «Invoice pending / PO pending / Estimate pending» de una orden, y —para quien puede— el
 * número escrito ahí mismo, sin abrir la orden (D-310). Qué falta lo decide `documentosPendientes` y quién
 * puede escribir qué campo, `camposCapturablesEnFila`; aquí solo se pinta.
 *
 * **Una pastilla por documento que falte (D-465).** Desde que la factura se le cuenta a toda orden, a una
 * Intertienda le pueden faltar dos cosas a la vez —su PO y la factura—, y cada una se escribe en su campo.
 *
 * Vive dentro de una fila que abre la orden al pulsarla, así que todo lo que se pulsa aquí para el
 * clic: escribir una factura no debe abrir la ficha.
 */
export function DocumentoPendiente({ d, vacio = null }: { d: Delivery; /** Lo que se pinta si no falta nada (el «—» de una celda vacía). */ vacio?: string | null }) {
  const { me, settings } = useData();
  const reglas = settings.order_type_rules ?? {};
  const pendientes = documentosPendientes(d, reglas);
  if (!pendientes.length) return <>{vacio}</>;
  const capturables = camposCapturablesEnFila(me, d, reglas);
  const pastillas = pendientes.map((doc) => <UnDocumentoPendiente key={doc.campo} d={d} doc={doc} capturable={capturables.includes(doc.campo)} />);
  // Dos pastillas en la misma línea no caben en la columna `#` (medido: la segunda salía cortada, «Invo…»): una debajo de otra.
  return pendientes.length > 1 ? <span className="doc-pend-varias">{pastillas}</span> : <>{pastillas}</>;
}

/** Una pastilla, con su captura si `capturable`. El campo que se escribe es SIEMPRE el de la pastilla pulsada. */
function UnDocumentoPendiente({ d, doc, capturable }: { d: Delivery; doc: DocumentoDeLaOrden; capturable: boolean }) {
  const { me, deliveries, ponerDocumento, notify } = useData();
  const { lang, t } = usePrefs();
  const confirmAction = useConfirm();
  const [abierto, setAbierto] = useState(false);
  const [escrito, setEscrito] = useState("");
  const [guardando, setGuardando] = useState(false);
  // «Juntar en #X» (D-557): antes de los `return` de abajo, que un hook no se llama a veces sí y a veces no.
  const juntar = useJuntarExistente();

  const etiqueta = etiquetaDePendiente(doc, lang);
  const campo = doc.campo;
  if (!capturable) return <span className="doc-pend">{etiqueta}</span>;

  if (!abierto) {
    return (
      <button
        className="doc-pend doc-pend-btn"
        title={t(`Enter the ${doc.en} here`, `Escribir ${doc.es} aquí`)}
        onClick={(e) => { e.stopPropagation(); setEscrito(""); setAbierto(true); }}
      >{etiqueta} ✎</button>
    );
  }

  const cerrar = () => { setAbierto(false); setEscrito(""); };
  const guardar = async () => {
    const valor = valorDeDocumento(escrito);
    if (!valor || guardando) return;
    // Junta 2026-12-16 (Robert): la tienda que surte escribe aquí la factura; una SO se rechaza con su aviso.
    const mal = campo === "invoice_num" ? problemaDeNumeroDeFactura(valor, { soDeLaOrden: d.so_num }) : null;
    if (mal) { notify(t(mal.en, mal.es)); return; }
    // Nota D-557: una Intertienda que recibe la factura de otra Intertienda abierta pregunta «Juntar en #X» / «Dejarla
    // aparte» / Cancelar. «Dejarla aparte» ya es la respuesta al aviso de abajo: no se repite.
    setGuardando(true);
    const salida = campo === "invoice_num" ? await juntar.intentar(d, { invoice_num: valor }, valor) : { r: "seguir" as const, decidida: false };
    setGuardando(false);
    if (salida.r === "hecho") { cerrar(); return; }
    if (salida.r === "parar") return;
    // Se avisa, no se bloquea: una factura repartida en varias entregas existe. Como en la ficha.
    const otra = campo === "invoice_num" && !salida.decidida ? otraConLaMismaFactura(d.id, valor, deliveries) : undefined;
    const repetida = otra ?? (campo === "invoice_num" && !salida.decidida ? await facturaEnOtraOrden((fn, args) => createClient().rpc(fn, args), me, valor, d.id) : null);
    if (repetida && !(await confirmAction(t(
      `⚠ Duplicate invoice: order #${orderLabel(repetida)} already uses invoice #${repetida.invoice_num}. Save anyway?`,
      `⚠ Factura duplicada: la orden #${orderLabel(repetida)} ya usa la factura #${repetida.invoice_num}. ¿Guardar de todos modos?`,
    )))) return;
    setGuardando(true);
    const ok = await ponerDocumento(d.id, campo, valor);
    setGuardando(false);
    if (ok) cerrar();
  };

  return (
    <span className="doc-pend-form" onClick={(e) => e.stopPropagation()}>
      {juntar.dialogo}
      <input
        autoFocus
        value={escrito}
        disabled={guardando}
        placeholder={lang === "es" ? doc.es : doc.en}
        aria-label={lang === "es" ? doc.es : doc.en}
        onChange={(e) => setEscrito(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") { e.preventDefault(); void guardar(); }
          if (e.key === "Escape") { e.preventDefault(); cerrar(); }
        }}
      />
      <button className="btn btn-primary btn-sm" disabled={guardando || !valorDeDocumento(escrito)} onClick={() => void guardar()}>
        {t("Save", "Guardar")}
      </button>
      <button className="btn btn-ghost btn-sm" disabled={guardando} onClick={cerrar} aria-label={t("Cancel", "Cancelar")}>✕</button>
    </span>
  );
}
