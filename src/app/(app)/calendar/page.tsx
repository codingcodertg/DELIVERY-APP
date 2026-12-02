"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { canOpenTab, roleHome } from "@/lib/constants";
import { ChipDelDia, useChoferes } from "@/components/CupoDeDias";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { choferesDelDia, diaDeLaSemana, estaFueraPorAusencia, masDias, type EstadoDelDia } from "@/lib/cupo-del-dia";
import { getCalendarioDeAusencias, reviewTimeOff, type FilaDelCalendario } from "@/app/timetracker/clock-in/actions/timeoff";
import {
  cambiaCalendario, CUPO_LOCAL, cupoDeLaBase, cupoLocal, leeCalendario, TOPE_DE_FLOTA,
  type Calendario, type CambioDelCalendario, type ChoferDelCalendario,
} from "@/lib/usa-cupo-de-dias";
import { todayISO } from "@/lib/utils";
import { useSalidasDelDia } from "@/lib/usa-salida-del-dia";
import { minutosDeTexto, salidaTrasElCambio, textoDeMinutos } from "@/lib/salida-del-dia";
import { useAjustesDeChofer } from "@/lib/usa-ajustes-de-chofer";
import { DAY_START_MIN } from "@/lib/usa-medida-de-rutas";
import { minutosDeHora } from "@/lib/route-settings";

/**
 * Calendario de choferes (solo admin). El dueño, 2026-12-01: «EL CALENDARIO LO ARMA ADMIN ONLY» · «DOMINGOS NO SE ABRE».
 * Un mes en cuadrícula: cada día dice lo que queda; pulsarlo abre su tarjeta (quién trabaja, cerrar el día). Debajo, el
 * patrón de la semana y el tope de cada chofer. De aquí sale el cupo que ventas ve al elegir la fecha (362).
 */
const DIAS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const DIAS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Calendario 2 en 1 (el dueño, 2026-12-02: «el calendario así como lo tienes de los slots para órdenes… que se integre 2
 * en 1»). Cada día enseña también quién falta (solicitudes de Time Tracker): choferes primero, luego los demás; aprobada =
 * ficha llena, pendiente = rayada. El tiempo libre APROBADO de un chofer lo saca del cupo (369) salvo que el admin lo
 * marque trabajando ese día. La tarjeta de la solicitud abre aquí encima y aprueba/deniega con la acción de Time Tracker.
 */
type VerAusencias = "choferes" | "todos" | "no";
const CLAVE_VER = "rtg-calendario-ver-ausencias";
const TIPO_EN: Record<string, string> = { vacation: "Vacation", sick: "Sick", schedule_change: "Schedule change", shift_swap: "Shift swap" };
const TIPO_ES: Record<string, string> = { vacation: "Vacaciones", sick: "Enfermedad", schedule_change: "Cambio de horario", shift_swap: "Cambio de turno" };
/** Cambio de horario o de turno: no saca a nadie del día; se ve con ⇄ como en Time Tracker. */
const esTurno = (tipo: string) => tipo === "schedule_change" || tipo === "shift_swap";
const tocaElDia = (a: FilaDelCalendario, f: string) => a.start_date.slice(0, 10) <= f && f <= a.end_date.slice(0, 10);
/** Quién falta ese día según el filtro: choferes primero, luego los demás; aprobadas antes que pendientes. */
function ausentesDelDia(todas: readonly FilaDelCalendario[], fecha: string, ver: VerAusencias, idsChoferes: ReadonlySet<string>): FilaDelCalendario[] {
  if (ver === "no") return [];
  return todas
    .filter((a) => (a.status === "approved" || a.status === "pending") && tocaElDia(a, fecha))
    .filter((a) => ver === "todos" || idsChoferes.has(a.employee_id))
    .sort((a, b) => Number(!idsChoferes.has(a.employee_id)) - Number(!idsChoferes.has(b.employee_id))
      || Number(a.status !== "approved") - Number(b.status !== "approved") || a.nombre.localeCompare(b.nombre));
}
/** Ficha compacta como la del calendario de ausencias: aprobada llena, pendiente rayada. */
function estiloDeFicha(a: FilaDelCalendario, chofer: boolean): CSSProperties {
  const color = chofer ? "var(--accent)" : "var(--muted)";
  return {
    font: "inherit", display: "block", width: "100%", minWidth: 0, margin: "1px 0 0", padding: "0 3px", borderRadius: 4, fontSize: 10, lineHeight: "14px",
    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left", cursor: "pointer",
    border: `1px ${a.status === "pending" ? "dashed" : "solid"} ${color}`,
    background: a.status === "pending" ? `repeating-linear-gradient(135deg, var(--line) 0 4px, transparent 4px 8px)` : chofer ? "var(--accent-soft, var(--line))" : "var(--line)",
    color: "var(--text)", fontStyle: a.status === "pending" ? "italic" : "normal",
  };
}

export default function CalendarioPage() {
  const { me, deliveries, notify } = useData();
  const { lang, t } = usePrefs();
  const es = lang === "es";
  const choferes = useChoferes();
  const [mes, setMes] = useState(() => todayISO().slice(0, 7));
  const [cal, setCal] = useState<Calendario | null>(null);
  const [dias, setDias] = useState<EstadoDelDia[] | null>(null);
  const [sinBase, setSinBase] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [tope, setTope] = useState<ChoferDelCalendario | null>(null);
  const [ausencias, setAusencias] = useState<FilaDelCalendario[]>([]);
  const [solicitud, setSolicitud] = useState<string | null>(null);
  const [ver, setVer] = useState<VerAusencias>(() => {
    try { const v = typeof localStorage !== "undefined" ? localStorage.getItem(CLAVE_VER) : null; if (v === "todos" || v === "no" || v === "choferes") return v; } catch { /* sin acceso */ }
    return "choferes";
  });
  const cambiaVer = (v: VerAusencias) => { setVer(v); try { localStorage.setItem(CLAVE_VER, v); } catch { /* sin acceso */ } };
  const idsChoferes = useMemo(() => new Set(choferes.map((c) => c.id)), [choferes]);

  const inicio = `${mes}-01`;
  const nDias = useMemo(() => { const [y, m] = mes.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }, [mes]);

  const carga = useCallback(async () => {
    const [c, aus] = await Promise.all([leeCalendario(choferes), getCalendarioDeAusencias(inicio, masDias(inicio, nDias - 1))]);
    if (!aus.ok) notify(t(`Time off could not be loaded: ${aus.message}`, `No se pudieron cargar las faltas: ${aus.message}`));
    const lista = aus.ok ? aus.ausencias : [];
    setAusencias(lista);
    setCal(c); setSinBase(!c);
    if (!c) { setDias(null); return; }
    setDias(CUPO_LOCAL ? cupoLocal(c, choferes, deliveries, inicio, nDias, null, lista) : await cupoDeLaBase(inicio, nDias));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choferes, deliveries, inicio, nDias]);
  useEffect(() => { void carga(); }, [carga]);

  if (!me) return null;
  if (!canOpenTab("calendar", me)) {
    return (
      <div className="page-head"><h2>{t("Driver calendar", "Calendario de choferes")}</h2>
        <Link href={roleHome(me.role)} className="btn btn-primary">← {t("Back", "Volver")}</Link></div>
    );
  }

  const cambia = async (c: CambioDelCalendario) => {
    const err = await cambiaCalendario(c, choferes);
    if (err) notify(err); else await carga();
  };
  const moverMes = (n: number) => { const [y, m] = mes.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMes(d.toISOString().slice(0, 7)); };
  const hueco = diaDeLaSemana(inicio);
  const tituloMes = new Date(`${inicio}T12:00:00`).toLocaleDateString(es ? "es-MX" : "en-US", { month: "long", year: "numeric" });
  const elDia = abierto ? dias?.find((d) => d.fecha === abierto) ?? null : null;

  const columnas: ColumnaEstandar<ChoferDelCalendario>[] = [
    { key: "nombre", en: "Driver", es: "Chofer", valor: (c) => c.nombre, fija: true, ancho: 180 },
    { key: "ordenes", en: "Orders / day", es: "Órdenes / día", numerico: true, ancho: 120, valor: (c) => (cal?.topes.find((x) => x.driver_id === c.id) ?? TOPE_DE_FLOTA).max_orders },
    { key: "millas", en: "Miles / day", es: "Millas / día", numerico: true, ancho: 120, valor: (c) => Number((cal?.topes.find((x) => x.driver_id === c.id) ?? TOPE_DE_FLOTA).max_miles) },
    { key: "dias", en: "Weekly days", es: "Días de la semana", ancho: 220, valor: (c) => (cal?.semana ?? []).filter((s) => s.driver_id === c.id).sort((a, b) => a.dow - b.dow).map((s) => (es ? DIAS_ES : DIAS_EN)[s.dow]).join(" ") },
  ];

  return (
    <>
      <div className="page-head" style={{ flexWrap: "wrap", gap: 8 }}>
        <h2 style={{ margin: 0 }}>🗓 {t("Driver calendar", "Calendario de choferes")}</h2>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "nowrap" }}>
          <label className="hint" style={{ margin: 0, display: "flex", gap: 4, alignItems: "center", whiteSpace: "nowrap" }}>
            <span className="cal-ver-rotulo">{t("Time off", "Faltas")}</span>
            <select data-ver-ausencias value={ver} onChange={(e) => cambiaVer(e.target.value as VerAusencias)} style={{ width: "auto", padding: "2px 6px", fontSize: 12 }}
              aria-label={t("Show time off", "Ver faltas")}>
              <option value="choferes">{t("Drivers", "Choferes")}</option>
              <option value="todos">{t("Everyone", "Todos")}</option>
              <option value="no">{t("Off", "No")}</option>
            </select>
          </label>
          <button type="button" className="btn btn-sm" onClick={() => moverMes(-1)} aria-label={t("Previous month", "Mes anterior")}>‹</button>
          <b style={{ minWidth: 140, textAlign: "center", textTransform: "capitalize" }} data-mes>{tituloMes}</b>
          <button type="button" className="btn btn-sm" onClick={() => moverMes(1)} aria-label={t("Next month", "Mes siguiente")}>›</button>
        </div>
      </div>
      {sinBase && <div className="empty">{t("The calendar tables are not in the database yet (migration 362).", "Las tablas del calendario aún no están en la base (migración 362).")}</div>}
      {dias && (
        <div className="card" style={{ padding: 10 }}>
          {/* En el teléfono la celda mide ~46 px: el estado baja de tamaño para que «Closed» / «Cerrado» quepa entero. */}
          <style>{".cal-estado{font-size:11px}@media (max-width:480px){.cal-estado{font-size:9px;letter-spacing:-.2px}[data-dia-calendario]{padding:3px!important}}"}</style>
          <div data-calendario style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4 }}>
            {(es ? DIAS_ES : DIAS_EN).map((d) => <div key={d} style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)", textAlign: "center" }}>{d}</div>)}
            {Array.from({ length: hueco }, (_, i) => <div key={"h" + i} />)}
            {dias.map((d) => {
              const ids = cal ? choferesDelDia(d.fecha, cal.semana, cal.excepciones, ausencias) : [];
              const fuera = ausentesDelDia(ausencias, d.fecha, ver, idsChoferes);
              const avisoPendiente = ausencias.some((a) => a.status === "pending" && (a.type === "vacation" || a.type === "sick") && idsChoferes.has(a.employee_id) && tocaElDia(a, d.fecha) && ids.includes(a.employee_id));
              const nombres = ids.map((id) => choferes.find((c) => c.id === id)?.nombre.split(" ")[0] ?? "?");
              return (
                <div key={d.fecha} role="button" tabIndex={0} data-dia-calendario={d.fecha}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setAbierto(d.fecha); } }} data-estado={d.estado} onClick={() => setAbierto(d.fecha)}
                  style={{
                    minWidth: 0, minHeight: 64, padding: 4, borderRadius: 8, font: "inherit", textAlign: "left", cursor: "pointer",
                    border: `1px solid ${d.fecha === todayISO() ? "var(--accent)" : "var(--line)"}`,
                    background: d.estado === "cerrado" ? "var(--red-chip-bg)" : d.estado === "lleno" ? "var(--amber-soft)" : "var(--card)", color: "var(--text)",
                  }}>
                  <div style={{ fontWeight: 700, fontSize: 13, display: "flex", justifyContent: "space-between" }}>{Number(d.fecha.slice(8))}
                    {avisoPendiente && <span data-aviso-pendiente title={t("A driver has pending time off this day", "Un chofer tiene una falta pendiente este día")}>⚠</span>}</div>
                  <div className="cal-estado" style={{ fontWeight: 700, color: d.estado === "abierto" ? "var(--green)" : "var(--red)", whiteSpace: "nowrap" }}>
                    {d.estado === "abierto" ? `${d.usado.ordenes}/${d.capacidad.ordenes}` : d.estado === "lleno" ? t("Full", "Lleno") : t("Closed", "Cerrado")}
                  </div>
                  <div className="cal-nombres" style={{ fontSize: 10, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.estado === "cerrado" && d.motivo === "cerrado" ? "" : nombres.join(", ")}</div>
                  {fuera.slice(0, 2).map((a) => (
                    <button key={a.id} type="button" data-ficha-ausencia={a.id} style={estiloDeFicha(a, idsChoferes.has(a.employee_id))}
                      title={`${a.nombre} · ${(es ? TIPO_ES : TIPO_EN)[a.type] ?? a.type} · ${a.status === "approved" ? t("Approved", "Aprobada") : t("Pending", "Pendiente")}`}
                      onClick={(e) => { e.stopPropagation(); setSolicitud(a.id); }}>{esTurno(a.type) ? "⇄ " : ""}{a.nombre.split(" ")[0]}</button>
                  ))}
                  {fuera.length > 2 && <div style={{ fontSize: 10, color: "var(--muted)" }}>+{fuera.length - 2}</div>}
                </div>
              );
            })}
          </div>
          <p className="hint" style={{ marginBottom: 0 }}>
            {ver !== "no" && <>{t("Chips = people off (solid approved, striped pending). A driver on approved time off leaves that day's capacity unless you mark them working in the day card. ⚠ = a driver has pending time off. ", "Fichas = quién falta (llena aprobada, rayada pendiente). Un chofer con falta aprobada sale del cupo de ese día salvo que lo marques trabajando en la tarjeta del día. ⚠ = un chofer tiene una falta pendiente. ")}</>}
            {t("Each day shows orders booked / capacity. A day fills with whichever runs out first: orders, miles (round trip) or shift hours. Sundays are always closed; a day with no drivers is closed.",
               "Cada día dice órdenes agendadas / cupo. El día se llena con lo primero que se acabe: órdenes, millas (ida y vuelta) u horas del turno. El domingo siempre está cerrado; un día sin choferes está cerrado.")}
          </p>
        </div>
      )}

      {cal && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t("Weekly pattern", "Patrón de la semana")}</h3>
          <p className="hint" style={{ marginTop: 0 }}>{t("Who works each weekday by default. A single day can be changed in its card.", "Quién trabaja cada día por defecto. Un día suelto se cambia en su tarjeta.")}</p>
          <div style={{ overflowX: "auto" }}>
            {/* A 390 px cabe entera: letra corta del día en el teléfono y celdas angostas; el nombre se corta con «…». */}
            <style>{".pat-largo{display:inline}.pat-corto{display:none}@media (max-width:480px){.pat-largo{display:none}.pat-corto{display:inline}[data-patron-semana] th,[data-patron-semana] td{padding:6px 2px!important}}"}</style>
            <table className="tbl" data-patron-semana style={{ width: "100%", tableLayout: "fixed" }}>
              <thead><tr><th style={{ width: "34%", textAlign: "left" }}>{t("Driver", "Chofer")}</th>{[1, 2, 3, 4, 5, 6].map((d) => (
                <th key={d} style={{ textAlign: "center" }}>
                  <span className="pat-largo">{(es ? DIAS_ES : DIAS_EN)[d]}</span>
                  <span className="pat-corto">{(es ? ["D", "L", "M", "X", "J", "V", "S"] : ["S", "M", "T", "W", "T", "F", "S"])[d]}</span>
                </th>))}</tr></thead>
              <tbody>
                {choferes.map((c) => (
                  <tr key={c.id}>
                    <td style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={c.nombre}>{c.nombre}</td>
                    {[1, 2, 3, 4, 5, 6].map((dow) => {
                      const on = cal.semana.some((s) => s.dow === dow && s.driver_id === c.id);
                      return <td key={dow} style={{ textAlign: "center" }}><input type="checkbox" checked={on} aria-label={`${c.nombre} ${DIAS_EN[dow]}`}
                        onChange={(e) => void cambia({ tipo: "semana", dow, driver_id: c.id, trabaja: e.target.checked })} /></td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {cal && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t("Daily limit per driver", "Tope diario por chofer")}</h3>
          <p className="hint" style={{ marginTop: 0 }}>{t("Seeded from history (80th percentile of the days each driver already did). Click a driver to change it.", "Sembrado con el histórico (percentil 80 de los días que ya hizo cada chofer). Pulsa un chofer para cambiarlo.")}</p>
          <TablaEstandar id="calendario-topes" columnas={columnas} filas={choferes} claveDe={(c) => c.id} onFila={setTope} sinCaja />
        </div>
      )}

      {elDia && cal && (
        <TarjetaDelDia d={elDia} cal={cal} choferes={choferes} es={es} t={t} onCambia={cambia} onCerrar={() => setAbierto(null)}
          ausencias={ausencias} fuera={ausentesDelDia(ausencias, elDia.fecha, ver === "no" ? "todos" : ver, idsChoferes)} idsChoferes={idsChoferes} onSolicitud={setSolicitud} />
      )}
      {solicitud && (() => {
        const s = ausencias.find((a) => a.id === solicitud);
        return s ? <TarjetaDeSolicitud s={s} es={es} t={t} onCerrar={() => setSolicitud(null)}
          onDecidir={async (decision) => {
            const r = await reviewTimeOff({ id: s.id, decision });
            if (!r.ok) { notify(r.message); return; }
            setSolicitud(null); await carga();
          }} /> : null;
      })()}
      {tope && cal && (
        <TarjetaDeTope chofer={tope} cal={cal} t={t} onCerrar={() => setTope(null)}
          onGuardar={async (o, m) => { await cambia({ tipo: "tope", driver_id: tope.id, max_orders: o, max_miles: m }); setTope(null); }} />
      )}
    </>
  );
}

function TarjetaDelDia({ d, cal, choferes, es, t, onCambia, onCerrar, ausencias, fuera, idsChoferes, onSolicitud }: {
  d: EstadoDelDia; cal: Calendario; choferes: ChoferDelCalendario[]; es: boolean;
  t: (en: string, es: string) => string; onCambia: (c: CambioDelCalendario) => Promise<void>; onCerrar: () => void;
  ausencias: FilaDelCalendario[]; fuera: FilaDelCalendario[]; idsChoferes: ReadonlySet<string>; onSolicitud: (id: string) => void;
}) {
  const domingo = diaDeLaSemana(d.fecha) === 0;
  const ids = choferesDelDia(d.fecha, cal.semana, cal.excepciones, ausencias);
  // D-1240 (360): la hora de salida de cada chofer ESE día, la misma tabla y reglas que la fila «Base: salida» del Gestor
  // de rutas: lo que se cambie aquí lo ve el Gestor y al revés. Lo de siempre = entrada del turno (Ajustes → Rutas) o 08:30.
  const salidas = useSalidasDelDia(d.fecha, !domingo);
  const ajustes = useAjustesDeChofer();
  const [editaSalida, setEditaSalida] = useState<string | null>(null);
  const { notify } = useData();
  const deSiempre = (id: string) => minutosDeHora(ajustes.find((a) => a.profile_id === id)?.shift_start ?? null) ?? DAY_START_MIN;
  const sinTablaSalidas = salidas.fuente === "sin_tabla" || salidas.fuente === "error";
  const guardaSalida = async (id: string, min: number | null) => {
    setEditaSalida(null);
    const valor = salidaTrasElCambio(min, deSiempre(id));
    if ((salidas.salidas[id] ?? null) === valor) return;
    const r = await salidas.guarda(id, valor);
    if (!r.ok) notify(r.faltaLaTabla
      ? t("Can't save the start time yet: the database is missing migration 360.", "Aún no se puede guardar la hora de salida: a la base le falta la migración 360.")
      : t(`Start time not saved: ${r.detalle}`, `No se guardó la hora de salida: ${r.detalle}`));
  };
  const cerrado = cal.cerrados.find((c) => c.day === d.fecha);
  const [motivo, setMotivo] = useState(cerrado?.reason ?? "");
  const horas = (m: number) => `${Math.round(m / 6) / 10} h`;
  return (
    <div className="overlay" data-tarjeta-dia={d.fecha} onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 460 }}>
        <h3 style={{ marginTop: 0 }}>🗓 {new Date(`${d.fecha}T12:00:00`).toLocaleDateString(es ? "es-MX" : "en-US", { weekday: "long", month: "short", day: "numeric" })}</h3>
        <div style={{ marginBottom: 10 }}><ChipDelDia d={d} elegido={false} onElige={null} es={es} /></div>
        {!domingo && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, fontSize: 13, marginBottom: 12 }} data-cuenta-dia>
            <div className="card" style={{ padding: 8, margin: 0 }}><div className="hint" style={{ margin: 0 }}>{t("Orders", "Órdenes")}</div><b>{d.usado.ordenes} / {d.capacidad.ordenes}</b></div>
            <div className="card" style={{ padding: 8, margin: 0 }}><div className="hint" style={{ margin: 0 }}>{t("Miles", "Millas")}</div><b>{Math.round(d.usado.millas)} / {Math.round(d.capacidad.millas)}</b></div>
            <div className="card" style={{ padding: 8, margin: 0 }}><div className="hint" style={{ margin: 0 }}>{t("Hours", "Horas")}</div><b>{horas(d.usado.minutos)} / {horas(d.capacidad.minutos)}</b></div>
          </div>
        )}
        {domingo ? (
          <p className="hint">{t("Sundays are always closed.", "Los domingos siempre están cerrados.")}</p>
        ) : (
          <>
            <div className="section-label">{t("Drivers working this day", "Choferes que trabajan este día")}</div>
            {choferes.map((c) => {
              const on = ids.includes(c.id);
              const enPatron = cal.semana.some((s) => s.dow === diaDeLaSemana(d.fecha) && s.driver_id === c.id);
              // 369: con falta aprobada, lo normal ese día es NO trabajar; marcarlo escribe la excepción (works = true).
              const deFalta = estaFueraPorAusencia(d.fecha, c.id, ausencias);
              const normal = enPatron && !deFalta;
              return (
                <label key={c.id} className="check" style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", cursor: "pointer" }}>
                  <input type="checkbox" data-chofer-dia={c.id} checked={on} style={{ width: "auto" }}
                    onChange={(e) => void onCambia({ tipo: "dia", day: d.fecha, driver_id: c.id, works: e.target.checked === normal ? null : e.target.checked })} />
                  <span>{c.nombre}</span>
                  {on && (() => {
                    const elegida = salidas.salidas[c.id];
                    const hora = textoDeMinutos(elegida ?? deSiempre(c.id));
                    if (editaSalida === c.id) return (
                      <span data-salida-calendario="editando" style={{ marginLeft: "auto", display: "inline-flex", gap: 4, alignItems: "center" }}>
                        <input type="time" autoFocus defaultValue={hora} aria-label={t("Start time for this day", "Hora de salida de este día")} style={{ fontSize: 12, padding: "1px 2px", width: 96 }}
                          onKeyDown={(ev) => { if (ev.key === "Enter") void guardaSalida(c.id, minutosDeTexto(ev.currentTarget.value)); if (ev.key === "Escape") setEditaSalida(null); }}
                          onBlur={(ev) => void guardaSalida(c.id, minutosDeTexto(ev.currentTarget.value))} />
                      </span>
                    );
                    return (
                      <span style={{ marginLeft: "auto", display: "inline-flex", gap: 4, alignItems: "center", whiteSpace: "nowrap", fontSize: 12 }}>
                        <button type="button" data-salida-calendario={elegida != null ? "cambiada" : "de-siempre"} disabled={sinTablaSalidas}
                          title={sinTablaSalidas ? t("Changing the start time needs migration 360 in the database", "Cambiar la hora de salida necesita la migración 360 en la base")
                            : t("Change this driver's start time for this day only", "Cambiar la hora de salida de este chofer solo para este día")}
                          onClick={(e) => { e.preventDefault(); setEditaSalida(c.id); }}
                          style={{ font: "inherit", fontWeight: 600, padding: 0, border: 0, background: "none", cursor: sinTablaSalidas ? "not-allowed" : "pointer", color: elegida != null ? "var(--blue, #2563eb)" : "inherit" }}>
                          {t("Leaves", "Sale")} {hora} ✎
                        </button>
                        {elegida != null && (
                          <button type="button" data-salida-calendario-reset aria-label={t("Reset start time", "Restablecer hora de salida")}
                            title={t(`Back to the usual start (${textoDeMinutos(deSiempre(c.id))})`, `Volver a la hora de siempre (${textoDeMinutos(deSiempre(c.id))})`)}
                            onClick={(e) => { e.preventDefault(); void guardaSalida(c.id, null); }}
                            style={{ font: "inherit", padding: "0 2px", border: 0, background: "none", cursor: "pointer", color: "var(--ink-soft, var(--muted))" }}>↺</button>
                        )}
                      </span>
                    );
                  })()}
                  {deFalta && !on && <span className="hint" data-de-falta style={{ margin: 0 }}>· {t("on time off", "de falta")}</span>}
                  {on !== normal && <span className="hint" style={{ margin: 0 }}>· {deFalta ? t("working despite time off", "trabaja aunque tiene falta") : t("only this day", "solo este día")}</span>}
                </label>
              );
            })}
            <div className="section-label" style={{ marginTop: 12 }}>{t("Who is off", "Quién falta")}</div>
            {fuera.length === 0 ? <p className="hint" style={{ marginTop: 0 }}>{t("Nobody is off this day.", "Nadie falta este día.")}</p> : (
              <ul data-faltan-dia style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {fuera.map((a) => (
                  <li key={a.id} style={{ padding: "2px 0" }}>
                    <button type="button" className="btn-ghost btn-sm" data-abre-solicitud={a.id} onClick={() => onSolicitud(a.id)}
                      style={{ textAlign: "left", padding: "2px 4px" }}>
                      <b>{esTurno(a.type) ? "⇄ " : ""}{a.nombre}</b>
                      <span className="hint" style={{ margin: 0 }}> · {idsChoferes.has(a.employee_id) ? t("Driver", "Chofer") + " · " : ""}{(es ? TIPO_ES : TIPO_EN)[a.type] ?? a.type} · {a.status === "approved" ? t("Approved", "Aprobada") : t("Pending", "Pendiente")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="section-label" style={{ marginTop: 12 }}>{t("Close the day", "Cerrar el día")}</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input type="text" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={120} placeholder={t("Reason (optional)", "Motivo (opcional)")} style={{ flex: "1 1 180px", minWidth: 0 }} />
              {cerrado
                ? <button type="button" className="btn" data-abrir-dia onClick={() => void onCambia({ tipo: "cerrado", day: d.fecha, cerrado: false })}>{t("Reopen", "Reabrir")}</button>
                : <button type="button" className="btn btn-danger" data-cerrar-dia onClick={() => void onCambia({ tipo: "cerrado", day: d.fecha, cerrado: true, reason: motivo.trim() || null })}>{t("Close day", "Cerrar día")}</button>}
            </div>
          </>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
          <button type="button" className="btn btn-primary" onClick={onCerrar}>{t("Done", "Listo")}</button>
        </div>
      </div>
    </div>
  );
}

function TarjetaDeSolicitud({ s, es, t, onCerrar, onDecidir }: {
  s: FilaDelCalendario; es: boolean; t: (en: string, es: string) => string;
  onCerrar: () => void; onDecidir: (d: "approved" | "denied") => Promise<void>;
}) {
  const [ocupado, setOcupado] = useState(false);
  const f = (x: string) => new Date(`${x.slice(0, 10)}T12:00:00`).toLocaleDateString(es ? "es-MX" : "en-US", { weekday: "short", month: "short", day: "numeric" });
  const decide = async (d: "approved" | "denied") => { setOcupado(true); try { await onDecidir(d); } finally { setOcupado(false); } };
  return (
    <div className="overlay" data-tarjeta-solicitud={s.id} onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 420 }}>
        <h3 style={{ marginTop: 0 }}>{s.nombre}</h3>
        <div style={{ display: "grid", gap: 4, fontSize: 14 }}>
          <div><span className="hint">{t("Type", "Tipo")}:</span> <b>{(es ? TIPO_ES : TIPO_EN)[s.type] ?? s.type}</b></div>
          <div><span className="hint">{t("Dates", "Fechas")}:</span> {f(s.start_date)}{s.end_date !== s.start_date ? " → " + f(s.end_date) : ""}</div>
          <div><span className="hint">{t("Status", "Estado")}:</span> <b style={{ color: s.status === "approved" ? "var(--green)" : s.status === "denied" ? "var(--red)" : "var(--amber, inherit)" }}>
            {s.status === "approved" ? t("Approved", "Aprobada") : s.status === "denied" ? t("Denied", "Denegada") : t("Pending", "Pendiente")}</b></div>
          {(s.grupo || s.tienda) && <div className="hint" style={{ margin: 0 }}>{[s.grupo, s.tienda].filter(Boolean).join(" · ")}</div>}
          {s.note && <div><span className="hint">{t("Note", "Nota")}:</span> “{s.note}”</div>}
          {s.manager_comment && <div className="hint" style={{ margin: 0 }}>{s.manager_comment}</div>}
        </div>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
          {s.status === "pending" && <>
            <button type="button" className="btn btn-danger" disabled={ocupado} data-deniega onClick={() => void decide("denied")}>{t("Deny", "Denegar")}</button>
            <button type="button" className="btn btn-primary" disabled={ocupado} data-aprueba onClick={() => void decide("approved")}>{t("Approve", "Aprobar")}</button>
          </>}
          <button type="button" className="btn" onClick={onCerrar}>{t("Close", "Cerrar")}</button>
        </div>
      </div>
    </div>
  );
}

function TarjetaDeTope({ chofer, cal, t, onCerrar, onGuardar }: {
  chofer: ChoferDelCalendario; cal: Calendario; t: (en: string, es: string) => string;
  onCerrar: () => void; onGuardar: (ordenes: number, millas: number) => Promise<void>;
}) {
  const actual = cal.topes.find((x) => x.driver_id === chofer.id) ?? TOPE_DE_FLOTA;
  const [o, setO] = useState(String(actual.max_orders));
  const [m, setM] = useState(String(actual.max_miles));
  const ok = /^\d+$/.test(o) && /^\d+(\.\d+)?$/.test(m);
  return (
    <div className="overlay" data-tarjeta-tope onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 380 }}>
        <h3 style={{ marginTop: 0 }}>{chofer.nombre}</h3>
        <div className="field"><label>{t("Max orders per day", "Máximo de órdenes al día")}</label><input inputMode="numeric" value={o} onChange={(e) => setO(e.target.value)} /></div>
        <div className="field"><label>{t("Max miles per day (round trip)", "Máximo de millas al día (ida y vuelta)")}</label><input inputMode="decimal" value={m} onChange={(e) => setM(e.target.value)} /></div>
        <p className="hint">{t("Saturday limits scale down with the shorter shift (8:30–16:00).", "El sábado los topes bajan con el turno más corto (8:30–16:00).")}</p>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
          <button type="button" className="btn btn-primary" disabled={!ok} onClick={() => void onGuardar(Number(o), Number(m))}>{t("Save", "Guardar")}</button>
        </div>
      </div>
    </div>
  );
}

