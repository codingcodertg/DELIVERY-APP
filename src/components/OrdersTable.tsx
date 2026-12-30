"use client";

import { numeroDeLaOrden } from "@/lib/numero-de-la-orden";
import { useEffect, useMemo, useRef, useState } from "react";
import { PastillaDeRegreso } from "@/components/CambioConRegreso";
import { PastillaDeDevolucion } from "@/components/PastillaDeDevolucion";
import { esDevolucion, facturaDeLaDevolucion } from "@/lib/devolucion-etiqueta";
import { recogeElCliente } from "@/lib/recogida-del-cliente";
import { createPortal } from "react-dom";
import { stageLabel, stageShort } from "@/lib/constants";
import { fmtCaptura } from "@/lib/fecha-de-captura";
import { estadoDeLaCabecera } from "@/lib/marcar-todas";
import { idsRecibidasPorAlmacen, pastillaDeEtapa, type Pastilla } from "@/lib/recibir";
import { TextoDeEtapa, tituloDeEtapa } from "@/components/TextoDeEtapa";
import { useMarcadoPor } from "@/lib/useMarcadoPor";
import type { MarcaDeEtapa } from "@/lib/marcado-por";
import { marcasDeParadas, type MarcaDeParada } from "@/lib/acciones-parada";
import { PastillaDeMarca } from "@/components/PastillaDeMarca";
import { motivoDeAnulacion, motivosDeAnulacion } from "@/lib/cancel-reasons";
import { usePrefs } from "@/lib/prefs";
import { useData } from "@/lib/data-provider";
import { ingresoPorMilla, textoPorMilla, veIngresoPorMilla } from "@/lib/ingreso-por-milla";
import { fmtDate, fmtDateShort, fmtMilitary, fmtMoney, fmtWindows, isOverdue, nombreDeLaOrden, nombresPorId, orderLabel, orderOwner, palletVariance, storeTag, todayISO } from "@/lib/utils";
import { anchoDeTabla, useColWidthMap } from "@/lib/use-col-widths";
import { ANCHO_MINIMO } from "@/lib/user-prefs";
import { columnaExtraTras, columnasEnOrden, enOrdenDePartida, ordenEfectivo } from "@/lib/orden-de-columnas";
import { posicionDelMenu, useCierraAlSalir } from "@/lib/menu-desplegable";
import { columnasFiltradas, textoDeColumnas } from "@/lib/filtros-activos";
import { COMPARADORES, comparaCeldas, condicionesDe, filtraFilas, filtroDeCondiciones, O_LOGICO, opcionesDeFiltro, type Comparador, type CondicionNumerica, type ValorDeCelda } from "@/lib/orden-y-filtro";

/** D-840: el nombre de cada comparación del filtro de número, como en Excel. */
const NOMBRE_DEL_COMPARADOR: Record<Comparador, [en: string, es: string]> = {
  gt: ["Greater than", "Mayor que"],
  gte: ["Greater than or equal to", "Mayor o igual que"],
  lt: ["Less than", "Menor que"],
  lte: ["Less than or equal to", "Menor o igual que"],
  eq: ["Equals", "Igual a"],
  ne: ["Does not equal", "Distinto de"],
};
/** Lo escrito en la casilla del valor, como número; null si está vacío o no es un número. */
const numeroEscrito = (txt: string): number | null => {
  const limpio = txt.replace(/,/g, "").trim();
  if (limpio === "") return null;
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
};
import { gruposPorTienda } from "@/lib/documento-pendiente";
import type { VistaDeTabla } from "@/lib/filtros-guardados";
import { etiquetaDelFiltroDeTipo, tipoQueSeLee } from "@/lib/gestor/tipo-en-el-gestor";
import type { OrderTypeRules } from "@/lib/required";
import { etiquetaDePrioridad, prioridadDe, seDestaca, valorDePrioridad } from "@/lib/prioridad";
import { DocumentoPendiente } from "@/components/DocumentoPendiente";
import { EtiquetaDelPasoAnterior, PastillaDeRelevo } from "@/components/RelevoDeLaOrden";
import { EtiquetaDeSO } from "@/components/FormularioNuevoBorrador";
import { sinCostoDeEntrega } from "@/lib/tarifa-minima";
import { BarraSuperior } from "@/components/BarraSuperior";
import type { CancelReason, Delivery, Profile, UserRole } from "@/lib/types";
import { useVirtualizer } from "@tanstack/react-virtual";

/** Un renglón del cuerpo de la tabla: la cabecera de una tienda o una orden (la virtualización va sobre esta lista). */
type ElementoDeTabla = { clave: string; grupo: { tienda: string; filas: Delivery[] } } | { clave: string; fila: Delivery };

type Ctx = {
  lang: "en" | "es";
  t: (en: string, es: string) => string;
  /** Drivers identify a load by the invoice on the paperwork in their hand,
   * not by the system's order code — so their ID column shows that instead. */
  byInvoice?: boolean;
  /** Los motivos de anulación vigentes, para traducir la clave que guarda la orden (122). */
  motivos?: CancelReason[];
  /** Las reglas de tipo de Ajustes: con ellas se sabe qué Intertienda es de stock (`tipoQueSeLee`). */
  reglas?: OrderTypeRules;
  /** Las entregadas que recibió almacén (D-409): su pastilla dice «Received» y no «Delivered». */
  recibidas?: ReadonlySet<string>;
  /** Quien mira (D-577): la pastilla de una entregada con fotos lleva «📷» solo si esta persona puede ver las fotos. */
  me?: Pick<Profile, "role"> | null;
  /** El nombre de una persona por su id (D-652, la columna «Vendedor»). Sin la lista de usuarios, `null`. */
  nombreDe?: (id: string | null) => string | null;
  /** Paradas que el chofer saltó hoy o que el cliente rechazó (D-487): una pastilla junto a la etapa. */
  marcas?: ReadonlyMap<string, MarcaDeParada>;
  /** La acción de la fila (D-409/D-534), pintada EN LÍNEA junto al número de factura y no debajo (D-572). */
  accion?: (d: Delivery) => React.ReactNode;
  /** La página pinta ella la burbuja de etapa (Almacén, D-573: la burbuja es también el selector de etapa). Recibe la
   *  pastilla que la tabla iba a pintar —texto y color— y la burbuja ya montada, para que sea la misma. */
  celdaDeEtapa?: (d: Delivery, pastilla: Pastilla, burbuja: React.ReactNode) => React.ReactNode;
  /** D-NEXT: quién marcó Recogido/Entregado (`useMarcadoPor`). Si no fue el chofer, la etapa va en rojo. */
  marcadoPor?: (d: Delivery) => MarcaDeEtapa | null;
};

type CellValue = ValorDeCelda;

// ---- Column registry (#13 column customization) ---------------------------
// "ID" is always shown; everything else can be toggled by the user.
export interface OrderColumn {
  key: string;
  en: string;
  es: string;
  cell: (d: Delivery, ctx: Ctx) => React.ReactNode;
  /** Raw comparable value used for sorting + the Excel-style filter checklist.
   * Numbers sort numerically; everything else sorts as text. */
  value: (d: Delivery, ctx: Ctx) => CellValue;
  /** Esta celda lleva PASTILLAS (la etapa, «Atrasada»…), que miden lo que mida su texto. En vez de cortarlas cuando no
   *  caben, la celda las deja bajar de línea (D-364). Ver `.td-pastillas`. */
  pastillas?: true;
  /** Optional override for how a raw value is labeled in the filter checklist
   * (e.g. a date column keeps its ISO value as the sort/filter key but shows
   * the formatted date to the user). Defaults to String(value). */
  filterLabel?: (v: CellValue) => string;
  /** Solo la ve el admin (Revenue/Mile): ni en la tabla ni en el selector para los demás. */
  soloAdmin?: true;
}

/** Las columnas que puede ver este rol. */
export const columnaVisiblePara = (c: Pick<OrderColumn, "soloAdmin">, rol: string | null | undefined): boolean => !c.soloAdmin || veIngresoPorMilla(rol as UserRole);

export const ORDER_COLUMNS: OrderColumn[] = [
  // El VALOR (orden y filtro de columna) sigue siendo la etapa: «Received» va dentro de «Delivered» también
  // en el filtro de la columna, porque es lo mismo (D-409). Solo la pastilla cambia.
  { key: "stage", en: "Stage", es: "Etapa", pastillas: true, value: (d, { lang }) => stageLabel(d.stage, lang), cell: (d, { lang, motivos, recibidas, marcas, celdaDeEtapa, me, marcadoPor }) => {
      const p = pastillaDeEtapa(d, recibidas, lang, me, marcadoPor?.(d));
      // Una anulada lleva su motivo al lado, no escondido en la ficha: en la lista es donde se ve que
      // media tarde de órdenes se cayó por duplicadas (122).
      // D-1018: una rechazada también lleva su motivo al lado (almacén la rechaza desde D-995 y ventas tiene que ver por qué
      // sin abrir la ficha). En una línea, recortado por CSS; entero en el `title`.
      const rechazo = d.stage === "rejected" ? (d.rejected_reason ?? "").trim() : "";
      const porQue = d.stage === "canceled" ? motivoDeAnulacion(d, motivos ?? [], lang) : rechazo;
      const burbuja = <span className="sema" title={tituloDeEtapa(p, p.texto === stageShort(d.stage, lang) ? stageLabel(d.stage, lang) : p.texto)} style={{ background: p.color, color: "#fff" }}><TextoDeEtapa p={p} /></span>;
      return (
        <>
          {celdaDeEtapa ? celdaDeEtapa(d, p, burbuja) : burbuja}
          {porQue && <span data-motivo-de-etapa={d.stage} className={rechazo ? "motivo-de-rechazo-en-fila" : undefined} title={rechazo || undefined} style={{ color: "var(--gray)", marginLeft: 6, fontSize: 12 }}>{porQue}</span>}
          <PastillaDeMarca m={marcas?.get(d.id)} lang={lang} />
        </>
      );
    } },
  // Prioridad (D-412, 147). Solo alta y crítica llevan pastilla; la baja, en gris y sin pastilla; la normal, nada: es
  // la de casi todas, y una tabla con «Normal» en cada fila no deja ver las que importan. Ordena y filtra por «1 · Crítica»
  // (`valorDePrioridad`): ascendente es crítica primero.
  { key: "priority", en: "Priority", es: "Prioridad", pastillas: true, value: (d, { lang }) => valorDePrioridad(d, lang), cell: (d, { lang }) => {
      const p = prioridadDe(d);
      const texto = etiquetaDePrioridad(p, lang);
      if (seDestaca(p)) {
        return (
          <span className="sema" data-prioridad={p} title={texto}
            style={p === "critical" ? { background: "var(--red)", color: "#fff" } : { background: "var(--amber)", color: "#3a2a00" }}>
            {p === "critical" ? "‼ " : "↑ "}{texto}
          </span>
        );
      }
      return p === "low" ? <span data-prioridad={p} style={{ color: "var(--gray)", fontSize: 12 }}>{texto}</span> : null;
    } },
  { key: "type", en: "Type", es: "Tipo", value: (d) => d.order_type, cell: (d, { reglas, lang }) => <span style={{ display: "block", whiteSpace: "normal", lineHeight: 1.2 }}>{tipoQueSeLee(d, reglas, lang) || "—"}</span> },
  { key: "store", en: "Store", es: "Tienda", value: (d) => d.store, cell: (d) => d.store || "—" },
  // Ayuda de Roberto (11 nov, «Add Pick up column»): DÓNDE se recoge la orden (`pickup_name`: la tienda o el punto de
  // recogida; en un relevo, el tramo b recoge donde dejó el a). Sin `pickup_name`, la tienda de la orden.
  { key: "pickup_from", en: "Pick up", es: "Recogida", value: (d) => (d.pickup_name || d.store) ?? null, cell: (d) => d.pickup_name || d.store || "—" },
  { key: "account", en: "Account", es: "Cuenta", value: (d) => d.account, cell: (d) => d.account || "—" },
  { key: "so", en: "SO #", es: "SO #", value: (d) => d.so_num, cell: (d) => d.so_num || "—" },
  { key: "po", en: "PO #", es: "PO #", value: (d) => d.po2, cell: (d) => d.po2 || "—" },
  { key: "invoice", en: "Invoice #", es: "Factura #", value: (d) => d.invoice_num, cell: (d) => d.invoice_num || "—" },
  {
    key: "date", en: "Delivery Date", es: "Fecha entrega", pastillas: true,
    value: (d) => d.delivery_date,
    filterLabel: (v) => fmtDate(v as string | null),
    cell: (d, { t }) => {
      const late = isOverdue(d);
      return (
        <span style={late ? { color: "var(--red)", fontWeight: 700 } : undefined}>
          {fmtDate(d.delivery_date)}
          {late && <span className="sema" style={{ background: "var(--red)", color: "#fff", marginLeft: 6 }}>{t("Expired", "Expirada")}</span>}
          {d.morning_priority && <span className="sema" title={t("Priority — deliver first thing in the morning", "Prioridad — entregar a primera hora")} style={{ background: "var(--amber)", color: "#3a2a00", marginLeft: 6 }}>⏰ {t("AM", "AM")}</span>}
        </span>
      );
    },
  },
  // Ayuda de Roberto (11 nov, «Add input date column option»): el día en que se capturó la orden (`input_date`), opcional
  // en ⚙ Columnas como las demás; se ordena y filtra por fecha.
  { key: "input_date", en: "Input Date", es: "Fecha de captura", value: (d) => d.input_date ?? null,
    // Corta, con hora (Roberto, 11 nov): «11/09/26 1:15pm».
    filterLabel: (v) => fmtCaptura(v as string | null, null), cell: (d) => fmtCaptura(d.input_date, d.input_time) },
  { key: "windows", en: "Windows", es: "Ventanas", value: (d) => d.delivery_windows, cell: (d) => fmtWindows(d.delivery_windows) },
  { key: "pallets", en: "Pallets", es: "Pallets", value: (d) => d.actual_pallets ?? d.est_pallets ?? null, cell: (d, { t }) => {
      const v = palletVariance(d);
      const val = d.actual_pallets ?? d.est_pallets ?? "—";
      if (!v) return <>{val}</>;
      return (
        <span style={{ color: "var(--amber)", fontWeight: 700 }}
          title={t(`Actual ${v.actual} vs estimated ${v.est} (${v.diff > 0 ? "+" : ""}${v.diff})`, `Real ${v.actual} vs estimado ${v.est} (${v.diff > 0 ? "+" : ""}${v.diff})`)}>
          {val} ⚠
        </span>
      );
    } },
  {
    // Sin tarifa NO se pinta como una raya (D-148). Un "—" se lee como "aquí no aplica",
    // que es justo lo contrario de lo que pasa: aplica y falta. En rojo y con la palabra
    // delante, porque el almacén tiene que verlo en la cola sin abrir nada.
    //
    // El $0 se enseña como importe, pero también en rojo: es un valor legítimo —cortesía,
    // una reentrega que se come la casa— y por eso hay que mirarlo, no esconderlo.
    key: "fee", en: "Fee", es: "Costo",
    value: (d) => d.delivery_fee,
    filterLabel: (v) => (v == null ? "—" : fmtMoney(Number(v))),
    cell: (d, { t, reglas }) => {
      if (!Number(d.delivery_fee) && sinCostoDeEntrega(d.order_type, reglas)) return "—"; // stock para tienda y Transfer no llevan costo
      if (recogeElCliente(d) && !Number(d.delivery_fee)) return "—"; // 474: la recoge el cliente, no hay entrega que cobrar
      if (esDevolucion(d)) return "—"; // 440: una devolución no se cobra; no es una tarifa que falte
      if (d.delivery_fee == null) return <span className="no-fee">🚩 {t("NO FEE", "SIN TARIFA")}</span>;
      if (Number(d.delivery_fee) === 0) return <span className="no-fee">🚩 {fmtMoney(0)}</span>;
      return fmtMoney(d.delivery_fee);
    },
  },
  // Revenue / Mile (solo admin): tarifa ÷ millas de la orden. Ver `ingreso-por-milla.ts`.
  { key: "rpm", en: "Revenue/Mile", es: "Ingreso/milla", soloAdmin: true,
    value: (d) => ingresoPorMilla(d.delivery_fee, d.route_miles),
    filterLabel: (v) => textoPorMilla(v == null ? null : Number(v)),
    cell: (d) => textoPorMilla(ingresoPorMilla(d.delivery_fee, d.route_miles)) },
  { key: "driver", en: "Driver", es: "Chofer", value: (d) => d.assigned_driver, cell: (d) => d.assigned_driver || "—" },
  // El vendedor de la orden (D-652; Roberto: «Add rep column»): `orderOwner`, el asignado o, si no hay, quien la creó —la misma
  // regla que decide de quién es la orden para verla y para los avisos—. La base guarda el id; aquí sale el nombre.
  { key: "rep", en: "User", es: "Usuario", value: (d, ctx) => ctx.nombreDe?.(orderOwner(d)) ?? null, cell: (d, ctx) => ctx.nombreDe?.(orderOwner(d)) || "—" },
  { key: "contact", en: "Contact", es: "Contacto", value: (d) => d.contact, cell: (d) => d.contact || "—" },
  { key: "address", en: "Delivery Address", es: "Dirección de entrega", value: (d) => d.delivery_address, cell: (d) => d.delivery_address || "—" },
];

// El orden de partida (D-347) vive en `lib/orden-de-columnas`, donde se puede probar. Se ordena EN SU SITIO: el catálogo
// de arriba se queda escrito como estaba, porque hay pruebas que lo leen del fuente.
enOrdenDePartida(ORDER_COLUMNS);

/** Las de la captura del dueño (D-347), para todo rol sin juego propio. */
export const DEFAULT_COLUMNS = ["po", "type", "account", "stage", "store", "date", "pallets", "driver", "address", "windows"];

/** El chip del paso b, en una celda de la tabla (que no tiene hooks): lee las órdenes que la base ya tiene, sin pedir nada. */
function ChipDelPasoDeLaFila({ d, lang, style, conSO = true }: { d: Delivery; lang: "en" | "es"; style?: React.CSSProperties; conSO?: boolean }) {
  const { deliveries } = useData();
  return <><EtiquetaDelPasoAnterior d={d} todas={deliveries} lang={lang} style={style} />{conSO && d.sales_order_of && <div><EtiquetaDeSO d={d} todas={deliveries} lang={lang} style={{ marginTop: 2 }} /></div>}</>;
}

/** «SO1 de factura 12345» en la tarjeta del teléfono: renglón propio, a todo lo ancho (SOP 2026-12-10). */
function SODeLaTarjeta({ d, lang }: { d: Delivery; lang: "en" | "es" }) {
  const { deliveries } = useData();
  if (!d.sales_order_of) return null;
  return <span className="drv-motivo" data-so-de-la-tarjeta><EtiquetaDeSO d={d} todas={deliveries} lang={lang} /></span>;
}

// Pseudo-column for the always-visible ID, so it gets the same sort/filter UI.
//
// On a phone the table collapses to one card per order, and this cell is the
// card's header — so it carries the three things a driver needs to triage a
// stop without opening it: what state it's in, what kind of order it is, and
// which branch it ships out of. The extra badges are hidden on desktop, where
// those already have their own columns.
const ID_COLUMN: OrderColumn = {
  key: "__id",
  en: "ID",
  es: "ID",
  value: (d, { byInvoice }) => (byInvoice ? (numeroDeLaOrden(d).tipo !== "id" ? nombreDeLaOrden(d) : orderLabel(d)) : orderLabel(d)),
  cell: (d, { lang, byInvoice, recibidas, marcas, accion, me, marcadoPor, reglas }) => {
    const s = pastillaDeEtapa(d, recibidas, lang, me, marcadoPor?.(d));
    // En línea con la factura (D-572): el toque no abre la orden. Antes iba debajo del ID y la fila crecía una línea.
    const accionFila = accion?.(d) ?? null;
    const accionEnLinea = accionFila ? <span className="accion-de-fila" onClick={(e) => e.stopPropagation()}>{accionFila}</span> : null;
    const tag = storeTag(d.store);
    const late = isOverdue(d);
    // An order can carry several invoices ("177987, 177986") or none at all.
    // Falling back to the order code keeps the row from ever going blank.
    const invoice = (d.invoice_num || "").trim();
    // D-NEXT: sin factura, el PO («PO 17263»): la jerarquía factura → PO → ID (`numeroDeLaOrden`).
    // 440: y la devolución de una orden con factura, su nombre («DE-170059»).
    const poSinFactura = invoice ? null : (numeroDeLaOrden(d).tipo === "po" || facturaDeLaDevolucion(d) ? numeroDeLaOrden(d).texto : null);
    // An order can carry several invoices ("178137, 178138, 178139"). Showing
    // them all is right on a phone card, where the driver matches paperwork
    // against every one of them and there is a line to spare — but on the
    // desktop table it stretched the column wide enough to squeeze every other
    // column. There, two are shown and the rest are a "+N" the full list hovers
    // out of.
    const invParts = invoice ? invoice.split(",").map((x) => x.trim()).filter(Boolean) : [];
    const invHead = invParts.slice(0, 2).join(", ");
    const invRest = invParts.length - 2;
    return (
      <>
        {/* The number is the thing being looked up, so it never truncates —
            an order can carry several invoices ("177966, 177987") and a driver
            matching paperwork needs to read all of them. It wraps instead. */}
        {byInvoice ? (
          // The driver's card header, three paired lines. Each line answers a
          // question on the left and gives the matching number on the right,
          // so the whole card can be read down one edge instead of hunted
          // through: what state / which invoice, what kind / which day, which
          // branch / which order.
          <span className="drv-head">
            <span className="drv-l">
              <span className="sema" title={tituloDeEtapa(s)} style={{ background: s.color, color: "#fff" }}><TextoDeEtapa p={s} /></span>
              <PastillaDeMarca m={marcas?.get(d.id)} lang={lang} />
            </span>
            {/* An order can carry several invoices ("177966, 177987"). A driver
                matches paperwork against this, so it wraps rather than
                truncating — all of them have to be readable. */}
            <span className="drv-r drv-inv" title={invParts.length > 2 ? invoice : undefined}>
              {invoice ? (
                <>
                  {/* Phone: every number, wrapping. */}
                  <span className="inv-all">INV {invoice}</span>
                  {/* Desktop: two, then a count that the title reveals. */}
                  <span className="inv-short">
                    INV {invHead}
                    {invRest > 0 && <span className="inv-more">+{invRest}</span>}
                  </span>
                </>
              ) : poSinFactura ? <span className={facturaDeLaDevolucion(d) ? undefined : "inv-all"} data-po-de-la-orden>{poSinFactura}</span> : null}
              {accionEnLinea}
              {/* El documento que el tipo exige y falta (D-310): pastilla, y para quien puede, el
                  número escrito aquí mismo. Ocupa el sitio del «—»: la fila no crece. Va aparte de la
                  factura porque a una Intertienda le puede faltar el PO teniendo factura. */}
              <DocumentoPendiente d={d} vacio={invoice || poSinFactura ? null : "—"} />
            </span>

            <span className="drv-l"><span className="row-type">{tipoQueSeLee(d, reglas, lang) || "—"}</span></span>
            <span className="drv-r">
              {d.delivery_date ? (
                <span className={"row-date" + (late ? " late" : "")} title={fmtDate(d.delivery_date)}>
                  {lang === "es" ? "Entrega: " : "Del Date: "}{fmtDateShort(d.delivery_date, lang)}
                </span>
              ) : "—"}
            </span>

            <span className="drv-l">
              {/* The full store name, not "BRO". The three-letter tag exists
                  for cramped desktop columns; this line has room, and a
                  driver shouldn't have to decode an abbreviation. */}
              {d.store && <span className="store-tag">{d.store}</span>}
            </span>
            <span className="drv-r drv-code">ID #{orderLabel(d)} <PastillaDeRelevo d={d} lang={lang} /><PastillaDeDevolucion d={d} lang={lang} /><PastillaDeRegreso d={d} lang={lang} /><ChipDelPasoDeLaFila d={d} lang={lang} style={{ marginLeft: 6 }} conSO={false} /></span>
            <SODeLaTarjeta d={d} lang={lang} />
            {/* D-1018: en el teléfono la rechazada dice por qué en su tarjeta (en la tabla va junto a la pastilla de etapa). */}
            {d.stage === "rejected" && (d.rejected_reason ?? "").trim() && (
              <span className="drv-motivo" data-motivo-de-rechazo>{lang === "es" ? "Motivo: " : "Reason: "}{(d.rejected_reason ?? "").trim()}</span>
            )}
          </span>
        ) : (
          <>
            #{orderLabel(d)}
            {accionEnLinea}
            {/* D-898 (256): un paso de transferencia por relevo, con su pastilla junto al número. */}
            <PastillaDeRelevo d={d} lang={lang} style={{ marginLeft: 6 }} /><PastillaDeDevolucion d={d} lang={lang} style={{ marginLeft: 6 }} /><PastillaDeRegreso d={d} lang={lang} />
            <ChipDelPasoDeLaFila d={d} lang={lang} style={{ marginLeft: 6 }} />
            {/* Status stack, right-aligned: where the order stands, then what
                it is. Mobile-only; desktop has its own Stage/Type/Store
                columns. */}
            <span className="row-badges">
              <span className="row-badge-line">
                <span className="sema" title={tituloDeEtapa(s)} style={{ background: s.color, color: "#fff" }}><TextoDeEtapa p={s} /></span>
              </span>
              <span className="row-badge-line">
                {d.delivery_date && (
                  <span className={"row-date" + (late ? " late" : "")} title={fmtDate(d.delivery_date)}>
                    {fmtDateShort(d.delivery_date, lang)}
                  </span>
                )}
                {tag && <span className="store-tag" title={d.store ?? undefined}>{tag}</span>}
              </span>
              <span className="row-badge-line">
                <span className="row-type">{tipoQueSeLee(d, reglas, lang) || "—"}</span>
              </span>
            </span>
          </>
        )}
      </>
    );
  },
};

// La clave del «sin valor» y cómo se compara, filtra y se listan las opciones viven en `lib/orden-y-filtro`
// (D-360): las tablas del Gestor de Rutas hacen lo mismo con las mismas funciones.

/** One column header's menu: sort it, then an Excel-style checklist filter (search box,
 * select-all, one checkbox per distinct value present in the other-filters-applied rows).
 * Sorting sits in the same menu so both are one click away (D-275).
 * Se exporta para las tablas del Gestor de Rutas (D-360): el menú es el mismo, solo cambian las filas. */
export function ColumnFilterMenu({
  col, options, active, orden, onOrdenar, onApply, onClear, onClose, lang, t, style, menuRef, masOrden, numerico = false, soloFiltro = false,
}: {
  /** Solo hace falta el nombre de la columna en los dos idiomas. */
  col: Pick<OrderColumn, "en" | "es">;
  options: { key: string; label: string }[];
  active: Set<string> | undefined;
  /** How THIS column is sorted right now; null when the table is sorted by another or not at all. */
  orden: "asc" | "desc" | null;
  onOrdenar: (dir: "asc" | "desc" | null) => void;
  onApply: (next: Set<string>) => void;
  onClear: () => void;
  onClose: () => void;
  lang: "en" | "es";
  t: (en: string, es: string) => string;
  /** Screen position — this renders in a portal, so it can't rely on a
   * positioned ancestor the way the Columns picker menu does. */
  style?: React.CSSProperties;
  menuRef?: React.Ref<HTMLDivElement>;
  /** Opciones de orden de más, bajo las de ↑ / ↓ (Clientes: «Añadir como siguiente orden», D-650). Órdenes no pasa nada. */
  masOrden?: React.ReactNode;
  /** D-840: columna de números: el menú ofrece además «mayor que», «menor que»… como Excel. */
  numerico?: boolean;
  /** Solo filtrar: el menú no ofrece ni ↑ ↓ ni «Quitar orden» (las tablas del Gestor de Rutas, donde solo se filtra). */
  soloFiltro?: boolean;
}) {
  const [search, setSearch] = useState("");
  // Con una condición de número puesta, la lista de valores nace toda marcada (la condición no es una lista).
  const condsPuestas = condicionesDe(active);
  const [draft, setDraft] = useState<Set<string>>(() => new Set(active && condsPuestas.length === 0 ? active : options.map((o) => o.key)));
  const [op1, setOp1] = useState<Comparador>(condsPuestas[0]?.op ?? "gt");
  const [v1, setV1] = useState(condsPuestas[0] ? String(condsPuestas[0].valor) : "");
  const [op2, setOp2] = useState<Comparador | "">(condsPuestas[1]?.op ?? "");
  const [v2, setV2] = useState(condsPuestas[1] ? String(condsPuestas[1].valor) : "");
  const [conO, setConO] = useState(!!active?.has(O_LOGICO));
  const n1 = numeroEscrito(v1), n2 = numeroEscrito(v2);
  const condiciones: CondicionNumerica[] = numerico && n1 != null
    ? [{ op: op1, valor: n1 }, ...(op2 && n2 != null ? [{ op: op2, valor: n2 }] : [])]
    : [];
  const aplicar = () => onApply(condiciones.length ? filtroDeCondiciones(condiciones, conO) : draft);
  const alPulsarEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") aplicar(); };
  const nombreDe = (op: Comparador) => (lang === "es" ? NOMBRE_DEL_COMPARADOR[op][1] : NOMBRE_DEL_COMPARADOR[op][0]);

  const visible = options.filter((o) => o.label.toLowerCase().includes(search.trim().toLowerCase()));
  const allVisibleChecked = visible.length > 0 && visible.every((o) => draft.has(o.key));

  const toggle = (key: string) =>
    setDraft((prev) => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n; });

  const toggleAllVisible = () =>
    setDraft((prev) => {
      const n = new Set(prev);
      if (allVisibleChecked) visible.forEach((o) => n.delete(o.key));
      else visible.forEach((o) => n.add(o.key));
      return n;
    });

  return (
    <div ref={menuRef} className="col-menu col-menu-filtro" style={style} onClick={(e) => e.stopPropagation()}>
      <div className="col-menu-head">
        <b>{lang === "es" ? col.es : col.en}</b>
        <button className="notif-clear" onClick={onClose}>✕</button>
      </div>
      {!soloFiltro && <div className="col-menu-orden">
        <button className={"col-opt col-orden" + (orden === "asc" ? " on" : "")} onClick={() => onOrdenar("asc")}>
          ↑ {t("Sort ascending", "Orden ascendente")}
        </button>
        <button className={"col-opt col-orden" + (orden === "desc" ? " on" : "")} onClick={() => onOrdenar("desc")}>
          ↓ {t("Sort descending", "Orden descendente")}
        </button>
        {orden && (
          <button className="col-opt col-orden" onClick={() => onOrdenar(null)}>
            ✕ {t("Remove sort", "Quitar orden")}
          </button>
        )}
        {masOrden}
      </div>}
      {numerico && (
        <div className="col-menu-numero">
          <div className="col-menu-numero-titulo">{t("Number filter", "Filtro de número")}</div>
          <div className="col-menu-numero-fila">
            <select value={op1} onChange={(e) => setOp1(e.target.value as Comparador)} aria-label={t("Condition", "Condición")}>
              {COMPARADORES.map((op) => <option key={op} value={op}>{nombreDe(op)}</option>)}
            </select>
            <input type="text" inputMode="decimal" value={v1} onChange={(e) => setV1(e.target.value)} onKeyDown={alPulsarEnter}
              placeholder={t("e.g. 100", "p. ej. 100")} aria-label={t("Value", "Valor")} autoFocus />
          </div>
          {n1 != null && (
            <>
              <div className="col-menu-numero-union">
                <label><input type="radio" checked={!conO} onChange={() => setConO(false)} /> {t("And", "Y")}</label>
                <label><input type="radio" checked={conO} onChange={() => setConO(true)} /> {t("Or", "O")}</label>
              </div>
              <div className="col-menu-numero-fila">
                <select value={op2} onChange={(e) => setOp2(e.target.value as Comparador | "")} aria-label={t("Second condition", "Segunda condición")}>
                  <option value="">{t("(no second condition)", "(sin segunda condición)")}</option>
                  {COMPARADORES.map((op) => <option key={op} value={op}>{nombreDe(op)}</option>)}
                </select>
                <input type="text" inputMode="decimal" value={v2} onChange={(e) => setV2(e.target.value)} onKeyDown={alPulsarEnter}
                  disabled={!op2} aria-label={t("Second value", "Segundo valor")} />
              </div>
              <div className="hint col-menu-numero-nota">{t("Apply uses this condition, not the value list.", "«Aplicar» usa esta condición, no la lista de valores.")}</div>
            </>
          )}
        </div>
      )}
      <input
        className="col-menu-search"
        placeholder={t("Search values…", "Buscar valores…")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        autoFocus={!numerico}
      />
      <label className="col-opt">
        <input type="checkbox" checked={allVisibleChecked} onChange={toggleAllVisible} />
        <b>{t("Select all", "Seleccionar todo")}</b>
      </label>
      <div className="col-menu-lista">
        {visible.map((o) => (
          <label key={o.key} className="col-opt">
            <input type="checkbox" checked={draft.has(o.key)} onChange={() => toggle(o.key)} />
            {o.label}
          </label>
        ))}
        {visible.length === 0 && <div className="hint" style={{ padding: "6px 8px" }}>{t("No matches.", "Sin coincidencias.")}</div>}
      </div>
      <div className="col-menu-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => { onClear(); }}>{t("Clear", "Limpiar")}</button>
        <button className="btn btn-primary btn-sm" onClick={aplicar}>{t("Apply", "Aplicar")}</button>
      </div>
    </div>
  );
}

/** Compact, horizontally-scrollable table of orders. Click a row to open it.
 * Clicking a column header opens one menu with both sorting and an Excel-style value
 * checklist filter (D-275); optionally supports row selection (bulk actions) and
 * custom columns. */
export function OrdersTable({
  rows,
  onOpen,
  empty = "No orders here.",
  visible: visibleDado = DEFAULT_COLUMNS,
  orden,
  selectable = false,
  selected,
  onToggle,
  onToggleAll,
  isUrgent,
  resizeKey = "orders",
  collapsible = false,
  porTienda = false,
  tiendasPrimero,
  anchos,
  onAnchos,
  accionDeFila,
  columnaExtra,
  celdaDeEtapa,
  vista,
  onVista,
  onMoverColumna,
  vacio,
}: {
  rows: Delivery[];
  onOpen: (d: Delivery) => void;
  empty?: string;
  /** Opcional: lo que se pinta en vez de la línea gris de `empty` cuando no hay filas (Órdenes, su tabla vacía con el
   *  porqué y la salida). Sin él, la `.empty` de siempre: las demás pantallas no cambian. */
  vacio?: React.ReactNode;
  visible?: string[];
  /** El orden de columnas que eligió la persona (todas las claves, visibles o no). Sin él, el canónico. */
  orden?: readonly string[] | null;
  selectable?: boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  /** La casilla de la cabecera: recibe los ids de las filas visibles tras los filtros de columna y el orden (D-576). */
  onToggleAll?: (idsVisibles: string[]) => void;
  /** Rows this returns true for get a red "needs immediate action" highlight
   * (e.g. still pending approval past today's cutoff). */
  isUrgent?: (d: Delivery) => boolean;
  /** Namespaces the per-column widths in localStorage (e.g. per view/role). */
  resizeKey?: string;
  /** Phone layout only: each order starts collapsed to its header row (id +
   * stage + type + branch) with a chevron to open the rest. Used by the driver
   * view, where a whole day of stops otherwise means endless scrolling.
   * Desktop is unaffected — the table there shows every column as usual. */
  collapsible?: boolean;
  /** Agrupa las filas por tienda, con un encabezado y su cuenta por grupo (D-310). Es el orden de
   * ENTRADA: en cuanto la persona ordena por una columna, manda su orden y los encabezados se van,
   * porque un encabezado de tienda sobre filas ordenadas por fecha mentiría. Los filtros de columna
   * se aplican antes, así que cada cuenta es la de lo que se ve. */
  porTienda?: boolean;
  /** Con `porTienda`: las tiendas de quien mira; sus grupos salen primero (D-338). */
  tiendasPrimero?: readonly string[];
  /** El ancho de las columnas de ESTA persona, leído de la base, y el aviso al soltar para guardarlo (D-338). */
  anchos?: Record<string, number> | null;
  onAnchos?: (anchos: Record<string, number>) => void;
  /** Un botón por fila, al lado del número (p. ej. «Recibir» en Recepción, D-409). No abre la orden al pulsarlo. */
  accionDeFila?: (d: Delivery) => React.ReactNode;
  /** Una columna de la página, sin ordenar ni filtrar, justo después de `despuesDe` (o al final si esa no se ve). El
   *  toque en su celda no abre la orden. La usó Almacén para «Siguiente paso» (D-551) hasta D-573; hoy no la monta nadie. */
  columnaExtra?: { key: string; en: string; es: string; despuesDe: string; ancho: number; celda: (d: Delivery) => React.ReactNode };
  /** La celda de «Etapa», pintada por la página con la pastilla que la tabla iba a pintar (Almacén, D-573). */
  celdaDeEtapa?: Ctx["celdaDeEtapa"];
  /** Los filtros de columna y el orden, llevados por la página (D-440): así se pueden guardar con nombre y volver a
   *  poner. Sin `vista` y `onVista`, la tabla los lleva dentro, como siempre (Almacén, chofer…). */
  vista?: VistaDeTabla;
  onVista?: (v: VistaDeTabla) => void;
  /** Arrastrar una cabecera y soltarla en otra (D-661): la tabla dice cuál y sobre cuál; la página guarda el orden, el
   *  mismo que mueven las flechas de «⚙ Columnas». Sin él (Almacén, chofer, Recepción…) las cabeceras no se arrastran. */
  onMoverColumna?: (clave: string, destino: string) => void;
}) {
  const { lang, t } = usePrefs();
  const { me, settings, events, users } = useData();
  // Revenue/Mile y cualquier otra `soloAdmin`: fuera de la tabla para los demás, se haya guardado lo que se haya guardado.
  const visible = useMemo(() => visibleDado.filter((k) => { const c = ORDER_COLUMNS.find((x) => x.key === k); return !c || columnaVisiblePara(c, me?.role); }), [visibleDado, me?.role]);
  const nombreDe = useMemo(() => nombresPorId(users), [users]);
  // Which rows the driver has opened. Collapsed is the default, so this only
  // ever holds the handful they're actively looking at.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpanded = (id: string) =>
    setExpanded((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const colw = useColWidthMap(`rtg_colw_${resizeKey}`, 150, { deLaPersona: anchos, alCambiar: onAnchos, minimo: ANCHO_MINIMO });
  // Drivers read the invoice number off the paperwork; everyone else works
  // from the order code. Driven by the VIEWER's role, so it follows the
  // person across the driver view and the orders board alike.
  // The invoice is what everyone actually quotes — the customer on the phone,
  // the warehouse on the paperwork, the driver at the tailgate. The order code
  // is still shown, just as the second line rather than the headline.
  const byInvoice = true;
  // Qué entregadas recibió almacén (D-409): un índice sobre los eventos que el proveedor ya tiene cargados.
  const recibidas = useMemo(() => idsRecibidasPorAlmacen(events), [events]);
  const marcas = useMemo(() => marcasDeParadas(events, todayISO()), [events]);
  const marcadoPor = useMarcadoPor();
  const ctx: Ctx = { lang, t, byInvoice, motivos: motivosDeAnulacion(settings), recibidas, marcas, accion: accionDeFila, celdaDeEtapa, me, nombreDe, marcadoPor, reglas: settings.order_type_rules };
  const [vistaPropia, setVistaPropia] = useState<VistaDeTabla>({ filtros: {}, orden: null });
  // Llevada por la página si la pasa (D-440); si no, la de dentro.
  const vistaQueManda = vista && onVista ? vista : vistaPropia;
  const cambiaVista = vista && onVista ? onVista : setVistaPropia;
  const filters = vistaQueManda.filtros;
  const sortKey = vistaQueManda.orden?.clave ?? null;
  const sortDir = vistaQueManda.orden?.dir ?? null;
  type Filtros = Record<string, Set<string>>;
  const setFilters = (cambio: Filtros | ((f: Filtros) => Filtros)) => cambiaVista({ ...vistaQueManda, filtros: typeof cambio === "function" ? cambio(filters) : cambio });
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  // The filter menu renders in a portal (see below) so a short table with
  // few rows can't clip it — .tbl-scroll's horizontal scrollbar makes it
  // clip vertical overflow too, which used to hide the menu almost
  // entirely. Portaling needs the header cell's on-screen position.
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);
  // The whole header cell (name + ▾) of each column: the menu anchors to it, and it counts as
  // "inside" the open menu, so clicking it again closes the menu instead of reopening it.
  const celdaRefs = useRef(new Map<string, HTMLDivElement>());
  const menuRef = useRef<HTMLDivElement>(null);
  // La caja de la tabla: la mueve también la barra de arriba (D-398).
  const cajaRef = useRef<HTMLDivElement>(null);
  // Arrastrar cabeceras (D-661), como Clientes (D-650): HTML5 drag & drop, de escritorio (en el teléfono no hay cabecera:
  // son tarjetas). Se arrastra el NOMBRE (`th-cell`), no la celda entera, para que el asa del ancho no arranque un arrastre.
  const [arrastrada, setArrastrada] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const seArrastra = (key: string) => !!onMoverColumna && key !== "__id";
  const suelta = (destino: string) => {
    if (onMoverColumna && arrastrada && arrastrada !== destino && seArrastra(destino)) onMoverColumna(arrastrada, destino);
    setArrastrada(null);
    setSobre(null);
  };

  const cols = useMemo(() => {
    // Relabel the first column when it holds an invoice — a header reading
    // "ID" over an invoice number is worse than no header at all.
    // Just "#" — the value itself already says whether it's an invoice or an
    // SO, and the word was eating the width the number needs.
    const idCol = byInvoice ? { ...ID_COLUMN, en: "#", es: "#" } : ID_COLUMN;
    // La `#` va SIEMPRE primera y no se mueve. Las demás, las visibles, en el orden de la persona (D-332); sin orden
    // elegido, el canónico — el de `ORDER_COLUMNS` —, como siempre.
    const enOrden = columnasEnOrden(visible, ordenEfectivo(ORDER_COLUMNS.map((c) => c.key), orden));
    return [idCol, ...enOrden.map((k) => ORDER_COLUMNS.find((c) => c.key === k)!)];
  }, [visible, orden, byInvoice]);
  // Tras qué columna va la de la página (D-551): tras `despuesDe` si se ve, y si no, al final.
  const extraTras = columnaExtraTras(cols.map((c) => c.key), columnaExtra?.despuesDe);
  const totalDeColumnas = cols.length + (selectable ? 1 : 0) + (columnaExtra ? 1 : 0);

  const openFilterMenu = (key: string) => {
    if (openFilter === key) { setOpenFilter(null); return; }
    const celda = celdaRefs.current.get(key);
    if (celda) setMenuAnchor(celda.getBoundingClientRect());
    setOpenFilter(key);
  };

  // Keep the menu pinned to its header cell while scrolling/resizing.
  useEffect(() => {
    if (!openFilter) return;
    // D-744: una recolocación por cuadro (rAF), no una por evento de scroll: cada `setMenuAnchor` repinta la tabla.
    let pedido = 0;
    const reposition = () => {
      if (pedido) return;
      pedido = requestAnimationFrame(() => {
        pedido = 0;
        const celda = celdaRefs.current.get(openFilter);
        if (celda) setMenuAnchor(celda.getBoundingClientRect());
      });
    };
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      if (pedido) cancelAnimationFrame(pedido);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [openFilter]);

  // A click outside or Escape closes it (D-275). The menu is portaled out of the header, so
  // "outside" is checked by hand: the menu itself and the open column's header cell are inside.
  useCierraAlSalir(!!openFilter, () => setOpenFilter(null), () => [
    menuRef.current,
    openFilter ? celdaRefs.current.get(openFilter) : null,
  ]);

  // Rows matching every active column filter, optionally ignoring one column's
  // own filter — used so that column's own checklist still offers every value
  // that would remain visible if you cleared just that filter (Excel-style
  // cascading options), while other columns' choices still narrow it down.
  // Solo cuentan los filtros de las columnas que se VEN: el de una columna que se quitó del juego
  // no sigue filtrando a escondidas (era así antes de D-360 y sigue siéndolo).
  const applyFilters = (data: Delivery[], skipKey?: string) => {
    const visiblesConFiltro: Record<string, Set<string>> = {};
    for (const c of cols) if (filters[c.key]) visiblesConFiltro[c.key] = filters[c.key];
    return filtraFilas(data, visiblesConFiltro, (k, d) => cols.find((c) => c.key === k)!.value(d, ctx), skipKey);
  };

  const filteredRows = useMemo(() => applyFilters(rows), [rows, filters, cols, lang]);

  const sortedRows = useMemo(() => {
    if (!sortKey || !sortDir) return filteredRows;
    const col = cols.find((c) => c.key === sortKey);
    if (!col) return filteredRows;
    // D-744: el valor de cada fila se calcula UNA vez (antes, dos por comparación: ~2·n·log n llamadas a `col.value`,
    // muchas con fechas formateadas).
    const valores = filteredRows.map((d) => ({ d, v: col.value(d, ctx) }));
    // Aquí el descendente invierte TODO, nulos incluidos (los trae arriba): es como estaba desde D-275 y
    // no se cambia sin decisión. `ordenaFilas` de la misma librería los deja al final en las dos direcciones.
    valores.sort((a, b) => {
      const cmp = comparaCeldas(a.v, b.v);
      return sortDir === "asc" ? cmp : -cmp;
    });
    return valores.map((x) => x.d);
  }, [filteredRows, sortKey, sortDir, cols, lang]);

  // Un solo grupo sin nombre cuando no se agrupa: el cuerpo de la tabla se pinta igual en los dos casos.
  const agrupada = porTienda && !sortKey;
  const grupos = useMemo(
    () => (agrupada ? gruposPorTienda(sortedRows, tiendasPrimero) : [{ tienda: "", filas: sortedRows }]),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- la lista llega nueva en cada render; lo que cuenta es su contenido
    [agrupada, sortedRows, (tiendasPrimero ?? []).join("|")],
  );

  // Virtualización (como TablaEstandar): de la lista YA agrupada —cabeceras de tienda y filas, en el mismo orden— se
  // pintan solo las de la ventana visible; el resto son dos celdas de relleno. Las filas se miden al pintarse (con
  // «Ver detalles» cambian de alto).
  const elementos = useMemo<ElementoDeTabla[]>(() => grupos.flatMap((g) => [
    ...(agrupada ? [{ clave: "tienda:" + g.tienda, grupo: g }] : []),
    ...g.filas.map((d) => ({ clave: d.id, fila: d })),
  ]), [grupos, agrupada]);
  const virt = useVirtualizer({
    count: elementos.length,
    getScrollElement: () => cajaRef.current,
    estimateSize: () => 44,
    overscan: 12,
    // Alto de partida (antes de medir la caja), para que la primera pintada ya traiga filas.
    initialRect: { width: 0, height: 720 },
  });
  const itemsVirt = virt.getVirtualItems();
  const padTop = itemsVirt.length ? itemsVirt[0].start : 0;
  const padBottom = itemsVirt.length ? virt.getTotalSize() - itemsVirt[itemsVirt.length - 1].end : 0;

  const optionsFor = (col: OrderColumn) => opcionesDeFiltro(applyFilters(rows, col.key), (d) => col.value(d, ctx), col.key === "type" ? (v) => etiquetaDelFiltroDeTipo(v, rows, ctx.reglas, lang) : col.filterLabel);
  // D-744: las opciones del menú abierto, una vez por (filas, filtros, columna), no en cada render mientras está abierto.
  const opcionesDelMenu = useMemo(
    () => { const col = openFilter ? cols.find((c) => c.key === openFilter) : undefined; return col ? optionsFor(col) : []; },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- optionsFor cierra sobre rows/filters/cols/ctx; lo que cambia de verdad está listado
    [rows, filters, cols, openFilter, lang],
  );

  if (!rows.length) return vacio ? <>{vacio}</> : <div className="empty">{empty}</div>;

  // Sorting is chosen in the header menu: ascending, descending, or none. Choosing closes it.
  const ordenar = (key: string, dir: "asc" | "desc" | null) => {
    cambiaVista({ ...vistaQueManda, orden: dir ? { clave: key, dir } : null });
    setOpenFilter(null);
  };


  // «Marcar todas» = las filas que se VEN tras los filtros de columna y el orden (D-576), no `rows`: con un filtro
  // puesto, marcaba y desmarcaba las ocultas. Lo oculto ya marcado se queda como está (`alternaTodasLasVisibles`).
  const idsVisibles = sortedRows.map((r) => r.id);
  const cabecera = selected ? estadoDeLaCabecera(selected, idsVisibles) : "ninguna";

  // Qué filtros hay puestos, en el orden de las columnas (D-297). Se queda vacío casi siempre, y
  // entonces la barra no se pinta: una barra que sale siempre deja de leerse.
  const filtradas = columnasFiltradas(filters, cols.map((c) => c.key));
  const nombresFiltrados = filtradas.map((k) => {
    const col = cols.find((c) => c.key === k);
    return col ? (lang === "es" ? col.es : col.en) : k;
  });

  return (
    <>
    {/* Que se vea que hay un filtro puesto, y quitarlo de una (D-297). Lo pidió almacén: el filtro
        funcionaba, pero lo único que lo delataba era el ▾ de su cabecera en color, y en una tabla
        que se desplaza a lo ancho esa columna puede ni estar en pantalla. Se nombran las columnas
        filtradas, no solo cuántas, para saber dónde ir si se quiere ajustar en vez de limpiar. */}
    {filtradas.length > 0 && (
      <div className="filtros-puestos">
        <span>
          🔎 <b>{t("Filtered by", "Filtrado por")}:</b>{" "}
          {textoDeColumnas(nombresFiltrados, t("and", "y"), (n) => t(`${n} more`, `${n} más`))}
        </span>
        <button className="btn btn-ghost btn-sm" onClick={() => setFilters({})}
          title={t("Remove every column filter on this table", "Quitar todos los filtros de columna de esta tabla")}
        >✕ {t("Clear filters", "Limpiar filtros")}</button>
      </div>
    )}
    {/* Cabecera bloqueada y barra de arriba (D-398): la caja lleva alto propio (`tbl-caja`) para que el
        `sticky` del `th` tenga contra qué pegarse, y la barra de encima la mueve a lo ancho. Las dos van
        en un envoltorio porque Almacén pone la tabla en una rejilla con `gap`, que las separaba 10 px. */}
    <div className="tbl-con-barra">
    <BarraSuperior caja={cajaRef} />
    <div className="tbl-scroll tbl-fit orders-scroll tbl-caja" ref={cajaRef}>
      <table className="orders tbl-resize orders-responsive" style={anchoDeTabla([selectable ? 34 : 0, ...cols.map((c) => colw.widthOf(c.key)), columnaExtra ? columnaExtra.ancho : 0])} data-con-casilla={selectable || undefined}>
        <colgroup>
          {selectable && <col style={{ width: 34 }} />}
          {cols.map((c, i) => [
            <col key={c.key} style={{ width: colw.widthOf(c.key) }} />,
            i === extraTras && columnaExtra && <col key={columnaExtra.key} style={{ width: columnaExtra.ancho }} />,
          ])}
        </colgroup>
        <thead>
          <tr>
            {selectable && (
              <th>
                <input type="checkbox" checked={cabecera === "todas"}
                  ref={(el) => { if (el) el.indeterminate = cabecera === "algunas"; }}
                  onChange={() => onToggleAll?.(idsVisibles)} style={{ width: 15, height: 15 }} />
              </th>
            )}
            {cols.map((c, i) => {
              const activeCount = filters[c.key]?.size;
              const hasFilter = activeCount != null && activeCount > 0;
              // Dónde caería (D-661): la de destino le cede su sitio, así que la raya va del lado por el que entra.
              const cae = sobre === c.key && arrastrada ? (cols.findIndex((x) => x.key === arrastrada) < i ? " th-cae-detras" : " th-cae-delante") : "";
              return [
                <th
                  key={c.key}
                  data-col={c.key}
                  className={(arrastrada === c.key ? "th-arrastrada" : "") + cae || undefined}
                  onDragOver={seArrastra(c.key) ? (e) => { if (arrastrada && arrastrada !== c.key) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setSobre(c.key); } } : undefined}
                  onDragLeave={seArrastra(c.key) ? () => setSobre((s) => (s === c.key ? null : s)) : undefined}
                  onDrop={seArrastra(c.key) ? (e) => { e.preventDefault(); suelta(c.key); } : undefined}
                >
                  {/* The name and the ▾ open the same menu, with sorting and the filter (D-275).
                      The name used to sort straight away, and the filter was only the small ▾ next to it. */}
                  <div
                    className={seArrastra(c.key) ? "th-cell th-arrastrable" : "th-cell"}
                    ref={(el) => { if (el) celdaRefs.current.set(c.key, el); else celdaRefs.current.delete(c.key); }}
                    draggable={seArrastra(c.key) || undefined}
                    onDragStart={seArrastra(c.key) ? (e) => { e.dataTransfer.setData("text/plain", c.key); e.dataTransfer.effectAllowed = "move"; setOpenFilter(null); setArrastrada(c.key); } : undefined}
                    onDragEnd={seArrastra(c.key) ? () => { setArrastrada(null); setSobre(null); } : undefined}
                    title={seArrastra(c.key) ? t("Drag to move the column", "Arrastra para mover la columna") : undefined}
                  >
                    <button
                      className="th-sort"
                      onClick={(e) => { e.stopPropagation(); openFilterMenu(c.key); }}
                      title={t("Sort and filter", "Ordenar y filtrar")}
                    >
                      {lang === "es" ? c.es : c.en}
                      {sortKey === c.key && (sortDir === "asc" ? " ▲" : " ▼")}
                    </button>
                    <button
                      className={"th-filter-btn " + (hasFilter ? "on" : "")}
                      onClick={(e) => { e.stopPropagation(); openFilterMenu(c.key); }}
                      title={t("Sort and filter", "Ordenar y filtrar")}
                    >
                      ▾
                    </button>
                  </div>
                  {/* Drag to resize; double-click to reset this column. */}
                  <span className="col-resizer" title={t("Drag to change the width; double-click to reset", "Arrastra para cambiar el ancho; doble clic para restablecer")} onMouseDown={colw.startResize(c.key)} onDoubleClick={() => colw.resetCol(c.key)} />
                </th>,
                // La columna de la página (D-551): solo su nombre, sin menú de ordenar ni filtrar.
                i === extraTras && columnaExtra && (
                  <th key={columnaExtra.key}><div className="th-cell"><span className="th-sort">{lang === "es" ? columnaExtra.es : columnaExtra.en}</span></div></th>
                ),
              ];
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.length === 0 ? (
            <tr><td colSpan={totalDeColumnas} className="empty">{t("No rows match the current filters.", "Ninguna fila coincide con los filtros actuales.")}</td></tr>
          ) : (<>
            {padTop > 0 && <tr aria-hidden style={{ height: padTop }}><td colSpan={totalDeColumnas} style={{ padding: 0, border: 0 }} /></tr>}
            {itemsVirt.map((vi) => {
              const el = elementos[vi.index];
              if ("grupo" in el) {
                return (
              <tr key={el.clave} data-index={vi.index} ref={virt.measureElement} className="grupo-tienda">
                <td colSpan={totalDeColumnas}>{el.grupo.tienda || t("No store", "Sin tienda")} <span className="cnt">{el.grupo.filas.length}</span></td>
              </tr>
                );
              }
              const d = el.fila;
              return (
            <tr
              key={d.id}
              data-index={vi.index}
              ref={virt.measureElement}
              className={"clickable"
                + (isUrgent?.(d) ? " row-urgent" : "")
                // `con-casilla` = esta fila lleva casilla de selección. Lo usa la tarjeta del
                // teléfono para anclarla en la primera línea (D-298) y reservarle ese hueco solo
                // donde la hay: la vista del chofer no tiene casillas y no debe perder ancho.
                + (selectable ? " con-casilla" : "")
                + (collapsible && !expanded.has(d.id) ? " row-collapsed" : "")}
              data-elegida={selected?.has(d.id) || undefined}
              onClick={() => onOpen(d)}
            >
              {selectable && (
                <td className="sel-cell" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={!!selected?.has(d.id)} onChange={() => onToggle?.(d.id)} style={{ width: 15, height: 15 }} />
                </td>
              )}
              {cols.map((c, i) => [
                <td key={c.key} data-label={lang === "es" ? c.es : c.en} data-col={c.key} className={[c.key === "__id" ? (byInvoice ? "ordno ordno-drv" : "ordno") : "", c.pastillas ? "td-pastillas" : ""].filter(Boolean).join(" ") || undefined}>
                  {c.cell(d, ctx)}
                  {/* La acción de la fila ya va dentro de la celda, junto a la factura (D-572, `ctx.accion`). */}
                  {/* The chevron is only offered where the extra rows are
                      worth unfolding. On the invoice-led card the header
                      already carries stage, type, store, date, invoice and
                      order id — everything else is one tap away in the order
                      itself, so the chevron was a fourth line that opened
                      what nobody was asking for.
                      It stops the click, so expanding never opens the order. */}
                  {collapsible && !byInvoice && c.key === "__id" && (
                    <button
                      className="row-expand"
                      onClick={(e) => { e.stopPropagation(); toggleExpanded(d.id); }}
                      aria-expanded={expanded.has(d.id)}
                      title={expanded.has(d.id) ? t("Show less", "Ver menos") : t("Show details", "Ver detalles")}
                    >
                      {expanded.has(d.id) ? "▾" : "▸"}
                    </button>
                  )}
                </td>,
                // La celda de la página (D-551). El toque no abre la orden: es un control, no un dato.
                i === extraTras && columnaExtra && (
                  <td key={columnaExtra.key} data-label={lang === "es" ? columnaExtra.es : columnaExtra.en} onClick={(e) => e.stopPropagation()}>
                    {columnaExtra.celda(d)}
                  </td>
                ),
              ])}
            </tr>
              );
            })}
            {padBottom > 0 && <tr aria-hidden style={{ height: padBottom }}><td colSpan={totalDeColumnas} style={{ padding: 0, border: 0 }} /></tr>}
          </>)}
        </tbody>
      </table>
    </div>
    </div>
    {openFilter && menuAnchor && createPortal(
      (() => {
        const col = cols.find((c) => c.key === openFilter);
        if (!col) return null;
        return (
          <ColumnFilterMenu
            menuRef={menuRef}
            col={col}
            options={opcionesDelMenu}
            active={filters[openFilter]}
            orden={sortKey === openFilter ? sortDir : null}
            onOrdenar={(dir) => ordenar(openFilter, dir)}
            lang={lang}
            t={t}
            style={posicionDelMenu(menuAnchor, { ancho: window.innerWidth, alto: window.innerHeight })}
            onApply={(next) => {
              setFilters((f) => ({ ...f, [openFilter]: next }));
              setOpenFilter(null);
            }}
            onClear={() => {
              setFilters((f) => { const n = { ...f }; delete n[openFilter]; return n; });
              setOpenFilter(null);
            }}
            onClose={() => setOpenFilter(null)}
          />
        );
      })(),
      document.body,
    )}
    </>
  );
}

export { fmtMilitary };
