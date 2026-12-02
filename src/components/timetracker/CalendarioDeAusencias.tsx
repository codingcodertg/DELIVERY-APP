"use client";

import { useEffect, useRef, useState } from "react";
import { getCalendarioDeAusencias, type FilaDelCalendario } from "@/app/timetracker/clock-in/actions/timeoff";
import { getCupoParaFichaje, type CupoParaFichaje } from "@/app/timetracker/clock-in/actions/cupo";
import { getLang, useT } from "@/lib/timetracker/i18n";
import { Modal } from "@/components/timetracker/Modal";
import {
  ausentesPorDia,
  cuadriculaDelMes,
  esCambioDeTurno,
  ESTADOS_DEL_CALENDARIO,
  FILTROS_INICIALES,
  filtrarAusencias,
  mesVecino,
  opcionesDeFiltro,
  recorteDeDia,
  type Ausente,
  type FiltrosDelCalendario,
  type Opcion,
} from "@/lib/timetracker/calendario-de-ausencias";

/**
 * Quién falta en qué días (D-1155, ayuda de Roberto, 24 nov 2026), con filtros y ficha (calendario-permisos,
 * Roberto, 2 dic 2026: «ver las faltas de diciembre»).
 *
 * Arriba, una barra oscura en UN renglón: el mes y los filtros (persona, grupo, tienda, estado). En el teléfono la
 * barra se desliza de lado en vez de partirse en dos. Cada celda enseña el número del día y las fichas de quien está
 * fuera: aprobada = ficha llena; pendiente = rayada; denegada = tachada (oculta por defecto, se pide en «Estado»);
 * cambio de horario o de turno = ficha con borde y ⇄, porque no saca a nadie del día.
 *
 * Tocar una ficha abre la solicitud en una tarjeta encima (no lleva a otra pantalla). Tocar un día enseña debajo la
 * lista entera de ese día, y cada nombre abre su tarjeta. Aprobar y denegar salen solo en las pendientes y usan la
 * misma acción que la lista (`reviewTimeOff`, vía `decidir`): una aprobada no se puede volver denegada desde aquí.
 *
 * Los datos se piden solo para la cuadrícula visible (seis semanas), con el mismo alcance por tienda que la bandeja.
 */

type Etiquetas = ReturnType<typeof useT>;

function etiquetaDeTipo(t: Etiquetas, tipo: string): string {
  if (tipo === "vacation") return t("mgr.inbox.offVacation");
  if (tipo === "sick") return t("mgr.inbox.offSick");
  if (tipo === "schedule_change") return t("mgr.inbox.offScheduleChange");
  if (tipo === "shift_swap") return t("mgr.inbox.offShiftSwap");
  return tipo;
}
function etiquetaDeEstado(t: Etiquetas, estado: string): string {
  if (estado === "approved") return t("mgr.inbox.calApproved");
  if (estado === "pending") return t("mgr.inbox.calPending");
  if (estado === "denied") return t("mgr.inbox.calDenied");
  return estado;
}
/** Grupos = rol del hub. Claves literales, una por rama (prueba de claves de D-187). */
function etiquetaDeGrupo(t: Etiquetas, g: string): string {
  if (g === "sales") return t("mgr.inbox.grpSales");
  if (g === "warehouse") return t("mgr.inbox.grpWarehouse");
  if (g === "driver") return t("mgr.inbox.grpDrivers");
  if (g === "accounting") return t("mgr.inbox.grpOffice");
  if (g === "manager") return t("mgr.inbox.grpManagers");
  if (g === "admin") return t("mgr.inbox.grpAdmins");
  return g;
}

function claseDeFicha(a: Ausente): string {
  const c = ["tt-calendario-persona"];
  if (a.estado === "pending") c.push("tt-calendario-pendiente");
  if (a.estado === "denied") c.push("tt-calendario-denegada");
  if (esCambioDeTurno(a.tipo)) c.push("tt-calendario-turno");
  return c.join(" ");
}

/** Un filtro de varias opciones: botón en la barra y, al tocarlo, la lista con casillas. */
function FiltroMultiple({ rotulo, opciones, elegidos, cambiar, todosRotulo }: {
  rotulo: string; opciones: Opcion[]; elegidos: string[]; cambiar: (v: string[]) => void; todosRotulo: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false); };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto]);
  const resumen = elegidos.length === 0 ? todosRotulo
    : elegidos.length === 1 ? (opciones.find((o) => o.valor === elegidos[0])?.etiqueta ?? elegidos[0])
    : String(elegidos.length);
  return (
    <div className="tt-calfiltro" ref={caja}>
      <button type="button" className={"tt-calfiltro-boton" + (elegidos.length ? " activo" : "")} aria-expanded={abierto}
        onClick={() => setAbierto((x) => !x)}>
        <span className="tt-calfiltro-rotulo">{rotulo}</span> {resumen} ▾
      </button>
      {abierto && (
        <div className="tt-calfiltro-menu" role="listbox" aria-multiselectable="true">
          {opciones.length === 0 && <div className="small muted">—</div>}
          {opciones.map((o) => (
            <label key={o.valor} className="tt-calfiltro-opcion">
              <input type="checkbox" checked={elegidos.includes(o.valor)}
                onChange={(e) => cambiar(e.target.checked ? [...elegidos, o.valor] : elegidos.filter((v) => v !== o.valor))} />
              <span>{o.etiqueta}</span>
            </label>
          ))}
          {elegidos.length > 0 && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => cambiar([])}>{todosRotulo}</button>
          )}
        </div>
      )}
    </div>
  );
}

export function CalendarioDeAusencias({ puedeDecidir = false, decidir, recarga = 0 }: {
  /** Quien mira puede aprobar o denegar (gerente o dueño de fichaje). */
  puedeDecidir?: boolean;
  /** Aprueba o deniega con la acción de la lista; resuelve cuando la lista ya se recargó. */
  decidir?: (id: string, decision: "approved" | "denied") => Promise<void>;
  /** Cambia cuando la lista de pendientes cambió fuera del calendario: se vuelve a pedir el mes. */
  recarga?: number;
}) {
  const t = useT();
  const lang = getLang();
  const hoy = (() => {
    const h = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `${h.getFullYear()}-${p(h.getMonth() + 1)}-${p(h.getDate())}`;
  })();

  const [mes, setMes] = useState(() => {
    const h = new Date();
    return { anio: h.getFullYear(), mes: h.getMonth() + 1 };
  });
  const cuadricula = cuadriculaDelMes(mes.anio, mes.mes, hoy);
  const [elegido, setElegido] = useState<string | null>(hoy);
  const [filtros, setFiltros] = useState<FiltrosDelCalendario>(FILTROS_INICIALES);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [propia, setPropia] = useState(0);
  const desde = cuadricula[0].fecha;
  const hasta = cuadricula[cuadricula.length - 1].fecha;
  const clave = desde + "|" + hasta + "|" + recarga + "|" + propia;

  // La respuesta lleva la clave de su rango: si se cambió de mes antes de que llegara, no se pinta.
  const [resultado, setResultado] = useState<
    { clave: string; ausencias: FilaDelCalendario[] } | { clave: string; error: string } | null
  >(null);
  useEffect(() => {
    let vigente = true;
    getCalendarioDeAusencias(desde, hasta).then((res) => {
      if (!vigente) return;
      setResultado(res.ok ? { clave, ausencias: res.ausencias } : { clave, error: res.message });
    });
    return () => { vigente = false; };
  }, [desde, hasta, clave]);

  // Calendario 2 en 1 (2026-12-02): el cupo de entregas por día, solo admin y logística (lo decide el servidor; a los
  // demás les contesta «Not allowed.» y la línea no sale).
  const [cupo, setCupo] = useState<{ clave: string; dias: Map<string, CupoParaFichaje> } | null>(null);
  useEffect(() => {
    let vigente = true;
    getCupoParaFichaje(desde, hasta).then((res) => {
      if (vigente) setCupo(res.ok ? { clave, dias: new Map(res.dias.map((d) => [d.fecha, d])) } : null);
    });
    return () => { vigente = false; };
  }, [desde, hasta, clave]);
  const textoDeCupo = (c: CupoParaFichaje) => c.estado === "cerrado" ? t("mgr.inbox.calCapClosed")
    : c.estado === "lleno" ? t("mgr.inbox.calCapFull")
    : c.capacidad != null ? `${c.usado ?? 0}/${c.capacidad}` : t("mgr.inbox.calCapLeft", { n: c.quedan });

  const cargando = resultado === null || resultado.clave !== clave;
  // Mientras llega el mes nuevo se siguen viendo los datos de antes si son del mismo rango (tras aprobar).
  const todas = resultado && "ausencias" in resultado && resultado.clave.startsWith(desde + "|" + hasta + "|") ? resultado.ausencias : [];
  const opciones = opcionesDeFiltro(todas, (g) => etiquetaDeGrupo(t, g));
  const visibles = filtrarAusencias(todas, filtros);
  const porDia = ausentesPorDia(visibles, cuadricula.map((d) => d.fecha));
  const solicitud = abierta ? todas.find((a) => a.id === abierta) ?? null : null;

  const locale = lang === "es" ? "es-ES" : "en-US";
  const nombresDeSemana = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 4 + i))));
  const titulo = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(mes.anio, mes.mes - 1, 1)));
  const fechaCorta = (f: string) => {
    const [a, m, dd] = f.split("-").map(Number);
    return new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
      .format(new Date(Date.UTC(a, m - 1, dd)));
  };
  const todos = t("mgr.inbox.calAll");
  const hayFiltros = filtros.personas.length + filtros.grupos.length + filtros.tiendas.length > 0
    || filtros.estados.join() !== FILTROS_INICIALES.estados.join();

  async function resolver(decision: "approved" | "denied") {
    if (!solicitud || !decidir) return;
    setOcupado(true);
    try {
      await decidir(solicitud.id, decision);
      setAbierta(null);
      setPropia((n) => n + 1);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="tt-calendario">
      <div className="tt-calendario-barra" role="toolbar" aria-label={t("mgr.inbox.viewCalendar")}>
        <button type="button" className="tt-calendario-nav" aria-label={t("mgr.inbox.calPrev")}
          onClick={() => setMes(mesVecino(mes.anio, mes.mes, -1))}>‹</button>
        <span className="tt-calendario-mes">{titulo}</span>
        <button type="button" className="tt-calendario-nav" aria-label={t("mgr.inbox.calNext")}
          onClick={() => setMes(mesVecino(mes.anio, mes.mes, 1))}>›</button>
        <span className="tt-calendario-sep" aria-hidden="true" />
        <FiltroMultiple rotulo={t("mgr.inbox.calPerson")} opciones={opciones.personas} elegidos={filtros.personas}
          todosRotulo={todos} cambiar={(v) => setFiltros((f) => ({ ...f, personas: v }))} />
        <FiltroMultiple rotulo={t("mgr.inbox.calGroup")} opciones={opciones.grupos} elegidos={filtros.grupos}
          todosRotulo={todos} cambiar={(v) => setFiltros((f) => ({ ...f, grupos: v }))} />
        <FiltroMultiple rotulo={t("mgr.inbox.calStore")} opciones={opciones.tiendas} elegidos={filtros.tiendas}
          todosRotulo={todos} cambiar={(v) => setFiltros((f) => ({ ...f, tiendas: v }))} />
        <FiltroMultiple rotulo={t("mgr.inbox.calStatus")}
          opciones={ESTADOS_DEL_CALENDARIO.map((e) => ({ valor: e, etiqueta: etiquetaDeEstado(t, e) }))}
          elegidos={filtros.estados} todosRotulo={t("mgr.inbox.calNone")} cambiar={(v) => setFiltros((f) => ({ ...f, estados: v }))} />
        {hayFiltros && (
          <button type="button" className="tt-calfiltro-boton" onClick={() => setFiltros(FILTROS_INICIALES)}>✕ {t("mgr.inbox.calClear")}</button>
        )}
      </div>

      {resultado && "error" in resultado && resultado.clave === clave ? (
        <div className="banner err">{resultado.error}</div>
      ) : (
        <>
          <div className="tt-calendario-leyenda small muted">
            <span className="tt-calendario-persona">{t("mgr.inbox.calApproved")}</span>
            <span className="tt-calendario-persona tt-calendario-pendiente">{t("mgr.inbox.calPending")}</span>
            <span className="tt-calendario-persona tt-calendario-turno">⇄ {t("mgr.inbox.calShift")}</span>
            {filtros.estados.includes("denied") && <span className="tt-calendario-persona tt-calendario-denegada">{t("mgr.inbox.calDenied")}</span>}
          </div>
          <div className="tt-calendario-semana" aria-hidden="true">
            {nombresDeSemana.map((n, i) => <span key={i}>{n}</span>)}
          </div>
          <div className="tt-calendario-rejilla">
            {cuadricula.map((d) => {
              const fuera = porDia.get(d.fecha) ?? [];
              const { visibles: enCelda, restantes } = recorteDeDia(fuera);
              const lista = fuera.map((a) => `${a.nombre} (${etiquetaDeEstado(t, a.estado ?? "")})`).join(", ");
              const clases = ["tt-calendario-dia"];
              if (!d.delMes) clases.push("tt-calendario-fuera");
              if (d.hoy) clases.push("tt-calendario-hoy");
              return (
                <div role="button" tabIndex={0} key={d.fecha} className={clases.join(" ")} title={restantes > 0 ? lista : undefined}
                  data-dia={d.fecha} aria-pressed={elegido === d.fecha} onClick={() => setElegido(d.fecha)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setElegido(d.fecha); } }}>
                  <span className="tt-calendario-num">{d.dia}</span>
                  {cupo?.dias.get(d.fecha) && (() => {
                    const c = cupo.dias.get(d.fecha)!;
                    return (
                      <span className={"tt-calendario-cupo tt-cupo-" + c.estado} data-cupo-dia={d.fecha} title={t("mgr.inbox.calCapacity")}>
                        🚚 {textoDeCupo(c)}
                      </span>
                    );
                  })()}
                  {enCelda.map((a) => (
                    <button type="button" key={a.id} className={claseDeFicha(a)} data-solicitud={a.id}
                      title={`${a.nombre} · ${etiquetaDeTipo(t, a.tipo)} · ${etiquetaDeEstado(t, a.estado ?? "")}`}
                      onClick={(e) => { e.stopPropagation(); setElegido(d.fecha); setAbierta(a.id); }}>
                      {esCambioDeTurno(a.tipo) ? "⇄ " : ""}{a.nombre}
                    </button>
                  ))}
                  {restantes > 0 && <span className="tt-calendario-mas">{t("mgr.inbox.calMore", { n: restantes })}</span>}
                </div>
              );
            })}
          </div>
          {cargando && <div className="hint">{t("mgr.inbox.loading")}</div>}
          {elegido && cuadricula.some((d) => d.fecha === elegido) && (() => {
            const fuera = porDia.get(elegido) ?? [];
            const [a, m, dd] = elegido.split("-").map(Number);
            const fechaLarga = new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })
              .format(new Date(Date.UTC(a, m - 1, dd)));
            return (
              <div className="tt-calendario-detalle" data-detalle-del-dia={elegido}>
                <b className="tt-calendario-detalle-fecha">{fechaLarga}</b>
                {cupo?.dias.get(elegido) && (
                  <span className="small muted" data-cupo-detalle>{t("mgr.inbox.calCapacity")}: {textoDeCupo(cupo.dias.get(elegido)!)}</span>
                )}
                {fuera.length === 0 ? (
                  <span className="small muted">{t("mgr.inbox.calNobody")}</span>
                ) : (
                  <ul>
                    {fuera.map((x) => (
                      <li key={x.id}>
                        <button type="button" className="tt-calendario-enlace" onClick={() => setAbierta(x.id)}>
                          <b>{x.nombre}</b>
                          <span className="small muted"> · {etiquetaDeTipo(t, x.tipo)} · {etiquetaDeEstado(t, x.estado ?? "")}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })()}
        </>
      )}

      {solicitud && (
        <Modal title={solicitud.nombre} onClose={() => setAbierta(null)} maxWidth={440}>
          <div className="tt-calendario-tarjeta" data-tarjeta-de={solicitud.id}>
            <div><span className="muted">{t("mgr.inbox.colType")}:</span> <b>{etiquetaDeTipo(t, solicitud.type)}</b></div>
            <div><span className="muted">{t("mgr.inbox.colDates")}:</span> {fechaCorta(solicitud.start_date)}
              {solicitud.end_date !== solicitud.start_date ? " → " + fechaCorta(solicitud.end_date) : ""}</div>
            <div><span className="muted">{t("mgr.inbox.calStatus")}:</span>{" "}
              <span className={"tt-calendario-estado tt-estado-" + solicitud.status}>{etiquetaDeEstado(t, solicitud.status)}</span></div>
            {(solicitud.grupo || solicitud.tienda) && (
              <div className="small muted">
                {[solicitud.grupo ? etiquetaDeGrupo(t, solicitud.grupo) : null, solicitud.tienda].filter(Boolean).join(" · ")}
              </div>
            )}
            {solicitud.note && <div><span className="muted">{t("mgr.inbox.colNote")}:</span> “{solicitud.note}”</div>}
            {solicitud.manager_comment && <div className="small muted">{solicitud.manager_comment}</div>}
          </div>
          {puedeDecidir && decidir && solicitud.status === "pending" && (
            <div className="modal-actions">
              <button className="btn-danger btn-sm" disabled={ocupado} onClick={() => resolver("denied")}>{t("mgr.inbox.deny")}</button>
              <button className="btn-ok btn-sm" disabled={ocupado} onClick={() => resolver("approved")}>{t("mgr.inbox.approve")}</button>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
