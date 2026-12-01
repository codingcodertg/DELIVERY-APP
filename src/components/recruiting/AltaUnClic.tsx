"use client";

import { useEffect, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { MODO_DEMO } from "@/lib/recruiting/modo-demo";
import { mensajeDeError } from "@/lib/mensaje-de-error";
import { PERFILES, perfilSugerido, type ClaveDePerfil } from "@/lib/altas/perfiles-por-rol";
import { planDeAlta, type PlanDeAlta } from "@/lib/altas/plan-de-alta";
import type { ResultadoDeAlta } from "@/lib/altas/provisiona";
import { aplicaAlta, previewAlta, type OpcionDeRelevo } from "@/app/recruiting/actions/alta-un-clic";

/**
 * «⚡ Alta en un clic» / «Re-sync al perfil» (rama alta-un-clic). Elige el perfil de puesto y la tienda, enseña la
 * DIFERENCIA de cada pieza (cuenta, apps, expediente/directorio, fichaje, Time Tracker, chofer, activos heredados) y
 * los pasos que el hub no puede hacer (RingCentral, Microsoft 365); «Aplicar» lo escribe todo y deja la lista de
 * comprobación. En el demo, el plan se calcula con datos de muestra y «Aplicar» no escribe.
 */
export function AltaUnClic({ fileId, nombre, puesto, onClose, onDone }: {
  fileId: string; nombre: string; puesto: string | null; onClose: () => void; onDone?: () => void;
}) {
  const { t, lang } = usePrefs();
  const [perfil, setPerfil] = useState<ClaveDePerfil>(perfilSugerido(puesto));
  const [tienda, setTienda] = useState<string>("");
  const [tiendas, setTiendas] = useState<string[]>([]);
  const [tt, setTt] = useState(false);
  const [quitar, setQuitar] = useState(false);
  const [relevo, setRelevo] = useState<string>("");
  const [relevos, setRelevos] = useState<OpcionDeRelevo[]>([]);
  const [comoEntrada, setComoEntrada] = useState(false);
  const [email, setEmail] = useState("");
  const [usuario, setUsuario] = useState("");
  const [tieneCuenta, setTieneCuenta] = useState(true);
  const [plan, setPlan] = useState<PlanDeAlta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hecho, setHecho] = useState<ResultadoDeAlta | null>(null);
  const [primera, setPrimera] = useState(true);

  const op = { perfil, tienda: tienda || null, timeTracker: tt, quitarExtras: quitar, relevoExpedienteId: relevo || null, correoComoEntrada: comoEntrada };

  useEffect(() => {
    let vivo = true;
    if (MODO_DEMO) {
      const demo = planDeAlta({
        perfil: { id: "demo", role: "sales", store: "RDZ Edinburg", visible_stores: ["RDZ Edinburg"], module_access: ["deliveries"], permissions: null,
          recruiting_role: null, timetracker_role: null, erp_role: null, customers_role: null, warehouse_ops_role: null },
        expediente: { id: fileId, profile_id: "demo", full_name: nombre, email: null, phone: "(956) 555-0100", personal_phone: null, ringcentral_ext: null,
          department: "Ventas", job_title: puesto, store: "Edinburg", directory_group: null, date_left: null },
        clockin: { store_id: "s-edg", active: true }, timetracker: null, chofer: null, correoDeEntrada: "demo@users.rdztilegroup.net",
      }, { perfil, tienda: tienda || "RDZ Edinburg", clockinStoreId: "s-edg", timeTracker: tt, quitarExtras: quitar, correoComoEntrada: comoEntrada,
        relevo: relevo ? { expedienteId: "x", nombre: "Persona de baja", correo: "salesdemo@rdztilegroup.net", ext: "613",
          activos: [{ id: "a1", kind: "email", value: "salesdemo@rdztilegroup.net", ext: null, status: "pending_backup" }] } : null });
      setTiendas(["RDZ Brownsville", "RDZ Edinburg", "RDZ McAllen", "RDZ Mission", "RDZ Pharr", "RDZ Weslaco"]);
      setRelevos([{ expedienteId: "x", nombre: "Persona de baja", correo: "salesdemo@rdztilegroup.net", ext: "613", date_left: "2026-11-03" }]);
      if (demo.ok) { setPlan(demo); setError(null); } else { setPlan(null); setError(demo.message); }
      return;
    }
    setBusy(true);
    void previewAlta(fileId, op).then((r) => {
      if (!vivo) return;
      setBusy(false);
      if (!r.ok) { setError(r.message); setPlan(null); return; }
      setTiendas(r.tiendas); setRelevos(r.relevos); setTieneCuenta(r.tieneCuenta);
      if (primera) { setPrimera(false); if (r.sugerido !== perfil) { setPerfil(r.sugerido); return; } }
      if (r.plan.ok) { setPlan(r.plan); setError(null); } else { setPlan(null); setError(r.plan.message); }
    }).catch((e: unknown) => { if (vivo) { setBusy(false); setError(mensajeDeError(e)); } });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perfil, tienda, tt, quitar, relevo, comoEntrada]);

  async function aplica() {
    if (MODO_DEMO) { setError(t("Demo: nothing is written.", "Demo: no se escribe nada.")); return; }
    setBusy(true);
    try {
      const r = await aplicaAlta(fileId, op, tieneCuenta ? undefined : { email, username: usuario });
      if ("pasos" in r) { setHecho(r); onDone?.(); } else setError(r.message);
    } catch (e) { setError(mensajeDeError(e)); } finally { setBusy(false); }
  }

  const nombreDe = (p: (typeof PERFILES)[number]) => (lang === "es" ? p.nombre_es : p.nombre_en) + (p.propuesto ? t(" (proposed)", " (propuesto)") : "");
  const cambios = plan?.pasos.filter((p) => p.tipo !== "manual") ?? [];
  const manuales = plan?.pasos.filter((p) => p.tipo === "manual") ?? [];

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal alta-un-clic" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720 }} data-dialogo="alta-un-clic">
        <h3 style={{ marginTop: 0 }}>⚡ {t("One-click setup", "Alta en un clic")} · {nombre}</h3>
        {hecho ? (
          <div data-panel="checklist">
            <ul className="alta-checklist">
              {hecho.pasos.map((p) => (
                <li key={p.clave} data-ok={p.ok ? "1" : p.manual ? "m" : "0"}>
                  {p.ok ? "✅" : p.manual ? "📝" : "❌"} {lang === "es" ? p.es : p.en}{p.error ? <span className="hint"> — {p.error}</span> : null}
                </li>
              ))}
            </ul>
            {hecho.credenciales && (
              <div className="card" style={{ padding: 10 }}>
                <b>{t("Give them these (shown once)", "Dáselos (solo se enseñan esta vez)")}</b>
                <div>{t("Sign in with", "Entrar con")}: <b>{hecho.credenciales.signInWith}</b></div>
                <div>{t("Password", "Contraseña")}: <b>{hecho.credenciales.password}</b></div>
              </div>
            )}
            <div style={{ textAlign: "right", marginTop: 12 }}><button className="btn btn-primary" onClick={onClose}>{t("Done", "Listo")}</button></div>
          </div>
        ) : (
          <>
            <div className="alta-opciones">
              <div><label>{t("Role profile", "Perfil de puesto")}</label>
                <select value={perfil} onChange={(e) => setPerfil(e.target.value as ClaveDePerfil)} data-campo="perfil">
                  {PERFILES.map((p) => <option key={p.clave} value={p.clave}>{nombreDe(p)}</option>)}
                </select></div>
              <div><label>{t("Store", "Tienda")}</label>
                <select value={tienda} onChange={(e) => setTienda(e.target.value)} data-campo="tienda">
                  <option value="">{t("(the one on file)", "(la del expediente)")}</option>
                  {tiendas.map((s) => <option key={s} value={s}>{s}</option>)}
                </select></div>
              <div><label>{t("Takes over from (left)", "Hereda de (baja)")}</label>
                <select value={relevo} onChange={(e) => { setRelevo(e.target.value); if (!e.target.value) setComoEntrada(false); }} data-campo="relevo">
                  <option value="">{t("Nobody", "Nadie")}</option>
                  {relevos.map((r) => <option key={r.expedienteId} value={r.expedienteId}>{r.nombre}{r.correo ? " · " + r.correo : ""}{r.ext ? " · ext " + r.ext : ""}</option>)}
                </select></div>
            </div>
            <div className="alta-casillas">
              <span><input type="checkbox" checked={tt} onChange={(e) => setTt(e.target.checked)} id="alta-tt" /> <label htmlFor="alta-tt">{t("Time Tracker (pilot)", "Time Tracker (piloto)")}</label></span>
              <span><input type="checkbox" checked={quitar} onChange={(e) => setQuitar(e.target.checked)} id="alta-quitar" /> <label htmlFor="alta-quitar">{t("Also remove what is not in the profile", "Quitar también lo que no está en el perfil")}</label></span>
              {relevo && <span><input type="checkbox" checked={comoEntrada} onChange={(e) => setComoEntrada(e.target.checked)} id="alta-entrada" /> <label htmlFor="alta-entrada">{t("Use that email to sign in", "Entrar con ese correo")}</label></span>}
            </div>
            {!tieneCuenta && (
              <div className="alta-opciones">
                <div><label>{t("Email", "Correo")}</label><input value={email} onChange={(e) => setEmail(e.target.value)} type="email" /></div>
                <div><label>{t("Username (if no email)", "Usuario (si no hay correo)")}</label><input value={usuario} onChange={(e) => setUsuario(e.target.value)} /></div>
              </div>
            )}
            {error && <div className="alta-error" role="alert">{error}</div>}
            {plan && (
              <>
                <ul className="alta-diff" data-lista="diferencia">
                  {cambios.length === 0 && <li className="hint">{t("Already matches the profile ✓", "Ya coincide con el perfil ✓")}</li>}
                  {cambios.map((p) => (
                    <li key={p.clave} data-tipo={p.tipo}>
                      <span className="que">{lang === "es" ? p.es : p.en}</span>
                      <span className="antes">{p.antes}</span><span className="flecha">→</span><span className="despues">{p.despues}</span>
                    </li>
                  ))}
                </ul>
                {manuales.length > 0 && (
                  <ul className="alta-manuales">{manuales.map((m) => <li key={m.clave}>📝 {lang === "es" ? m.es : m.en}</li>)}</ul>
                )}
              </>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button className="btn btn-ghost" onClick={onClose}>{t("Cancel", "Cancelar")}</button>
              <button className="btn btn-green" data-accion="aplicar-perfil" disabled={busy || !plan || (!tieneCuenta && !email.trim() && !usuario.trim())} onClick={aplica}>
                {busy ? "…" : t("Apply", "Aplicar")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
