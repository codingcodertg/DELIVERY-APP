"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useData } from "@/lib/recruiting-data-provider";
import { usePrefs } from "@/lib/prefs";
import { MODO_DEMO } from "@/lib/recruiting/modo-demo";
import { mensajeDeError } from "@/lib/mensaje-de-error";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { MODULE_ACCESS, ROLE_ORDER, roleLabel } from "@/lib/constants";
import { perfilPorClave } from "@/lib/altas/perfiles-por-rol";
import { APPS_DE_LA_TABLA, filasDeDemo, type FilaAppsPorUsuario } from "@/lib/altas/apps-por-usuario";
import { appsPorUsuario } from "@/app/recruiting/actions/alta-un-clic";
import { AltaUnClic } from "@/components/recruiting/AltaUnClic";
import type { UserRole } from "@/lib/types";

/**
 * «Usuarios × apps» (pedido de Roberto, 2026-12-01). Una fila por usuario activo: rol, tienda, puesto y una columna por
 * app (✓ o su rol en esa app), con la tabla estándar de Órdenes. Filtro de roles en la barra (un renglón), casillas para
 * comparar a varios, y en color dónde alguien se aparta de su perfil de puesto, con «Re-sync» (el mismo diff + aplicar
 * del alta en un clic).
 */
export default function AppsPorUsuarioPage() {
  const { hub } = useData();
  const { t, lang } = usePrefs();
  const [filas, setFilas] = useState<FilaAppsPorUsuario[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [roles, setRoles] = useState<Set<string>>(new Set());
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [comparar, setComparar] = useState(false);
  const [resync, setResync] = useState<FilaAppsPorUsuario | null>(null);

  const carga = useCallback(() => {
    if (MODO_DEMO) { setFilas(filasDeDemo()); return; }
    void appsPorUsuario().then((r) => (r.ok ? setFilas(r.filas) : setError(r.message))).catch((e: unknown) => setError(mensajeDeError(e)));
  }, []);
  useEffect(() => { carga(); }, [carga]);

  const columnas: ColumnaEstandar<FilaAppsPorUsuario>[] = useMemo(() => [
    { key: "nombre", en: "Person", es: "Persona", ancho: 190, fija: true, valor: (f) => f.nombre,
      celda: (f) => { const p = perfilPorClave(f.perfil); return <span title={f.bajaAbierta ? t(`Leave date ${f.bajaAbierta}, but this account can still sign in`, `Fecha de baja ${f.bajaAbierta}, pero esta cuenta todavía puede entrar`) : f.nuncaEntro ? t("This account has never been used", "Esta cuenta nunca se ha usado") : undefined}>
        {f.bajaAbierta && <span className="desvio" data-baja-abierta>⚠ {t("left", "baja")} </span>}{f.nuncaEntro && <span className="hint" data-nunca-entro>({t("never used", "sin usar")}) </span>}<b>{f.nombre}</b>{p && <span className="hint"> · {lang === "es" ? p.nombre_es : p.nombre_en}</span>}</span>; } },
    { key: "role", en: "Role", es: "Rol", ancho: 110, valor: (f) => f.role, etiqueta: (v) => roleLabel(String(v) as UserRole, lang), celda: (f) => roleLabel(f.role as UserRole, lang) },
    { key: "store", en: "Store", es: "Tienda", ancho: 130, valor: (f) => f.store },
    { key: "puesto", en: "Title", es: "Puesto", ancho: 160, valor: (f) => f.puesto },
    ...APPS_DE_LA_TABLA.map((k): ColumnaEstandar<FilaAppsPorUsuario> => {
      const m = MODULE_ACCESS.find((x) => x.key === k)!;
      return { key: "app_" + k, en: m.label_en, es: m.label_es, ancho: 96, valor: (f) => f.apps[k] ?? "—",
        celda: (f) => {
          const clase = f.faltan.includes(k) ? "falta" : f.sobran.includes(k) ? "sobra" : "";
          return <span className={"app-celda " + clase} title={clase === "falta" ? t("Profile has it, they don't", "El perfil lo tiene, la persona no") : clase === "sobra" ? t("Not in their profile", "No está en su perfil") : undefined}>{f.apps[k] ?? "·"}</span>;
        } };
    }),
    { key: "desvio", en: "vs profile", es: "vs perfil", ancho: 100, numerico: true, valor: (f) => f.faltan.length + f.sobran.length,
      celda: (f) => (f.faltan.length + f.sobran.length === 0 ? "✓"
        : <span className="desvio" title={[...f.faltan.map((x) => "+" + x), ...f.sobran.map((x) => "−" + x)].join("  ")}>{f.faltan.length ? "+" + f.faltan.length : ""} {f.sobran.length ? "−" + f.sobran.length : ""}</span>) },
  ], [lang, t]);

  const visibles = useMemo(() => (filas ?? [])
    .filter((f) => roles.size === 0 || roles.has(f.role))
    .filter((f) => !comparar || marcados.has(f.id)), [filas, roles, comparar, marcados]);

  if (!MODO_DEMO && (!hub || hub.role !== "admin")) {
    return <div className="card"><p className="hint">{t("Only a hub admin can see this.", "Solo un admin del hub puede ver esto.")}</p></div>;
  }
  const rolesPresentes = ROLE_ORDER.filter((r) => (filas ?? []).some((f) => f.role === r));
  const alterna = (s: Set<string>, v: string) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n; };

  const filtros = (
    <div className="apps-usuarios-filtros" role="group" aria-label={t("Roles", "Roles")}>
      {rolesPresentes.map((r) => (
        <button key={r} className={"chip" + (roles.has(r) ? " on" : "")} data-rol={r} onClick={() => setRoles(alterna(roles, r))}>{roleLabel(r, lang)}</button>
      ))}
      <button className={"btn btn-sm " + (comparar ? "btn-primary" : "btn-ghost")} disabled={!marcados.size} data-accion="comparar" onClick={() => setComparar(!comparar)}>
        ⇆ {t("Compare", "Comparar")} ({marcados.size})
      </button>
    </div>
  );

  return (
    <>
      <div className="page-head apps-usuarios-barra" data-cabecera="apps-usuarios">
        <h2>🧩 {t("Users × apps", "Usuarios × apps")} <span className="count-tag">{visibles.length}</span></h2>
      </div>
      {error && <div className="card alta-error">{error}</div>}
      <TablaEstandar
        id="rrhh-apps-por-usuario"
        barra={filtros}
        data-tabla="apps-usuarios"
        claseTabla="apps-usuarios"
        filas={visibles}
        claveDe={(f) => f.id}
        columnas={columnas}
        ordenInicial={{ clave: "nombre", direccion: "asc" }}
        seleccion={{ marcadas: marcados, onCambia: setMarcados }}
        claseDeFila={(f) => (f.faltan.length + f.sobran.length ? "con-desvio" : undefined)}
        vacio={filas ? t("Nobody matches.", "Nadie coincide.") : t("Loading…", "Cargando…")}
        anchoDeAcciones={110}
        acciones={(f) => (f.fileId && f.role !== "admin"
          ? <button className="btn btn-ghost btn-sm" data-accion="resync" onClick={(e) => { e.stopPropagation(); setResync(f); }}>⚡ {t("Re-sync", "Re-sync")}</button>
          : null)}
      />
      {resync?.fileId && (
        <AltaUnClic fileId={resync.fileId} nombre={resync.nombre} puesto={resync.puesto} onClose={() => setResync(null)} onDone={carga} />
      )}
    </>
  );
}
