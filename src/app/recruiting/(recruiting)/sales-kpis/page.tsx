"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useData } from "@/lib/recruiting-data-provider";
import { usePrefs } from "@/lib/prefs";
import { MODO_DEMO } from "@/lib/recruiting/modo-demo";
import { mensajeDeError } from "@/lib/mensaje-de-error";
import { fmtDateTime } from "@/lib/utils";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { salesKpis, type KpisDeVentas } from "@/app/(app)/faltas-de-ventas-actions";
import { BorrarFalta } from "@/components/BorrarFalta";
import { OrdenEnTarjeta } from "@/components/OrdenEnTarjeta";
import { cuentaPorVendedor, direccionesDemo, direccionesIncorrectas, type DireccionIncorrecta } from "@/lib/direccion-incorrecta-ventas";
import {
  FAULT_TYPES, NOMBRES_DEMO, calculaKpis, detalleDeFalta, diaDe, enRango, etiquetaDeFalta, puedeBorrarFalta, faltasDemo, ordenesDemo, rangoPorDefecto, rangoValido,
  textoDeTendencia, type Falta, type FilaDeKpi,
} from "@/lib/faltas-de-ventas";

/**
 * «📉 Sales KPIs» (rama kpi-ventas, migración 365): una fila por vendedor con sus faltas reportadas en el rango (por
 * tipo), el total, faltas por cada 100 órdenes creadas en el rango y la tendencia contra el periodo anterior. Clic en
 * la fila: sus faltas en una tarjeta, con enlace a cada orden. SOLO el admin del hub (el servidor lo vuelve a mirar).
 * Interno: el vendedor no ve nada de esto ni recibe aviso.
 */
export default function SalesKpisPage() {
  const { hub } = useData();
  const { t, lang } = usePrefs();
  const [rango, setRango] = useState(rangoPorDefecto);
  const [tienda, setTienda] = useState("");
  const [datos, setDatos] = useState<KpisDeVentas | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abiertaId, setAbiertaId] = useState<string | null>(null);
  // Clic en «Dirección incorrecta (chofer)»: sus órdenes, en tarjeta, aquí mismo.
  const [direccionesDe, setDireccionesDe] = useState<FilaDeKpi | null>(null);
  // Borrar una falta puesta por error (368) y abrir su orden en tarjeta, encima de la tarjeta de la persona.
  const [borrando, setBorrando] = useState<Falta | null>(null);
  const [orden, setOrden] = useState<{ id: string; etiqueta: string | null } | null>(null);
  // Demo: las borradas viven en memoria (no hay base); al recargar la página vuelven.
  const [borradasDemo, setBorradasDemo] = useState<ReadonlySet<string>>(() => new Set());

  const carga = useCallback(() => {
    if (!rangoValido(rango.desde, rango.hasta)) { setError(t("Invalid date range.", "Rango de fechas inválido.")); return; }
    setError(null);
    if (MODO_DEMO) {
      const faltas = faltasDemo().filter((f) => !borradasDemo.has(f.id)), ordenes = ordenesDemo();
      const tiendas = [...new Set(ordenes.map((o) => o.store).filter((s): s is string => !!s))].sort();
      const direcciones = direccionesIncorrectas({ ...direccionesDemo(), desde: rango.desde, hasta: rango.hasta, tienda });
      setDatos({
        direcciones,
        filas: calculaKpis({ faltas, ordenes, desde: rango.desde, hasta: rango.hasta, tienda, nombres: NOMBRES_DEMO, direccionIncorrecta: cuentaPorVendedor(direcciones) }),
        faltas: faltas.filter((f) => enRango(diaDe(f.at), rango) && (!tienda || f.store === tienda)), tiendas,
      });
      return;
    }
    void salesKpis({ desde: rango.desde, hasta: rango.hasta, tienda: tienda || null })
      .then((r) => (r.ok ? setDatos(r) : setError(r.message)))
      .catch((e: unknown) => setError(mensajeDeError(e)));
  }, [rango, tienda, t, borradasDemo]);
  useEffect(() => { carga(); }, [carga]);

  const abierta = abiertaId ? datos?.filas.find((f) => f.personaId === abiertaId) ?? null : null;

  const columnas: ColumnaEstandar<FilaDeKpi>[] = useMemo(() => [
    { key: "nombre", en: "Salesperson", es: "Vendedor", ancho: 190, fija: true, valor: (f) => f.nombre, celda: (f) => <b>{f.nombre}</b> },
    { key: "total", en: "Faults", es: "Faltas", ancho: 80, numerico: true, clase: "num", valor: (f) => f.total,
      celda: (f) => <b style={{ color: f.total ? "var(--red)" : undefined }}>{f.total}</b> },
    { key: "ordenes", en: "Orders", es: "Órdenes", ancho: 80, numerico: true, clase: "num", valor: (f) => f.ordenes },
    { key: "por100", en: "Per 100 orders", es: "Por 100 órdenes", ancho: 120, numerico: true, clase: "num", valor: (f) => f.por100,
      celda: (f) => (f.por100 === null ? "—" : f.por100.toFixed(1)) },
    { key: "tendencia", en: "vs previous", es: "vs anterior", ancho: 120, numerico: true, valor: (f) => f.diferencia,
      celda: (f) => <span style={{ color: f.diferencia > 0 ? "var(--red)" : f.diferencia < 0 ? "var(--green)" : undefined }} title={t(`Previous period: ${f.totalAnterior}`, `Periodo anterior: ${f.totalAnterior}`)}>{textoDeTendencia(f, lang)}</span> },
    // 2026-12-14: lo reporta el CHOFER en la parada (no el expediente de RR. HH.): aparte, no suma a «Faltas» ni a la tendencia.
    { key: "dir_chofer", en: "Wrong address (driver)", es: "Dirección incorrecta (chofer)", ancho: 150, numerico: true, clase: "num", valor: (f) => f.direccionIncorrecta,
      celda: (f) => (f.direccionIncorrecta
        ? <button type="button" data-abrir-direcciones onClick={(e) => { e.stopPropagation(); setDireccionesDe(f); }}
            title={t("See the orders", "Ver las órdenes")}
            style={{ background: "none", border: 0, padding: 0, color: "var(--amber)", fontWeight: 700, textDecoration: "underline", cursor: "pointer", font: "inherit" }}>⚠ {f.direccionIncorrecta}</button>
        : <span className="hint">0</span>) },
    ...FAULT_TYPES.map((ft): ColumnaEstandar<FilaDeKpi> => ({
      key: "t_" + ft.id, en: ft.en, es: ft.es, ancho: 110, numerico: true, clase: "num", valor: (f) => f.porTipo[ft.id],
      celda: (f) => (f.porTipo[ft.id] ? <b>{f.porTipo[ft.id]}</b> : <span className="hint">0</span>),
    })),
  ], [lang, t]);

  if (!MODO_DEMO && (!hub || hub.role !== "admin")) {
    return <div className="card"><p className="hint">{t("Only a hub admin can see this.", "Solo un admin del hub puede ver esto.")}</p></div>;
  }

  const barra = (
    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }} data-filtros-kpi>
      <span className="hint" style={{ margin: 0 }}>{t("From", "Desde")}</span>
      <input type="date" style={{ width: "auto", margin: 0 }} value={rango.desde} max={rango.hasta} onChange={(e) => setRango((r) => ({ ...r, desde: e.target.value }))} />
      <span className="hint" style={{ margin: 0 }}>{t("to", "a")}</span>
      <input type="date" style={{ width: "auto", margin: 0 }} value={rango.hasta} min={rango.desde} onChange={(e) => setRango((r) => ({ ...r, hasta: e.target.value }))} />
      <select style={{ width: "auto", margin: 0 }} value={tienda} onChange={(e) => setTienda(e.target.value)} aria-label={t("Store", "Tienda")}>
        <option value="">{t("All stores", "Todas las tiendas")}</option>
        {(datos?.tiendas ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </div>
  );

  return (
    <div data-pagina="sales-kpis">
      <h1 style={{ margin: "0 0 4px" }}>📉 {t("Sales KPIs", "KPIs de ventas")}</h1>
      <p className="hint" style={{ marginTop: 0 }}>
        {t("Faults reported on orders, per salesperson. Internal — only admins see this; salespeople are never notified.",
          "Faltas reportadas en órdenes, por vendedor. Interno — solo lo ven los admin; al vendedor nunca se le avisa.")}
      </p>
      {error && <div className="hint" style={{ color: "var(--red)" }}>{error}</div>}
      {!datos && !error ? <div className="hint">{t("Loading…", "Cargando…")}</div> : (
        <TablaEstandar
          id="rrhh-sales-kpis"
          data-tabla="sales-kpis"
          filas={datos?.filas ?? []}
          claveDe={(f) => f.personaId}
          columnas={columnas}
          barra={barra}
          onFila={(f) => setAbiertaId(f.personaId)}
          ordenInicial={{ clave: "total", direccion: "desc" }}
          vacio={t("No faults or orders in this range.", "Sin faltas ni órdenes en este rango.")}
        />
      )}
      {abierta && datos && (
        <FaltasDeLaPersona fila={abierta} faltas={datos.faltas.filter((f) => f.salesperson_id === abierta.personaId)} onClose={() => setAbiertaId(null)}
          puedeBorrar={MODO_DEMO || puedeBorrarFalta(hub)} onBorrar={setBorrando} onOrden={(f) => f.delivery_id && setOrden({ id: f.delivery_id, etiqueta: f.order_label })} />
      )}
      {borrando && (
        <BorrarFalta faltaId={borrando.id} resumen={`${borrando.salesperson_name ?? ""} · ${detalleDeFalta(borrando, lang)}`} onCerrar={() => setBorrando(null)}
          onBorrada={() => {
            const id = borrando.id;
            setBorrando(null);
            if (MODO_DEMO) setBorradasDemo((s) => new Set([...s, id])); else carga();
          }} />
      )}
      {direccionesDe && datos && (
        <DireccionesDeLaPersona fila={direccionesDe} direcciones={datos.direcciones.filter((d) => d.salespersonId === direccionesDe.personaId)}
          onClose={() => setDireccionesDe(null)} onOrden={(d) => setOrden({ id: d.deliveryId, etiqueta: d.orderLabel })} />
      )}
      {orden && <OrdenEnTarjeta deliveryId={orden.id} etiqueta={orden.etiqueta} onCerrar={() => setOrden(null)} />}
    </div>
  );
}

function FaltasDeLaPersona({ fila, faltas, onClose, puedeBorrar, onBorrar, onOrden }: {
  fila: FilaDeKpi; faltas: Falta[]; onClose: () => void; puedeBorrar: boolean; onBorrar: (f: Falta) => void; onOrden: (f: Falta) => void;
}) {
  const { t, lang } = usePrefs();
  const columnas: ColumnaEstandar<Falta>[] = [
    { key: "cuando", en: "Reported", es: "Reportada", ancho: 150, valor: (f) => f.at, celda: (f) => <span style={{ whiteSpace: "nowrap" }}>{fmtDateTime(f.at)}</span> },
    { key: "tipo", en: "Fault", es: "Falta", ancho: 170, valor: (f) => etiquetaDeFalta(f.fault_type, lang), celda: (f) => <b>{etiquetaDeFalta(f.fault_type, lang)}</b> },
    { key: "orden", en: "Order", es: "Orden", ancho: 90, valor: (f) => f.order_label,
      // La orden se abre AQUÍ, en tarjeta (la ficha de Entregas), no en otra pestaña.
      celda: (f) => (f.order_label ? (f.delivery_id
        ? <button type="button" className="btn-link" data-abrir-orden onClick={(e) => { e.stopPropagation(); onOrden(f); }}
            style={{ background: "none", border: 0, padding: 0, color: "var(--blue)", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>#{f.order_label}</button>
        : "#" + f.order_label) : "—") },
    { key: "fecha", en: "Order date", es: "Fecha de la orden", ancho: 110, valor: (f) => f.order_date },
    { key: "cliente", en: "Customer", es: "Cliente", ancho: 150, valor: (f) => f.customer },
    { key: "tienda", en: "Store", es: "Tienda", ancho: 120, valor: (f) => f.store },
    { key: "quien", en: "Reported by", es: "Reportó", ancho: 140, valor: (f) => f.reporter_name },
    { key: "nota", en: "Note", es: "Nota", ancho: 240, envuelve: true, valor: (f) => f.note },
    ...(puedeBorrar ? [{ key: "borrar", en: "Delete", es: "Borrar", ancho: 90, valor: () => null,
      celda: (f: Falta) => (
        <button type="button" className="btn btn-ghost btn-sm" data-borrar-falta-boton title={t("Delete a fault reported by mistake", "Borrar una falta reportada por error")}
          onClick={(e) => { e.stopPropagation(); onBorrar(f); }} style={{ color: "var(--red)" }}>🗑️ {t("Delete", "Borrar")}</button>
      ) }] : []),
  ];
  return (
    <div className="overlay" data-faltas-de-la-persona onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="faltas-persona-titulo" style={{ maxWidth: 980, width: "min(980px, 96vw)" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h3 id="faltas-persona-titulo" style={{ margin: 0, flex: 1 }}>📉 {fila.nombre}</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        <p className="hint" style={{ marginTop: 4 }}>
          {t(`${fila.total} faults · ${fila.ordenes} orders · ${fila.por100 === null ? "—" : fila.por100.toFixed(1)} per 100 · ${textoDeTendencia(fila, "en")} vs previous`,
            `${fila.total} faltas · ${fila.ordenes} órdenes · ${fila.por100 === null ? "—" : fila.por100.toFixed(1)} por 100 · ${textoDeTendencia(fila, "es")} vs anterior`)}
        </p>
        {fila.direccionIncorrecta > 0 && (
          <p className="hint" style={{ marginTop: 0, color: "var(--amber)" }}>
            ⚠ {t(`${fila.direccionIncorrecta} orders with wrong address reported by the driver (counted apart, not in Faults).`,
              `${fila.direccionIncorrecta} órdenes con dirección incorrecta reportada por el chofer (se cuentan aparte, no en Faltas).`)}
          </p>
        )}
        <TablaEstandar id="rrhh-sales-kpis-persona" filas={faltas} claveDe={(f) => f.id} columnas={columnas} sinCaja
          ordenInicial={{ clave: "cuando", direccion: "desc" }} vacio={t("No faults in this range.", "Sin faltas en este rango.")} />
      </div>
    </div>
  );
}

/** Las órdenes con «⚠ Dirección incorrecta» reportada por el chofer asignado, de un vendedor, en el rango. */
function DireccionesDeLaPersona({ fila, direcciones, onClose, onOrden }: {
  fila: FilaDeKpi; direcciones: DireccionIncorrecta[]; onClose: () => void; onOrden: (d: DireccionIncorrecta) => void;
}) {
  const { t } = usePrefs();
  const columnas: ColumnaEstandar<DireccionIncorrecta>[] = [
    { key: "cuando", en: "Reported", es: "Reportada", ancho: 150, valor: (d) => d.at, celda: (d) => <span style={{ whiteSpace: "nowrap" }}>{fmtDateTime(d.at)}</span> },
    { key: "orden", en: "Order", es: "Orden", ancho: 90, valor: (d) => d.orderLabel,
      celda: (d) => <button type="button" data-abrir-orden onClick={(e) => { e.stopPropagation(); onOrden(d); }}
        style={{ background: "none", border: 0, padding: 0, color: "var(--blue)", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>#{d.orderLabel ?? "—"}</button> },
    { key: "fecha", en: "Order date", es: "Fecha de la orden", ancho: 110, valor: (d) => d.orderDate },
    { key: "cliente", en: "Customer", es: "Cliente", ancho: 160, valor: (d) => d.customer },
    { key: "tienda", en: "Store", es: "Tienda", ancho: 120, valor: (d) => d.store },
    { key: "chofer", en: "Driver", es: "Chofer", ancho: 140, valor: (d) => d.driverName },
  ];
  return (
    <div className="overlay" data-direcciones-de-la-persona onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="direcciones-persona-titulo" style={{ maxWidth: 860, width: "min(860px, 96vw)" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h3 id="direcciones-persona-titulo" style={{ margin: 0, flex: 1 }}>⚠ {fila.nombre}</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        <p className="hint" style={{ marginTop: 4 }}>
          {t(`${direcciones.length} orders where the assigned driver reported a wrong address. Click an order to open it.`,
            `${direcciones.length} órdenes en las que el chofer asignado reportó dirección incorrecta. Clic en una orden para abrirla.`)}
        </p>
        <TablaEstandar id="rrhh-sales-kpis-direcciones" filas={direcciones} claveDe={(d) => d.deliveryId} columnas={columnas} sinCaja
          onFila={onOrden} ordenInicial={{ clave: "cuando", direccion: "desc" }} vacio={t("No orders in this range.", "Sin órdenes en este rango.")} />
      </div>
    </div>
  );
}
