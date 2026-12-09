"use client";

import { useEffect, useMemo, useState } from "react";
import { ConfirmProvider } from "@/lib/confirm";
import { DataProvider as ProveedorDelHub, useData as useHub } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { MODO_DEMO } from "@/lib/recruiting/modo-demo";
import { AvisoDeDemo } from "@/components/recruiting/AvisoDeDemo";
import { ROLE_ORDER, ROLES_ADJUNTABLES, conRolAdjunto, rolesAdjuntos, roleLabel, type ModuleAccessKey } from "@/lib/constants";
import {
  colorDeRol, etiquetaDeModulo, tieneModulo,
} from "@/lib/hub-usuarios-permisos";
import {
  GRUPOS_DE_PERMISOS, PERFILES_DE_ROL, ROL_POR_DEFECTO, columnaDeRol, etiquetaDeRol, opcionesDeRol, tieneRolPropio, type PerfilDeRol,
} from "@/lib/security/permisos-grupos";
import { type VivoDeUsuario } from "@/lib/security/vivo-de-usuarios";
import { estadoDeApp, type UsoPorApp, type UsoPorAppDeTodos } from "@/lib/security/uso-por-app";
import { normalizaTienda, tiendasMarcadas } from "@/lib/visibilidad-tienda";
import { MOTIVOS_BAJA } from "@/lib/recruiting/employee-file";
import { darDeBajaPorPerfil } from "@/app/recruiting/actions/hr";
import { estaDadoDeBaja } from "@/lib/baja";
import { nivelPorDefecto } from "@/lib/almacen-ops/nivel";
import type { Profile, UserRole } from "@/lib/types";
import "./security.css";

export type { VivoDeUsuario };

const ICONO: Record<string, string> = {
  deliveries: "🚚", estimator: "🧮", leads: "🎯", customers: "🏢", promos: "🏷️",
  warehouse_ops: "🏭", recruiting: "👥", timetracker: "⏱️", surveys: "📋", erp: "🗂️",
};

/**
 * «Permisos» dentro de Security (D-940, Fase A). Administra lo que puede abrir cada persona —INCLUIDO el rol por app
 * (RR. HH., Time Tracker, Inventario, Almacén tienen escalafón propio)— y muestra, al lado, quién está en vivo.
 *
 * Es la ventana del hub (como `PermisosDelEmpleado`): el proveedor de datos DEL HUB se monta AQUÍ, y solo cuando el
 * admin la abre (D-693/695: montarlo en toda la página mató la memoria en Vercel). Las escrituras son las del
 * data-provider; esta vista solo decide QUÉ tocar. Es AUTÓNOMO (D-946): pide él mismo el «en vivo» a
 * `/api/security/vivo` al abrirse, así que colocarlo donde sea solo necesita el perfil del admin.
 */
export function PanelDePermisos({ hub }: { hub: Profile | null }) {
  const { t } = usePrefs();
  const [vivo, setVivo] = useState<Record<string, VivoDeUsuario>>({});
  const [usoPorApp, setUsoPorApp] = useState<UsoPorAppDeTodos>({});
  useEffect(() => {
    if (MODO_DEMO) return;
    let activo = true;
    void fetch("/api/security/vivo").then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!activo || !d) return;
      if (d.vivo) setVivo(d.vivo as Record<string, VivoDeUsuario>);
      if (d.usoPorApp) setUsoPorApp(d.usoPorApp as UsoPorAppDeTodos);
    }).catch(() => undefined);
    return () => { activo = false; };
  }, []);

  if (MODO_DEMO) return <AvisoDeDemo titulo={t("Permissions", "Permisos")} />;
  if (!hub) return null;

  // D-949: abierto de una vez, sin botón. Es una página dedicada (RR. HH. → Permisos), no un layout ancho, así que
  // montar el proveedor del hub al cargar es como abrir el expediente de un empleado: una sola página, a propósito.
  return (
    <ConfirmProvider>
      <ProveedorDelHub me={hub}>
        <Cuerpo vivo={vivo} usoPorApp={usoPorApp} />
      </ProveedorDelHub>
    </ConfirmProvider>
  );
}

function Cuerpo({ vivo, usoPorApp }: { vivo: Record<string, VivoDeUsuario>; usoPorApp: UsoPorAppDeTodos }) {
  const { t, lang } = usePrefs();
  const hub = useHub();
  const { ready, users, notify, settings } = hub;
  const tiendas = useMemo(() => (settings?.stores ?? []).map((s) => s.name), [settings]);
  const [vista, setVista] = useState<"persona" | "matriz">("persona");
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [rolf, setRolf] = useState<string>("");
  const [ocupado, setOcupado] = useState(false);

  const ALL_KEYS = useMemo(() => GRUPOS_DE_PERMISOS.flatMap((g) => g.keys), []);
  const lista = useMemo(() => {
    const term = q.trim().toLowerCase();
    return [...users]
      .filter((u) => {
        // Los dados de baja salen de la lista de gente activa (D-951): tienen left_at puesto.
        if (estaDadoDeBaja(u.left_at)) return false;
        if (rolf === "__live") return vivo[u.id]?.online;
        if (rolf && u.role !== rolf) return false;
        return !term || (u.full_name + " " + (u.username ?? "")).toLowerCase().includes(term);
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [users, q, rolf, vivo]);

  const actual = users.find((u) => u.id === sel) ?? lista[0] ?? null;

  const corre = async (f: () => Promise<unknown>) => { setOcupado(true); try { await f(); } finally { setOcupado(false); } };

  async function toggleModulo(u: Profile, key: ModuleAccessKey, on: boolean) {
    if (u.role === "admin") return; // tiene todo por su rol; no se le quita aquí
    if (key === "deliveries") { await hub.updateUserModules(u.id, on ? { grant: ["deliveries"] } : { revoke: ["deliveries"] }); return; }
    if (tieneRolPropio(key)) {
      const def = ROL_POR_DEFECTO[key] ?? opcionesDeRol(key)[0] ?? null;
      if (key === "recruiting") await hub.updateUserRecruitingAccess(u.id, { granted: on, recruiting_role: on ? (u.recruiting_role ?? def) : null });
      else if (key === "timetracker") await hub.updateUserTimetrackerAccess(u.id, { granted: on, timetracker_role: on ? (u.timetracker_role ?? def) : null });
      else if (key === "erp") await hub.updateUserErpAccess(u.id, { granted: on, erp_role: on ? (u.erp_role ?? def) : null });
      // Warehouse Ops: prender la casilla NO escribe nivel. Sin nivel escrito manda el rol del hub (`nivelPorDefecto`:
      // warehouse → solo merma, gerente → todos los reportes). Antes escribía «scrap_only» fijo y dejaba a los gerentes
      // sin ver los reportes de su tienda (dueño, 10 nov: Rosa, Patricia y 4 más).
      else if (key === "warehouse_ops") await hub.updateUserWarehouseOpsAccess(u.id, { granted: on });
      return;
    }
    await hub.updateUserModules(u.id, on ? { grant: [key] } : { revoke: [key] });
  }

  async function cambiaRol(u: Profile, key: ModuleAccessKey, role: string) {
    if (key === "recruiting") await hub.updateUserRecruitingAccess(u.id, { granted: true, recruiting_role: role });
    else if (key === "timetracker") await hub.updateUserTimetrackerAccess(u.id, { granted: true, timetracker_role: role });
    else if (key === "erp") await hub.updateUserErpAccess(u.id, { granted: true, erp_role: role });
    else if (key === "warehouse_ops") await hub.updateUserWarehouseOpsRole(u.id, role);
  }

  /** Concede UN módulo (sin el candado de admin de toggleModulo): lo usa «aplicar perfil». */
  async function concede(u: Profile, key: ModuleAccessKey) {
    if (key === "deliveries") { await hub.updateUserModules(u.id, { grant: ["deliveries"] }); return; }
    if (!tieneRolPropio(key)) { await hub.updateUserModules(u.id, { grant: [key] }); return; }
    const def = ROL_POR_DEFECTO[key] ?? opcionesDeRol(key)[0] ?? null;
    if (key === "recruiting") await hub.updateUserRecruitingAccess(u.id, { granted: true, recruiting_role: rolDeApp(u, key) ?? def });
    else if (key === "timetracker") await hub.updateUserTimetrackerAccess(u.id, { granted: true, timetracker_role: rolDeApp(u, key) ?? def });
    else if (key === "erp") await hub.updateUserErpAccess(u.id, { granted: true, erp_role: rolDeApp(u, key) ?? def });
    // Igual que en toggleModulo: sin escribir nivel (manda el rol del hub; un gerente ve los reportes de su tienda).
    else if (key === "warehouse_ops") await hub.updateUserWarehouseOpsAccess(u.id, { granted: true });
  }

  /** «Aplicar perfil de rol» (D-947): pone el rol de Entregas y concede su juego de módulos; algunos suman una capacidad
   *  (Supervisor regional = ve todas las tiendas). Aditivo: no le quita a la persona lo que ya tenía de más. */
  async function aplicaPerfil(u: Profile, perfil: PerfilDeRol) {
    await hub.updateUserRole(u.id, perfil.role);
    for (const k of perfil.modules) await concede(u, k);
    if (perfil.caps.length) await hub.updateUserPermissions(u.id, [...new Set([...(u.permissions ?? []), ...perfil.caps])]);
  }

  const rolDeApp = (u: Profile, key: ModuleAccessKey): string | null => {
    const col = columnaDeRol(key);
    if (!col) return null;
    return (u as unknown as Record<string, string | null>)[col] ?? null;
  };

  if (!ready) return <div className="hint" style={{ padding: 12 }}>{t("Loading…", "Cargando…")}</div>;

  return (
    <div className="perm">
      <div className="perm-seg" role="tablist" aria-label={t("View", "Vista")}>
        {(["persona", "matriz"] as const).map((v) => (
          <button key={v} role="tab" aria-selected={vista === v} data-vista={v} onClick={() => setVista(v)}>
            {v === "persona" ? t("By person", "Por persona") : t("Matrix", "Matriz")}
          </button>
        ))}
      </div>

      {vista === "persona" ? (
        <div className="perm-panes">
          {/* Lista */}
          <div>
            <Filtros q={q} setQ={setQ} rolf={rolf} setRolf={setRolf} lang={lang} t={t} />
            <ul className="perm-list">
              {lista.map((u) => {
                const v = vivo[u.id]; const on = !!v?.online;
                return (
                  <li key={u.id}>
                    <button className="perm-person" aria-current={actual?.id === u.id} onClick={() => setSel(u.id)}>
                      <span className="perm-ava" style={{ background: colorDeRol(u.role) }}>{inic(u.full_name)}{on && <span className="onair" />}</span>
                      <span className="perm-meta">
                        <span className="perm-nm">{u.full_name}</span>
                        <span className="perm-ro">{roleLabel(u.role, lang)}{u.store ? ` · ${u.store}` : ""}</span>
                        <span className={`perm-lv ${on ? "on" : "off"}`}>{on ? `● ${t("Live", "En vivo")} · ${enVivoTexto(v, lang)}` : `○ ${haceTexto(v?.mins ?? null, t)}`}</span>
                      </span>
                      <span className="perm-cnt">{cuentaModulos(u)}</span>
                    </button>
                  </li>
                );
              })}
              {lista.length === 0 && <li className="hint" style={{ padding: 10 }}>{t("Nobody here.", "Nadie aquí.")}</li>}
            </ul>
          </div>

          {/* Detalle */}
          <div className="perm-detail">
            {!actual ? <div className="hint" style={{ padding: 16 }}>{t("Pick a person.", "Elige una persona.")}</div> : (
              <Detalle u={actual} vivo={vivo[actual.id]} uso={usoPorApp[actual.id]} lang={lang} t={t} ocupado={ocupado} tiendas={tiendas}
                esAdmin={actual.role === "admin"} rolDeApp={rolDeApp}
                onModulo={(k, on) => void corre(() => toggleModulo(actual, k, on))}
                onRolApp={(k, r) => void corre(() => cambiaRol(actual, k, r))}
                onRolDeliveries={(r) => void corre(() => hub.updateUserRole(actual.id, r))}
                onRolAdjunto={(r, on) => void corre(() => hub.updateUserPermissions(actual.id, conRolAdjunto(actual.permissions, r, on)))}
                onStore={(s) => void corre(() => hub.updateUserStore(actual.id, s))}
                onVisibleStores={(ss) => void corre(() => hub.updateUserVisibleStores(actual.id, ss))}
                onPerfil={(p) => { if (window.confirm(t(`Apply the "${lang === "es" ? p.label_es : p.label_en}" profile to ${actual.full_name}? It sets the role and grants that profile's apps.`, `¿Aplicar el perfil «${p.label_es}» a ${actual.full_name}? Pone el rol y concede las apps de ese perfil.`))) void corre(async () => { await aplicaPerfil(actual, p); notify(t(`Applied: ${p.label_en}.`, `Aplicado: ${p.label_es}.`)); }); }}
                onBaja={(motivo) => void corre(async () => { const r = await darDeBajaPorPerfil(actual.id, motivo); if (r.ok) { notify(t(`${actual.full_name} was deactivated.`, `${actual.full_name} fue dado de baja.`)); setSel(null); } else notify(r.message ?? "Error"); })}
              />
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="perm-mfiltros"><Filtros q={q} setQ={setQ} rolf={rolf} setRolf={setRolf} lang={lang} t={t} /></div>
          <p className="hint perm-leyenda">★ {t("= comes with the person's role by default", "= lo trae el rol de la persona por defecto")}</p>
          <Matriz users={lista} allKeys={ALL_KEYS} vivo={vivo} lang={lang} t={t} ocupado={ocupado}
          onCell={(u, k, on) => void corre(() => toggleModulo(u, k, on))} />
        </>
      )}
    </div>
  );
}

function Detalle({ u, vivo, uso, lang, t, ocupado, esAdmin, tiendas, rolDeApp, onModulo, onRolApp, onRolDeliveries, onRolAdjunto, onStore, onVisibleStores, onPerfil, onBaja }: {
  u: Profile; vivo: VivoDeUsuario | undefined; uso: UsoPorApp | undefined; lang: "en" | "es"; t: (en: string, es: string) => string; ocupado: boolean; esAdmin: boolean; tiendas: string[];
  rolDeApp: (u: Profile, key: ModuleAccessKey) => string | null;
  onModulo: (key: ModuleAccessKey, on: boolean) => void; onRolApp: (key: ModuleAccessKey, role: string) => void;
  onRolDeliveries: (role: UserRole) => void; onRolAdjunto: (role: UserRole, on: boolean) => void; onStore: (store: string | null) => void; onVisibleStores: (stores: string[]) => void; onPerfil: (perfil: PerfilDeRol) => void; onBaja: (motivo: string | null) => void;
}) {
  const on = !!vivo?.online;
  const marcadas = tiendasMarcadas(u);
  const perfilDeSuRol = PERFILES_DE_ROL.find((p) => p.role === u.role && p.id !== "regional") ?? null;
  const defDeRol = modulosPorDefecto(u.role);
  const [bajaOpen, setBajaOpen] = useState(false);
  const [motivoBaja, setMotivoBaja] = useState("");
  return (
    <>
      <div className="perm-dhead">
        <span className="perm-ava" style={{ width: 44, height: 44, fontSize: 15, background: colorDeRol(u.role) }}>{inic(u.full_name)}{on && <span className="onair" />}</span>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 17 }}>{u.full_name}</h3>
          <div className="hint" style={{ margin: 0 }}>{t("signs in as", "entra con")} <b>{u.username ?? "—"}</b> · {cuentaModulos(u)} {t("apps", "apps")}</div>
        </div>
        <span className="perm-rolepill" style={{ background: colorDeRol(u.role), marginLeft: "auto" }}>{roleLabel(u.role, lang)}</span>
      </div>

      <div className={`perm-now ${on ? "on" : ""}`}>
        <span className="ni">{on ? "🟢" : "🕓"}</span>
        <div style={{ minWidth: 0 }}>
          <div className="nt">{on ? `${t("Live", "En vivo")} · ${enVivoTexto(vivo, lang)}` : t("Offline", "Fuera de línea")}</div>
          <div className="nd">{on ? (vivo?.mod ? `${vivo.app} · ${t("in the last hour", "en la última hora")}` : t("Signed in in the last hour", "Dentro en la última hora")) : `${t("Last seen", "Última vez")} ${haceTexto(vivo?.mins ?? null, t)}`}</div>
        </div>
      </div>

      <div className="perm-fields">
        <div className="perm-field">
          <label>{t("Role (Deliveries / identity)", "Rol (Entregas / identidad)")}</label>
          <select className="perm-mrole" style={{ maxWidth: "none" }} value={u.role} disabled={ocupado} onChange={(e) => onRolDeliveries(e.target.value as UserRole)}>
            {ROLE_ORDER.map((r) => <option key={r} value={r}>{roleLabel(r, lang)}</option>)}
          </select>
        </div>
        {/* D-NEXT: rol adjunto — ve y hace lo de ese rol ADEMÁS del suyo (p. ej. oficina que cubre almacén). */}
        {u.role !== "admin" && (
          <div className="perm-field" data-campo="rol-adjunto">
            <label>{t("Extra role (also sees)", "Rol adjunto (ve también)")}</label>
            {ROLES_ADJUNTABLES.filter((r) => r !== u.role).map((r) => {
              const puesto = rolesAdjuntos(u).includes(r);
              return (
                <label key={r} className="perm-check">
                  <input type="checkbox" checked={puesto} disabled={ocupado} data-accion={`rol-adjunto-${r}`} onChange={(e) => onRolAdjunto(r, e.target.checked)} />
                  <span>{roleLabel(r, lang)}</span>
                </label>
              );
            })}
            <div className="hint" style={{ margin: "4px 0 0" }}>{t("Their tabs and steps, also on the phone app.", "Sus pestañas y pasos, también en la app del teléfono.")}</div>
          </div>
        )}
        <div className="perm-field">
          <label>{t("Home store", "Tienda base")}</label>
          <select className="perm-mrole" style={{ maxWidth: "none" }} value={u.store ?? ""} disabled={ocupado} data-campo="tienda" onChange={(e) => onStore(e.target.value || null)}>
            <option value="">{t("All / none", "Todas / ninguna")}</option>
            {tiendas.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        {/* D-948: las ubicaciones que ve, dropdown de opción múltiple (vacío = todas). Para supervisores de varias tiendas. */}
        <div className="perm-field">
          <label>{t("Stores this person sees", "Ubicaciones que ve")}</label>
          <details className="perm-multi" data-campo="tiendas-ve">
            <summary>{marcadas.length === 0 ? t("All stores", "Todas las tiendas") : `${marcadas.length} ${t("stores", "tiendas")}`}</summary>
            <div className="perm-multi-list">
              {tiendas.map((s) => {
                const puesta = marcadas.some((n) => normalizaTienda(n) === normalizaTienda(s));
                return (
                  <label key={s} className="perm-check">
                    <input type="checkbox" checked={puesta} disabled={ocupado}
                      onChange={(e) => onVisibleStores(e.target.checked ? [...marcadas, s] : marcadas.filter((n) => normalizaTienda(n) !== normalizaTienda(s)))} />
                    <span>{s}</span>
                  </label>
                );
              })}
            </div>
          </details>
          <div className="hint" style={{ margin: "4px 0 0" }}>{marcadas.length === 0 ? t("Empty = every store.", "Vacío = todas las tiendas.") : t("Only the checked ones.", "Solo las marcadas.")}</div>
        </div>
      </div>

      <div className="perm-quick">
        {/* D-951: el botón prominente es el perfil DEL ROL QUE YA TIENE la persona (a un vendedor, el de vendedor; no el de gerente). */}
        {perfilDeSuRol && (
          <button className="btn btn-sm btn-green" disabled={ocupado} data-accion="perfil-de-su-rol" onClick={() => onPerfil(perfilDeSuRol)}>
            ★ {t("Apply", "Aplicar")} {lang === "es" ? perfilDeSuRol.label_es : perfilDeSuRol.label_en}
          </button>
        )}
        {/* El dropdown sigue, para CAMBIAR a otro rol o al Supervisor regional. */}
        <select className="perm-mrole" aria-label={t("Change to another role profile", "Cambiar a otro perfil")} disabled={ocupado} data-campo="perfil" value=""
          onChange={(e) => { const p = PERFILES_DE_ROL.find((x) => x.id === e.target.value); e.currentTarget.value = ""; if (p) onPerfil(p); }}>
          <option value="">{t("Change to another profile…", "Cambiar a otro perfil…")}</option>
          {PERFILES_DE_ROL.map((p) => <option key={p.id} value={p.id}>{lang === "es" ? p.label_es : p.label_en}</option>)}
        </select>
      </div>

      {/* D-952: sin encabezados de grupo — una sola lista de apps (el dueño: «no hagas grupos de las apps»). */}
      <div className="perm-groups">
        <div className="perm-mods">
          {GRUPOS_DE_PERMISOS.flatMap((g) => g.keys).map((key) => {
            const has = tieneModulo(u, key);
            const porRol = defDeRol.includes(key);
            const conRol = tieneRolPropio(key) && has;
            const rolActual = rolDeApp(u, key);
            // 289: punto verde/gris por app — verde si está live ahí o la usó en ≤2 días; gris con la última vez si no.
            const est = has ? estadoDeApp(uso?.[key], !!vivo?.online && vivo?.mod === key) : null;
            return (
              <div className={`perm-mod ${has ? "on" : ""}`} key={key} data-mod={key}>
                <span className="perm-mic">{ICONO[key] ?? "▫️"}</span>
                <span className="perm-mx">
                  <span className="perm-mt">{etiquetaDeModulo(key, lang)}{porRol && <span className={`perm-star ${has ? "" : "falta"}`} data-star={key} title={has ? t("Comes with the role", "Lo trae el rol") : t("Comes with the role, but it is OFF", "Lo trae el rol, pero está APAGADO")}> ★</span>}</span>
                  {est && (
                    <span className={`perm-uso ${est.estado}`} data-uso={est.estado}
                      title={est.estado === "verde" ? t("Active", "Activa") : t("Not used in a while", "Sin usar hace rato")}>
                      <span className="perm-uso-pt" aria-hidden />
                      {est.estado === "verde" ? t("Active", "Activa") : haceTexto(est.mins, t)}
                    </span>
                  )}
                  {conRol && (
                    <select className="perm-mrole" value={rolActual ?? (key === "warehouse_ops" ? nivelPorDefecto(u.role) : (ROL_POR_DEFECTO[key] ?? ""))} disabled={ocupado} data-rol={key}
                      onChange={(e) => onRolApp(key, e.target.value)}>
                      {opcionesDeRol(key).map((r) => <option key={r} value={r}>{etiquetaDeRol(key, r, lang)}</option>)}
                    </select>
                  )}
                </span>
                <button className="perm-sw" role="switch" aria-checked={has} aria-label={etiquetaDeModulo(key, lang)}
                  disabled={ocupado || esAdmin} data-sw={key} onClick={() => onModulo(key, !has)} />
              </div>
            );
          })}
        </div>
        {esAdmin && <p className="hint">{t("Admins have every module through their role; app roles (cost, tiers) can still be set above.", "Los administradores tienen todos los módulos por su rol; los roles por app (costo, niveles) sí se pueden ajustar arriba.")}</p>}
      </div>

      {/* D-951: dar de baja a alguien que ya no trabaja — marca la salida, lo saca de las listas y le cierra el acceso. */}
      <div className="perm-baja">
        {!bajaOpen ? (
          <button className="btn btn-sm btn-danger" data-accion="dar-baja" onClick={() => setBajaOpen(true)}>⏻ {t("Deactivate (no longer works here)", "Dar de baja (ya no trabaja aquí)")}</button>
        ) : (
          <div className="perm-baja-box">
            <span className="hint" style={{ margin: 0 }}>{t("Reason", "Motivo")}:</span>
            <select className="perm-mrole" value={motivoBaja} disabled={ocupado} onChange={(e) => setMotivoBaja(e.target.value)}>
              <option value="">{t("(optional)", "(opcional)")}</option>
              {MOTIVOS_BAJA.map((m) => <option key={m.key} value={m.key}>{lang === "es" ? m.es : m.en}</option>)}
            </select>
            <button className="btn btn-sm btn-danger" disabled={ocupado} data-accion="confirma-baja"
              onClick={() => { if (window.confirm(t(`Deactivate ${u.full_name}? They lose access and leave the active lists. History is kept.`, `¿Dar de baja a ${u.full_name}? Pierde el acceso y sale de las listas de gente activa. Se conserva el historial.`))) { onBaja(motivoBaja || null); setBajaOpen(false); } }}>{t("Confirm deactivation", "Confirmar baja")}</button>
            <button className="btn btn-sm btn-ghost" onClick={() => setBajaOpen(false)}>{t("Cancel", "Cancelar")}</button>
          </div>
        )}
      </div>
    </>
  );
}

function Matriz({ users, allKeys, vivo, lang, t, ocupado, onCell }: {
  users: Profile[]; allKeys: ModuleAccessKey[]; vivo: Record<string, VivoDeUsuario>; lang: "en" | "es";
  t: (en: string, es: string) => string; ocupado: boolean; onCell: (u: Profile, key: ModuleAccessKey, on: boolean) => void;
}) {
  return (
    <div className="perm-matrix-wrap">
      <table className="perm-matrix">
        <thead>
          <tr>
            <th className="who">{t("Person", "Persona")}</th>
            <th>{t("Live", "En vivo")}</th>
            {allKeys.map((k) => <th key={k} title={etiquetaDeModulo(k, lang)}>{ICONO[k]}<div style={{ fontSize: 9, fontWeight: 600, marginTop: 2 }}>{etiquetaDeModulo(k, lang)}</div></th>)}
          </tr>
        </thead>
        <tbody>
          {users.map((u) => {
            const v = vivo[u.id]; const on = !!v?.online;
            const defDeRol = modulosPorDefecto(u.role);
            return (
              <tr key={u.id}>
                <td className="who">
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="perm-ava" style={{ width: 28, height: 28, fontSize: 11, background: colorDeRol(u.role) }}>{inic(u.full_name)}{on && <span className="onair" />}</span>
                    <span><div style={{ fontWeight: 600 }}>{u.full_name}</div><span className="perm-rolepill" style={{ background: colorDeRol(u.role) }}>{roleLabel(u.role, lang)}</span></span>
                  </div>
                </td>
                <td style={{ textAlign: "left" }}>
                  <span className={`perm-livechip ${on ? "on" : "off"}`}>{on ? `● ${enVivoTexto(v, lang)}` : `○ ${haceTexto(v?.mins ?? null, t)}`}</span>
                </td>
                {allKeys.map((k) => {
                  const has = tieneModulo(u, k);
                  const porRol = defDeRol.includes(k);
                  return (
                    <td key={k}>
                      <button className={`perm-cell ${has ? "on" : "off"}${porRol ? " def" : ""}${porRol && !has ? " falta" : ""}`} data-star={porRol ? k : undefined}
                        title={porRol ? (has ? t("Comes with the role", "Lo trae el rol") : t("Comes with the role, but it is OFF", "Lo trae el rol, pero está APAGADO")) : undefined} disabled={ocupado || u.role === "admin"} aria-label={`${u.full_name} — ${etiquetaDeModulo(k, lang)}`}
                        onClick={() => onCell(u, k, !has)}>{has ? "✓" : "·"}{porRol && <span className="perm-cstar" aria-hidden>★</span>}</button>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Barra de búsqueda + filtro de rol/en vivo; la MISMA en «Por persona» y en «Matriz» (Roberto, 8 dic). */
function Filtros({ q, setQ, rolf, setRolf, lang, t }: { q: string; setQ: (v: string) => void; rolf: string; setRolf: (v: string) => void; lang: "en" | "es"; t: (en: string, es: string) => string }) {
  const est = { font: "inherit", fontSize: 13, padding: "7px 9px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface-2, var(--bg))", color: "var(--ink, inherit)" } as const;
  return (
    <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap", alignItems: "center" }}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search…", "Buscar…")} aria-label={t("Search", "Buscar")} style={{ ...est, flex: 1, minWidth: 0 }} />
      <select value={rolf} onChange={(e) => setRolf(e.target.value)} aria-label={t("Filter", "Filtrar")} style={est}>
        <option value="">{t("All", "Todos")}</option>
        <option value="__live">● {t("Live only", "Solo en vivo")}</option>
        {ROLE_ORDER.map((r) => <option key={r} value={r}>{roleLabel(r, lang)}</option>)}
      </select>
    </div>
  );
}

/** Los módulos que el ROL de la persona trae por defecto: los del perfil de su rol (★, Roberto 8 dic). Admin: ninguno
 *  marcado (tiene todo por su rol). No es el Supervisor regional: ese perfil es una capacidad extra, no el rol base. */
function modulosPorDefecto(role: string): readonly ModuleAccessKey[] {
  return PERFILES_DE_ROL.find((p) => p.role === role && p.id !== "regional")?.modules ?? [];
}

// ---- helpers de presentación ----
/** Qué enseñar en el «en vivo»: el MÓDULO exacto (Fase B, migración 278) si se conoce la ruta; si no, el cliente (Fase A). */
function enVivoTexto(v: VivoDeUsuario | undefined, lang: "en" | "es"): string {
  if (!v) return "";
  if (v.mod) return `${ICONO[v.mod] ?? "▫️"} ${etiquetaDeModulo(v.mod as ModuleAccessKey, lang)}`;
  return v.app;
}
function inic(n: string): string { return n.split(" ").slice(0, 2).map((x) => x[0] ?? "").join("").toUpperCase(); }
function cuentaModulos(u: Profile): number {
  const keys: ModuleAccessKey[] = GRUPOS_DE_PERMISOS.flatMap((g) => g.keys);
  return keys.filter((k) => tieneModulo(u, k)).length;
}
function haceTexto(mins: number | null, t: (en: string, es: string) => string): string {
  if (mins == null) return t("never signed in", "nunca entró");
  if (mins < 1) return t("seconds ago", "hace segundos");
  if (mins < 60) return t(`${mins} min ago`, `hace ${mins} min`);
  if (mins < 1440) return t(`${Math.round(mins / 60)} h ago`, `hace ${Math.round(mins / 60)} h`);
  return t(`${Math.round(mins / 1440)} d ago`, `hace ${Math.round(mins / 1440)} d`);
}
