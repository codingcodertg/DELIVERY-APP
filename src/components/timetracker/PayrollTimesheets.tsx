"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { BitacoraDelDia } from "./BitacoraDelDia";
import { TablaReducida } from "./TablaReducida";
import { HojaSemanal, type BloqueDeHoja } from "./HojaSemanal";
import { Modal } from "./Modal";
import { useHandoffsDeNomina } from "./Handoff";
import { CapturasDeSesion } from "./CapturasDeSesion";
import type { Session } from "@/lib/timetracker/types";
import {
  addEntry, deleteEntry, editEntry, getPayrollPeriod,
  approveTimesheet, unapproveTimesheet, ownerSignoff, revokeSignoff,
} from "@/app/timetracker/clock-in/actions/reports";
import { comidaPorRevisar, entryMinutes, hrs, OT_WEEKLY_MIN, type PayEntry } from "@/lib/clockin/payroll";
import { claveDeAviso, sinMarcaDeRevisar } from "@/lib/clockin/comida-abierta";
import { presencialPorSemana, sumaPorSemana } from "@/lib/clockin/suma-por-semana";
import { hojaDeLaSemana } from "@/lib/clockin/hoja-semanal";
import { estadoDeTrabajo, unionDeNomina } from "@/lib/timetracker/trabajando-primero";
import { minutosDeVentanas, modoDeComida, pagoDeComida, resumenDelBorrador, type BorradorTurno } from "@/lib/clockin/comida";
import { centralWallToUtc, utcToCentralInput } from "@/lib/clockin/tz";
import { turnosPorDia } from "@/lib/clockin/turnos-por-dia";
import { sesionesComoFichajes } from "@/lib/timetracker/remoto-en-hoja";
import { getLang, useT } from "@/lib/timetracker/i18n";
import { APP_SETTINGS, dateISO, fmtISOday, money, periodEndISO, weekEndISO } from "@/lib/timetracker/helpers";
import { combinaSemanas, diasDeLaSemana, type DatosDeSemana } from "@/lib/timetracker/rango-de-nomina";
import { useData } from "@/lib/timetracker-data-provider";
import { etiquetaDePuesto, necesitaProyecto } from "@/lib/timetracker/tienda-y-puesto";
import { tiendasDeLaPersonaEnElPeriodo } from "@/lib/timetracker/fichaje-en-tienda";
import {
  TARIFA_POR_DEFECTO, acumuladoDelAnio, htmlDeTalones, talonesPresenciales, type TarifaPorHora,
} from "@/lib/timetracker/talon-de-pago";
import { imprimeDocumento } from "@/lib/slip";

/**
 * Los partes de fichaje de un periodo: aprobar, corregir y cerrar la nómina (D-117).
 *
 * Última pantalla grande que quedaba en el módulo de fichaje, y la que peor sentaba tener
 * aparte: la nómina de fichaje y la de Time Tracker cuentan **el mismo periodo**, viernes a
 * jueves, y aun así vivían en dos sitios con dos estéticas. El pie de la pantalla de Payroll
 * decía literalmente que "cada mitad conserva su propia pantalla" — esa costura es la que
 * cierra esto.
 *
 * **La aritmética no se reescribió.** Los totales, la comida, las extras y los turnos abiertos
 * salen de `lib/clockin/payroll.ts`, el mismo módulo que usaba la pantalla vieja. Es puro y
 * corre igual aquí; recalcularlo a mano habría creado una segunda aritmética de nómina, y dos
 * nóminas que no cuadran son peor que una sola pantalla fea.
 *
 * Las acciones de servidor también son las mismas —`editEntry`, `addEntry`, `deleteEntry`,
 * `approveTimesheet`, `ownerSignoff`— así que aprobar desde aquí y aprobar desde donde fuera
 * hacen exactamente lo mismo, incluidos sus avisos y su bloqueo cuando el periodo está cerrado.
 */

const LUNCH_OPTS = [0, 15, 30, 45, 60, 90];
const SIN_TIENDA = "__none__";

/** Cómo se ven las horas de «Hojas de tiempo»: la hoja de Excel (por defecto) o la tabla de siempre. */
type VistaDeHoras = "hoja" | "tabla";
/** D-1223: «20 nov – 26 nov», la semana de pago en la fila de filtros. */
const rangoCorto = (p: string) => `${fmtISOday(p)} – ${fmtISOday(periodEndISO(p, "weekly"))}`;

const claveDeVista = (uid: string) => `tt-vista-de-horas:${uid}`;
/** La vista recordada de esta persona en este navegador; «hoja» si no hay ninguna o no se puede leer. */
function leerVistaDeHoras(uid: string): VistaDeHoras {
  try {
    return window.localStorage.getItem(claveDeVista(uid)) === "tabla" ? "tabla" : "hoja";
  } catch {
    return "hoja";
  }
}
function guardarVistaDeHoras(uid: string, vista: VistaDeHoras): void {
  try {
    window.localStorage.setItem(claveDeVista(uid), vista);
  } catch {
    // Sin almacén (navegador privado): la vista vale solo mientras la pantalla esté abierta.
  }
}

type Data = Extract<Awaited<ReturnType<typeof getPayrollPeriod>>, { ok: true }>;

const fmtDia = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: APP_SETTINGS.timeZone /* G-25: la zona del ajuste, no America/Chicago a pelo */ });
const fmtHora = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: APP_SETTINGS.timeZone });

export function PayrollTimesheets({ semanas, revisar, soloUids, alCargarDatos, remotos = [], barraRemota = null, trabajando = new Set<string>(), buscar: buscarFuera, alBuscar }: {
  buscar?: string;
  alBuscar?: (v: string) => void;
  /** Las semanas de pago del rango (una sola = se puede aprobar, cerrar y pagar; varias = solo se ve). */
  semanas: string[];
  /** Ids con horas por las dos vías este periodo, de `period_hours.revisar` (D-190). */
  revisar: string[];
  /** Quién se ve con los filtros de tienda y de empleado; `null` = todos. */
  soloUids: Set<string> | null;
  /** Avisa a la pantalla de lo que cargó (personas y tiendas), para los filtros. */
  alCargarDatos?: (datos: DatosDeSemana) => void;
  /** Las personas REMOTAS de la misma semana (lista única, 2026-11-25): cada una con su bloque tal como lo dibuja ManagerReports. */
  remotos?: { id: string; nombre: string; nodo: React.ReactNode; sesiones?: Session[] }[];
  /** Lo de arriba del remoto (periodo, exportar CSV, totales): va bajo la barra de esta pantalla. `null` si no hay remoto. */
  barraRemota?: React.ReactNode;
  /** Quién trabaja ahora (verde en el nombre). Lo calcula la pantalla de Nómina. */
  trabajando?: ReadonlySet<string>;
}) {
  const t = useT();
  // Las acciones (aprobar, cerrar, pagar, corregir) van por UNA semana de pago: la primera, cuando solo hay una.
  const period = semanas[0];
  const unaSemana = semanas.length === 1;
  const semanasKey = semanas.join(",");
  const { allEmployees, me, settings, payRates, savePayRate, paystubsForPeriod, paystubsForYear, insertPaystubs } = useData();
  const esAdmin = me.role === "admin";
  const dobles = useMemo(() => new Set(revisar), [revisar]);
  // Tarifas por hora de la cuadrilla (D-538, `timetracker.pay_rates`). Solo el admin las lee.
  const [tarifas, setTarifas] = useState<Map<string, TarifaPorHora>>(new Map());
  const [tarifaEnEdicion, setTarifaEnEdicion] = useState<string | null>(null);
  const [borradorTarifa, setBorradorTarifa] = useState({ rate: "", mult: String(TARIFA_POR_DEFECTO.otMultiplier) });
  const [aviso, setAviso] = useState<string | null>(null);
  const cargaTarifas = useCallback(async () => {
    if (!esAdmin) return;
    try {
      const filas = await payRates();
      setTarifas(new Map(filas.map((r) => [r.employeeUid, { hourlyRate: r.hourlyRate, otMultiplier: r.otMultiplier, otWeeklyHours: r.otWeeklyHours }])));
    } catch (e) {
      // Sin la migración 170 la tabla no existe: la nómina sigue funcionando, sin tarifas.
      const err = e as { message?: string } | null;
      setAviso(t("mgr.stub.ratesFail", { e: err?.message || "unknown error" }));
    }
  }, [esAdmin, payRates, t]);
  useEffect(() => { void cargaTarifas(); }, [cargaTarifas]);
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [buscarPropio, setBuscarPropio] = useState("");
  // D-1223: el buscador puede vivir arriba (PayrollTabs), para que los remotos tampoco los aten los filtros.
  const buscar = buscarFuera ?? buscarPropio;
  const setBuscar = alBuscar ?? setBuscarPropio;
  // D-1223: el hueco de la fila de filtros (FiltrosDeNomina) donde va la semana, la vista y el buscador.
  const [hueco, setHueco] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const buscaHueco = () => setHueco(document.querySelector<HTMLElement>("[data-nomina-slot]"));
    buscaHueco();
    const id = setTimeout(buscaHueco, 0);
    return () => clearTimeout(id);
  }, []);
  // D-1217 (help 73c5de57): el día que se abrió desde la hoja (sus fotos de fichaje o, si es remoto, sus capturas).
  const [diaAbierto, setDiaAbierto] = useState<{ id: string; dia: string; tramos: readonly PayEntry[] } | null>(null);
  const abreDia = useCallback((id: string, dia: string, tramos: readonly PayEntry[]) => setDiaAbierto({ id, dia, tramos }), []);
  // El handoff de los días del remoto (439), también con un rango de varias semanas.
  const handoff = useHandoffsDeNomina(period ?? "", semanas.length ? weekEndISO(semanas[semanas.length - 1]) : "", remotos.flatMap((r) => r.sesiones ?? []));
  const [editando, setEditando] = useState<string | null>(null);
  const [anadiendo, setAnadiendo] = useState<string | null>(null);
  const [draft, setDraft] = useState<BorradorTurno>({ clockIn: "", clockOut: "", modo: "horas", lunch: 0, lunchStart: "", lunchEnd: "", note: "" });
  // La vista de las horas (hoja o tabla) es de cada persona: se lee del navegador después del montaje, como las secciones.
  const [vista, setVista] = useState<VistaDeHoras>("hoja");
  useEffect(() => { setVista(leerVistaDeHoras(me.id)); }, [me.id]);
  function elegirVista(v: VistaDeHoras) {
    setVista(v);
    guardarVistaDeHoras(me.id, v);
  }

  // Lo que responden las acciones, en el idioma de la pantalla cuando es uno de los avisos conocidos.
  const enSuIdioma = useCallback((m: string) => { const k = claveDeAviso(m); return k ? t(k) : m; }, [t]);

  // Una llamada por semana de pago, en paralelo, y se juntan por persona (`combinaSemanas`). Con una sola, es la de siempre.
  const load = useCallback(async () => {
    setLoading(true);
    const res = await Promise.all(semanasKey.split(",").map((s) => getPayrollPeriod(s)));
    const malo = res.find((r) => !r.ok);
    if (malo && !malo.ok) { setErr(enSuIdioma(malo.message)); setD(null); }
    else {
      const oks = res.filter((r): r is Data => r.ok);
      const junto = combinaSemanas(oks);
      setErr(null);
      setD({ ok: true, ...junto });
      alCargarDatos?.(junto);
    }
    setLoading(false);
  }, [semanasKey, alCargarDatos, enSuIdioma]);

  useEffect(() => { void load(); }, [load]);

  const porEmpleado = useMemo(() => {
    const m = new Map<string, PayEntry[]>();
    for (const e of d?.entries ?? []) m.set(e.employee_id, [...(m.get(e.employee_id) ?? []), e]);
    return m;
  }, [d]);


  const corre = useCallback(async (fn: () => Promise<{ ok: boolean; message?: string }>) => {
    setBusy(true);
    const res = await fn();
    setBusy(false);
    if (!res.ok) { setErr(enSuIdioma(res.message ?? "Could not save.")); return; }
    setErr(null);
    setEditando(null);
    setAnadiendo(null);
    await load();
  }, [load, enSuIdioma]);

  if (loading && !d) return <div className="card"><div className="hint">Loading…</div></div>;
  if (!d) return <div className="card"><div className="banner err">{err ?? "Could not read the period."}</div></div>;

  const aprobados = new Set(d.approved);
  // Tiendas: id → nombre, y los ids de tienda → nombres en orden (350: el chip de cada fichaje y la cabecera de la hoja).
  const tiendaNombre = new Map(d.stores.map((s) => [s.key, s.name]));
  const nombresDeTiendas = (ids: string[]): string[] =>
    ids.map((s) => tiendaNombre.get(s) ?? "").filter(Boolean).sort((a, b) => a.localeCompare(b));
  const gente = new Map(d.people.map((p) => [p.id, p]));
  // Las horas del presencial ya van bajo su tienda (el «📍» del grupo); al lado del nombre, su puesto:
  // tienda y puesto son su proyecto (D-493). Al remoto que ficha no se le pone nada.
  const lang = getLang();
  const empleados = new Map(allEmployees.map((u) => [u.id, u]));
  const puestoDe = (id: string) => {
    const u = empleados.get(id);
    return u && !necesitaProyecto(u) ? etiquetaDePuesto(u.puesto, lang) : null;
  };

  // Solo sale quien tenga fichajes en el periodo: una fila con cero horas no es información,
  // es ruido entre las que sí hay que revisar.
  const ids = [...porEmpleado.keys()]
    .filter((id) => gente.has(id) && (!soloUids || soloUids.has(id)))
    .sort((a, b) => (gente.get(a)?.name ?? "").localeCompare(gente.get(b)?.name ?? ""));
  // D-1223: el buscador es global: con algo escrito, las FILAS salen de todos (sin filtros); los totales siguen con `ids`.
  const idsDeFilas = buscar
    ? [...porEmpleado.keys()].filter((id) => gente.has(id)).sort((a, b) => (gente.get(a)?.name ?? "").localeCompare(gente.get(b)?.name ?? ""))
    : ids;

  const visible = (id: string) =>
    !buscar || (gente.get(id)?.name ?? "").toLowerCase().includes(buscar.toLowerCase());

  const grupos = new Map<string, string[]>();
  for (const id of idsDeFilas) {
    const k = gente.get(id)?.store ?? SIN_TIENDA;
    grupos.set(k, [...(grupos.get(k) ?? []), id]);
  }

  // La hoja semanal: una por persona y por semana de pago del rango (de viernes a jueves). Mismas personas,
  // mismo orden y mismos filtros que la tabla.
  const semanasDelPeriodo: string[][] = semanas.map(diasDeLaSemana);
  const bloquesDeHoja: BloqueDeHoja[] = [...grupos.values()].flat().filter(visible).flatMap((id) => {
    const dias = turnosPorDia(porEmpleado.get(id)!);
    return semanasDelPeriodo.map((semana) => ({
      id,
      nombre: gente.get(id)?.name ?? "—",
      semana,
      hoja: hojaDeLaSemana(dias, semana, OT_WEEKLY_MIN),
      dias,
      // Las tiendas de esa semana, para la cabecera («Tiendas: Pharr · Weslaco», 350). Vacío para quien no va en varias.
      tiendas: nombresDeTiendas(tiendasDeLaPersonaEnElPeriodo(
        dias.filter((x) => semana.includes(x.dia)).flatMap((x) => x.entradas), id)),
    }));
  });

  let cReg = 0, cOt = 0, cTot = 0, cAbiertos = 0;
  for (const id of ids) {
    const s = sumaPorSemana(porEmpleado.get(id)!, semanas.length);
    cReg += s.regularMin; cOt += s.otMin; cTot += s.totalMin; cAbiertos += s.openCount;
  }

  // Turnos cerrados con el almuerzo sin regreso: «Ana (Tue, Dec 15)». Se pagan cortos hasta que alguien los corrija.
  const porRevisar = ids.flatMap((id) => porEmpleado.get(id)!.filter(comidaPorRevisar).map((e) => `${gente.get(id)?.name ?? "—"} (${fmtDia(e.clock_in_at)})`));

  function empiezaEdicion(e: PayEntry) {
    setAnadiendo(null);
    setEditando(e.id);
    const comida = modoDeComida(e);
    setDraft({
      clockIn: utcToCentralInput(e.clock_in_at),
      clockOut: e.clock_out_at ? utcToCentralInput(e.clock_out_at) : "",
      modo: comida.modo,
      lunch: comida.modo === "horas" ? minutosDeVentanas(e.lunch_windows ?? []) : comida.minutos,
      lunchStart: comida.modo === "horas" ? comida.lunchStart : "",
      lunchEnd: comida.modo === "horas" ? comida.lunchEnd : "",
      note: sinMarcaDeRevisar(e.edit_note) ?? "",
      ...(comida.modo === "horas" ? { sinRegreso: comida.sinRegreso, otrasMin: comida.otrasMin } : {}),
    });
  }
  function empiezaAlta(empId: string) {
    setEditando(null);
    setAnadiendo(empId);
    // La comida por defecto es de 30 minutos, como antes, ahora con sus horas.
    setDraft({ clockIn: `${period}T08:00`, clockOut: `${period}T16:30`, modo: "horas", lunch: 30, lunchStart: `${period}T12:00`, lunchEnd: `${period}T12:30`, note: "" });
  }

  // ---- Tarifa y talones de pago (D-538) ----
  function empiezaTarifa(id: string) {
    const actual = tarifas.get(id);
    setTarifaEnEdicion(id);
    setBorradorTarifa({
      rate: actual ? String(actual.hourlyRate) : "",
      mult: String(actual?.otMultiplier ?? TARIFA_POR_DEFECTO.otMultiplier),
    });
  }
  async function guardaTarifa(id: string) {
    const rate = Number(borradorTarifa.rate);
    const mult = Number(borradorTarifa.mult);
    if (borradorTarifa.rate === "" || !Number.isFinite(rate) || rate < 0 || !Number.isFinite(mult) || mult < 1) {
      setAviso(t("mgr.stub.rateInvalid"));
      return;
    }
    setBusy(true);
    try {
      await savePayRate(id, { hourlyRate: rate, otMultiplier: mult, otWeeklyHours: tarifas.get(id)?.otWeeklyHours ?? TARIFA_POR_DEFECTO.otWeeklyHours });
      setTarifaEnEdicion(null);
      setAviso(null);
      await cargaTarifas();
    } catch (e) {
      const err = e as { message?: string } | null;
      setAviso(t("mgr.stub.rateFail", { e: err?.message || "unknown error" }));
    } finally { setBusy(false); }
  }

  /**
   * Los talones de la semana: uno por persona con tarifa, guardados como foto y luego impresos.
   * Quien ya tiene talón de este periodo sale con el GUARDADO, sin recalcular (`decideTalones`).
   */
  async function talonesDeLaSemana() {
    if (!d) return;
    setBusy(true);
    setAviso(null);
    try {
      const existentes = await paystubsForPeriod(period);
      const personas = ids.map((id) => ({
        id, name: gente.get(id)?.name ?? "—", method: empleados.get(id)?.payMethod ?? null, entries: porEmpleado.get(id)!,
      }));
      const r = talonesPresenciales({
        personas, tarifas, existentes, periodStart: period, periodEnd: periodEndISO(period, "weekly"), payDate: dateISO(new Date()),
      });
      await insertPaystubs(r.aGuardar);
      // Se imprime lo que quedó en la base: si otro admin guardó antes, su foto es la que vale.
      const guardados = new Map((await paystubsForPeriod(period)).filter((s) => s.kind === "onsite").map((s) => [s.employeeUid, s]));
      const aImprimir = r.aImprimir.map((s) => guardados.get(s.employeeUid) ?? s);
      const partes: string[] = [];
      if (r.sinTarifa.length) partes.push(t("mgr.stub.noRate", { n: r.sinTarifa.join(", ") }));
      if (r.porRevisar.length) partes.push(t("mgr.stub.reviewLunch", { n: r.porRevisar.join(", ") }));
      if (r.conAbiertos.length) partes.push(t("mgr.stub.open", { n: r.conAbiertos.join(", ") }));
      const dobl = aImprimir.filter((s) => dobles.has(s.employeeUid)).map((s) => s.employeeName ?? "—");
      if (dobl.length) partes.push(t("mgr.stub.both", { n: dobl.join(", ") }));
      if (!aImprimir.length) { setAviso([t("mgr.stub.none"), ...partes].join(" ")); return; }
      const year = Number(period.slice(0, 4));
      const delAnio = await paystubsForYear(year, aImprimir.map((s) => s.employeeUid));
      const items = aImprimir.map((s) => ({ talon: s, acumulado: acumuladoDelAnio(delAnio, s.employeeUid, year, s.periodStart) }));
      const empresa = {
        name: settings.companyName, address: settings.companyAddress, phone: settings.companyPhone,
        taxId: settings.companyTaxId, email: settings.companyEmail, currency: settings.currency,
      };
      imprimeDocumento(htmlDeTalones(items, empresa, lang), () => partes.push(t("mgr.stub.printFail")));
      setAviso(partes.length ? partes.join(" ") : null);
    } catch (e) {
      const err = e as { message?: string } | null;
      setAviso(t("mgr.stub.fail", { e: err?.message || "unknown error" }));
    } finally { setBusy(false); }
  }

  /** «Tarifa/h» de la persona, editable en el sitio, con lo que le saldría este periodo. */
  const filaDeTarifa = (id: string, suyas: PayEntry[]) => {
    if (tarifaEnEdicion === id) {
      return (
        <div className="row" style={{ marginTop: 4, alignItems: "center" }}>
          <span className="small">{t("mgr.stub.rate")}</span>
          <input type="number" min={0} step="0.01" value={borradorTarifa.rate} placeholder="0.00"
            onChange={(e) => setBorradorTarifa((b) => ({ ...b, rate: e.target.value }))} style={{ width: 90 }} />
          <span className="small">{t("mgr.stub.mult")}</span>
          <input type="number" min={1} step="0.05" value={borradorTarifa.mult}
            onChange={(e) => setBorradorTarifa((b) => ({ ...b, mult: e.target.value }))} style={{ width: 70 }} />
          <button className="btn-sm" disabled={busy} onClick={() => void guardaTarifa(id)}>{t("common.save")}</button>
          <button className="btn-ghost btn-sm" disabled={busy} onClick={() => setTarifaEnEdicion(null)}>{t("common.cancel")}</button>
        </div>
      );
    }
    const tarifa = tarifas.get(id);
    const pago = tarifa ? presencialPorSemana(suyas, tarifa, semanas.length) : null;
    return (
      <div className="small muted" style={{ marginTop: 2 }}>
        {t("mgr.stub.rate")}{" "}
        {tarifa
          ? <><b>{money(tarifa.hourlyRate)}</b> · {t("mgr.stub.otAt", { m: tarifa.otMultiplier })}{pago && pago.openCount === 0 ? ` · ≈ ${money(pago.gross)}` : ""}</>
          : <span className="pill wait">{t("mgr.stub.noRateShort")}</span>}
        <button className="btn-ghost btn-sm" style={{ marginLeft: 6, padding: "1px 8px" }} onClick={() => empiezaTarifa(id)}>
          {tarifa ? t("common.edit") : t("mgr.stub.setRate")}
        </button>
      </div>
    );
  };

  // El formulario de un turno (alta o corrección). Las horas de comida van en pares: inicio y fin, o
  // ninguna. Los minutos sólo se ven en turnos viejos sin horas (no se tiran sin querer) y en los que
  // tienen varias pausas (esas se corrigen desde la bitácora del turno).
  const formulario = (onSave: () => void, onCancel: () => void, esAlta: boolean, cabecera?: string) => {
    const r = resumenDelBorrador(draft, esAlta);
    const horas = draft.modo === "horas";
    return (
      <div className="box" style={{ marginTop: 8 }}>
        {cabecera && <div className="small muted" style={{ marginBottom: 8 }}>{cabecera}</div>}
        <div className="grid g2">
          <div>
            <label>Clock in</label>
            <input type="datetime-local" value={draft.clockIn} onChange={(e) => setDraft({ ...draft, clockIn: e.target.value })} />
          </div>
          <div>
            <label>Clock out{esAlta ? "" : " (empty = still clocked in)"}</label>
            <input type="datetime-local" value={draft.clockOut} onChange={(e) => setDraft({ ...draft, clockOut: e.target.value })} />
          </div>
        </div>
        {/* El almuerzo sin regreso: el gerente pone cuándo terminó, o dice que no lo hubo. No se propone ninguna hora. */}
        {draft.sinRegreso && (
          <div className="banner warn" style={{ marginTop: 8 }} data-almuerzo-sin-regreso>
            {draft.sinComida
              ? t("nomina.dichoSinAlmuerzo")
              : <>
                  {t("nomina.almuerzoEmpezo", { h: fmtHora(centralWallToUtc(draft.sinRegreso)) })}{" "}
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setDraft({ ...draft, sinComida: true, lunchStart: "", lunchEnd: "" })}>
                    {t("nomina.noHuboAlmuerzo")}
                  </button>
                </>}
          </div>
        )}
        {horas && (
          <div className="grid g2">
            <div>
              <label>Lunch start</label>
              <input type="datetime-local" value={draft.lunchStart} onChange={(e) => setDraft({ ...draft, sinComida: false, lunchStart: e.target.value })} />
            </div>
            <div>
              <label>Lunch end</label>
              <input type="datetime-local" value={draft.lunchEnd} onChange={(e) => setDraft({ ...draft, sinComida: false, lunchEnd: e.target.value })} />
            </div>
          </div>
        )}
        {horas && !draft.sinRegreso && <div className="small muted" style={{ marginTop: 4 }}>Leave both lunch fields empty for no lunch.</div>}
        {draft.modo === "minutos" && (
          <div className="grid g2">
            <div>
              <label>Lunch (no times on record)</label>
              <select value={draft.lunch} onChange={(e) => setDraft({ ...draft, lunch: Number(e.target.value) })}>
                {[...new Set([...LUNCH_OPTS, draft.lunch])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} min</option>)}
              </select>
              <button className="btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={() => setDraft({ ...draft, modo: "horas", lunchStart: "", lunchEnd: "" })}>
                Enter lunch start and end instead
              </button>
            </div>
          </div>
        )}
        {draft.modo === "varias" && (
          <div className="banner warn" style={{ marginTop: 8 }}>
            This shift has several lunch breaks ({draft.lunch} min in total). Edit them from the shift&apos;s log; the times here are left as they are.
          </div>
        )}
        <div className="grid g2" style={{ marginTop: 8 }}>
          <div>
            <label>Note</label>
            <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="why it changed" />
          </div>
        </div>
        {r.error
          ? <div className="banner err" style={{ marginTop: 10 }}>{enSuIdioma(r.error)}</div>
          : (
            <div className="small" style={{ marginTop: 10 }}>
              Lunch <b>{r.comidaMin} min</b>
              {r.pagadoMin !== null ? <> · paid <b>{hrs(r.pagadoMin)} h</b></> : <> · paid hours counted when clocked out</>}
            </div>
          )}
        <div className="row" style={{ marginTop: 10 }}>
          <button onClick={onSave} disabled={busy || !!r.error}>Save</button>
          <button className="btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        </div>
      </div>
    );
  };

  // Un fichaje: Editar / Borrar. Mismos manejadores y reglas de siempre; con el periodo cerrado, no sale ninguno.
  const botonesDe = (e: PayEntry) => !d.signedOff && unaSemana && (
    <>
      <button className="btn-ghost btn-sm" onClick={() => empiezaEdicion(e)}>Edit</button>{" "}
      <button className="btn-ghost btn-sm" disabled={busy}
        onClick={() => { if (confirm("Delete this entry?")) void corre(() => deleteEntry(e.id)); }}>
        Delete
      </button>
    </>
  );

  // La comida de una lista de fichajes: todas las pausas fichadas, y los minutos totales (las pausas, o el campo viejo).
  const lineaDeComida = (es: PayEntry[]) => {
    // Una pausa por revisar no tiene regreso de verdad: se enseña su inicio y la marca, no unos minutos que nadie fichó.
    const sinRegreso = es.filter(comidaPorRevisar);
    if (sinRegreso.length) {
      return <div className="small muted">🍽 {sinRegreso.map((e) => `${fmtHora(e.lunch_pending!)} – ?`).join(", ")} <span className="pill wait" title={t("nomina.revisarComidaTip")}>{t("nomina.revisarComida")}</span></div>;
    }
    const ventanas = es.flatMap((e) => e.lunch_windows ?? []);
    const min = es.reduce((s, e) => s + ((e.lunch_windows?.length ?? 0) > 0 ? minutosDeVentanas(e.lunch_windows!) : (e.lunch_minutes ?? 0)), 0);
    if (ventanas.length > 0) {
      return <div className="small muted nowrap">🍽 {ventanas.map((w) => `${fmtHora(w.left)} – ${fmtHora(w.returned)}`).join(", ")} · {min}m</div>;
    }
    return min > 0 ? <div className="small muted nowrap">🍽 {min}m</div> : null;
  };

  // Un fichaje dentro de un día con varios: su turno, sus horas, su nota, sus botones y su bitácora.
  const filaDeFichaje = (e: PayEntry) => (
    <div key={e.id} className="box" style={{ marginTop: 6 }}>
      <div className="between">
        <div>
          <span className="small nowrap">
            {fmtHora(e.clock_in_at)} – {e.clock_out_at ? fmtHora(e.clock_out_at) : <span className="pill wait">open</span>}
          </span>{" "}
          <span className="small nowrap">· {hrs(entryMinutes(e))} h</span>
          {/* La tienda de este fichaje (350): solo quien va en varias tiendas la tiene. */}
          {e.work_store_id && tiendaNombre.get(e.work_store_id) ? (
            <span className="chip" style={{ marginLeft: 6 }}>📍 {tiendaNombre.get(e.work_store_id)}</span>
          ) : null}
          {e.manual ? <span className="chip" style={{ marginLeft: 6 }}>manual</span> : null}
          {sinMarcaDeRevisar(e.edit_note) ? <span className="small muted"> {sinMarcaDeRevisar(e.edit_note)}</span> : null}
          {lineaDeComida([e])}
        </div>
        {/* Los dos botones juntos a la derecha: sueltos en un `between` se separaban a lo ancho de la fila. */}
        <span className="nowrap">{botonesDe(e)}</span>
      </div>
      <BitacoraDelDia entryId={e.id} />
    </div>
  );

  // La lista única: las personas de sitio (visibles, en su orden) y las remotas (visibles), juntas. El orden lo pone
  // `unionDeNomina`: quien trabaja ahora, primero; estable; y quien tiene horas por las dos vías, sus dos bloques juntos.
  const enSitioVisibles = [...grupos.values()].flat().filter(visible);
  const remotosVisibles = remotos.filter((r) => !buscar || r.nombre.toLowerCase().includes(buscar.toLowerCase()));
  const entradas = unionDeNomina(enSitioVisibles, remotosVisibles.map((r) => r.id), trabajando);
  const remotoDe = new Map(remotos.map((r) => [r.id, r]));
  // D-1217: la hoja semanal del remoto, con sus sesiones como tramos (mismo diseño que la gente de tienda).
  const hojaDelRemoto = (id: string): BloqueDeHoja[] => {
    const r = remotoDe.get(id);
    if (!r?.sesiones?.length) return [];
    const dias = turnosPorDia(sesionesComoFichajes(id, r.sesiones));
    return semanasDelPeriodo.map((semana) => ({ id, nombre: r.nombre, semana, hoja: hojaDeLaSemana(dias, semana, OT_WEEKLY_MIN), dias, remoto: true }));
  };

  // La caja de una persona de sitio (la de siempre, sin cambios): la usa la tabla de la lista única.
  const cajaDePersona = (id: string) => {
    const p = gente.get(id)!;
    const s = sumaPorSemana(porEmpleado.get(id)!, semanas.length);
    const ok = aprobados.has(id);
    const suyas = porEmpleado.get(id)!;
    return (
          <div className="box" style={{ marginTop: 10 }}>
            <div className="between">
              <div>
                <strong className="tt-nombre-de-trabajo" data-trabajando={estadoDeTrabajo(id, trabajando)}
                  title={estadoDeTrabajo(id, trabajando) === "si" ? t("hoja.working") : t("hoja.notWorking")}>{p.name}</strong>
                {puestoDe(id) && <span className="muted small"> · {puestoDe(id)}</span>}
                {/* Quien ADEMÁS cronometró este periodo: sus horas pueden estar
                    contadas dos veces, una aquí y otra en sus sesiones. La marca está
                    para que quien aprueba lo vea antes de darle a aprobar, no después.
                    Hasta D-190 se aproximaba por worker_type ("remote"); ahora es el
                    dato real de `period_hours.revisar`, el mismo que la cabecera. */}
                {dobles.has(id) && <span className="pill wait" style={{ marginLeft: 6 }} title={t("mgr.pay.reviewTitle")}>{t("mgr.pay.review")}</span>}
                <div className="small muted">
                  <b>{hrs(s.totalMin)}</b> / {p.scheduledMin > 0 ? hrs(p.scheduledMin) : "—"} h scheduled
                  {s.otMin > 0 ? ` · ${hrs(s.otMin)} OT` : ""}
                  {s.lunchMin > 0 ? ` · 🍽 ${Math.round(s.lunchMin)}m` : ""}
                </div>
                {esAdmin && filaDeTarifa(id, suyas)}
              </div>
              <button
                className={ok ? "btn-ghost btn-sm" : "btn-sm"}
                disabled={busy || d.signedOff || !unaSemana}
                onClick={() => corre(() => (ok
                  ? unapproveTimesheet({ employeeId: id, periodStart: period })
                  : approveTimesheet({ employeeId: id, periodStart: period })))}
              >
                {ok ? "✓ approved" : "Approve"}
              </button>
            </div>

            <div style={{ marginTop: 8 }}>
              {/* Forma reducida (TablaReducida): una fila por DÍA (en hora de Texas). Un día con un solo fichaje se
                  edita y despliega su bitácora (D-758), como antes; con varios, la fila muestra cuántos y su
                  despliegue lista cada fichaje con sus botones y su bitácora. Los totales siguen siendo los de fichaje. */}
              <TablaReducida id={`tt-nomina-turnos-${id}`} claveDe={(g) => g.dia} filas={turnosPorDia(suyas)}
                columnas={[
                  { key: "dia", en: t("mgr.rep.colDay"), es: t("mgr.rep.colDay"), ancho: 150, celda: (g) => <span className="small nowrap">{fmtDia(g.primeraEntrada)}</span> },
                  { key: "turno", en: t("mgr.pay.colShift"), es: t("mgr.pay.colShift"), ancho: 200,
                    celda: (g) => (
                      <>
                        <span className="small nowrap">
                          {fmtHora(g.primeraEntrada)} – {g.abierta ? <span className="pill wait">open</span> : g.ultimaSalida ? fmtHora(g.ultimaSalida) : null}
                          {g.entradas.length > 1 && (
                            <span className="chip" style={{ marginLeft: 6 }} data-fichajes-del-dia={g.entradas.length}>
                              {t("mgr.pay.punches", { n: g.entradas.length })}
                            </span>
                          )}
                        </span>
                        {/* La comida del día entero: todas sus pausas fichadas, si no los minutos de los turnos viejos. */}
                        {lineaDeComida(g.entradas)}
                      </>
                    ) },
                  { key: "horas", en: t("mgr.rep.colHours"), es: t("mgr.rep.colHours"), ancho: 110, numerico: true, celda: (g) => <span className="small nowrap">{hrs(g.minutos)} h</span> },
                  { key: "nota", en: t("mgr.rep.colNote"), es: t("mgr.rep.colNote"), ancho: 240, envuelve: true,
                    celda: (g) => (
                      <span className="small muted">
                        {g.manual ? <span className="chip">manual</span> : null}
                        {g.notas.length > 0 ? ` ${g.notas.join(" · ")}` : ""}
                      </span>
                    ) },
                ]}
                acciones={(g) => (g.entradas.length === 1 ? botonesDe(g.entradas[0]) : null)}
                anchoDeAcciones={150}
                /* D-758: la bitácora del turno, plegada: entrada, comida, visitas y salida con sus fotos. */
                subFila={(g) => g.entradas.length === 1
                  ? <BitacoraDelDia entryId={g.entradas[0].id} />
                  : (
                    <details data-fichajes-de={g.dia} style={{ marginTop: 4 }}>
                      <summary className="small" style={{ cursor: "pointer" }}>{t("mgr.pay.punches", { n: g.entradas.length })}</summary>
                      {g.entradas.map(filaDeFichaje)}
                    </details>
                  )} />
            </div>

            {/* El formulario de corrección va bajo la tabla de la persona, no bajo la fila: se dice
                qué turno es, para no confundir el turno que se corrige con el de la fila de arriba. */}
            {editando && suyas.some((e) => e.id === editando) &&
              formulario(
                () => corre(() => editEntry({
                  id: editando, clockIn: draft.clockIn, clockOut: draft.clockOut || null,
                  note: draft.note || undefined, ...pagoDeComida(draft),
                })),
                () => setEditando(null),
                false,
                (() => {
                  const e = suyas.find((x) => x.id === editando)!;
                  return `Editing ${fmtDia(e.clock_in_at)} · ${fmtHora(e.clock_in_at)} – ${e.clock_out_at ? fmtHora(e.clock_out_at) : "open"}`;
                })(),
              )}

            {anadiendo === id
              ? formulario(
                  () => corre(() => addEntry({
                    employeeId: id, clockIn: draft.clockIn, clockOut: draft.clockOut,
                    note: draft.note || undefined, ...pagoDeComida(draft),
                  })),
                  () => setAnadiendo(null),
                  true,
                  "New shift",
                )
              : !d.signedOff && unaSemana && (
                  <button className="btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => empiezaAlta(id)}>
                    + Add an entry
                  </button>
                )}
          </div>
    );
  };

  // D-1223: la semana, Vista Hoja/Tabla y el buscador van en la fila de filtros de arriba (su hueco a la derecha).
  const enLaFila = (
    <>
      {unaSemana && <span className="small muted" data-semana-en-fila>{rangoCorto(period)}</span>}
      <span className="small muted">{t("hoja.view")}</span>
      <button type="button" className={vista === "hoja" ? "btn-sm" : "btn-ghost btn-sm"} data-vista-de-horas="hoja"
        aria-pressed={vista === "hoja"} onClick={() => elegirVista("hoja")}>{t("hoja.sheet")}</button>
      <button type="button" className={vista === "tabla" ? "btn-sm" : "btn-ghost btn-sm"} data-vista-de-horas="tabla"
        aria-pressed={vista === "tabla"} onClick={() => elegirVista("tabla")}>{t("hoja.table")}</button>
      <input className="tt-nomina-buscar" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="🔍 search a person"
        aria-label="search a person" data-buscar-persona />
    </>
  );

  return (
    <>
      {hueco ? createPortal(enLaFila, hueco) : <div className="row" style={{ marginBottom: 8, alignItems: "center" }}>{enLaFila}</div>}
      <div className="card">
        {/* D-1223: todo en un renglón: rótulo, total, el desglose y «period open» siempre en la esquina. */}
        <div className="tt-total-fila" data-total-fila>
          <span className="small muted">Company total</span>
          <span className="tt-total-num">{hrs(cTot)} h</span>
          <span className="small muted">
            regular {hrs(cReg)} · overtime {hrs(cOt)} · {ids.length} people · {aprobados.size}/{ids.length} approved
          </span>
          <span className="tt-total-pill">
            {d.signedOff
              ? <span className="pill on">🔒 period signed off</span>
              : <span className="pill wait">period open</span>}
          </span>
        </div>

        {cAbiertos > 0 && (
          // Un fichaje sin salida cuenta horas que nadie trabajó. Es lo primero que mirar
          // antes de aprobar nada, así que va arriba y no escondido dentro de la persona.
          <div className="banner warn" style={{ marginTop: 12 }}>
            ⚠️ {cAbiertos} punch{cAbiertos === 1 ? "" : "es"} with no clock-out in this period. Fix them before approving.
          </div>
        )}

        {porRevisar.length > 0 && (
          <div className="banner warn" style={{ marginTop: 12 }} data-almuerzos-por-revisar>
            {t("nomina.revisarComidas", { n: porRevisar.length, who: porRevisar.join(", ") })}
          </div>
        )}

        {/* D-1223: un solo renglón de acciones: talones a la izquierda; exportar y cerrar a la derecha. */}
        <div className="tt-total-acciones" data-total-acciones>
          {esAdmin && (
            // Los talones salen de un periodo CERRADO por el dueño: con el periodo abierto las horas aún
            // pueden cambiar, y un talón guardado ya no cambia (D-538).
            <>
              <button className="btn-sm" disabled={busy || !unaSemana || !d.signedOff || ids.length === 0} onClick={() => void talonesDeLaSemana()}>
                {t("mgr.stub.weekBtn")}
              </button>
              {!d.signedOff && <span className="small muted">{t("mgr.stub.needSignoff")}</span>}
            </>
          )}
          {!d.isOwner && <span className="small muted">Only the owner closes the period.</span>}
          <div className="tt-derecha">
          {/* Las exportaciones y el cierre van por UNA semana de pago: con un rango de varias, no salen. */}
          {unaSemana && <>
            <a className="btn btn-ghost btn-sm" href={`/timetracker/clock-in/api/reports/xlsx?week=${period}`}>⬇ Excel</a>
            <a className="btn btn-ghost btn-sm" href={`/timetracker/clock-in/api/reports/export?type=summary&week=${period}`}>⬇ Summary CSV</a>
            <a className="btn btn-ghost btn-sm" href={`/timetracker/clock-in/api/reports/export?type=detail&week=${period}`}>⬇ Detail CSV</a>
          </>}
          {d.isOwner && (
            <button
              className={d.signedOff ? "btn-ghost btn-sm" : "btn-sm"}
              disabled={busy || !unaSemana}
              onClick={() => corre(() => (d.signedOff ? revokeSignoff({ periodStart: period }) : ownerSignoff({ periodStart: period })))}
            >
              {d.signedOff ? "Reopen period" : "🔒 Sign off period"}
            </button>
          )}
          </div>
        </div>
        {aviso && <div className="banner warn" style={{ marginTop: 12 }}>{aviso}</div>}
        {err && <div className="banner err" style={{ marginTop: 12 }}>{err}</div>}
      </div>

      {entradas.length === 0 ? (
        <div className="card"><p className="muted">No punches in this period.</p></div>
      ) : (
        <div className="card">
          {!unaSemana && <div className="banner warn" style={{ marginTop: 10 }}>{t("nomina.soloUnaSemana")}</div>}
          {/* La barra del remoto (encabezado, totales, ajuste) solo si hay personas remotas que mostrar tras los filtros. */}
          {remotosVisibles.length > 0 && barraRemota}


          {vista === "hoja" ? (
            entradas.map((e) => (
              <Fragment key={e.id}>
                {e.enSitio && <HojaSemanal bloques={bloquesDeHoja.filter((b) => b.id === e.id)} trabajando={trabajando} alAbrirDia={abreDia} sinSemana={unaSemana} />}
                {e.remoto && !e.enSitio && <div data-hoja-remoto><HojaSemanal bloques={hojaDelRemoto(e.id)} trabajando={trabajando} alAbrirDia={abreDia} sinSemana={unaSemana} handoffDe={handoff.hay ? handoff.celda : undefined} /></div>}
                {e.remoto && remotoDe.get(e.id)?.nodo}
              </Fragment>
            ))
          ) : (
            entradas.map((e) => (
              <Fragment key={e.id}>
                {e.enSitio && cajaDePersona(e.id)}
                {e.remoto && remotoDe.get(e.id)?.nodo}
              </Fragment>
            ))
          )}
          {handoff.tarjeta}
          {diaAbierto && (() => {
            const nombre = gente.get(diaAbierto.id)?.name ?? remotoDe.get(diaAbierto.id)?.nombre ?? "—";
            const ids = diaAbierto.tramos.map((x) => x.id);
            if (ids.every((x) => x.startsWith("tt:"))) {
              const sids = ids.flatMap((x) => x.slice(3).split("+"));
              const sesiones = (remotoDe.get(diaAbierto.id)?.sesiones ?? []).filter((x) => sids.includes(x.id));
              return <CapturasDeSesion nombre={nombre} etiqueta={fmtISOday(diaAbierto.dia)} dia={diaAbierto.dia} sesionIds={sids} sesiones={sesiones} onCerrar={() => setDiaAbierto(null)} />;
            }
            return (
              <Modal title={`${nombre} · ${fmtISOday(diaAbierto.dia)}`} onClose={() => setDiaAbierto(null)}>
                <div data-fotos-del-dia={diaAbierto.id}>
                  {ids.map((x) => <BitacoraDelDia key={x} entryId={x} abierta />)}
                </div>
              </Modal>
            );
          })()}
          <p className="small muted" style={{ marginTop: 12 }}>
            People with no punches this period are not listed.
          </p>
        </div>
      )}
    </>
  );
}
