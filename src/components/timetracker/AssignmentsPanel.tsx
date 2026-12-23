"use client";

import { useState } from "react";
import { estaDadoDeBaja, soloActivos } from "@/lib/baja";
import { useData } from "@/lib/timetracker-data-provider";
import { getLang, useT } from "@/lib/timetracker/i18n";
import { AsignacionConHoras } from "@/lib/timetracker/quita-asignacion";
import { APP_SETTINGS, money } from "@/lib/timetracker/helpers";
import { necesitaProyecto, seOfreceParaAsignar, tiendaYPuesto } from "@/lib/timetracker/tienda-y-puesto";
import { TablaEstandar } from "@/components/TablaEstandar";
import { Modal } from "./Modal";

/**
 * Tarifas por proyecto: quién está asignado a qué, y a cuánto la hora.
 *
 * Ported (D-071) from timetracker-clean's manager/ManagerAssignments.jsx. Vivía entero en
 * `assignments/page.tsx`; se movió aquí tal cual cuando el Horario pasó a ser la otra sección
 * de esa misma pantalla (D-186). Lo único que se quitó es la comprobación de rol en cliente
 * ("Admins only."): la página ahora es de servidor y redirige antes de montar nada, así que
 * este componente solo se renderiza para un admin.
 *
 * El formulario ya no ocupa la tarjeta de arriba de forma permanente (D-187): vive en una
 * ventana que abre el botón "Nueva asignación" y también "Editar" de cada fila, ya rellena.
 * El scroll al principio que hacía editar desapareció con él: la ventana se abre encima,
 * estés donde estés. Mismos campos, mismas validaciones, mismas llamadas.
 *
 * OJO: la lista de personas de aquí es `allEmployees` del proveedor — TODO el que tiene
 * `timetracker_role`, sin filtro de tienda y sin excluir inactivos. La sección de Horario
 * usa OTRA lista, acotada por tienda (D-127). No se unifican a propósito: ver D-186.
 *
 * Con una excepción, a propósito (D-493): el desplegable de «Nueva asignación» no ofrece al
 * PRESENCIAL, que no necesita proyecto —su proyecto es su tienda y su puesto—. No desaparece en
 * silencio, que es lo que D-186 temía: sale en su propia tarjeta, debajo, con su tienda y su
 * puesto; y si ya tuviera una asignación, se ve marcada y se puede editar o quitar.
 */
interface FormState { employeeUid: string; projectId: string; hourlyRate: string; overtimeRate: string; overtimeThreshold: string; weeklyLimit: string; paymentMethod: string }

export function AssignmentsPanel() {
  const { allEmployees: users, allProjects: projects, allAssignments: assignments, insertAssignment, updateAssignment, removeAssignment } = useData();
  const t = useT();
  const activeProjects = projects.filter((p) => !p.archived);
  const empty: FormState = { employeeUid: "", projectId: "", hourlyRate: "", overtimeRate: "", overtimeThreshold: "", weeklyLimit: "", paymentMethod: "" };
  const [f, setF] = useState<FormState>(empty);
  const [editId, setEditId] = useState<string | null>(null);
  const [abierta, setAbierta] = useState(false);
  const [err, setErr] = useState("");
  const upd = <K extends keyof FormState>(k: K, v: string) => setF((p) => ({ ...p, [k]: v }));
  const methods = APP_SETTINGS.paymentMethods || [];

  // Quitar una asignación: el motivo de que no se pueda sale arriba de la tabla, no en un aviso que se cierra.
  const [noSeQuita, setNoSeQuita] = useState("");
  async function quitar(a: (typeof assignments)[number]) {
    if (!confirm(t("mgr.asn.removeConfirm"))) return;
    setNoSeQuita("");
    try { await removeAssignment(a.id); }
    catch (e) {
      const quien = [users.find((u) => u.id === a.employeeUid)?.fullName, projects.find((p) => p.id === a.projectId)?.name].filter(Boolean).join(" · ");
      setNoSeQuita(e instanceof AsignacionConHoras
        ? t("mgr.asn.unpaidHours", { who: quien, h: e.horas.toFixed(2) })
        : t("mgr.asn.removeFail", { e: (e as { message?: string } | null)?.message || "unknown error" }));
    }
  }

  function startNew() { setEditId(null); setF(empty); setErr(""); setAbierta(true); }
  function startEdit(a: (typeof assignments)[number]) {
    setEditId(a.id);
    setF({
      employeeUid: a.employeeUid, projectId: a.projectId,
      hourlyRate: String(a.hourlyRate ?? ""), overtimeRate: a.overtimeRate == null ? "" : String(a.overtimeRate),
      overtimeThreshold: a.overtimeThreshold == null ? "" : String(a.overtimeThreshold),
      weeklyLimit: a.weeklyLimit == null ? "" : String(a.weeklyLimit),
      paymentMethod: a.paymentMethod || "",
    });
    setErr("");
    setAbierta(true);
  }
  function cancel() { setEditId(null); setF(empty); setErr(""); setAbierta(false); }

  async function save() {
    setErr("");
    if (!f.employeeUid || !f.projectId) { setErr(t("mgr.asn.errPick")); return; }
    if (f.hourlyRate === "") { setErr(t("mgr.asn.errRate")); return; }
    const dup = assignments.find((a) => a.employeeUid === f.employeeUid && a.projectId === f.projectId && a.id !== editId);
    if (dup) { setErr(t("mgr.asn.errDup")); return; }
    const data = {
      employeeUid: f.employeeUid,
      projectId: f.projectId,
      hourlyRate: Number(f.hourlyRate) || 0,
      overtimeRate: f.overtimeRate === "" ? Number(f.hourlyRate) || 0 : Number(f.overtimeRate),
      overtimeThreshold: f.overtimeThreshold === "" ? null : Number(f.overtimeThreshold),
      weeklyLimit: f.weeklyLimit === "" ? null : Number(f.weeklyLimit),
      paymentMethod: f.paymentMethod || null,
    };
    try {
      if (editId) await updateAssignment(editId, data);
      else await insertAssignment(data);
      cancel();
    } catch (e) { const error = e as { message?: string } | null; setErr(error?.message || t("mgr.asn.errSave")); }
  }

  const pMap = new Map(projects.map((p) => [p.id, p]));
  const uMap = new Map(users.map((u) => [u.id, u]));

  // El presencial no necesita proyecto (D-493): para él el proyecto es su tienda y su puesto. No se
  // le ofrece en «Nueva asignación» —sale aparte, con los dos— salvo para editar una que ya tenga.
  const lang = getLang();
  const editandoA = editId ? assignments.find((a) => a.id === editId)?.employeeUid ?? null : null;
  // D-707: a un dado de baja no se le asigna; si se edita una suya, sigue (editandoA).
  const asignables = users.filter((u) => (u.id === editandoA || !estaDadoDeBaja(u.left_at)) && seOfreceParaAsignar(u, editandoA));
  const presenciales = soloActivos(users).filter((u) => !necesitaProyecto(u));

  return (
    <>
      {abierta && (
        <Modal title={editId ? t("mgr.asn.editTitle") : t("mgr.asn.newTitle")} onClose={cancel}>
          {err && <div className="banner err">{err}</div>}
          <div className="grid g2">
            <div>
              <label>{t("mgr.asn.employee")}</label>
              <select value={f.employeeUid} onChange={(e) => upd("employeeUid", e.target.value)}>
                <option value="">{t("mgr.asn.pick")}</option>
                {asignables.map((u) => <option key={u.id} value={u.id}>{u.fullName}{u.role === "admin" ? t("mgr.asn.managerSuffix") : ""}</option>)}
              </select>
            </div>
            <div>
              <label>{t("mgr.asn.project")}</label>
              <select value={f.projectId} onChange={(e) => upd("projectId", e.target.value)}>
                <option value="">{t("mgr.asn.pick")}</option>
                {activeProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid g2" style={{ marginTop: 4 }}>
            <div><label>{t("mgr.asn.rate", { cur: APP_SETTINGS.currency })}</label><input type="number" step="any" value={f.hourlyRate} onChange={(e) => upd("hourlyRate", e.target.value)} placeholder="10" /></div>
            <div><label>{t("mgr.asn.otRate", { cur: APP_SETTINGS.currency })}</label><input type="number" step="any" value={f.overtimeRate} onChange={(e) => upd("overtimeRate", e.target.value)} placeholder="15" /></div>
            <div><label>{t("mgr.asn.otAfter")}</label><input type="number" step="any" value={f.overtimeThreshold} onChange={(e) => upd("overtimeThreshold", e.target.value)} placeholder="44" /></div>
            <div><label>{t("mgr.asn.weeklyLimit")}</label><input type="number" step="any" value={f.weeklyLimit} onChange={(e) => upd("weeklyLimit", e.target.value)} placeholder={t("mgr.asn.optional")} /></div>
          </div>
          <label style={{ marginTop: 4 }}>{t("mgr.asn.payMethod")}</label>
          <select value={f.paymentMethod} onChange={(e) => upd("paymentMethod", e.target.value)}>
            <option value="">{t("mgr.asn.none")}</option>
            {methods.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <p className="small muted" style={{ marginTop: 8 }}>{t("mgr.asn.foot")}</p>
          <div className="modal-actions">
            <button className="btn-ghost" onClick={cancel}>{t("common.cancel")}</button>
            <button onClick={save}>{editId ? t("common.saveChanges") : t("mgr.asn.assign")}</button>
          </div>
        </Modal>
      )}

      <div className="card">
        <div className="between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{t("mgr.tab.assign")}</h2>
          <button onClick={startNew}>{t("mgr.asn.newBtn")}</button>
        </div>
        {noSeQuita && <div className="banner err" role="alert">{noSeQuita}</div>}
        {assignments.length === 0 ? <p className="muted">{t("mgr.asn.empty")}</p> : (
          <TablaEstandar id="tt-tarifas-asignaciones" claveDe={(a) => a.id} filas={assignments}
            columnas={[
              { key: "persona", en: t("mgr.asn.employee"), es: t("mgr.asn.employee"), ancho: 190, valor: (a) => uMap.get(a.employeeUid)?.fullName || "—",
                celda: (a) => (
                  <>
                    {uMap.get(a.employeeUid)?.fullName || "—"}
                    {uMap.has(a.employeeUid) && !necesitaProyecto(uMap.get(a.employeeUid)) && (
                      <span className="pill on" style={{ marginLeft: 6 }}>{t("mgr.asn.inhousePill")}</span>
                    )}
                  </>
                ) },
              { key: "proyecto", en: t("mgr.asn.project"), es: t("mgr.asn.project"), ancho: 170, valor: (a) => pMap.get(a.projectId)?.name || t("mgr.asn.deletedProject") },
              { key: "tarifa", en: t("mgr.asn.colRate"), es: t("mgr.asn.colRate"), ancho: 90, numerico: true, valor: (a) => a.hourlyRate, celda: (a) => money(a.hourlyRate) },
              { key: "extra", en: t("mgr.asn.colOt"), es: t("mgr.asn.colOt"), ancho: 90, numerico: true, valor: (a) => a.overtimeRate, celda: (a) => money(a.overtimeRate) },
              { key: "despues", en: t("mgr.asn.colOtAfter"), es: t("mgr.asn.colOtAfter"), ancho: 100, numerico: true, valor: (a) => a.overtimeThreshold,
                celda: (a) => (a.overtimeThreshold == null ? "—" : a.overtimeThreshold + "h") },
              { key: "limite", en: t("mgr.asn.colLimit"), es: t("mgr.asn.colLimit"), ancho: 90, numerico: true, valor: (a) => a.weeklyLimit,
                celda: (a) => (a.weeklyLimit == null ? "—" : a.weeklyLimit + "h") },
              { key: "pago", en: t("mgr.asn.colPay"), es: t("mgr.asn.colPay"), ancho: 120, valor: (a) => a.paymentMethod || null, clase: "small muted" },
            ]}
            acciones={(a) => (
              <>
                <button className="btn-ghost btn-sm" onClick={() => startEdit(a)}>{t("common.edit")}</button>{" "}
                <button className="btn-danger btn-sm" onClick={() => void quitar(a)}>{t("common.remove")}</button>
              </>
            )}
            anchoDeAcciones={160} />
        )}
      </div>

      {/* Los presenciales, aparte y sin nada que asignar: su proyecto es su tienda y su puesto. */}
      {presenciales.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>{t("mgr.asn.inhouseTitle")}</h2>
          <p className="small muted" style={{ marginTop: 0 }}>{t("mgr.asn.inhouseNote")}</p>
          <TablaEstandar id="tt-tarifas-presenciales" sinCaja claveDe={(u) => u.id} filas={presenciales}
            columnas={[
              { key: "persona", en: t("mgr.asn.employee"), es: t("mgr.asn.employee"), ancho: 220, valor: (u) => u.fullName },
              { key: "tienda", en: t("mgr.asn.colStore"), es: t("mgr.asn.colStore"), ancho: 260, valor: (u) => tiendaYPuesto(u, lang) },
            ]} />
        </div>
      )}
    </>
  );
}
