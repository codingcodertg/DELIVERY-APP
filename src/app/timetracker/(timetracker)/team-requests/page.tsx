"use client";

import { useEffect, useRef, useState } from "react";
import { useData } from "@/lib/timetracker-data-provider";
import { getLang, useT } from "@/lib/timetracker/i18n";
import { fmtClock, weekStartISO } from "@/lib/timetracker/helpers";
import { nombreDeLinea, tiendaYPuesto } from "@/lib/timetracker/tienda-y-puesto";
import { bloquesDeSolicitud } from "@/lib/timetracker/dos-bloques";
import { recortarTraslape, type Recorte, type Tramo } from "@/lib/timetracker/recorta-traslape";
import type { RequestType, Session } from "@/lib/timetracker/types";
import { edicionDeSesion, pagadoDelAjuste, rangoLocal as fromRange, reparteDescuento, segundosDescontados, sesionDeLaSolicitud, ventanaDeSesion } from "@/lib/timetracker/ajuste-de-sesion";
import { isOverlapError } from "@/lib/timetracker/overlap";
import { SeccionAusenciasDecididas, SeccionAusenciasFichaje, SeccionExcepcionesFichaje, useBandejaDeFichaje } from "@/components/timetracker/ClockinApprovals";
import { SeccionPlegable, useSeccionAbierta } from "@/components/timetracker/SeccionPlegable";

// Ported (D-071) from timetracker-clean's manager/ManagerRequests.jsx — the
// approve/reject queue for employee time requests. Named /team-requests,
// not /requests: that route already exists for an employee's OWN requests
// (D-068) — two different screens under the original's single overloaded
// "Requests" tab, split into distinct URLs since routing here is
// URL-based, not a client-side tab/mode switch.
const LABEL: Record<RequestType, string> = { add: "Add time", adjust: "Adjust time", delete: "Delete time" };

// «08:50–11:00 + 12:03–15:47»: los bloques de una solicitud, para leer de un vistazo.
function textoDeBloques(p: Record<string, unknown>): string {
  return bloquesDeSolicitud(p).map((b) => `${b.fromTime}–${b.toTime}`).join(" + ");
}

export default function TeamRequestsPage() {
  const { me, allRequests: requests, allProjects: projects, allAssignments: assignments, allEmployees, insertSession, updateSession, removeSession, claimRequest, resetRequestToPending, logAudit, sessionsSince, tiendas } = useData();
  const t = useT();
  // Claves literales, no construidas: D-202 borro reqtype.* como "muertas" porque la medicion solo
  // buscaba literales y esta clave se construia con "reqtype." + type; la cola ensenaba la clave cruda.
  // Con una clave por rama, la prueba de claves de D-187 las ve.
  const rLabel = (type: RequestType | null) =>
    type === "add" ? t("reqtype.add") : type === "adjust" ? t("reqtype.adjust") : type === "delete" ? t("reqtype.delete") : "—";
  const aMap = new Map(assignments.map((a) => [a.id, a]));
  const pMap = new Map(projects.map((p) => [p.id, p]));
  // Sin proyecto: el presencial pide tiempo sin él (D-493) y aquí sale su tienda y su puesto; el
  // remoto, «—» como siempre.
  const uMap = new Map(allEmployees.map((u) => [u.id, u]));
  const lang = getLang();
  // Una solicitud de presencial en varias tiendas (316) lleva la tienda, no proyecto: sale esa.
  const projName = (aid: string | undefined, uid: string, storeId?: string) => {
    const a = aid ? aMap.get(aid) : undefined;
    const tienda = !a && storeId ? tiendas.find((s) => s.id === storeId) : undefined;
    if (tienda) return tiendaYPuesto({ tienda: tienda.name, puesto: uMap.get(uid)?.puesto }, lang);
    return nombreDeLinea(a ? pMap.get(a.projectId)?.name : null, uMap.get(uid), lang, "—");
  };

  const pending = requests.filter((r) => r.status === "pending").sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
  // Qué secciones están abiertas (D-1155, ayuda de Roberto, 24 nov 2026). Pendientes se abre
  // solo si hay algo que revisar. Las de la bandeja de fichaje se deciden dentro de sus propios
  // componentes. El historial de solicitudes vive ahora en Auditoría (HistorialDeSolicitudes).
  const pendientes = useSeccionAbierta("pendientes", true, pending.length > 0);
  // Las dos colas de fichaje cargan una sola vez, aquí, y se reparten entre sus secciones. Solo
  // piden datos si quien mira es admin: la pantalla de abajo no se pinta para nadie más.
  const bandeja = useBandejaDeFichaje({ activa: me.role === "admin" });

  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const busyRef = useRef(busyIds);
  busyRef.current = busyIds;
  const setBusy = (id: string, on: boolean) => setBusyIds((prev) => { const n = new Set(prev); on ? n.add(id) : n.delete(id); return n; });

  // Lo ya fichado por esa persona alrededor de ese día, en ms (el día anterior también: una sesión
  // que cruza la medianoche). Sin fin o de 0 s no cuenta, igual que en la base (082).
  async function ocupadosDelDia(uid: string, date: string, excepto?: string): Promise<Tramo[]> {
    const prev = new Date(Date.parse(date + "T12:00:00Z") - 86_400_000).toISOString().slice(0, 10);
    const ses = await sessionsSince(prev, date);
    return ses
      .filter((s) => s.employeeUid === uid && s.id !== excepto && s.startMs != null && s.endMs != null && s.endMs > s.startMs)
      .map((s) => ({ startMs: s.startMs!, endMs: s.endMs! }));
  }

  // Las sesiones de los ajustes y borrados pendientes: para enseñar lo que se pagaría y si ya están dentro de un pago.
  const [sesiones, setSesiones] = useState<Session[]>([]);
  const deSesion = pending.filter((r) => r.type === "adjust" || r.type === "delete").map((r) => String((r.payload as Record<string, unknown>).date ?? "")).filter(Boolean).sort();
  const claveDeSesiones = deSesion.join(",");
  useEffect(() => {
    if (!claveDeSesiones || me.role !== "admin") return;
    let vivo = true;
    const dias = claveDeSesiones.split(",");
    sessionsSince(ventanaDeSesion(dias[0])[0], ventanaDeSesion(dias[dias.length - 1])[1])
      .then((s) => { if (vivo) setSesiones(s); })
      .catch(() => { /* sin esto la tarjeta sale como antes; al aprobar se vuelve a comprobar */ });
    return () => { vivo = false; };
  }, [claveDeSesiones, me.role, sessionsSince]);
  // Por qué no se pudo aprobar cada solicitud: sale en su tarjeta.
  const [avisos, setAvisos] = useState<Record<string, string>>({});

  /** La sesión de un ajuste o un borrado, leída AHORA. Si ya está pagada, no aparece o no se puede leer, dice por qué. */
  async function sesionLibre(p: Record<string, unknown>, uid: string): Promise<{ sesion: Session } | { aviso: string }> {
    try {
      const r = sesionDeLaSolicitud(await sessionsSince(...ventanaDeSesion(p.date as string)), p.sessionId as string, uid);
      if (r.estado === "pagada") return { aviso: t("mgr.req.sessionPaid") };
      return r.estado === "libre" ? { sesion: r.sesion } : { aviso: t("mgr.req.sessionGone") };
    } catch (e) {
      return { aviso: t("mgr.req.sessionReadFail", { e: (e as { message?: string } | null)?.message || "unknown error" }) };
    }
  }

  async function accept(r: (typeof requests)[number]) {
    if (busyRef.current.has(r.id)) return;
    setBusy(r.id, true);
    setAvisos((a) => ({ ...a, [r.id]: "" }));
    try {
      const p = r.payload as Record<string, unknown>;
      // Antes de aprobar nada: cambiar o borrar algo que ya se pagó dejaría el pago y su talón con otras horas.
      let sesion: Session | null = null;
      if (r.type === "adjust" || r.type === "delete") {
        const libre = await sesionLibre(p, r.employeeUid);
        if ("aviso" in libre) { setAvisos((a) => ({ ...a, [r.id]: libre.aviso })); return; }
        sesion = libre.sesion;
      }
      const claimed = await claimRequest(r.id, { status: "approved", resolvedBy: me.id });
      if (!claimed) return;
      // Sesiones ya creadas por esta aprobación (dos bloques): si el segundo no cabe, se quitan.
      const creadas: string[] = [];
      let recorte: Recorte | null = null;
      // Las horas que de verdad se pagan de un ajuste (sin almuerzo, pausas ni inactividad), para el registro y el aviso.
      let pagadoSeg: number | null = null;
      try {
        if (r.type === "add") {
          // Una solicitud de dos bloques (mañana + después de comer) crea dos sesiones; una de un bloque, una.
          const bloques = bloquesDeSolicitud(p);
          let segmentos: { durationSeconds: number; startMs: number; endMs: number }[];
          if (bloques.length) segmentos = bloques.map((b) => fromRange(p.date as string, b.fromTime, b.toTime));
          else { const dur = Math.round(((p.hours as number) || 0) * 3600); const s = Date.parse(p.date + "T12:00:00Z"); segmentos = [{ durationSeconds: dur, startMs: s, endMs: s + dur * 1000 }]; }
          // D-086 + aprobar sin traslape: lo ya fichado se mira AHORA, no cuando se envió. En vez de
          // fallar si el rango toca lo registrado (aunque sea por segundos), se aprueba solo lo libre
          // (recortarTraslape, misma regla [inicio, fin) que la restricción 082). Las otras solicitudes
          // pendientes ya no bloquean: cuando se aprueben se recortarán ellas mismas.
          if (bloques.length) {
            const ocupados = await ocupadosDelDia(r.employeeUid, p.date as string);
            recorte = recortarTraslape(segmentos, ocupados);
            segmentos = recorte.piezas.map((x) => ({ startMs: x.startMs, endMs: x.endMs, durationSeconds: Math.round((x.endMs - x.startMs) / 1000) }));
          }
          for (const d of segmentos) {
            const creada = await insertSession({
              employeeUid: r.employeeUid,
              employeeName: p.employeeName as string,
              projectId: p.projectId as string,
              assignmentId: p.assignmentId as string,
              storeId: (p.storeId as string | undefined) ?? null,
              memo: p.reason ? "[Manual] " + p.reason : "[Time added]",
              weekOf: weekStartISO(p.date as string),
              date: p.date as string,
              startMs: d.startMs, endMs: d.endMs, durationSeconds: d.durationSeconds,
              keystrokes: 0, clicks: 0, activeSeconds: 0,
              manual: true, source: "manual", isLive: false,
            });
            creadas.push(creada.id);
          }
        } else if (r.type === "adjust") {
          const cambio = p.fromTime && p.toTime && sesion
            ? edicionDeSesion(sesion, { date: p.date as string, from: p.fromTime as string, to: p.toTime as string })
            : null;
          if (cambio && !cambio.cambia) {
            pagadoSeg = cambio.pagadoSegundos; // pide las horas que ya tiene: se aprueba y la sesión no se toca
          } else if (cambio && sesion) {
            const original = sesion;
            // La sesión ajustada se queda con el rango pedido menos las OTRAS sesiones del día. Si
            // otra sesión la parte en dos, la primera pieza va en la ajustada y el resto como manuales.
            const ocupados = await ocupadosDelDia(r.employeeUid, p.date as string, original.id);
            recorte = recortarTraslape([cambio.patch], ocupados);
            const [primera, ...resto] = recorte.piezas;
            // Lo que la sesión no paga se descuenta una sola vez entre las piezas.
            const reparto = reparteDescuento(recorte.piezas.map((x) => Math.round((x.endMs - x.startMs) / 1000)), segundosDescontados(original));
            pagadoSeg = reparto.reduce((n, x) => n + x.pagado, 0);
            if (primera) {
              await updateSession(original.id, { date: p.date as string, weekOf: weekStartISO(p.date as string), startMs: primera.startMs, endMs: primera.endMs, durationSeconds: reparto[0].pagado, source: "adjusted" });
              for (const [i, x] of resto.entries()) {
                const creada = await insertSession({
                  employeeUid: r.employeeUid,
                  employeeName: p.employeeName as string,
                  projectId: (original.projectId ?? p.projectId) as string,
                  assignmentId: (original.assignmentId ?? p.assignmentId) as string,
                  storeId: original.storeId ?? (p.storeId as string | undefined) ?? null,
                  memo: p.reason ? "[Manual] " + p.reason : "[Time adjusted]",
                  weekOf: weekStartISO(p.date as string),
                  date: p.date as string,
                  startMs: x.startMs, endMs: x.endMs, durationSeconds: reparto[i + 1].pagado, breakSeconds: reparto[i + 1].descontado,
                  keystrokes: 0, clicks: 0, activeSeconds: 0,
                  manual: true, source: "manual", isLive: false,
                });
                creadas.push(creada.id);
              }
            }
            // Sin pieza libre: todo el rango ya está en otras sesiones; la ajustada se deja como estaba.
          } else if (sesion) {
            await updateSession(sesion.id, { durationSeconds: Math.round(((p.hours as number) || 0) * 3600), source: "adjusted" });
          }
        } else if (r.type === "delete" && sesion) {
          await removeSession(sesion.id);
        }
        const horasAprobadas = ((pagadoSeg ?? (recorte?.aprobadoMs ?? 0) / 1000) / 3600).toFixed(2);
        const aprobadas = recorte || pagadoSeg !== null ? " · " + horasAprobadas + "h aprobadas" : "";
        await logAudit("Request approved", LABEL[r.type as RequestType] + " · " + (p.employeeName || "") + " · " + p.date + (p.hours ? " · " + p.hours + "h" : "") + aprobadas);
        // Aviso al gerente solo si se recortó algo (redondeo a minutos: los segundos sueltos no se avisan).
        if (recorte && recorte.aprobadoMs === 0) alert(t("mgr.req.alreadyRecorded", { name: (p.employeeName as string) || "", date: p.date as string }));
        else if (recorte && recorte.recortadoMs >= 60_000) alert(t("mgr.req.trimmed", { h: horasAprobadas, m: String(Math.round(recorte.recortadoMs / 60_000)) }));
      } catch (e) {
        // La solicitud vuelve a pendiente en los dos casos — se aprobó y no se pudo
        // aplicar, así que dejarla como aprobada mentiría sobre lo que hay en la tabla.
        // Si el primer bloque ya entró y el segundo falló, se quita el primero: la solicitud queda entera o no queda nada.
        for (const id of creadas) await removeSession(id).catch(() => {});
        await resetRequestToPending(r.id).catch(() => {});
        // 082: aprobar estas horas pisaría un tramo ya fichado. Es el caso que pagó a
        // Nick 0.5 h dos veces el 11 de julio, y ahora la base no deja aplicarlo.
        if (isOverlapError(e)) { alert(t("track.overlap")); return; }
        const err = e as { message?: string } | null;
        alert(t("mgr.req.applyFail", { e: err?.message || "unknown error" }));
      }
    } finally {
      setBusy(r.id, false);
    }
  }

  async function reject(r: (typeof requests)[number]) {
    if (busyRef.current.has(r.id)) return;
    setBusy(r.id, true);
    try {
      const p = r.payload as Record<string, unknown>;
      const claimed = await claimRequest(r.id, { status: "rejected", resolvedBy: me.id });
      if (!claimed) return;
      await logAudit("Request rejected", LABEL[r.type as RequestType] + " · " + (p.employeeName || "") + " · " + p.date);
    } finally {
      setBusy(r.id, false);
    }
  }

  if (me.role !== "admin") return <div className="card"><p className="muted">{t("common.adminsOnly")}</p></div>;

  return (
    <>
      <SeccionPlegable seccion="pendientes" titulo={t("mgr.req.pendingTitle")} cuenta={pending.length}
        abierta={pendientes.abierta} alternar={pendientes.alternar}>
        {pending.length === 0 ? <p className="muted">{t("mgr.req.noPending")}</p> : pending.map((r) => {
          const p = r.payload as Record<string, unknown>;
          const deLaSolicitud = r.type === "adjust" || r.type === "delete" ? sesionDeLaSolicitud(sesiones, p.sessionId as string, r.employeeUid) : undefined;
          const suya = deLaSolicitud && "sesion" in deLaSolicitud ? deLaSolicitud.sesion : undefined;
          return (
            <div className="box" key={r.id} style={{ marginBottom: 10 }}>
              <div className="between">
                <div>
                  <div style={{ fontWeight: 700 }}>{p.employeeName as string} · {rLabel(r.type)}</div>
                  <div className="small muted">
                    {projName(p.assignmentId as string, r.employeeUid, p.storeId as string | undefined)} · {p.date as string}
                    {r.type === "add" && (p.fromTime ? <> · {textoDeBloques(p)} (<b>{p.hours as number} h</b>)</> : <> · <b>{p.hours as number} h</b></>)}
                    {r.type === "adjust" && <> · {fmtClock((p.oldSeconds as number) || 0)} → {p.fromTime ? <>{p.fromTime as string}–{p.toTime as string} (<b>{p.hours as number} h</b>)</> : <b>{p.hours as number} h</b>}</>}
                    {p.reason ? <> · &quot;{p.reason as string}&quot;</> : null}
                  </div>
                  {suya && r.type === "adjust" && p.fromTime && p.toTime ? (
                    <div className="small" data-pagado-al-aprobar>
                      {t("mgr.req.paidHours", { h: (pagadoDelAjuste(suya, { date: p.date as string, fromTime: p.fromTime as string, toTime: p.toTime as string }).pagado / 3600).toFixed(2) })}
                    </div>
                  ) : null}
                  {suya?.payrollId ? <span className="pill wait" title={t("mgr.req.sessionPaid")}>{t("mgr.rep.paid")}</span> : null}
                </div>
                <div className="row">
                  <button className="btn-ok btn-sm" disabled={busyIds.has(r.id)} onClick={() => accept(r)}>{t("mgr.req.accept")}</button>
                  <button className="btn-danger btn-sm" disabled={busyIds.has(r.id)} onClick={() => reject(r)}>{t("mgr.req.reject")}</button>
                </div>
              </div>
              {avisos[r.id] && <div className="banner warn" role="alert" style={{ marginTop: 10 }}>{avisos[r.id]}</div>}
            </div>
          );
        })}
      </SeccionPlegable>

      <SeccionAusenciasFichaje bandeja={bandeja} />
      <SeccionAusenciasDecididas bandeja={bandeja} />

      {/* Las dos colas de fichaje, aquí y no en una pantalla nueva (fusión de vistas #2).
          Un gerente tenía que mirar en TRES sitios lo que es una sola pregunta: "¿qué me
          toca revisar?". Se añaden a la pantalla a la que ya venía, en vez de inventar una
          cuarta que también habría que acordarse de abrir.

          Siguen siendo tres decisiones distintas y se enseñan como tales: cambiar un
          registro de horas, conceder una ausencia, y dar por visto un fichaje raro. Juntar
          los botones habría sido fingir que son la misma. */}
      <SeccionExcepcionesFichaje bandeja={bandeja} />
    </>
  );
}
