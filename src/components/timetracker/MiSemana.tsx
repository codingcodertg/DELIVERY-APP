"use client";

import { TablaEstandar } from "@/components/TablaEstandar";
import { useEffect, useState } from "react";
import { useData } from "@/lib/timetracker-data-provider";
import { getLang, useT } from "@/lib/timetracker/i18n";
import {
  addDaysISO, addWeeks, breaksText, computePay, dateISO, fmtClock, fmtDayLong, fmtTime, money,
  thisWeekStart, weekIsFinished, weekLabel, weekStartISO,
} from "@/lib/timetracker/helpers";
import type { Session } from "@/lib/timetracker/types";
import { totalPagado } from "@/lib/timetracker/total-de-nomina";
import { nombreDeSesion } from "@/lib/timetracker/tienda-y-puesto";
import { effWorkerType } from "@/lib/timetracker/helpers";
import { esAdminDeTt, seccionesDeMiSemana, verTablasDelCronometro } from "@/lib/timetracker/vista-empleado";
import { MiBoletinSec } from "@/components/timetracker/MySections";
import { FichajesDeHoy, useMiDiaDeFichaje } from "@/components/timetracker/FichajesDeHoy";
import { BotonDeHandoff, TarjetaDeHandoff, useHandoffs } from "@/components/timetracker/Handoff";
import { estadoDelDia, usaElCronometro } from "@/lib/timetracker/handoff";

// Ported (D-066, pass 2) from timetracker-clean's employee/EmployeeWeek.jsx —
// read-only weekly timesheet + estimated pay, grouped by day. No desktop-
// only or offline-queue concerns here (it's a report, not a write path), so
// this port is closer to 1:1 than Track Time was.
//
// G-9 (D-202): el resto de textos pasa a claves emp.week.*. fmtDayLong/weekLabel/breaksText
// (helpers, con LOCALE fijo) no se tocan: las fechas largas siguen en inglés.
//
// D-489 (pedido del dueño, 2026-10-06), SOLO para el empleado —el admin la ve igual que antes—:
//   · Sin dinero: ni «Pago estimado», ni «Pagado hasta hoy», ni la columna de pago, ni el aviso
//     de lo pagado. Solo las horas.
//   · Las horas que se ven son las suyas: las del cronómetro para el remoto y las FICHADAS para el
//     presencial (horasDeLaSemana), que no usa el cronómetro y aquí veía 0,00 h. (Reemplazado en parte por
//     D-517: al presencial ya no se le enseña esa cifra, y `horasDeLaSemana` se quitó.)
//   · «Mi boletín» y «Fichajes de hoy» se mudan aquí desde Registrar tiempo (presencial).
// D-517 (el dueño, 2026-10-11: «total hours remove it and also hours worked today»), para el
// PRESENCIAL: fuera la cifra «Horas totales» (eran sus horas fichadas) y fuera «Hoy · 0h 00m» encima de
// «Fichajes de hoy»; la tabla de fichajes se queda. El remoto conserva «Horas totales» (la suma de su
// tabla del cronómetro, que ve debajo) y el admin no cambia.
// Quién ve qué: seccionesDeMiSemana (vista-empleado.ts).
export function MiSemana() {
  const { me, myAssignments: assignments, mySessions: sessions, myPayrolls: batches, settings, ensureSessionsSince, tiendas } = useData();
  const t = useT();
  const lang = getLang();
  // El nombre de la tienda de una sesión (316), si la tiene.
  const nombreDeTienda = (id: string | null | undefined): string | null => tiendas.find((x) => x.id === id)?.name ?? null;
  const presencial = effWorkerType(me) === "inhouse";
  const quien = { esAdmin: esAdminDeTt(me.role), presencial };
  const secciones = seccionesDeMiSemana(quien);
  // El día de fichaje («Fichajes de hoy»): solo si se va a enseñar.
  const dia = useMiDiaDeFichaje(secciones.fichajesDeHoy);
  const [week, setWeek] = useState(thisWeekStart());
  // G-17: the provider holds SESSIONS_WINDOW_DAYS of my sessions; paging back past that asks
  // for the older weeks on demand (idempotent).
  useEffect(() => { void ensureSessionsSince(week); }, [week, ensureSessionsSince]);
  // Re-anchor to the current week when the pay-week start / timezone changes live.
  useEffect(() => { setWeek(thisWeekStart()); }, [settings.weekStartDay, settings.timeZone]);
  const [openDays, setOpenDays] = useState<Set<string>>(() => new Set([dateISO(new Date())]));
  const toggleDay = (d: string) => setOpenDays((prev) => { const n = new Set(prev); n.has(d) ? n.delete(d) : n.add(d); return n; });
  const aMap = new Map(assignments.map((a) => [a.id, a]));
  // El handoff de cualquier día con horas, también de menos de 10 (439): se deja, se ve y se corrige aquí.
  const handoffs = useHandoffs(week, addDaysISO(week, 6), me.id, usaElCronometro(me));
  const handoffDe = (dia: string) => (handoffs.estado === "ok" ? handoffs.filas.find((h) => h.day === dia) ?? null : null);
  const [handoffAbierto, setHandoffAbierto] = useState<string | null>(null);

  const weekSessions = sessions.filter((s) => weekStartISO(s.date ?? "") === week);
  const weekBatches = batches.filter((b) => b.weekOf === week);
  // `totalPagado` y no `b.total`: el total de la fila son solo las horas, y el bono o la
  // deducción van aparte en `adjustments` (C-2 de la auditoría del 2026-10-09, D-504). Es la
  // misma función con la que el gerente pinta esa fila en Informes, así que la cifra cuadra.
  const paidTotal = weekBatches.filter((b) => b.paid).reduce((n, b) => n + totalPagado(b), 0);

  const isPaid = weekBatches.some((b) => b.paid);
  const finished = weekIsFinished(week, "weekly");
  const status = isPaid ? "paid" : finished ? "review" : "active";
  const statusPill = status === "paid"
    ? <span className="pill on">{t("emp.week.paidBadge")}</span>
    : status === "review"
      ? <span className="pill wait">{t("emp.week.reviewBadge")}</span>
      : <span className="pill on">{t("emp.week.activeBadge")}</span>;

  // Sin proyecto, cada tienda (316) es su propia línea: no se mezclan dos tiendas en «sin proyecto».
  const byAssign = new Map<string, { sec: number; storeId: string | null }>();
  weekSessions.forEach((s) => {
    const aid = s.assignmentId ?? "";
    const clave = aid || (s.storeId ? "store:" + s.storeId : "");
    if (!byAssign.has(clave)) byAssign.set(clave, { sec: 0, storeId: aid ? null : (s.storeId ?? null) });
    byAssign.get(clave)!.sec += s.durationSeconds || 0;
  });

  const byDay = new Map<string, { date: string; sec: number; items: Session[] }>();
  weekSessions.forEach((s) => {
    const d = s.date ?? "";
    if (!byDay.has(d)) byDay.set(d, { date: d, sec: 0, items: [] });
    const g = byDay.get(d)!;
    g.sec += s.durationSeconds || 0;
    g.items.push(s);
  });
  const dayGroups = Array.from(byDay.values())
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((d) => ({ ...d, items: d.items.slice().sort((a, b) => (a.startMs || 0) - (b.startMs || 0)) }));

  let totalPay = 0, totalSec = 0;
  const rows = Array.from(byAssign.entries()).map(([clave, v]) => {
    const aid = clave.startsWith("store:") ? "" : clave;
    const a = aMap.get(aid);
    const hours = v.sec / 3600;
    const calc = a ? computePay(hours, a) : { pay: 0, reg: 0, ot: 0, overLimit: 0 };
    totalPay += calc.pay; totalSec += v.sec;
    // Sin proyecto, el presencial ve su tienda y su puesto (D-493); el remoto, «(proyecto eliminado)».
    const proj = { name: nombreDeSesion(aid || null, a?.project.name, me, lang, { sinProyecto: t("track.sinProyecto"), eliminado: t("emp.week.deletedProject") }, nombreDeTienda(v.storeId)) };
    return { aid: clave, proj, sec: v.sec, calc };
  });

  const tablas = verTablasDelCronometro(quien, weekSessions.length > 0);

  return (
    <>
    <div className="card">
      <div className="between">
        <div className="row" style={{ alignItems: "center", gap: 8 }}>
          <h2 style={{ margin: 0 }}>{t("tab.week")}</h2>
          {statusPill}
        </div>
        <div className="row" style={{ alignItems: "center" }}>
          <button className="btn-ghost btn-sm" onClick={() => setWeek(addWeeks(week, -1))}>{t("emp.week.prev")}</button>
          <span className="small nowrap">{weekLabel(week)}</span>
          <button className="btn-ghost btn-sm" disabled={week >= thisWeekStart()} onClick={() => setWeek(addWeeks(week, 1))}>{t("emp.week.next")}</button>
        </div>
      </div>

      {status === "review" && !isPaid && weekSessions.length > 0 && (
        <div className="banner info" style={{ marginTop: 12 }}>{t("emp.week.reviewNote")}</div>
      )}
      {secciones.dinero && paidTotal > 0 && <div className="banner ok" style={{ marginTop: 12 }}>{t("emp.week.paidThisWeek", { money: money(paidTotal) })}</div>}

      {/* «Horas totales»: el admin (con el dinero al lado) y el remoto. Al presencial no (D-517). */}
      {secciones.totalDeHoras && (
      <div className={secciones.dinero ? "grid g3" : "grid"} style={{ marginTop: 14 }}>
        <div className="stat">
          <div className="n">{`${(totalSec / 3600).toFixed(2)} h`}</div>
          <div className="l">{t("emp.week.totalHours")}</div>
        </div>
        {secciones.dinero && <div className="stat"><div className="n">{money(totalPay)}</div><div className="l">{t("emp.week.estPay")}</div></div>}
        {secciones.dinero && <div className="stat"><div className="n">{money(paidTotal)}</div><div className="l">{t("emp.week.paidSoFar")}</div></div>}
      </div>
      )}

      {!tablas ? null : rows.length === 0 ? (
        <p className="muted" style={{ marginTop: 14 }}>{t("emp.week.noTime")}</p>
      ) : (
        <div style={{ marginTop: 14 }}>
          <TablaEstandar id="tt-semana-proyectos" filas={rows} claveDe={(r) => r.aid}
            columnas={[
              { key: "proyecto", en: t("emp.week.colProject"), es: t("emp.week.colProject"), ancho: 260, fija: true, valor: (r) => r.proj.name },
              { key: "horas", en: t("emp.week.colHours"), es: t("emp.week.colHours"), ancho: 110, numerico: true, valor: (r) => r.sec / 3600, celda: (r) => (r.sec / 3600).toFixed(2) },
              { key: "regular", en: t("emp.week.colRegular"), es: t("emp.week.colRegular"), ancho: 110, numerico: true, valor: (r) => r.calc.reg, celda: (r) => r.calc.reg.toFixed(2) },
              { key: "extra", en: t("emp.week.colOvertime"), es: t("emp.week.colOvertime"), ancho: 110, numerico: true, valor: (r) => r.calc.ot, celda: (r) => r.calc.ot.toFixed(2) },
              { key: "sobre", en: t("emp.week.colOverLimit"), es: t("emp.week.colOverLimit"), ancho: 130, numerico: true, valor: (r) => r.calc.overLimit,
                celda: (r) => <span style={{ color: r.calc.overLimit > 0 ? "var(--tt-danger)" : "inherit" }}>{r.calc.overLimit.toFixed(2)}</span> },
              ...(secciones.dinero ? [{ key: "pago", en: t("emp.week.colPay"), es: t("emp.week.colPay"), ancho: 120, numerico: true, valor: (r: (typeof rows)[number]) => r.calc.pay, celda: (r: (typeof rows)[number]) => money(r.calc.pay) }] : []),
            ]} />
        </div>
      )}

      {tablas && <>
      <div className="hr" />
      <h3 style={{ color: "var(--tt-muted)" }}>{t("emp.week.entriesTitle")}</h3>
      {dayGroups.length === 0 ? (
        <p className="muted small">{t("emp.week.noEntries")}</p>
      ) : (
        dayGroups.map((d) => {
          const open = openDays.has(d.date);
          return (
            <div key={d.date} className="box" style={{ marginTop: 8 }}>
              <div className="between" style={{ cursor: "pointer", alignItems: "center" }} onClick={() => toggleDay(d.date)}>
                <div style={{ fontWeight: 700 }}>
                  <span className="small muted" style={{ marginRight: 6 }}>{open ? "▾" : "▸"}</span>
                  {fmtDayLong(d.date)}
                  <span className="small muted" style={{ marginLeft: 6 }}>· {d.items.length} {d.items.length === 1 ? t("emp.week.entryOne") : t("emp.week.entryMany")}</span>
                </div>
                <div className="row" style={{ alignItems: "center" }}>
                  <BotonDeHandoff dia={d.date} onAbrir={() => setHandoffAbierto(d.date)}
                    estado={estadoDelDia({ persona: me, dia: d.date, sesiones: sessions, lectura: handoffs, handoff: handoffDe(d.date) })} />
                  <b className="nowrap">{fmtClock(d.sec)}</b>
                </div>
              </div>
              {open && (
                <div style={{ marginTop: 8 }}>
                  <TablaEstandar id="tt-semana-entradas" filas={d.items} claveDe={(s) => String(s.id)}
                    columnas={[
                      { key: "entrada", en: t("emp.week.colInOut"), es: t("emp.week.colInOut"), ancho: 200, clase: "small nowrap",
                        valor: (s) => (s.startMs ? fmtTime(s.startMs) : "—") + " → " + (s.endMs ? fmtTime(s.endMs) : "—") },
                      { key: "proyecto", en: t("emp.week.colProject"), es: t("emp.week.colProject"), ancho: 220, clase: "small",
                        valor: (s) => nombreDeSesion(s.assignmentId, aMap.get(s.assignmentId ?? "")?.project.name, me, lang, { sinProyecto: t("track.sinProyecto"), eliminado: "—" }, nombreDeTienda(s.storeId)) },
                      { key: "nota", en: t("emp.week.colNote"), es: t("emp.week.colNote"), ancho: 280, clase: "small muted", envuelve: true, valor: (s) => s.memo || null,
                        celda: (s) => (
                          <>
                            {s.memo || "—"}
                            {s.source === "manual" ? <span className="pill on" style={{ marginLeft: 6 }}>{t("emp.week.pillAdded")}</span>
                              : s.source === "adjusted" ? <span className="pill wait" style={{ marginLeft: 6 }}>{t("emp.week.pillAdjusted")}</span> : null}
                            {breaksText(s) && <div className="small muted" style={{ marginTop: 2 }}>{breaksText(s)}</div>}
                          </>
                        ) },
                      { key: "duracion", en: t("emp.week.colDuration"), es: t("emp.week.colDuration"), ancho: 120, numerico: true,
                        valor: (s) => s.durationSeconds, celda: (s) => fmtClock(s.durationSeconds) },
                    ]} />
                </div>
              )}
            </div>
          );
        })
      )}
      <p className="small muted" style={{ marginTop: 10 }}>
        {status === "active"
          ? t("emp.week.activeNote")
          : t("emp.week.lockedNote")}
      </p>
      </>}
    </div>

    {handoffAbierto && <TarjetaDeHandoff key={handoffAbierto} uid={me.id} dia={handoffAbierto} inicial={handoffDe(handoffAbierto)} onCerrar={() => setHandoffAbierto(null)} />}

    {/* Mudados aquí desde Registrar tiempo, para el empleado presencial (D-489). */}
    {secciones.boletin && <MiBoletinSec />}
    {/* Sin las cifras de horas encima («Hoy», «Esta semana de pago»): solo la tabla (D-517). */}
    {secciones.fichajesDeHoy && dia && <FichajesDeHoy d={dia} cifras={false} />}
    </>
  );
}
