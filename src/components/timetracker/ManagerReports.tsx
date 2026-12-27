"use client";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { estadoDeTrabajo } from "@/lib/timetracker/trabajando-primero";
import { useData } from "@/lib/timetracker-data-provider";
import { getLang, useT } from "@/lib/timetracker/i18n";
import {
  APP_SETTINGS, LOCALE, breaksText, dateISO, fmtClock, fmtDT, fmtHM,
  money, periodEndISO, periodLabel, weekIsFinished, weekStartISO,
} from "@/lib/timetracker/helpers";
import { acumuladoDelAnio, htmlDelTalon, lineasDeNomina, lineasDelTalon, talonRemoto, type TalonDePago } from "@/lib/timetracker/talon-de-pago";
import { imprimeDocumento } from "@/lib/slip";
import type { Assignment, Employee, Payroll, PayrollAdjustment, Session } from "@/lib/timetracker/types";
import { sumaDeAjustes, totalConAjustes, totalPagado } from "@/lib/timetracker/total-de-nomina";
import { necesitaProyecto, nombreDeLinea, nombreDeSesion, tiendaYPuesto } from "@/lib/timetracker/tienda-y-puesto";
import { isOverlapError } from "@/lib/timetracker/overlap";
import { edicionDeSesion, horaLocal as hhmm, rangoLocal as fromRange, solicitudesPendientes } from "@/lib/timetracker/ajuste-de-sesion";
import { CAP_CLOSE_NOTE } from "@/lib/timetracker/live-session";
import { Modal } from "./Modal";
import { CapturasDeSesion } from "./CapturasDeSesion";
import { sesionesPorDia, type DiaDeSesiones } from "@/lib/timetracker/sesiones-por-dia";
import { TablaReducida } from "./TablaReducida";
import { useHandoffsDeNomina } from "./Handoff";
import { TablaEstandar } from "@/components/TablaEstandar";
import { telefonoEstandar } from "@/lib/recruiting/formato";
import { celdaSegura } from "@/lib/celda-segura";

// Ported (D-071) from timetracker-clean's manager/ManagerReports.jsx — the
// biggest and highest-stakes screen in the app: it computes and records
// real payroll. Translated as literally as possible, not redesigned, for
// the same reason as Track Time (D-066) — this logic has years of
// production bug-fixes already baked in.
//
// One real gap, not silently dropped: Excel/PDF export (lib/
// exportTimesheet.js) isn't ported. That's a separate library the original
// dynamically imports; CSV export (plain, no extra dependency) IS ported
// and covers the same data. Receipt printing (the browser's own print
// dialog) needs no library and IS ported as-is.
const paidAtMs = (b: Payroll | null) => (b && b.paidAt ? new Date(b.paidAt).getTime() : 0);
// Horas de entrada y salida, en la zona de la app (como las fechas de la tabla de tramos).
const horaCorta = (ms: number) => fmtDT(ms, { hour: "2-digit", minute: "2-digit" });
const diaCorto = (ms: number) => fmtDT(ms, { weekday: "short", month: "short", day: "numeric" });
function rangoDeSesion(s: Session): string {
  return `${s.startMs ? horaCorta(s.startMs) : "—"} – ${s.endMs ? horaCorta(s.endMs) : "—"}`;
}
function rangoDeDia(d: DiaDeSesiones): string {
  return `${d.primerInicio ? horaCorta(d.primerInicio) : "—"} – ${d.ultimoFin ? horaCorta(d.ultimoFin) : "—"}`;
}
// El `adjOf` que estuvo aquí —y la suma `total + ajustes` de los cinco sitios de abajo— se ha
// mudado a `total-de-nomina.ts` sin cambiarla, para que «Mi semana» responda la misma cifra que
// esta pantalla a la misma pregunta (C-2 de la auditoría del 2026-10-09, D-504).

/**
 * Informes y pago, ahora DENTRO de Nómina (D-164).
 *
 * Era una pestaña aparte de la barra, al lado de Nómina, y eran la misma pregunta partida en
 * dos: cuánto se le paga a quién por este periodo. Con dos pantallas separadas había que
 * mover dos calendarios y fiarse de que apuntaran al mismo sitio.
 *
 * El código no se ha reescrito al mudarlo —sigue siendo la traducción literal de
 * `manager/ManagerReports.jsx`, con años de correcciones dentro—. D-164 le dejó su propio
 * selector de periodo a conciencia, porque cambiar la fuente de la fecha en la misma tanda
 * que la mudanza "es como se rompe una nómina". Ese cambio es este, aparte y solo (D-190):
 * **la fecha llega por `period` (el `?period=` de la URL, un viernes) y aquí no hay
 * calendario.** Lo único que cambió es de dónde sale `week`; el cálculo es el mismo.
 */
export function ManagerReports({ period, soloUids = null, trabajando, enLista }: {
  period: string;
  /** Quién se ve con los filtros de Nómina (tienda, empleado); `null` = todos. */
  soloUids?: Set<string> | null;
  /** Quién trabaja ahora (verde en el nombre). Lo pone la pantalla de Nómina. */
  trabajando?: ReadonlySet<string>;
  /**
   * Lista única de Nómina (2026-11-25): en vez de dibujar su propia caja, entrega sus tres piezas para que la pantalla de
   * horas las coloque en UNA lista. `barra` = lo de arriba (periodo, exportar, totales); `bloques` = una persona cada
   * una, con su bloque tal como se dibuja hoy; `modales` = ajuste, recibo y capturas. Sin esta prop, dibuja la caja de siempre.
   * Ojo: los dos conjuntos de datos (este y el de horas) cargan al abrir Nómina; no hay caché nueva.
   */
  enLista?: (partes: {
    barra: React.ReactNode;
    bloques: { id: string; nombre: string; nodo: React.ReactNode; sesiones?: Session[] }[];
    modales: React.ReactNode;
    cargando: boolean;
    error: string | null;
  }) => React.ReactNode;
}) {
  const {
    me, allEmployees: users, allProjects: projects, allAssignments: assignments, allRequests, settings,
    sessionsSince, payrollsForWeek, insertSession, updateSession, removeSession,
    insertPayroll, updatePayroll, removePayroll, logAudit,
    paystubsForPeriod, paystubsForYear, insertPaystubs, removePaystubOfPayroll, tiendas,
  } = useData();
  const t = useT();
  const payPeriod = settings.payPeriod || "weekly";
  const week = period;
  const [sessions, setSessions] = useState<Session[]>([]);
  const [batches, setBatches] = useState<Payroll[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Qué día de qué grupo está desplegado (`gid|dia`), y la ventana de capturas abierta (si hay).
  const [diaAbierto, setDiaAbierto] = useState<string | null>(null);
  const [capturas, setCapturas] = useState<{ nombre: string; etiqueta: string; dia: string; sesiones: Session[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{ emp: Employee | undefined; batch: Payroll; lines: ReturnType<typeof calcLinesFor>["lines"]; adjustments: PayrollAdjustment[]; total: number } | null>(null);
  const adjTypes = settings.adjustmentTypes || ["Bonus", "Advance", "Deduction"];
  const [adjType, setAdjType] = useState(adjTypes[0]);
  const [adjAmount, setAdjAmount] = useState("");
  const [sa, setSa] = useState({ uid: "", type: adjTypes[0], amount: "" });
  // El formulario de ajuste suelto vive en una ventana (D-192), como los de D-187.
  const [ajusteAbierto, setAjusteAbierto] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [ed, setEd] = useState({ date: "", from: "", to: "" });
  // Un pago esperando confirmación porque la persona tiene solicitudes sin resolver en este periodo (por bloque).
  const [pagoEnEspera, setPagoEnEspera] = useState<{ gid: string; paga: () => void } | null>(null);
  function pagaOPregunta(uid: string, gid: string, paga: () => void) {
    if (solicitudesPendientes(allRequests, uid, start, end).length) setPagoEnEspera({ gid, paga });
    else paga();
  }
  const [addUid, setAddUid] = useState<string | null>(null);
  const [nadd, setNadd] = useState({ assignmentId: "", date: "", from: "", to: "" });

  const start = week, end = periodEndISO(week, payPeriod);
  useEffect(() => { sessionsSince(start, end).then(setSessions); }, [start, end, sessionsSince]);
  // Tras borrar una captura, la sesión pierde su tramo: se vuelven a leer para que los totales no mientan.
  function recargarSesiones() { sessionsSince(start, end).then(setSessions); }
  useEffect(() => { payrollsForWeek(week).then(setBatches); }, [week, payrollsForWeek]);

  const handoff = useHandoffsDeNomina(start, end, sessions);

  const uMap = new Map(users.map((u) => [u.id, u]));
  const pMap = new Map(projects.map((p) => [p.id, p]));
  const aMap = new Map(assignments.map((a) => [a.id, a]));

  // Las horas de un presencial sin proyecto salen bajo su tienda y su puesto (D-493), en la tabla,
  // el detalle, el CSV y el recibo; las de un remoto sin proyecto, «(deleted)» como siempre.
  const lang = getLang();
  const nombreDe = (a: Assignment | undefined, uid: string, sinProyecto: string) =>
    nombreDeLinea(a ? pMap.get(a.projectId)?.name : null, uMap.get(uid), lang, sinProyecto);
  const lugarDe = (a: Assignment | undefined, uid: string) => {
    const p = a ? pMap.get(a.projectId) : undefined;
    if (p) return p.location || "";
    const u = uMap.get(uid);
    return u && !necesitaProyecto(u) ? u.tienda ?? "" : "";
  };

  const drafts = batches.filter((b) => b.draft);
  const draftMap = new Map(drafts.map((d) => [d.employeeUid, d]));
  const realBatches = batches.filter((b) => !b.draft);
  const batchMap = new Map(realBatches.map((b) => [b.id, b]));

  // La aritmética de las líneas vive en `talon-de-pago.ts` (D-538), movida sin cambiarla: el talón
  // del remoto y esta pantalla calculan con la misma función.
  function calcLinesFor(sess: Session[]) {
    return lineasDeNomina(sess, aMap, pMap);
  }

  // Con los filtros de Nómina (tienda, empleado), solo cuentan las sesiones de quien se ve.
  const weekSessions = sessions.filter((s) => (s.date ?? "") >= start && (s.date ?? "") <= end && (!soloUids || soloUids.has(s.employeeUid)));
  const byEmp = new Map<string, Map<string, Session[]>>();
  weekSessions.forEach((s) => {
    const bk = s.payrollId || "live";
    if (!byEmp.has(s.employeeUid)) byEmp.set(s.employeeUid, new Map());
    const g = byEmp.get(s.employeeUid)!;
    if (!g.has(bk)) g.set(bk, []);
    g.get(bk)!.push(s);
  });
  const draftUids = drafts.filter((d) => (d.adjustments || []).length).map((d) => d.employeeUid).filter((u) => !soloUids || soloUids.has(u));
  const allUids = Array.from(new Set([...Array.from(byEmp.keys()), ...draftUids]));
  let grandPay = 0, grandSec = 0;
  byEmp.forEach((groups) => groups.forEach((sess) => { const c = calcLinesFor(sess); grandPay += c.pay; grandSec += c.sec; }));

  // Devuelve si salió bien, para que la ventana se cierre solo con éxito (D-192). Es el
  // único cambio en esta función; lo que guarda y dónde es lo mismo.
  async function addAdjustment(uid: string, type: string, amount: string): Promise<boolean> {
    if (!uid || !type || amount === "") return false;
    const emp = uMap.get(uid);
    const draft = draftMap.get(uid);
    const list = [...(draft ? draft.adjustments || [] : []), { label: type, amount: Number(amount) }];
    try {
      if (draft) await updatePayroll(draft.id, { adjustments: list });
      else await insertPayroll({ employeeUid: uid, employeeName: emp ? emp.fullName : "", weekOf: week, draft: true, paid: false, adjustments: list });
      await logAudit("Adjustment added", (emp ? emp.fullName : "") + " · " + type + " " + money(Number(amount)));
      payrollsForWeek(week).then(setBatches);
      return true;
    } catch (e) { const err = e as { message?: string } | null; alert(t("mgr.rep.addFail", { e: err?.message || "unknown error" })); return false; }
  }
  // Los tres tipos por defecto se enseñan traducidos; uno configurado por la empresa en
  // Ajustes se enseña tal cual. Lo que se GUARDA es siempre el valor, no el rótulo.
  const tipoLabel = (ty: string) =>
    ty === "Bonus" ? t("mgr.rep.typeBonus") : ty === "Advance" ? t("mgr.rep.typeAdvance") : ty === "Deduction" ? t("mgr.rep.typeDeduction") : ty;
  async function removeAdjustment(uid: string, idx: number) {
    const draft = draftMap.get(uid);
    if (!draft) return;
    const list = (draft.adjustments || []).filter((_, i) => i !== idx);
    try { await updatePayroll(draft.id, { adjustments: list }); payrollsForWeek(week).then(setBatches); }
    catch (e) { const err = e as { message?: string } | null; alert(t("mgr.rep.removeFail", { e: err?.message || "unknown error" })); }
  }
  async function markPaid(uid: string, sess: Session[], pay: number) {
    const draft = draftMap.get(uid);
    const adjustments = draft ? draft.adjustments || [] : [];
    if (!sess.length && !adjustments.length) return;
    setBusy(true);
    try {
      const emp = uMap.get(uid);
      const first = sess[0] ? aMap.get(sess[0].assignmentId ?? "") : undefined;
      const method = (first && first.paymentMethod) || (emp && emp.payMethod) || "";
      const row = await insertPayroll({
        employeeUid: uid, employeeName: emp ? emp.fullName : "", weekOf: week,
        total: Number(pay.toFixed(2)), adjustments, method: method || null, paid: true,
        paidAt: new Date().toISOString(), paidBy: me.id, sessionCount: sess.length, draft: false,
      });
      if (sess.length) await Promise.all(sess.map((s) => updateSession(s.id, { payrollId: row.id })));
      if (draft) await removePayroll(draft.id);
      // La foto del talón (D-538), en el mismo momento del pago. Si no se pudiera guardar, el pago
      // ya está hecho y no se deshace por esto: «🧾 Talón» la construye con el lote al imprimirla.
      try { await insertPaystubs([talonDelLote(uid, row, sess).talon]); }
      catch (e) { console.warn("paystub snapshot not saved", e); }
      await logAudit("Marked paid", (emp ? emp.fullName : "") + " · " + money(totalConAjustes(Number(pay.toFixed(2)), adjustments)));
      sessionsSince(start, end).then(setSessions);
      payrollsForWeek(week).then(setBatches);
    } catch (e) { const err = e as { message?: string } | null; alert(t("mgr.rep.paidFail", { e: err?.message || "unknown error" })); }
    finally { setBusy(false); }
  }
  async function toggleBatch(b: Payroll) {
    try {
      await updatePayroll(b.id, { paid: !b.paid, paidAt: b.paid ? null : new Date().toISOString() });
      await logAudit(b.paid ? "Marked unpaid" : "Marked paid", (b.employeeName || "") + " · " + money(b.total || 0));
      payrollsForWeek(week).then(setBatches);
    } catch (e) { const err = e as { message?: string } | null; alert(t("mgr.rep.updateFail", { e: err?.message || "unknown error" })); }
  }
  async function reopen(b: Payroll, sess: Session[]) {
    if (!confirm(t("mgr.rep.reopenConfirm"))) return;
    setBusy(true);
    try {
      if (sess.length) await Promise.all(sess.map((s) => updateSession(s.id, { payrollId: null })));
      // Un lote que se reabre nunca fue definitivo: su talón se va con él (D-538).
      await removePaystubOfPayroll(b.id);
      await removePayroll(b.id);
      await logAudit("Payment reopened", b.employeeName || "");
      sessionsSince(start, end).then(setSessions);
      payrollsForWeek(week).then(setBatches);
    } catch (e) { const err = e as { message?: string } | null; alert(t("mgr.rep.reopenFail", { e: err?.message || "unknown error" })); }
    finally { setBusy(false); }
  }

  /** Lo que se pagaría con las horas escritas, antes de guardar: el rango menos el almuerzo, las pausas y lo inactivo. */
  function lineaDePago(x: Session) {
    if (!ed.from || !ed.to) return null;
    const { cambia, desglose: d } = edicionDeSesion(x, ed);
    const min = (s: number) => Math.round(s / 60);
    const partes = [
      t("mgr.rep.rangeOf", { h: (d.rango / 3600).toFixed(2) }),
      ...(d.almuerzo ? [t("mgr.rep.lessLunch", { m: min(d.almuerzo) })] : []),
      ...(d.pausas ? [t("mgr.rep.lessBreaks", { m: min(d.pausas) })] : []),
      ...(d.inactivo ? [t("mgr.rep.lessIdle", { m: min(d.inactivo) })] : []),
    ];
    return (
      <span className="small muted" data-pago-de-la-edicion>
        <b>{t("mgr.rep.willPay", { h: (d.pagado / 3600).toFixed(2) })}</b> ({partes.join(" − ")}){cambia ? "" : " · " + t("mgr.rep.noChange")}
      </span>
    );
  }
  async function saveEditEntry(x: Session) {
    if (!ed.from || !ed.to) return;
    const r = edicionDeSesion(x, ed);
    // Abrir y guardar sin tocar las horas no puede cambiar lo que se paga (ni escribir nada).
    if (!r.cambia) { setEditId(null); return; }
    try {
      await updateSession(x.id, { ...r.patch, weekOf: weekStartISO(ed.date), source: "adjusted" });
      await logAudit("Entry adjusted", (uMap.get(x.employeeUid)?.fullName || "") + " · " + ed.date + " · " + ed.from + "-" + ed.to + " · " + (r.pagadoSegundos / 3600).toFixed(2) + "h");
      setEditId(null);
      sessionsSince(start, end).then(setSessions);
    } catch (e) {
      // 082: el tramo pisa otro ya fichado. Decirlo, no soltar el error de Postgres.
      if (isOverlapError(e)) { alert(t("track.overlap")); return; }
      const err = e as { message?: string } | null; alert(t("mgr.rep.saveFail", { e: err?.message || "unknown error" }));
    }
  }
  async function addManualEntry(uid: string) {
    const emp = uMap.get(uid);
    // Al presencial no se le pide proyecto (D-493): sin elegir, la entrada va a su tienda y su puesto.
    if ((!nadd.assignmentId && necesitaProyecto(emp)) || !nadd.from || !nadd.to) { alert(t("mgr.rep.addPrompt")); return; }
    const a = nadd.assignmentId ? aMap.get(nadd.assignmentId) : undefined;
    if (nadd.assignmentId && !a) return;
    const d = fromRange(nadd.date, nadd.from, nadd.to);
    try {
      await insertSession({
        employeeUid: uid, employeeName: emp ? emp.fullName : "", projectId: a ? a.projectId : null, assignmentId: a ? a.id : null,
        memo: "[Manual]", weekOf: weekStartISO(nadd.date), date: nadd.date, startMs: d.startMs, endMs: d.endMs,
        durationSeconds: d.durationSeconds, activeSeconds: 0, keystrokes: 0, clicks: 0, lunchSeconds: 0, breakSeconds: 0,
        breakEvents: [], manual: true, source: "manual", isLive: false,
      });
      await logAudit("Entry added (manual)", (emp ? emp.fullName : "") + " · " + nadd.date + " · " + nadd.from + "-" + nadd.to);
      setAddUid(null); setNadd({ assignmentId: "", date: "", from: "", to: "" });
      sessionsSince(start, end).then(setSessions);
    } catch (e) {
      if (isOverlapError(e)) { alert(t("track.overlap")); return; }
      const err = e as { message?: string } | null; alert("Could not add: " + (err?.message || "unknown error"));
    }
  }
  async function deleteEntry(s: Session) {
    if (!confirm(t("mgr.rep.delEntryConfirm"))) return;
    try { await removeSession(s.id); }
    catch (e) { const err = e as { message?: string } | null; alert(t("mgr.rep.removeFail", { e: err?.message || "unknown error" })); return; }
    await logAudit("Entry deleted", (uMap.get(s.employeeUid)?.fullName || "") + " · " + s.date);
    sessionsSince(start, end).then(setSessions);
  }

  const csvEscape = (v: unknown) => { const s = String(typeof v === "string" ? celdaSegura(v) : v == null ? "" : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function exportCSV() {
    const rows: unknown[][] = [["Employee", "Group", "Status", "Project", "Location", "Hours", "Regular h", "OT h", "Pay", "Adjustments", "Group total", "Method", "Week"]];
    empIds.forEach((uid) => {
      const emp = uMap.get(uid);
      const groups = new Map(byEmp.get(uid) ?? []);
      if (!groups.has("live")) groups.set("live", []);
      groups.forEach((sess, k) => {
        const b = k === "live" ? null : batchMap.get(k) ?? null;
        const { lines, pay } = calcLinesFor(sess);
        const adjs = b ? b.adjustments || [] : draftMap.get(uid) ? draftMap.get(uid)!.adjustments || [] : [];
        const adj = sumaDeAjustes(adjs);
        const status = b ? (b.paid ? "Paid" : "Closed-unpaid") : "Open";
        const total = b ? totalPagado(b) : totalConAjustes(pay, adjs);
        lines.forEach((l) => {
          rows.push([emp ? emp.fullName : "", b ? "Payment" : "Current", status, nombreDe(l.a, uid, "(deleted)"), lugarDe(l.a, uid), (l.g.sec / 3600).toFixed(2), l.calc.reg.toFixed(2), l.calc.ot.toFixed(2), l.calc.pay.toFixed(2), adj.toFixed(2), total.toFixed(2), (b && b.method) || "", periodLabel(week, payPeriod)]);
        });
        adjs.forEach((ad) => rows.push([emp ? emp.fullName : "", b ? "Payment" : "Current", status, ad.label, "", "", "", "", ad.amount, "", "", (b && b.method) || "", periodLabel(week, payPeriod)]));
      });
    });
    const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "timesheet_" + week + ".csv";
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  function openReceipt(uid: string, b: Payroll, sess: Session[]) {
    const emp = uMap.get(uid);
    const { lines, pay } = calcLinesFor(sess);
    const adjs = b.adjustments || [];
    // Aquí la base es `b.total || pay` —no `|| 0`—: el recibo de un lote sin total cae en las
    // horas calculadas. Se conserva tal cual; lo único compartido es la suma de los ajustes.
    setReceipt({ emp, batch: b, lines, adjustments: adjs, total: totalConAjustes(b.total || pay, adjs) });
  }

  // ---- Talón de pago del remoto (D-538) ----
  const empresa = {
    name: settings.companyName, address: settings.companyAddress, phone: settings.companyPhone,
    taxId: settings.companyTaxId, email: settings.companyEmail, currency: settings.currency,
  };
  /** El talón de un lote pagado, con sus líneas recalculadas de las sesiones del lote. */
  function talonDelLote(uid: string, b: Payroll, sess: Session[]) {
    const lineas = lineasDelTalon(calcLinesFor(sess).lines, (l) => nombreDe(l.a, uid, "(deleted)"));
    const payDate = dateISO(b.paidAt ? new Date(b.paidAt) : new Date());
    return talonRemoto(b, lineas, { periodEnd: periodEndISO(b.weekOf || week, payPeriod), payDate });
  }
  /**
   * Imprime el talón GUARDADO del lote. Un lote pagado antes de que existieran los talones no tiene
   * foto: se construye con el lote y sus sesiones, se guarda, y desde entonces es esa.
   */
  async function printStub(uid: string, b: Payroll, sess: Session[]) {
    setBusy(true);
    try {
      let stub: TalonDePago | undefined = (await paystubsForPeriod(b.weekOf || week)).find((s) => s.payrollId === b.id);
      if (!stub) {
        const nuevo = talonDelLote(uid, b, sess);
        if (!nuevo.cuadra) alert(t("mgr.stub.mismatch"));
        await insertPaystubs([nuevo.talon]);
        stub = (await paystubsForPeriod(b.weekOf || week)).find((s) => s.payrollId === b.id) ?? nuevo.talon;
      }
      const year = Number(stub.periodStart.slice(0, 4));
      const delAnio = await paystubsForYear(year, [uid]);
      const acumulado = acumuladoDelAnio(stub.id && delAnio.some((s) => s.id === stub!.id) ? delAnio : [...delAnio, stub], uid, year, stub.periodStart);
      imprimeDocumento(htmlDelTalon(stub, empresa, acumulado, lang), () => alert(t("mgr.stub.printFail")));
    } catch (e) { const err = e as { message?: string } | null; alert(t("mgr.stub.fail", { e: err?.message || "unknown error" })); }
    finally { setBusy(false); }
  }

  // Abre la ventana de capturas de un día o de una sesión: la etiqueta dice cuál, y `dia` es con qué día abre.
  function abrirCapturas(uid: string, sesiones: Session[], etiqueta: string, dia: string) {
    setCapturas({ nombre: uMap.get(uid)?.fullName ?? "—", etiqueta, dia, sesiones });
  }

  function renderGroup(uid: string, key: string, sess: Session[]) {
    const b = key === "live" ? null : batchMap.get(key) ?? null;
    const orphan = key !== "live" && !batchMap.get(key);
    const { lines, pay, sec } = calcLinesFor(sess);
    const adjs = b ? b.adjustments || [] : (key === "live" && draftMap.get(uid) ? draftMap.get(uid)!.adjustments || [] : []);
    const adjTotal = sumaDeAjustes(adjs);
    const total = b ? totalPagado(b) : totalConAjustes(pay, adjs);
    const paid = b ? b.paid : false;
    const gid = uid + "__" + key;
    const when = b && paidAtMs(b) ? fmtDT(paidAtMs(b), { day: "2-digit", month: "short" }) : "";
    // 372: una fila web viva puede llevar horas sin latido (iPhone) y su duración guardada va atrasada: no se paga
    // hasta que se pare (Stop o el tope de 10 h). Pagarla además bloquearía su Stop (RLS: payroll_id is null).
    const hayViva = !b && sess.some((s) => s.isLive);
    const canPay = (sec > 0 || adjs.length > 0) && !hayViva;
    return (
      <div key={gid} className="box" style={{ marginTop: 10 }}>
        <div className="between">
          <div>
            <div style={{ fontWeight: 700 }}>
              {b ? t("mgr.rep.payment") + (when ? " · " + when : "") : orphan ? t("mgr.rep.orphan") : t("mgr.rep.current")}{" "}
              {b ? (paid ? <span className="pill on" style={{ marginLeft: 4 }}>{t("mgr.rep.paid")}</span> : <span className="pill wait" style={{ marginLeft: 4 }}>{t("mgr.rep.closedUnpaid")}</span>) : <span className="pill wait" style={{ marginLeft: 4 }}>{t("mgr.rep.open")}</span>}
            </div>
            <div className="small muted">{(sec / 3600).toFixed(2)} h ({fmtHM(sec)}) · {money(total)}{adjTotal ? t("mgr.rep.inclAdj") : ""}{b && b.method ? " · " + b.method : ""}</div>
          </div>
          <div className="row">
            {!b && <button className="btn-ok btn-sm" disabled={busy || !canPay} title={hayViva ? t("mgr.rep.liveNoPay") : undefined} onClick={() => pagaOPregunta(uid, gid, () => void markPaid(uid, sess, pay))}>{t("mgr.rep.markPaid")}</button>}
            {b && <button className={paid ? "btn-ghost btn-sm" : "btn-ok btn-sm"} onClick={() => (b.paid ? void toggleBatch(b) : pagaOPregunta(uid, gid, () => void toggleBatch(b)))}>{paid ? t("mgr.rep.markUnpaid") : t("mgr.rep.markPaid")}</button>}
            {b && <button className="btn-ghost btn-sm" onClick={() => openReceipt(uid, b, sess)}>{t("mgr.rep.receipt")}</button>}
            {b && b.paid && <button className="btn-ghost btn-sm" disabled={busy} onClick={() => printStub(uid, b, sess)}>{t("mgr.stub.btn")}</button>}
            {b && <button className="btn-ghost btn-sm" disabled={busy} onClick={() => reopen(b, sess)}>{t("mgr.rep.reopen")}</button>}
            {sec > 0 && <button className="btn-ghost btn-sm" onClick={() => setExpanded(expanded === gid ? null : gid)}>{expanded === gid ? t("common.hide") : t("mgr.rep.detail")}</button>}
          </div>
        </div>
        {pagoEnEspera?.gid === gid && (
          <div className="banner warn" role="alert" style={{ marginTop: 10 }}>
            {t("mgr.rep.pendingBeforePay", { who: uMap.get(uid)?.fullName ?? "—", n: solicitudesPendientes(allRequests, uid, start, end).length })}
            <div className="row" style={{ marginTop: 8 }}>
              <Link className="btn btn-sm" href="/timetracker/team-requests">{t("mgr.rep.seeRequests")}</Link>
              <button className="btn-ghost btn-sm" disabled={busy} onClick={() => { const { paga } = pagoEnEspera; setPagoEnEspera(null); paga(); }}>{t("mgr.rep.payAnyway")}</button>
              <button className="btn-ghost btn-sm" onClick={() => setPagoEnEspera(null)}>{t("common.cancel")}</button>
            </div>
          </div>
        )}

        {lines.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {/* Una tabla por grupo (cada una con su id, para que no se pisen las vistas guardadas). */}
            <TablaEstandar id={`tt-informes-lineas-${gid}`} sinCaja claveDe={(l) => l.aid} filas={lines}
              columnas={[
                { key: "proyecto", en: t("mgr.rep.colProject"), es: t("mgr.rep.colProject"), ancho: 220, valor: (l) => nombreDe(l.a, uid, "(deleted)") },
                { key: "horas", en: t("mgr.rep.colHours"), es: t("mgr.rep.colHours"), ancho: 110, numerico: true, valor: (l) => l.g.sec / 3600, celda: (l) => (l.g.sec / 3600).toFixed(2) },
                { key: "regular", en: t("mgr.rep.colRegular"), es: t("mgr.rep.colRegular"), ancho: 110, numerico: true, valor: (l) => l.calc.reg, celda: (l) => l.calc.reg.toFixed(2) },
                { key: "extra", en: t("mgr.rep.colOT"), es: t("mgr.rep.colOT"), ancho: 110, numerico: true, valor: (l) => l.calc.ot, celda: (l) => l.calc.ot.toFixed(2) },
                { key: "pago", en: t("mgr.rep.colPay"), es: t("mgr.rep.colPay"), ancho: 120, numerico: true, valor: (l) => l.calc.pay, celda: (l) => money(l.calc.pay) },
              ]} />
          </div>
        )}

        <div style={{ marginTop: 8 }}>
          {adjs.map((ad, i) => (
            <div key={i} className="row between" style={{ padding: "2px 0" }}>
              <span className="small">{Number(ad.amount) < 0 ? "➖" : "➕"} {ad.label}</span>
              <span className="small nowrap">{money(ad.amount)} {!b && <button className="btn-danger btn-sm" style={{ padding: "1px 6px", marginLeft: 6 }} onClick={() => removeAdjustment(uid, i)}>×</button>}</span>
            </div>
          ))}
          {key === "live" && (
            <div className="row" style={{ marginTop: 6 }}>
              <select value={adjType} onChange={(e) => setAdjType(e.target.value)} style={{ flex: 1, minWidth: 110 }}>
                {adjTypes.map((ty) => <option key={ty} value={ty}>{tipoLabel(ty)}</option>)}
              </select>
              <input type="number" step="any" placeholder={t("mgr.rep.amountPh")} value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} style={{ flex: 1, minWidth: 90 }} />
              <button className="btn-ghost btn-sm" onClick={() => { addAdjustment(uid, adjType, adjAmount); setAdjAmount(""); }}>{t("common.add")}</button>
            </div>
          )}
          {adjTotal !== 0 && <div className="right small" style={{ marginTop: 4 }}>{t("mgr.rep.summary", { h: money(b ? b.total || 0 : pay), a: money(adjTotal), tot: money(total) })}</div>}
        </div>

        {!b && (
          <div style={{ marginTop: 8 }}>
            {addUid === uid ? (
              <div className="box">
                <div className="small muted" style={{ marginBottom: 6 }}>{t("mgr.rep.addEntryTitle")}</div>
                <div className="row">
                  <select value={nadd.assignmentId} onChange={(e) => setNadd((p) => ({ ...p, assignmentId: e.target.value }))} style={{ flex: 2, minWidth: 130 }}>
                    <option value="">{necesitaProyecto(uMap.get(uid)) ? t("mgr.rep.projectOpt") : t("mgr.rep.inhouseOpt", { label: tiendaYPuesto(uMap.get(uid)!, lang) })}</option>
                    {assignments.filter((x) => x.employeeUid === uid).map((x) => <option key={x.id} value={x.id}>{pMap.get(x.projectId) ? pMap.get(x.projectId)!.name : "(deleted)"}</option>)}
                  </select>
                  <input type="date" value={nadd.date} onChange={(e) => setNadd((p) => ({ ...p, date: e.target.value }))} style={{ flex: 1, minWidth: 120 }} />
                  <input type="time" value={nadd.from} onChange={(e) => setNadd((p) => ({ ...p, from: e.target.value }))} style={{ width: "auto" }} />
                  <input type="time" value={nadd.to} onChange={(e) => setNadd((p) => ({ ...p, to: e.target.value }))} style={{ width: "auto" }} />
                  <button className="btn-ok btn-sm" onClick={() => addManualEntry(uid)}>{t("common.add")}</button>
                  <button className="btn-ghost btn-sm" onClick={() => setAddUid(null)}>{t("common.cancel")}</button>
                </div>
              </div>
            ) : (
              <button className="btn-ghost btn-sm" onClick={() => { setAddUid(uid); setNadd({ assignmentId: "", date: dateISO(new Date()), from: "", to: "" }); }}>{t("mgr.rep.addEntry")}</button>
            )}
          </div>
        )}

        {expanded === gid && sec > 0 && (
          <div style={{ marginTop: 6 }}>
            {/* Una fila por día (sesionesPorDia). Al desplegar el día, sus sesiones: la tabla de tramos de siempre. */}
            <TablaReducida id={`tt-informes-dias-${gid}`} claveDe={(d) => d.dia}
              filas={sesionesPorDia(sess)}
              columnas={[
                { key: "dia", en: t("mgr.rep.colDay"), es: t("mgr.rep.colDay"), ancho: 170, celda: (d) => <span className="small nowrap">{d.primerInicio ? diaCorto(d.primerInicio) : "—"}</span> },
                { key: "entrada", en: t("mgr.rep.colInOut"), es: t("mgr.rep.colInOut"), ancho: 230, celda: (d) => (
                  <span className="small nowrap">
                    {rangoDeDia(d)}
                    {d.sesiones.length > 1 && <span className="pill wait" style={{ marginLeft: 6 }} data-sesiones-del-dia={d.sesiones.length}>{t("mgr.rep.sessions", { n: d.sesiones.length })}</span>}
                  </span>
                ) },
                { key: "duracion", en: t("mgr.rep.colDuration"), es: t("mgr.rep.colDuration"), ancho: 110, numerico: true, celda: (d) => <span className="small nowrap">{fmtClock(d.segundos)}</span> },
                ...(handoff.hay ? [{ key: "handoff", en: t("handoff.btn"), es: t("handoff.btn"), ancho: 230, celda: (d: DiaDeSesiones) => handoff.celda(uid, d.dia) }] : []),
              ]}
              acciones={(d) => (
                <>
                  <button className="btn-ghost btn-sm" title={t("mgr.rep.capturas")} data-capturas-del-dia={d.dia}
                    onClick={() => abrirCapturas(uid, d.sesiones, `${diaCorto(d.primerInicio)} · ${rangoDeDia(d)}`, d.dia)}>🖥</button>{" "}
                  <button className="btn-ghost btn-sm" onClick={() => setDiaAbierto(diaAbierto === `${gid}|${d.dia}` ? null : `${gid}|${d.dia}`)}>
                    {diaAbierto === `${gid}|${d.dia}` ? t("common.hide") : t("mgr.rep.detail")}
                  </button>
                </>
              )}
              anchoDeAcciones={190}
              subFila={(d) => (diaAbierto !== `${gid}|${d.dia}` ? null : (
            // Forma reducida (TablaReducida): cada tramo se edita en su propia fila, así que sin ▾.
            <TablaReducida id={`tt-informes-detalle-${gid}`} claveDe={(s) => s.id}
              filas={d.sesiones}
              columnas={[
                { key: "dia", en: t("mgr.rep.colInOut"), es: t("mgr.rep.colInOut"), ancho: 170, celda: (s) => (editId === s.id
                  ? <input type="date" value={ed.date} onChange={(e) => setEd((p) => ({ ...p, date: e.target.value }))} style={{ padding: "4px 6px" }} />
                  : <span className="small nowrap">{rangoDeSesion(s)}</span>) },
                { key: "proyecto", en: t("mgr.rep.colProject"), es: t("mgr.rep.colProject"), ancho: 180, celda: (s) => (
                  <span className="small">{nombreDeSesion(s.projectId, s.projectId ? pMap.get(s.projectId)?.name : null, uMap.get(s.employeeUid), lang, { sinProyecto: t("track.sinProyecto"), eliminado: "—" }, tiendas.find((x) => x.id === s.storeId)?.name ?? null)}</span>
                ) },
                { key: "nota", en: t("mgr.rep.colNote"), es: t("mgr.rep.colNote"), ancho: 260, envuelve: true, celda: (s) => (editId === s.id
                  ? <div className="row small"><input type="time" value={ed.from} onChange={(e) => setEd((p) => ({ ...p, from: e.target.value }))} style={{ padding: "4px 6px", width: "auto" }} /><input type="time" value={ed.to} onChange={(e) => setEd((p) => ({ ...p, to: e.target.value }))} style={{ padding: "4px 6px", width: "auto" }} />{lineaDePago(s)}</div>
                  : (
                    <span className="small muted">
                      {s.memo || "—"}
                      {s.source === "adjusted" ? <span className="pill wait" style={{ marginLeft: 6 }}>{t("mgr.rep.adjusted")}</span> : s.source === "manual" ? <span className="pill on" style={{ marginLeft: 6 }}>{t("mgr.rep.added")}</span> : null}
                      {s.liveNote === CAP_CLOSE_NOTE && <span className="pill wait" style={{ marginLeft: 6 }} title={t("mgr.rep.cap10hTip")}>{t("mgr.rep.cap10h")}</span>}
                      {breaksText(s) && <div className="small muted" style={{ marginTop: 2 }}>{breaksText(s)}</div>}
                      {((s.activeSeconds || 0) + (s.idleSeconds || 0)) > 0 && (
                        <div className="small muted" style={{ marginTop: 2 }}>
                          ⌨ {fmtClock(Math.max(0, (s.activeSeconds || 0) - (s.screenSeconds || 0)))} {t("mgr.rep.wInput")}
                          {(s.screenSeconds || 0) > 0 ? <> · 🖥 {fmtClock(s.screenSeconds)} {t("mgr.rep.wScreen")}</> : null}
                          {(s.idleSeconds || 0) > 0 ? <> · 💤 {fmtClock(s.idleSeconds)} {t("mgr.rep.wIdle")}</> : null}
                        </div>
                      )}
                    </span>
                  )) },
                { key: "duracion", en: t("mgr.rep.colDuration"), es: t("mgr.rep.colDuration"), ancho: 110, numerico: true, celda: (s) => (
                  editId === s.id ? (ed.from && ed.to ? <b className="small nowrap" data-pagado-al-guardar>{fmtClock(edicionDeSesion(s, ed).pagadoSegundos)}</b> : null) : <span className="small nowrap">{fmtClock(s.durationSeconds)}</span>
                ) },
              ]}
              acciones={(s) => (<>
                <button className="btn-ghost btn-sm" style={{ padding: "2px 6px", marginRight: 4 }} title={t("mgr.rep.capturas")} data-capturas-de-sesion={s.id}
                  onClick={() => abrirCapturas(uid, [s], `${diaCorto(s.startMs ?? 0)} · ${rangoDeSesion(s)}`, d.dia)}>🖥</button>
                {b ? null : (editId === s.id ? (
                <>
                  <button className="btn-ok btn-sm" style={{ padding: "2px 8px" }} onClick={() => saveEditEntry(s)}>{t("common.save")}</button>{" "}
                  <button className="btn-ghost btn-sm" style={{ padding: "2px 8px" }} onClick={() => setEditId(null)}>{t("common.cancel")}</button>
                </>
              ) : (
                <>
                  <button className="btn-ghost btn-sm" style={{ marginLeft: 6, padding: "2px 6px" }} onClick={() => { setEditId(s.id); setEd({ date: s.date ?? "", from: hhmm(s.startMs), to: hhmm(s.endMs || s.startMs) }); }}>{t("common.edit")}</button>
                  <button className="btn-danger btn-sm" style={{ marginLeft: 4, padding: "2px 6px" }} onClick={() => deleteEntry(s)}>×</button>
                </>
              ))}
              </>)}
              anchoDeAcciones={190} />
              ))}
            />
          </div>
        )}
      </div>
    );
  }

  const empIds = allUids.sort((x, y) => {
    const tot = (uid: string) => Array.from((byEmp.get(uid) ?? new Map<string, Session[]>()).values()).reduce((n, ss) => n + ss.reduce((m, s) => m + (s.durationSeconds || 0), 0), 0);
    return tot(y) - tot(x);
  });
  const co = APP_SETTINGS;

  if (me.role !== "admin") return <div className="card"><p className="muted">{t("common.adminsOnly")}</p></div>;

  const bloques = empIds.map((uid) => {
        const groups = new Map(byEmp.get(uid) ?? []);
        if (!groups.has("live")) groups.set("live", []);
        const keys = Array.from(groups.keys()).sort((a, b) => (a === "live" ? -1 : b === "live" ? 1 : 0));
        const emp = uMap.get(uid);
        let empSec = 0, empTotal = 0, hasUnpaid = false;
        keys.forEach((k) => {
          const b = k === "live" ? null : batchMap.get(k) ?? null;
          const { pay, sec } = calcLinesFor(groups.get(k)!);
          const adjs = b ? b.adjustments || [] : (draftMap.get(uid)?.adjustments || []);
          empSec += sec;
          empTotal += b ? totalPagado(b) : totalConAjustes(pay, adjs);
          if (!b ? sec > 0 || adjs.length > 0 : !b.paid) hasUnpaid = true;
        });
        return { id: uid, nombre: emp ? emp.fullName : "—", sesiones: Array.from(groups.values()).flat(), nodo: (
          <details key={uid} style={{ marginTop: 12 }}>
            <summary className="emp-summary">
              <span className="tt-nombre-de-trabajo" data-trabajando={estadoDeTrabajo(uid, trabajando)} style={{ fontSize: 15 }}>{emp ? emp.fullName : "—"}</span>
              <span className="small muted">
                {(empSec / 3600).toFixed(2)} h · {money(empTotal)}
                {hasUnpaid && <span className="pill wait" style={{ marginLeft: 8 }}>{t("mgr.rep.open")}</span>}
              </span>
            </summary>
            {keys.map((k) => renderGroup(uid, k, groups.get(k)!))}
          </details>
        ) };
      });
  const partes = {
    barra: (
      <>
      <div className="between">
        <h2 style={{ margin: 0 }}>{t("mgr.tab.reports")}</h2>
        <div className="row" style={{ alignItems: "center" }}>
          <button className="btn-ghost btn-sm" onClick={exportCSV} disabled={empIds.length === 0}>{t("mgr.rep.csv")}</button>
          <span className="small nowrap">{periodLabel(week, payPeriod)}</span>
          {weekIsFinished(week, payPeriod) && <span className="pill wait">{t("emp.week.reviewBadge")}</span>}
        </div>
      </div>

      <div className="grid g3" style={{ marginTop: 14 }}>
        <div className="stat"><div className="n">{(grandSec / 3600).toFixed(2)} h</div><div className="l">{t("mgr.rep.teamTotal")}</div></div>
        <div className="stat"><div className="n">{money(grandPay)}</div><div className="l">{t("mgr.rep.estPayroll")}</div></div>
        <div className="stat"><div className="n">{empIds.length}</div><div className="l">{t("mgr.rep.activeEmp")}</div></div>
      </div>

      {/* El ajuste suelto (bono / adelanto / deducción) era una tarjeta siempre visible; ahora
          es un botón y una ventana (D-192), con la misma ventana que los formularios de
          Asignaciones (D-187). Mismos campos, misma validación, misma llamada. */}
      <div style={{ marginTop: 14 }}>
        <button className="btn-ghost btn-sm" onClick={() => setAjusteAbierto(true)}>{t("mgr.rep.adjBtn")}</button>
      </div>
      {empIds.length === 0 && <p className="muted" style={{ marginTop: 14 }}>{t("mgr.rep.noneWeek")}</p>}

      <p className="small muted" style={{ marginTop: 14 }}>{t("mgr.rep.foot")}</p>
      </>
    ),
    bloques: bloques.map((b) => ({ id: b.id, nombre: b.nombre, nodo: b.nodo, sesiones: b.sesiones })),
    modales: (
      <>
      {handoff.tarjeta}
      {ajusteAbierto && (
        <Modal title={t("mgr.rep.adjTitle")} onClose={() => setAjusteAbierto(false)} maxWidth={520}>
          <div className="small muted" style={{ marginBottom: 10 }}>{t("mgr.rep.adjHint")}</div>
          <div className="row">
            <select value={sa.uid} onChange={(e) => setSa((p) => ({ ...p, uid: e.target.value }))} style={{ flex: 2, minWidth: 140 }}>
              <option value="">{t("mgr.rep.employeeOpt")}</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </select>
            <select value={sa.type} onChange={(e) => setSa((p) => ({ ...p, type: e.target.value }))} style={{ flex: 1, minWidth: 110 }}>
              {adjTypes.map((ty) => <option key={ty} value={ty}>{tipoLabel(ty)}</option>)}
            </select>
            <input type="number" step="any" placeholder={t("mgr.rep.amountPh")} value={sa.amount} onChange={(e) => setSa((p) => ({ ...p, amount: e.target.value }))} style={{ flex: 1, minWidth: 90 }} />
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>{t("mgr.rep.adjNote")}</div>
          <div className="modal-actions">
            <button type="button" className="btn-ghost btn-sm" onClick={() => setAjusteAbierto(false)}>{t("common.cancel")}</button>
            <button
              type="button"
              className="btn-sm"
              disabled={busy || !sa.uid || sa.amount === ""}
              onClick={async () => {
                setBusy(true);
                const ok = await addAdjustment(sa.uid, sa.type, sa.amount);
                setBusy(false);
                if (ok) { setSa((p) => ({ ...p, amount: "" })); setAjusteAbierto(false); }
              }}
            >
              {t("common.add")}
            </button>
          </div>
        </Modal>
      )}

      {/* EL TALÓN (.rcpt-print) SE IMPRIME: su tabla queda como está, sin el estándar de tablas, a propósito. No tocar. */}
      {receipt && (
        <div className="rcpt-overlay" onClick={() => setReceipt(null)}>
          <div className="rcpt-print" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{co.companyName || t("mgr.rep.rcptTitle")}</div>
            {co.companyName && <div className="small muted">{t("mgr.rep.rcptTitle")}</div>}
            {co.companyAddress && <div className="small">{co.companyAddress}</div>}
            <div className="small">
              {co.companyTaxId ? t("mgr.rep.rcptTaxId") + " " + co.companyTaxId : ""}
              {co.companyPhone ? "  ·  " + telefonoEstandar(co.companyPhone) : ""}
              {co.companyEmail ? "  ·  " + co.companyEmail : ""}
            </div>
            <div className="hr" style={{ background: "#ddd" }} />
            <div><b>{t("mgr.rep.rcptEmployee")}</b> {receipt.emp ? receipt.emp.fullName : "—"}{receipt.emp && receipt.emp.city ? " · " + receipt.emp.city : ""}</div>
            {receipt.emp && receipt.emp.payMethod ? <div className="small"><b>{t("mgr.rep.rcptPayTo")}</b> {receipt.emp.payMethod}{receipt.emp.payDetails ? " · " + receipt.emp.payDetails : ""}</div> : null}
            <div className="small muted">
              {t("mgr.rep.rcptPeriod")} {periodLabel(week, payPeriod)}
              {receipt.batch && paidAtMs(receipt.batch) ? "  ·  " + t("mgr.rep.rcptPaid") + " " + fmtDT(paidAtMs(receipt.batch), { day: "2-digit", month: "short", year: "numeric" }) : ""}
              {receipt.batch && receipt.batch.method ? "  ·  " + receipt.batch.method : ""}
            </div>
            <table style={{ marginTop: 12 }}>
              <thead><tr><th>{t("mgr.rep.colProject")}</th><th>{t("mgr.rep.rcptLocation")}</th><th className="right">{t("mgr.rep.colHours")}</th><th className="right">{t("mgr.rep.rcptAmount")}</th></tr></thead>
              <tbody>
                {receipt.lines.map((l) => {
                  const uid = receipt.emp ? receipt.emp.id : "";
                  return <tr key={l.aid}><td>{nombreDe(l.a, uid, "(deleted)")}</td><td>{lugarDe(l.a, uid) || "—"}</td><td className="right">{(l.g.sec / 3600).toFixed(2)}</td><td className="right">{money(l.calc.pay)}</td></tr>;
                })}
                {receipt.adjustments.map((ad, i) => <tr key={"a" + i}><td>{ad.label}</td><td>—</td><td className="right">—</td><td className="right">{money(ad.amount)}</td></tr>)}
              </tbody>
            </table>
            <div className="right" style={{ marginTop: 10, fontSize: 18, fontWeight: 800 }}>{t("mgr.rep.rcptTotal")} {money(receipt.total)}</div>
            <div style={{ marginTop: 24, display: "flex", justifyContent: "space-between" }}>
              <div className="small muted">_______________________<br />{t("mgr.rep.rcptSig")}</div>
              <div className="small muted" style={{ textAlign: "right" }}>_______________________<br />{t("mgr.rep.rcptAuth")}</div>
            </div>
            <div className="row rcpt-noprint" style={{ marginTop: 16, justifyContent: "flex-end" }}>
              <button className="btn-ghost btn-sm" onClick={() => setReceipt(null)}>{t("mgr.rep.close")}</button>
              <button className="btn-sm" onClick={() => window.print()}>{t("mgr.rep.print")}</button>
            </div>
          </div>
        </div>
      )}

      {capturas && (
        <CapturasDeSesion
          nombre={capturas.nombre}
          etiqueta={capturas.etiqueta}
          dia={capturas.dia}
          sesionIds={capturas.sesiones.map((s) => s.id)}
          sesiones={capturas.sesiones}
          onCerrar={() => setCapturas(null)}
          onCambio={recargarSesiones}
        />
      )}
      </>
    ),
    cargando: false,
    error: null as string | null,
  };
  if (enLista) return <>{enLista(partes)}</>;
  return (
    <div className="card">
      {partes.barra}
      {partes.bloques.map((b) => <Fragment key={b.id}>{b.nodo}</Fragment>)}
      {partes.modales}
    </div>
  );
}
