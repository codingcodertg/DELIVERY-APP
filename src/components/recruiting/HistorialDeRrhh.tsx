"use client";

import { mensajeDeErrorAlCargar } from "@/lib/mensaje-de-error";
import { useCallback, useEffect, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { MODO_DEMO } from "@/lib/recruiting/modo-demo";
import { listHistory } from "@/app/recruiting/actions/historial";
import { esDeEmpleado, etiquetaDeHistorial, resumenDelHistorial, type EntradaDeHistorial, type ResumenDelHistorial } from "@/lib/recruiting/historial";
import { fmtDateTime } from "@/lib/utils";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { KIND_FALTA_DE_VENTAS, detalleDeFalta, estaAnulada, etiquetaDeFalta, faltasDemo, puedeBorrarFalta } from "@/lib/faltas-de-ventas";
import { useData } from "@/lib/recruiting-data-provider";
import { BorrarFalta } from "@/components/BorrarFalta";
import { OrdenEnTarjeta } from "@/components/OrdenEnTarjeta";

/** Demo: unas faltas de ventas inventadas en el expediente, para ver cómo salen (sin base). */
function historialDemo(employeeId?: string): EntradaDeHistorial[] {
  if (!employeeId) return [];
  return faltasDemo().filter((f) => f.salesperson_id === "u-sales-1").map((f) => ({
    id: f.id, at: f.at, kind: KIND_FALTA_DE_VENTAS, employee_id: employeeId ?? null, employee_name: f.salesperson_name, asset_id: null, asset_text: null,
    actor_id: null, actor_name: f.reporter_name, reason: f.note, detail: detalleDeFalta(f), data: { ...f },
  }));
}

/** «Qué» de una falta de ventas: el tipo y la orden (se abre AQUÍ, en tarjeta). Borrada (368): tachada, con quién y por qué. */
function QueDeFalta({ e, lang, onOrden }: { e: EntradaDeHistorial; lang: "en" | "es"; onOrden: (id: string, etiqueta: string | null) => void }) {
  const d = e.data as Record<string, unknown>;
  const tipo = typeof d.fault_type === "string" ? etiquetaDeFalta(d.fault_type, lang) : "";
  const orden = typeof d.order_label === "string" ? d.order_label : null;
  const id = typeof d.delivery_id === "string" ? d.delivery_id : null;
  const borrada = estaAnulada(e);
  return (
    <span data-falta-de-ventas data-borrada={borrada ? "" : undefined}>
      <b style={borrada ? { textDecoration: "line-through", color: "var(--gray)" } : undefined}>📉 {etiquetaDeHistorial(e.kind, lang)}: {tipo}</b>
      {orden && <> · {id
        ? <button type="button" data-abrir-orden onClick={(ev) => { ev.stopPropagation(); onOrden(id, orden); }}
            style={{ background: "none", border: 0, padding: 0, color: "var(--blue)", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>#{orden}</button>
        : "#" + orden}</>}
      {borrada && (
        <span className="hint" style={{ display: "block", margin: 0, color: "var(--red)" }} data-falta-borrada>
          {lang === "es" ? "Borrada" : "Deleted"}{e.voided_by_name ? (lang === "es" ? " por " : " by ") + e.voided_by_name : ""}{e.voided_at ? " · " + fmtDateTime(e.voided_at) : ""}
          {e.voided_reason ? " — " + e.voided_reason : ""}
        </span>
      )}
    </span>
  );
}

/**
 * El historial de RR. HH. (D-734, migración 212) como tabla: cuándo, quién lo hizo, qué, a quién / qué activo, detalle
 * y motivo. Sin filtro es todo; con `employeeId` lo de esa persona; con `assetId` lo de ese correo o número. La tabla
 * es `<TablaEstandar>` (CLAUDE.md, docs/ESTANDAR-DE-TABLAS.md): ▾, ⚙, cabeceras que se mueven y anchos por persona.
 */
export function HistorialDeRrhh({ employeeId, assetId, recarga = 0, compacto = false, onResumen }: {
  employeeId?: string; assetId?: string; recarga?: number; compacto?: boolean;
  /** La ficha del empleado: el contador del título cerrado y si se abre sola (faltas solo para el admin). */
  onResumen?: (r: ResumenDelHistorial | null) => void;
}) {
  const { t, lang } = usePrefs();
  const { hub } = useData();
  // Borrar una falta de ventas puesta por error (368): solo el admin del hub (profiles.role), no el rol de RR. HH.
  const puedeBorrar = MODO_DEMO || puedeBorrarFalta(hub);
  const [borrando, setBorrando] = useState<EntradaDeHistorial | null>(null);
  const [orden, setOrden] = useState<{ id: string; etiqueta: string | null } | null>(null);
  const [rows, setRows] = useState<EntradaDeHistorial[] | null>(null);
  const [sinTabla, setSinTabla] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    // D-932: en el demo no hay historial de RR. HH. (vive en el servidor); la tabla sale vacía y no se llama a nada.
    if (MODO_DEMO) { setRows(historialDemo(employeeId)); setErr(null); return; }
    const r = await listHistory({ employeeId, assetId });
    if (!r.ok) { setSinTabla(r.sinTabla); setErr(r.sinTabla ? null : mensajeDeErrorAlCargar(r.message)); setRows([]); return; }
    setRows(r.rows); setErr(null);
  }, [employeeId, assetId]);
  useEffect(() => { void cargar(); }, [cargar, recarga]);
  useEffect(() => { onResumen?.(rows === null ? null : resumenDelHistorial(rows, { verFaltas: puedeBorrar })); }, [rows, puedeBorrar, onResumen]);

  if (rows === null) return <div className="hint">{t("Loading…", "Cargando…")}</div>;
  if (sinTabla) return <div className="hint" data-aviso="212">{t("Migration 212 is not applied yet: there is no HR history.", "Falta aplicar la migración 212: no hay historial todavía.")}</div>;
  if (err) return <div className="hint" style={{ color: "var(--red)" }}>{err}</div>;

  // Cada variante (todo / de un empleado / de un activo) tiene sus columnas: su propia vista guardada.
  const variante = employeeId ? "empleado" : assetId ? "activo" : "todo";
  const columnas: ColumnaEstandar<EntradaDeHistorial>[] = [
    { key: "cuando", en: "When", es: "Cuándo", ancho: 160, valor: (e) => e.at, celda: (e) => <span style={{ whiteSpace: "nowrap" }}>{fmtDateTime(e.at)}</span> },
    { key: "quien", en: "By", es: "Quién", ancho: 160, valor: (e) => e.actor_name ?? null },
    { key: "que", en: "What", es: "Qué", ancho: 170, envuelve: true, valor: (e) => etiquetaDeHistorial(e.kind, lang), celda: (e) => e.kind === KIND_FALTA_DE_VENTAS ? <QueDeFalta e={e} lang={lang} onOrden={(id, etiqueta) => setOrden({ id, etiqueta })} /> : <b>{etiquetaDeHistorial(e.kind, lang)}</b> },
    ...(employeeId ? [] : [{ key: "empleado", en: "Employee", es: "Empleado", ancho: 170, valor: (e: EntradaDeHistorial) => e.employee_name ?? (esDeEmpleado(e.kind) ? null : "") }]),
    ...(assetId ? [] : [{ key: "activo", en: "Asset", es: "Activo", ancho: 170, valor: (e: EntradaDeHistorial) => e.asset_text ?? null }]),
    ...(compacto ? [] : [{ key: "detalle", en: "Detail", es: "Detalle", ancho: 240, envuelve: true as const, valor: (e: EntradaDeHistorial) => e.detail ?? null }]),
    { key: "motivo", en: "Reason", es: "Motivo", ancho: 220, envuelve: true, valor: (e) => e.reason ?? null },
    ...(puedeBorrar && rows.some((e) => e.kind === KIND_FALTA_DE_VENTAS) ? [{ key: "borrar", en: "Delete", es: "Borrar", ancho: 90, valor: () => null,
      celda: (e: EntradaDeHistorial) => (e.kind === KIND_FALTA_DE_VENTAS && !estaAnulada(e)
        ? <button type="button" className="btn btn-ghost btn-sm" data-borrar-falta-boton title={t("Delete a sales fault reported by mistake", "Borrar una falta de ventas reportada por error")}
            onClick={(ev) => { ev.stopPropagation(); setBorrando(e); }} style={{ color: "var(--red)" }}>🗑️ {t("Delete", "Borrar")}</button>
        : null) }] : []),
  ];
  return (
    <div data-historial-de-rrhh={variante}>
      <TablaEstandar
        id={"rrhh-historial-" + variante + (compacto ? "-compacto" : "")}
        filas={rows}
        claveDe={(e) => e.id}
        vacio={t("Nothing yet.", "Nada todavía.")}
        columnas={columnas}
      />
      {borrando && (
        <BorrarFalta faltaId={borrando.id} resumen={`${borrando.employee_name ?? ""} · ${borrando.detail ?? ""}`} onCerrar={() => setBorrando(null)}
          onBorrada={(b) => {
            const id = borrando.id;
            setBorrando(null);
            // La fila se queda, marcada (borrado suave); se pinta ya sin esperar a recargar.
            setRows((rs) => (rs ?? []).map((r) => (r.id === id ? { ...r, ...b } : r)));
          }} />
      )}
      {orden && <OrdenEnTarjeta deliveryId={orden.id} etiqueta={orden.etiqueta} onCerrar={() => setOrden(null)} />}
    </div>
  );
}
