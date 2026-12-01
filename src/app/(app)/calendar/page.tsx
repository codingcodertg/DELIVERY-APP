"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { canOpenTab, roleHome } from "@/lib/constants";
import { ChipDelDia, useChoferes } from "@/components/CupoDeDias";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { choferesDelDia, diaDeLaSemana, type EstadoDelDia } from "@/lib/cupo-del-dia";
import {
  cambiaCalendario, CUPO_LOCAL, cupoDeLaBase, cupoLocal, leeCalendario, TOPE_DE_FLOTA,
  type Calendario, type CambioDelCalendario, type ChoferDelCalendario,
} from "@/lib/usa-cupo-de-dias";
import { todayISO } from "@/lib/utils";

/**
 * Calendario de choferes (solo admin). El dueño, 2026-12-01: «EL CALENDARIO LO ARMA ADMIN ONLY» · «DOMINGOS NO SE ABRE».
 * Un mes en cuadrícula: cada día dice lo que queda; pulsarlo abre su tarjeta (quién trabaja, cerrar el día). Debajo, el
 * patrón de la semana y el tope de cada chofer. De aquí sale el cupo que ventas ve al elegir la fecha (362).
 */
const DIAS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const DIAS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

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

  const inicio = `${mes}-01`;
  const nDias = useMemo(() => { const [y, m] = mes.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }, [mes]);

  const carga = useCallback(async () => {
    const c = await leeCalendario(choferes);
    setCal(c); setSinBase(!c);
    if (!c) { setDias(null); return; }
    setDias(CUPO_LOCAL ? cupoLocal(c, choferes, deliveries, inicio, nDias) : await cupoDeLaBase(inicio, nDias));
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
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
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
              const ids = cal ? choferesDelDia(d.fecha, cal.semana, cal.excepciones) : [];
              const nombres = ids.map((id) => choferes.find((c) => c.id === id)?.nombre.split(" ")[0] ?? "?");
              return (
                <button key={d.fecha} type="button" data-dia-calendario={d.fecha} data-estado={d.estado} onClick={() => setAbierto(d.fecha)}
                  style={{
                    minWidth: 0, minHeight: 64, padding: 4, borderRadius: 8, font: "inherit", textAlign: "left", cursor: "pointer",
                    border: `1px solid ${d.fecha === todayISO() ? "var(--accent)" : "var(--line)"}`,
                    background: d.estado === "cerrado" ? "var(--red-chip-bg)" : d.estado === "lleno" ? "var(--amber-soft)" : "var(--card)", color: "var(--text)",
                  }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{Number(d.fecha.slice(8))}</div>
                  <div className="cal-estado" style={{ fontWeight: 700, color: d.estado === "abierto" ? "var(--green)" : "var(--red)", whiteSpace: "nowrap" }}>
                    {d.estado === "abierto" ? `${d.usado.ordenes}/${d.capacidad.ordenes}` : d.estado === "lleno" ? t("Full", "Lleno") : t("Closed", "Cerrado")}
                  </div>
                  <div className="cal-nombres" style={{ fontSize: 10, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.estado === "cerrado" && d.motivo === "cerrado" ? "" : nombres.join(", ")}</div>
                </button>
              );
            })}
          </div>
          <p className="hint" style={{ marginBottom: 0 }}>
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
        <TarjetaDelDia d={elDia} cal={cal} choferes={choferes} es={es} t={t} onCambia={cambia} onCerrar={() => setAbierto(null)} />
      )}
      {tope && cal && (
        <TarjetaDeTope chofer={tope} cal={cal} t={t} onCerrar={() => setTope(null)}
          onGuardar={async (o, m) => { await cambia({ tipo: "tope", driver_id: tope.id, max_orders: o, max_miles: m }); setTope(null); }} />
      )}
    </>
  );
}

function TarjetaDelDia({ d, cal, choferes, es, t, onCambia, onCerrar }: {
  d: EstadoDelDia; cal: Calendario; choferes: ChoferDelCalendario[]; es: boolean;
  t: (en: string, es: string) => string; onCambia: (c: CambioDelCalendario) => Promise<void>; onCerrar: () => void;
}) {
  const domingo = diaDeLaSemana(d.fecha) === 0;
  const ids = choferesDelDia(d.fecha, cal.semana, cal.excepciones);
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
              return (
                <label key={c.id} className="check" style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", cursor: "pointer" }}>
                  <input type="checkbox" data-chofer-dia={c.id} checked={on} style={{ width: "auto" }}
                    onChange={(e) => void onCambia({ tipo: "dia", day: d.fecha, driver_id: c.id, works: e.target.checked === enPatron ? null : e.target.checked })} />
                  <span>{c.nombre}</span>
                  {on !== enPatron && <span className="hint" style={{ margin: 0 }}>· {t("only this day", "solo este día")}</span>}
                </label>
              );
            })}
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

