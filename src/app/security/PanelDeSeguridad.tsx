"use client";

import { SelectorDeColumnas } from "@/components/SelectorDeColumnas";
import { useVistaDeColumnas } from "@/lib/use-vista-de-columnas";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/supabase/client";
import { nombrePorAgente, type EstadoDeDispositivo, type TipoDeDispositivo } from "@/lib/security/reglas";
import { versionDeApp } from "@/lib/security/version-de-app";
import { entradasDesdeSitioNuevo } from "@/lib/security/lugar";
import { useOrdenYFiltro } from "@/lib/use-orden-y-filtro";
import type { ValorDeCelda } from "@/lib/orden-y-filtro";
import { CabeceraConMenu, FiltrosPuestos, MenuDeColumnaAbierto, type ColumnaConMenu } from "@/components/CabeceraConMenu";
import { anchoDeTabla, useColWidthMap } from "@/lib/use-col-widths";
import { BuscadorConBorrar } from "@/components/BuscadorConBorrar";
import { apruebaDispositivos, desbloqueaEntrada, borraDispositivo, cambiaEstadoDeDispositivo, cambiaExcepcionesWeb, cambiaPolitica, cambiaPoliticaWeb, cierraSesionesDe, renombraDispositivo } from "./actions";
import { ROLES_SOLO_ESCRITORIO } from "@/lib/security/reglas";
import { APP_VERSIONS } from "@/lib/app-versions";
import { ESCRITORIO_MINIMO } from "@/lib/desktop-version";
import { downloadCSV } from "@/lib/utils";
import { filasACsv, nombreCsv } from "@/lib/security/csv";
import { hoyCentral } from "@/lib/hoy-central";
import "./security.css";

export interface DispositivoFila {
  id: string; label: string | null; kind: string; status: string; user_agent: string | null;
  first_seen_at: string; last_seen_at: string; first_user_id: string | null; last_user_id: string | null;
  approved_at: string | null; revoked_at: string | null; notes: string | null;
  bound: boolean; requested_at: string | null; requested_by: string | null; request_note: string | null;
  last_ip?: string | null; last_place?: string | null;
  primero: string; ultimo: string; personas: number; solicitante: string;
}
export interface UsoFila {
  device_id: string; user_id: string; first_seen_at: string; last_seen_at: string; seen_count: number;
  last_ip?: string | null; last_place?: string | null; last_route?: string | null;
  persona: string; rol: string; tienda: string | null;
  dispositivo: { id: string; label: string | null; kind: string; status: string; user_agent: string | null } | null;
}
/** D-818: a quién se le cerró la web (232). */
export interface BloqueoFila {
  id: number; user_id: string; device_id: string | null; user_agent: string | null; path: string | null; at: string;
  ip?: string | null; place?: string | null;
  persona: string; rol: string; tienda: string | null;
  dispositivo: { id: string; label: string | null; kind: string; status: string; user_agent: string | null } | null;
}

/** D-1269: un dispositivo bloqueado para entrar por intentos fallidos (378). */
export interface BloqueoDeEntradaFila {
  id: number; key: string; kind: string; device_id: string | null; ip: string | null; identifier: string | null; user_id: string | null;
  attempts: number; user_agent: string | null; blocked_at: string; unblocked_at: string | null; unblocked_by: string | null;
  persona: string; desbloqueo: string;
  dispositivo: { id: string; label: string | null; kind: string; status: string; user_agent: string | null } | null;
}

/** D-822: cada usuario creado, con su último dispositivo (o ninguno). */
export interface UsuarioFila {
  id: string; persona: string; usuario: string | null; rol: string; tienda: string | null; dispositivos: number; ultimo: UsoFila | null;
  /** D-824: el mejor equipado de sus dispositivos (la app nueva antes que un navegador visto después). */
  mejor?: UsoFila | null;
}

/** D-820: las tablas que, al cambiar, refrescan el panel. Están en la publicación de tiempo real desde la 233. */
export const TABLAS_EN_VIVO = ["security_devices", "security_device_users", "security_policy", "security_web_blocks", "security_login_blocks"] as const;
/**
 * Por si la suscripción se cae sin avisar: un refresco de fondo cada cinco minutos, como red de seguridad. Con la
 * pestaña oculta no se refresca (ver `useEnVivo`): nadie lo ve, y cada refresco vuelve a correr la página entera.
 */
const REFRESCO_DE_FONDO_MS = 5 * 60 * 1000;
/** En el demo (D-931) no hay base que escuchar: el puntito queda apagado y no se abre ningún canal. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/**
 * D-820: el panel en tiempo real. Se suscribe a las cuatro tablas y, con cualquier cambio, pide al servidor la página
 * otra vez (`router.refresh()`, que vuelve a correr `page.tsx` con la sesión del admin). Se agrupan los cambios de un
 * mismo segundo en un solo refresco. Devuelve si la suscripción está viva, para el puntito.
 */
function useEnVivo(): boolean {
  const router = useRouter();
  // En el demo no hay canal que esperar: el puntito nace encendido en vez de quedarse en «conectando…».
  const [vivo, setVivo] = useState(LOCAL_MODE);
  const pendiente = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (LOCAL_MODE) return;
    const supabase = createClient();
    const refresca = () => {
      if (pendiente.current) return;
      pendiente.current = setTimeout(() => { pendiente.current = null; router.refresh(); }, 800);
    };
    let canal = supabase.channel("security-en-vivo");
    for (const table of TABLAS_EN_VIVO) canal = canal.on("postgres_changes", { event: "*", schema: "public", table }, refresca);
    canal.subscribe((estado) => setVivo(estado === "SUBSCRIBED"));
    const fondo = setInterval(() => {
      if (document.hidden) return;
      router.refresh();
    }, REFRESCO_DE_FONDO_MS);
    return () => {
      clearInterval(fondo);
      if (pendiente.current) clearTimeout(pendiente.current);
      void supabase.removeChannel(canal);
    };
  }, [router]);
  return vivo;
}

/** «Activo» = visto en la última hora: lo que el dueño llama «cuántos users están activos». */
const ACTIVO_MS = 60 * 60 * 1000;
const SEMANA_MS = 7 * 24 * 3600 * 1000;

const TIPO: Record<string, { en: string; es: string; icono: string }> = {
  desktop: { en: "RTG Hub app", es: "App RTG Hub", icono: "🖥️" },
  phone: { en: "Phone", es: "Teléfono", icono: "📱" },
  browser: { en: "Browser", es: "Navegador", icono: "🌐" },
};
const ESTADO: Record<string, { en: string; es: string; color: string }> = {
  pending: { en: "Pending", es: "Pendiente", color: "var(--amber)" },
  approved: { en: "Approved", es: "Aprobado", color: "var(--green)" },
  revoked: { en: "Revoked", es: "Revocado", color: "var(--red)" },
};

const nombreDe = (d: { label: string | null; user_agent: string | null } | null) => d ? (d.label || nombrePorAgente(d.user_agent)) : "—";

/** D-815: «RTG Hub 1.1.1 → 1.2.1» en rojo si toca actualizar, «Time Tracker v6 ✓», «Chrome 130». */
function Version({ ua }: { ua: string | null }) {
  const { t } = usePrefs();
  const v = versionDeApp(ua);
  if (v.actualizar) {
    return <span data-version={v.version ?? ""} data-actualizar="si" style={{ color: "var(--red)", fontWeight: 700, whiteSpace: "nowrap" }} title={t(`Needs to update to ${v.minima}`, `Tiene que actualizar a ${v.minima}`)}>⚠️ {v.texto} → {v.minima}</span>;
  }
  return <span data-version={v.version ?? ""} data-actualizar="no" style={{ whiteSpace: "nowrap" }}>{v.app === "browser" ? v.texto : <>{v.texto} <span style={{ color: "var(--green)" }}>✓</span></>}</span>;
}
/** D-822: «Brownsville, TX, US · 192.0.2.1»; sin nada, «—». */
const lugarTexto = (place: string | null | undefined, ip: string | null | undefined) => [place, ip].filter(Boolean).join(" · ") || "—";
/** D-822: tiene la app nueva / vieja / navegador / teléfono / nunca entró, como texto para ordenar y filtrar. */
function estadoDeApp(u: UsoFila | null, t: T): string {
  if (!u?.dispositivo) return t("Never signed in", "Nunca entró");
  const v = versionDeApp(u.dispositivo.user_agent);
  if (v.app === "desktop") return v.actualizar ? t("⚠️ Old app", "⚠️ App vieja") : t("✓ New app", "✓ App nueva");
  if (v.app === "android") return v.actualizar ? t("⚠️ Old Time Tracker", "⚠️ Time Tracker viejo") : t("✓ Time Tracker", "✓ Time Tracker");
  return u.dispositivo.kind === "phone" ? t("📱 Phone browser", "📱 Navegador del teléfono") : t("🌐 Browser (no app)", "🌐 Navegador (sin app)");
}

/** El texto plano de la versión, para ordenar y filtrar por esa columna. */
const textoDeVersion = (ua: string | null) => { const v = versionDeApp(ua); return v.actualizar ? `⚠️ ${v.texto}` : v.texto; };

type Columna = ColumnaConMenu & { ancho: number };
type T = (en: string, es: string) => string;
const ES_FECHA = /^\d{4}-\d{2}-\d{2}T/;

/** La selección en bloque de una tabla (D-940): una casilla al frente de cada fila elegible. */
interface Seleccion<F> {
  marcados: Set<string>;
  idDe: (f: F) => string;
  elegible: (f: F) => boolean;
  alterna: (id: string) => void;
  marcaTodos: (ids: string[]) => void;
}

/**
 * D-821: la tabla de Deliveries (Órdenes, D-275) con todo lo suyo, para las listas de Security: buscador,
 * menú por columna para ordenar y filtrar (`CabeceraConMenu`), los filtros puestos como chips, anchos ajustables que
 * se recuerdan (`useColWidthMap`), y las mismas clases (`orders`, `tbl-scroll tbl-caja`). Lo que cambia por tabla:
 * las columnas, cómo se saca el valor de cada celda y cómo se pinta. D-940: opcional, una casilla de selección al frente.
 */
function TablaDeSecurity<F>({ id, filas, columnas, valorDe, textoDe, claveDe, celda, extra, acciones, anchoDeAcciones = 0, vacio, chips, lang, t, seleccion }: {
  id: string; filas: readonly F[]; columnas: readonly Columna[];
  valorDe: (clave: string, fila: F) => ValorDeCelda;
  /** Lo que el buscador mira de cada fila. */
  textoDe: (fila: F) => string;
  claveDe: (fila: F) => string;
  celda: (clave: string, fila: F) => ReactNode;
  /** Una fila extra debajo (la edición de un dispositivo). */
  extra?: (fila: F) => ReactNode;
  acciones?: (fila: F) => ReactNode;
  anchoDeAcciones?: number;
  vacio: string;
  /** Lo que va junto al buscador (los chips de estado). */
  chips?: ReactNode;
  lang: "en" | "es"; t: T;
  seleccion?: Seleccion<F>;
}) {
  const [buscar, setBuscar] = useState("");
  const q = buscar.trim().toLowerCase();
  const buscadas = useMemo(() => q ? filas.filter((f) => textoDe(f).toLowerCase().includes(q)) : filas, [filas, q, textoDe]);
  const orden = useOrdenYFiltro(buscadas, valorDe);
  // Estándar de tablas (docs/ESTANDAR-DE-TABLAS.md): ⚙ Columnas y arrastrar la cabecera, por persona.
  const vista = useVistaDeColumnas(`security-${id}`, columnas, orden.cerrar);
  const cols = vista.visibles;
  const colw = useColWidthMap(`security-${id}-anchos`, 140, { minimo: 60 });
  const ancho = (c: Columna) => colw.widthOf(c.key, c.ancho);
  const anchoSel = seleccion ? 38 : 0;
  const anchos = [...(seleccion ? [anchoSel] : []), ...cols.map(ancho), ...(acciones ? [anchoDeAcciones] : [])];
  const totalCols = cols.length + (seleccion ? 1 : 0) + (acciones ? 1 : 0);
  const idsElegibles = seleccion ? orden.visibles.filter((f) => seleccion.elegible(f)).map((f) => seleccion.idDe(f)) : [];
  const todosMarcados = seleccion ? idsElegibles.length > 0 && idsElegibles.every((x) => seleccion.marcados.has(x)) : false;
  return (
    <>
      <div className="filters" style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <BuscadorConBorrar maxWidth={260} valor={buscar} onValor={setBuscar} placeholder={t("Search…", "Buscar…")} />
        {chips}
        <span className="hint" style={{ margin: 0 }}>{orden.visibles.length} / {filas.length}</span>
        <span style={{ marginLeft: "auto" }}>
          <SelectorDeColumnas {...vista.selector} rotulo={(c) => (lang === "es" ? c.es : c.en)}
            titulo={t("Columns of this table", "Columnas de esta tabla")} nota={t("Saved for you on this browser.", "Se guarda para ti en este navegador.")} t={t} />
        </span>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "6px 0" }}>
        <FiltrosPuestos estado={orden} columnas={columnas} lang={lang} t={t} />
      </div>
      <div className="tbl-scroll tbl-fit tbl-caja">
        <table className="orders tbl-resize" style={anchoDeTabla(anchos)} data-tabla={id}>
          <colgroup>
            {seleccion && <col style={{ width: anchoSel }} />}
            {cols.map((c) => <col key={c.key} style={{ width: ancho(c) }} />)}
            {acciones && <col style={{ width: anchoDeAcciones }} />}
          </colgroup>
          <thead>
            <tr>
              {seleccion && (
                <th>
                  <input type="checkbox" aria-label={t("Select all", "Seleccionar todo")} data-sel-todos checked={todosMarcados}
                    disabled={idsElegibles.length === 0} onChange={() => seleccion.marcaTodos(idsElegibles)} />
                </th>
              )}
              {cols.map((c) => (
                <th key={c.key} {...vista.th(c.key)}>
                  <CabeceraConMenu estado={orden} col={c} lang={lang} t={t} />
                  <span className="col-resizer" {...vista.asa} onMouseDown={colw.startResize(c.key, c.ancho)} onDoubleClick={() => colw.resetCol(c.key)} data-asa-de={c.key} />
                </th>
              ))}
              {acciones && <th />}
            </tr>
          </thead>
          <tbody>
            {orden.visibles.length === 0 && <tr><td colSpan={totalCols} className="hint">{vacio}</td></tr>}
            {orden.visibles.map((f) => {
              const ex = extra?.(f);
              const fila = f as F & { id?: string | number; status?: string };
              const selCelda = seleccion ? (
                <td style={{ textAlign: "center" }}>
                  {seleccion.elegible(f) && (
                    <input type="checkbox" data-sel-fila={seleccion.idDe(f)} checked={seleccion.marcados.has(seleccion.idDe(f))}
                      onChange={() => seleccion.alterna(seleccion.idDe(f))} />
                  )}
                </td>
              ) : null;
              return (
                <FilaDoble key={claveDe(f)} clave={claveDe(f)} estado={fila.status} seleccion={selCelda}
                  celdas={cols.map((c) => <td key={c.key}>{celda(c.key, f)}</td>)}
                  acciones={acciones ? <td style={{ whiteSpace: "nowrap" }}>{acciones(f)}</td> : null} extra={ex} ancho={totalCols} />
              );
            })}
          </tbody>
        </table>
      </div>
      <MenuDeColumnaAbierto estado={orden} columnas={columnas} lang={lang} t={t} />
    </>
  );
}

function FilaDoble({ clave, estado, seleccion, celdas, acciones, extra, ancho }: { clave: string; estado?: string; seleccion?: ReactNode; celdas: ReactNode; acciones: ReactNode; extra: ReactNode; ancho: number }) {
  return (
    <>
      <tr data-fila={clave} data-estado={estado}>{seleccion}{celdas}{acciones}</tr>
      {extra && <tr data-edicion={clave}><td colSpan={ancho}>{extra}</td></tr>}
    </>
  );
}

export function PanelDeSeguridad({ enforced, webBloqueada, exentos = [], cambiadaEn, dispositivos, uso, bloqueados = [], entradasBloqueadas = [], usuarios = [], esteDispositivo, error }: {
  enforced: boolean; webBloqueada: boolean; exentos?: string[]; cambiadaEn: string | null; dispositivos: DispositivoFila[]; uso: UsoFila[]; bloqueados?: BloqueoFila[];
  /** D-1269 (378): dispositivos bloqueados para entrar por intentos fallidos, abiertos y de los últimos 7 días. */
  entradasBloqueadas?: BloqueoDeEntradaFila[];
  usuarios?: UsuarioFila[]; esteDispositivo: string | null; error: string | null;
}) {
  const { t, lang } = usePrefs();
  const vivo = useEnVivo();
  const [ocupado, setOcupado] = useState(false);
  const [cerradas, setCerradas] = useState<{ id: string; n: number } | null>(null);
  // D-828: cerrar todas las sesiones de una persona, con confirmación (saca a esa persona de todo ahora mismo).
  const cierraSesiones = async (p: UsuarioFila) => {
    if (!window.confirm(t(`Sign ${p.persona} out of every device and app right now?`, `¿Cerrar todas las sesiones de ${p.persona} en todos sus dispositivos ahora mismo?`))) return;
    setOcupado(true); setAviso(null);
    const r = await cierraSesionesDe(p.id);
    if (!r.ok) setAviso(r.message); else setCerradas({ id: p.id, n: r.cerradas });
    setOcupado(false);
  };
  const [aviso, setAviso] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todos" | "actualizar" | EstadoDeDispositivo>("todos");
  const [filtroUsuarios, setFiltroUsuarios] = useState<"todos" | "sin-entrar" | "sin-app">("todos");
  const [editando, setEditando] = useState<string | null>(null);
  const [confirmaInterruptor, setConfirmaInterruptor] = useState(false);
  const [confirmaWeb, setConfirmaWeb] = useState(false);
  // D-940: dispositivos marcados para aprobar en bloque.
  const [seleccionados, setSeleccionados] = useState<Set<string>>(new Set());
  // D-826: a quién añadir a las excepciones de la web (solo roles bloqueados que aún no están).
  const [nuevoExento, setNuevoExento] = useState("");
  const exentosConNombre = exentos.map((id) => ({ id, persona: usuarios.find((u) => u.id === id)?.persona ?? id.slice(0, 8) }));
  const candidatosAExento = usuarios.filter((u) => (ROLES_SOLO_ESCRITORIO as readonly string[]).includes(u.rol) && !exentos.includes(u.id));
  const fecha = useCallback((s: string | null) => s ? new Date(s).toLocaleString(lang === "es" ? "es-MX" : "en-US", { dateStyle: "short", timeStyle: "short" }) : "—", [lang]);
  const fechaOTexto = useCallback((v: ValorDeCelda) => typeof v === "string" && ES_FECHA.test(v) ? fecha(v) : String(v ?? "—"), [fecha]);
  const ahora = Date.now();
  const hoy = hoyCentral();
  const tipoTexto = useCallback((kind: string) => { const x = TIPO[kind] ?? TIPO.browser; return `${x.icono} ${t(x.en, x.es)}`; }, [t]);
  const estadoTexto = useCallback((status: string) => { const x = ESTADO[status] ?? ESTADO.pending; return t(x.en, x.es); }, [t]);

  const corre = async (f: () => Promise<{ ok: boolean; message?: string }>) => {
    setOcupado(true); setAviso(null);
    const r = await f();
    if (!r.ok) setAviso(r.message ?? "Error");
    setOcupado(false);
  };

  // D-940: ir a una sección (y, de paso, dejar puesto un filtro). Lo usan los KPIs de arriba.
  const irA = useCallback((id: string) => { document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }, []);

  // --- Dispositivos -------------------------------------------------------------------------------------------------
  const porActualizar = useMemo(() => dispositivos.filter((d) => versionDeApp(d.user_agent).actualizar), [dispositivos]);
  const lista = useMemo(() => dispositivos.filter((d) => filtro === "todos" || (filtro === "actualizar" ? versionDeApp(d.user_agent).actualizar : d.status === filtro)), [dispositivos, filtro]);
  const cuenta = (s: string) => dispositivos.filter((d) => d.status === s).length;
  const colsDispositivos: Columna[] = useMemo(() => [
    { key: "nombre", en: "Name", es: "Nombre", ancho: 200 },
    { key: "tipo", en: "Type", es: "Tipo", ancho: 130 },
    { key: "version", en: "App / version", es: "App / versión", ancho: 170 },
    { key: "estado", en: "Status", es: "Estado", ancho: 110 },
    { key: "primera", en: "First seen", es: "Primera vez", ancho: 150, etiqueta: fechaOTexto },
    { key: "ultima", en: "Last seen", es: "Última vez", ancho: 150, etiqueta: fechaOTexto },
    { key: "lugar", en: "From where", es: "Desde dónde", ancho: 200 },
    { key: "ultimo", en: "Last user", es: "Último usuario", ancho: 160 },
    { key: "personas", en: "People", es: "Personas", ancho: 90 },
    { key: "codigo", en: "Code", es: "Código", ancho: 100 },
  ], [fechaOTexto]);
  const valorDispositivo = useCallback((clave: string, d: DispositivoFila): ValorDeCelda => {
    switch (clave) {
      case "nombre": return nombreDe(d);
      case "tipo": return tipoTexto(d.kind);
      case "version": return textoDeVersion(d.user_agent);
      case "estado": return estadoTexto(d.status);
      case "primera": return d.first_seen_at;
      case "ultima": return d.last_seen_at;
      case "lugar": return lugarTexto(d.last_place, d.last_ip);
      case "ultimo": return d.ultimo;
      case "personas": return d.personas;
      case "codigo": return d.id.slice(0, 8).toUpperCase();
      default: return null;
    }
  }, [tipoTexto, estadoTexto]);
  const textoDispositivo = useCallback((d: DispositivoFila) => [nombreDe(d), d.kind, d.status, d.primero, d.ultimo, d.id, d.user_agent ?? "", d.notes ?? "", d.last_place ?? "", d.last_ip ?? ""].join(" "), []);
  const celdaDispositivo = (clave: string, d: DispositivoFila): ReactNode => {
    const esEste = d.id === esteDispositivo;
    switch (clave) {
      case "nombre": return <span title={d.user_agent ?? undefined}><b>{nombreDe(d)}</b>{esEste && <span className="badge" style={{ marginLeft: 6, background: "var(--tint-amber, #fff4d6)", color: "var(--amber)" }}>{t("this one", "este")}</span>}</span>;
      case "tipo": return <>{tipoTexto(d.kind)}{d.bound && <span className="hint" style={{ margin: 0 }} title={t("Machine-bound id from the desktop app: cannot be copied", "Id ligado a la máquina por la app de escritorio: no se copia")}> 🔗</span>}</>;
      case "version": return <Version ua={d.user_agent} />;
      case "estado": { const e = ESTADO[d.status] ?? ESTADO.pending; return <span className="sema" style={{ background: e.color, color: "#fff" }}>{t(e.en, e.es)}</span>; }
      case "primera": return <>{fecha(d.first_seen_at)}<div className="hint" style={{ margin: 0 }}>{d.primero}</div></>;
      case "ultima": return fecha(d.last_seen_at);
      case "lugar": return <span title={d.last_ip ?? undefined}>{d.last_place ?? d.last_ip ?? "—"}</span>;
      case "ultimo": return d.ultimo;
      case "personas": return d.personas;
      case "codigo": return <span style={{ fontFamily: "monospace" }}>{d.id.slice(0, 8).toUpperCase()}</span>;
      default: return null;
    }
  };

  // --- Dentro ahora --------------------------------------------------------------------------------------------------
  const dentro = useMemo(() => {
    const porPersona = new Map<string, UsoFila>();
    for (const u of uso) if (ahora - Date.parse(u.last_seen_at) < ACTIVO_MS && !porPersona.has(u.user_id)) porPersona.set(u.user_id, u);
    return [...porPersona.values()];
  }, [uso, ahora]);
  const colsDentro: Columna[] = useMemo(() => [
    { key: "persona", en: "Person", es: "Persona", ancho: 180 },
    { key: "rol", en: "Role", es: "Rol", ancho: 110 },
    { key: "tienda", en: "Store", es: "Tienda", ancho: 120 },
    { key: "dispositivo", en: "Device", es: "Dispositivo", ancho: 200 },
    { key: "version", en: "App / version", es: "App / versión", ancho: 170 },
    { key: "estado", en: "Status", es: "Estado", ancho: 110 },
    { key: "lugar", en: "From where", es: "Desde dónde", ancho: 200 },
    { key: "ultima", en: "Last seen", es: "Última vez", ancho: 150, etiqueta: fechaOTexto },
  ], [fechaOTexto]);
  const valorDentro = useCallback((clave: string, u: UsoFila): ValorDeCelda => {
    switch (clave) {
      case "persona": return u.persona;
      case "rol": return u.rol;
      case "tienda": return u.tienda;
      case "dispositivo": return u.dispositivo ? `${TIPO[u.dispositivo.kind]?.icono ?? ""} ${nombreDe(u.dispositivo)}` : null;
      case "version": return u.dispositivo ? textoDeVersion(u.dispositivo.user_agent) : null;
      case "estado": return u.dispositivo ? estadoTexto(u.dispositivo.status) : null;
      case "lugar": return lugarTexto(u.last_place, u.last_ip);
      case "ultima": return u.last_seen_at;
      default: return null;
    }
  }, [estadoTexto]);
  const textoDentro = useCallback((u: UsoFila) => [u.persona, u.rol, u.tienda ?? "", u.dispositivo ? nombreDe(u.dispositivo) : "", u.dispositivo?.user_agent ?? "", u.last_place ?? "", u.last_ip ?? ""].join(" "), []);
  const celdaDentro = (clave: string, u: UsoFila): ReactNode => {
    switch (clave) {
      case "persona": return <b>{u.persona}</b>;
      case "version": return u.dispositivo ? <Version ua={u.dispositivo.user_agent} /> : "—";
      case "estado": return u.dispositivo ? <span style={{ color: ESTADO[u.dispositivo.status]?.color, fontWeight: 600 }}>{estadoTexto(u.dispositivo.status)}</span> : "—";
      case "lugar": return <span title={u.last_ip ?? undefined}>{u.last_place ?? u.last_ip ?? "—"}</span>;
      case "ultima": return fecha(u.last_seen_at);
      default: return valorDentro(clave, u) ?? "—";
    }
  };

  // --- Bloqueados en la web --------------------------------------------------------------------------------------------
  type BloqueoConVeces = BloqueoFila & { veces: number };
  const bloqueadosPorPersona = useMemo(() => {
    const m = new Map<string, BloqueoConVeces>();
    for (const b of bloqueados) { const p = m.get(b.user_id); if (p) p.veces++; else m.set(b.user_id, { ...b, veces: 1 }); }
    return [...m.values()];
  }, [bloqueados]);
  const colsBloqueados: Columna[] = useMemo(() => [
    { key: "persona", en: "Person", es: "Persona", ancho: 180 },
    { key: "rol", en: "Role", es: "Rol", ancho: 110 },
    { key: "tienda", en: "Store", es: "Tienda", ancho: 120 },
    { key: "navegador", en: "Browser", es: "Navegador", ancho: 220 },
    { key: "lugar", en: "From where", es: "Desde dónde", ancho: 200 },
    { key: "iba", en: "Was going to", es: "Iba a", ancho: 160 },
    { key: "ultima", en: "Last time", es: "Última vez", ancho: 150, etiqueta: fechaOTexto },
    { key: "veces", en: "Times", es: "Veces", ancho: 80 },
  ], [fechaOTexto]);
  const valorBloqueado = useCallback((clave: string, b: BloqueoConVeces): ValorDeCelda => {
    switch (clave) {
      case "persona": return b.persona;
      case "rol": return b.rol;
      case "tienda": return b.tienda;
      case "navegador": return `${b.dispositivo ? nombreDe(b.dispositivo) : nombrePorAgente(b.user_agent)} · ${textoDeVersion(b.user_agent)}`;
      case "lugar": return lugarTexto(b.place, b.ip);
      case "iba": return b.path || null;
      case "ultima": return b.at;
      case "veces": return b.veces;
      default: return null;
    }
  }, []);
  const textoBloqueado = useCallback((b: BloqueoConVeces) => [b.persona, b.rol, b.tienda ?? "", b.user_agent ?? "", b.path ?? "", b.place ?? "", b.ip ?? ""].join(" "), []);
  const celdaBloqueado = (clave: string, b: BloqueoConVeces): ReactNode => {
    switch (clave) {
      case "persona": return <b>{b.persona}</b>;
      case "navegador": return <span title={b.user_agent ?? undefined}>{b.dispositivo ? nombreDe(b.dispositivo) : nombrePorAgente(b.user_agent)} · <Version ua={b.user_agent} /></span>;
      case "lugar": return <span title={b.ip ?? undefined}>{b.place ?? b.ip ?? "—"}</span>;
      case "iba": return <span style={{ fontFamily: "monospace" }}>{b.path || "—"}</span>;
      case "ultima": return fecha(b.at);
      default: return valorBloqueado(clave, b) ?? "—";
    }
  };

  // --- Entradas bloqueadas por intentos fallidos (D-1269) -----------------------------------------------------------------
  const entradasAbiertas = useMemo(() => entradasBloqueadas.filter((b) => !b.unblocked_at), [entradasBloqueadas]);
  const colsEntradas: Columna[] = useMemo(() => [
    { key: "estado", en: "Status", es: "Estado", ancho: 120 },
    { key: "por", en: "Blocked by", es: "Bloqueo por", ancho: 120 },
    { key: "cuenta", en: "Account tried", es: "Cuenta que intentó", ancho: 200 },
    { key: "persona", en: "Person", es: "Persona", ancho: 170 },
    { key: "intentos", en: "Failed attempts", es: "Intentos fallidos", ancho: 120 },
    { key: "dispositivo", en: "Device", es: "Dispositivo", ancho: 220 },
    { key: "ip", en: "IP", es: "IP", ancho: 130 },
    { key: "bloqueado", en: "Blocked at", es: "Bloqueado", ancho: 150, etiqueta: fechaOTexto },
    { key: "desbloqueo", en: "Unblocked by", es: "Desbloqueó", ancho: 170 },
  ], [fechaOTexto]);
  const valorEntrada = useCallback((clave: string, b: BloqueoDeEntradaFila): ValorDeCelda => {
    switch (clave) {
      case "estado": return b.unblocked_at ? t("Unblocked", "Desbloqueado") : t("Blocked", "Bloqueado");
      case "por": return b.kind === "account" ? t("Account (10)", "Cuenta (10)") : b.kind === "ip" ? t("IP (30)", "IP (30)") : t("Device (5)", "Dispositivo (5)");
      case "cuenta": return b.identifier;
      case "persona": return b.persona;
      case "intentos": return b.attempts;
      case "dispositivo": return b.dispositivo ? nombreDe(b.dispositivo) : b.device_id ? nombrePorAgente(b.user_agent) : t("No device id (by IP)", "Sin id de dispositivo (por IP)");
      case "ip": return b.ip;
      case "bloqueado": return b.blocked_at;
      case "desbloqueo": return b.unblocked_at ? `${b.desbloqueo} · ${fecha(b.unblocked_at)}` : null;
      default: return null;
    }
  }, [t, fecha]);
  const textoEntrada = useCallback((b: BloqueoDeEntradaFila) => [b.identifier ?? "", b.persona, b.ip ?? "", b.user_agent ?? "", b.device_id ?? ""].join(" "), []);
  const celdaEntrada = (clave: string, b: BloqueoDeEntradaFila): ReactNode => {
    switch (clave) {
      case "estado": return b.unblocked_at
        ? <span style={{ color: "var(--green)" }}>✓ {t("Unblocked", "Desbloqueado")}</span>
        : <b style={{ color: "var(--red)" }}>🔒 {t("Blocked", "Bloqueado")}</b>;
      case "cuenta": return <span style={{ fontFamily: "monospace" }}>{b.identifier ?? "—"}</span>;
      case "dispositivo": return <span title={b.user_agent ?? undefined}>{String(valorEntrada("dispositivo", b) ?? "—")}</span>;
      case "bloqueado": return fecha(b.blocked_at);
      default: return valorEntrada(clave, b) ?? "—";
    }
  };
  const desbloquea = async (b: BloqueoDeEntradaFila) => {
    if (!window.confirm(t(`Unblock sign-in on this device (${b.identifier ?? b.ip ?? ""})?`, `¿Desbloquear la entrada en este dispositivo (${b.identifier ?? b.ip ?? ""})?`))) return;
    await corre(() => desbloqueaEntrada(b.id));
  };

  // --- Usuarios (D-822) --------------------------------------------------------------------------------------------------
  const colsUsuarios: Columna[] = useMemo(() => [
    { key: "persona", en: "Person", es: "Persona", ancho: 180 },
    { key: "usuario", en: "Signs in as", es: "Entra con", ancho: 150 },
    { key: "rol", en: "Role", es: "Rol", ancho: 110 },
    { key: "tienda", en: "Store", es: "Tienda", ancho: 120 },
    { key: "app", en: "Has the new app?", es: "¿Tiene la app nueva?", ancho: 180 },
    { key: "version", en: "App / version", es: "App / versión", ancho: 170 },
    { key: "dispositivo", en: "Last device", es: "Último dispositivo", ancho: 200 },
    { key: "lugar", en: "From where", es: "Desde dónde", ancho: 200 },
    { key: "dispositivos", en: "Devices", es: "Dispositivos", ancho: 100 },
    { key: "ultima", en: "Last seen", es: "Última vez", ancho: 150, etiqueta: fechaOTexto },
  ], [fechaOTexto]);
  const valorUsuario = useCallback((clave: string, p: UsuarioFila): ValorDeCelda => {
    switch (clave) {
      case "persona": return p.persona;
      case "usuario": return p.usuario;
      case "rol": return p.rol;
      case "tienda": return p.tienda;
      case "app": return estadoDeApp(p.mejor ?? p.ultimo, t);
      case "version": { const m = p.mejor ?? p.ultimo; return m?.dispositivo ? textoDeVersion(m.dispositivo.user_agent) : null; }
      case "dispositivo": return p.ultimo?.dispositivo ? `${TIPO[p.ultimo.dispositivo.kind]?.icono ?? ""} ${nombreDe(p.ultimo.dispositivo)}` : null;
      case "lugar": return p.ultimo ? lugarTexto(p.ultimo.last_place, p.ultimo.last_ip) : null;
      case "dispositivos": return p.dispositivos;
      case "ultima": return p.ultimo?.last_seen_at ?? null;
      default: return null;
    }
  }, [t]);
  const textoUsuario = useCallback((p: UsuarioFila) => [p.persona, p.usuario ?? "", p.rol, p.tienda ?? "", p.ultimo?.dispositivo?.user_agent ?? "", p.ultimo?.last_place ?? ""].join(" "), []);
  const celdaUsuario = (clave: string, p: UsuarioFila): ReactNode => {
    switch (clave) {
      case "persona": return <b>{p.persona}</b>;
      case "app": { const s = estadoDeApp(p.mejor ?? p.ultimo, t); return <span style={{ fontWeight: 600, color: s.startsWith("✓") ? "var(--green)" : s.startsWith("⚠️") ? "var(--red)" : undefined }}>{s}</span>; }
      case "version": { const m = p.mejor ?? p.ultimo; return m?.dispositivo ? <Version ua={m.dispositivo.user_agent} /> : "—"; }
      case "lugar": return p.ultimo ? <span title={p.ultimo.last_ip ?? undefined}>{p.ultimo.last_place ?? p.ultimo.last_ip ?? "—"}</span> : "—";
      case "ultima": return p.ultimo ? fecha(p.ultimo.last_seen_at) : "—";
      default: return valorUsuario(clave, p) ?? "—";
    }
  };
  const conAppNueva = usuarios.filter((p) => estadoDeApp(p.mejor ?? p.ultimo, t).startsWith("✓")).length;
  const sinEntrar7d = useMemo(() => usuarios.filter((p) => !p.ultimo || Date.parse(p.ultimo.last_seen_at) < ahora - SEMANA_MS), [usuarios, ahora]);
  const sinAppNueva = useMemo(() => usuarios.filter((p) => !estadoDeApp(p.mejor ?? p.ultimo, t).startsWith("✓")), [usuarios, t]);
  const usuariosFiltrados = useMemo(() => filtroUsuarios === "sin-entrar" ? sinEntrar7d : filtroUsuarios === "sin-app" ? sinAppNueva : usuarios, [filtroUsuarios, usuarios, sinEntrar7d, sinAppNueva]);

  // --- Entradas desde un sitio nuevo (D-822) --------------------------------------------------------------------------------
  const sitiosNuevos = useMemo(() => entradasDesdeSitioNuevo(uso, ahora), [uso, ahora]);

  // --- Salud del sistema (D-830): los números que el dueño quiere ver de un vistazo, sacados de lo que ya está en pantalla.
  const salud = useMemo(() => {
    const dia = ahora - 24 * 3600_000;
    const escritorios = dispositivos.filter((d) => versionDeApp(d.user_agent).app === "desktop" && d.status !== "revoked");
    return {
      escritoriosAlDia: escritorios.filter((d) => !versionDeApp(d.user_agent).actualizar).length,
      escritoriosAtras: escritorios.filter((d) => versionDeApp(d.user_agent).actualizar).length,
      sinEntrar7d: sinEntrar7d.length,
      pendientes: dispositivos.filter((d) => d.status === "pending").length,
      bloqueos24h: bloqueados.filter((b) => Date.parse(b.at) > dia).length,
    };
  }, [dispositivos, sinEntrar7d, bloqueados, ahora]);

  // D-940: exportar la lista (ya filtrada por los chips) a CSV, como en Scrap.
  const exporta = useCallback(<F,>(base: string, columnas: readonly Columna[], filas: readonly F[], valorDe: (clave: string, f: F) => ValorDeCelda) => {
    const cab = columnas.map((c) => t(c.en, c.es));
    const rows = filas.map((f) => columnas.map((c) => {
      const v = valorDe(c.key, f);
      return typeof v === "string" && ES_FECHA.test(v) ? fecha(v) : (v ?? "");
    }));
    downloadCSV(nombreCsv(base, hoy), filasACsv(cab, rows));
  }, [t, fecha, hoy]);

  // D-940: selección en bloque de dispositivos (solo los pendientes).
  const alternaSel = useCallback((id: string) => setSeleccionados((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }), []);
  const marcaTodosSel = useCallback((ids: string[]) => setSeleccionados((s) => {
    const n = new Set(s);
    const todos = ids.length > 0 && ids.every((x) => n.has(x));
    if (todos) ids.forEach((x) => n.delete(x)); else ids.forEach((x) => n.add(x));
    return n;
  }), []);
  const apruebaSeleccionados = async () => {
    const ids = [...seleccionados];
    if (ids.length === 0) return;
    setOcupado(true); setAviso(null);
    const r = await apruebaDispositivos(ids);
    if (!r.ok) setAviso(r.message);
    else {
      setSeleccionados(new Set());
      // Si alguno ya no estaba pendiente (se revocó/aprobó entre medias), se dice, no se finge que se aprobaron todos.
      if (r.aprobados < ids.length) setAviso(t(`Approved ${r.aprobados} of ${ids.length} (some were no longer pending).`, `Se aprobaron ${r.aprobados} de ${ids.length} (algunos ya no estaban pendientes).`));
    }
    setOcupado(false);
  };
  // D-940: la selección en bloque solo vive para los que siguen pendientes; si el panel se refresca (tiempo real) y
  // uno dejó de serlo, se cae de la selección, para que no quede marcado algo que ya no se puede aprobar en bloque.
  const idsPendientes = useMemo(() => new Set(dispositivos.filter((d) => d.status === "pending").map((d) => d.id)), [dispositivos]);
  useEffect(() => {
    setSeleccionados((prev) => {
      const n = new Set([...prev].filter((id) => idsPendientes.has(id)));
      return n.size === prev.size ? prev : n;
    });
  }, [idsPendientes]);
  const selDispositivos: Seleccion<DispositivoFila> = { marcados: seleccionados, idDe: (d) => d.id, elegible: (d) => d.status === "pending", alterna: alternaSel, marcaTodos: marcaTodosSel };

  const hayAtencion = (dispositivos.some((d) => d.requested_at && d.status !== "approved")) || porActualizar.length > 0 || sitiosNuevos.length > 0 || entradasAbiertas.length > 0;

  return (
    <div className="container sec" style={{ padding: "16px 20px", maxWidth: 1400 }}>
      <div className="sec-head">
        <h1>🔐 {t("Central Hub Monitoring", "Central Hub Monitoring")}</h1>
        <span className="sec-vivo hint" data-en-vivo={vivo ? "si" : "no"} title={vivo ? t("Updates by itself when anything changes", "Se actualiza solo cuando algo cambia") : t("Connecting… refreshes every five minutes meanwhile", "Conectando… mientras tanto se refresca cada cinco minutos")}
          style={{ color: vivo ? "var(--green)" : "var(--amber)" }}>
          ● {vivo ? t("live", "en vivo") : t("connecting…", "conectando…")}
        </span>
      </div>

      {/* Barra de salto: una sola página, pero navegable */}
      <nav className="sec-nav" aria-label={t("Jump to section", "Saltar a sección")}>
        <a href="#sec-resumen">{t("Overview", "Resumen")}</a>
        {/* D-1012: la salud de Supabase y Vercel (Disk IO, escrituras, archivos, publicaciones). */}
        <a href="/security/salud" data-salud-link>📊 {t("System health", "Salud del sistema")}</a>
        <a href="#sec-usuarios">{t("Users", "Usuarios")} <span className="cnt">{usuarios.length}</span></a>
        <a href="#sec-dispositivos">{t("Devices", "Dispositivos")} <span className="cnt">{dispositivos.length}</span></a>
        <a href="#sec-actividad">{t("Activity", "Actividad")}</a>
        {entradasBloqueadas.length > 0 && <a href="#sec-entradas-bloqueadas" data-nav-entradas>🔒 {t("Blocked sign-ins", "Entradas bloqueadas")} <span className="cnt" data-estado={entradasAbiertas.length ? "alerta" : undefined}>{entradasAbiertas.length}</span></a>}
      </nav>

      {error && <div className="card" style={{ borderColor: "var(--red)", margin: 0 }}>{t("Could not read the security tables (is migration 229 applied?):", "No se pudieron leer las tablas de seguridad (¿está aplicada la 229?):")} {error}</div>}
      {aviso && <div className="card" style={{ borderColor: "var(--red)", margin: 0 }}>{aviso}</div>}

      {/* ===================== RESUMEN ===================== */}
      <section id="sec-resumen" className="sec-sec">
        {/* D-830: salud del sistema de un vistazo; D-940: cada tarjeta salta a su lista. Rojo = hay algo que hacer. */}
        <div className="kpi-grid" data-bloque="salud" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
          <div className="kpi" data-kpi="version" title={Object.entries(APP_VERSIONS).map(([k, v]) => `${k} ${v}`).join(" · ")}>
            <b style={{ fontSize: 18 }}>{APP_VERSIONS.deliveries}</b><span>{t("Deliveries published", "Deliveries publicada")} · Security {APP_VERSIONS.security}</span>
          </div>
          <button type="button" className="kpi sec-kpi" data-kpi="escritorio" data-estado={salud.escritoriosAtras ? "alerta" : undefined} onClick={() => { setFiltro("actualizar"); irA("sec-dispositivos"); }}>
            <b style={salud.escritoriosAtras ? { color: "var(--red)" } : { color: "var(--green)" }}>{salud.escritoriosAlDia}<span style={{ fontSize: 14, color: "var(--gray)" }}> / {salud.escritoriosAlDia + salud.escritoriosAtras}</span></b>
            <span>{t(`Desktop apps on ${ESCRITORIO_MINIMO}`, `Apps de escritorio en ${ESCRITORIO_MINIMO}`)}{salud.escritoriosAtras ? ` · ${salud.escritoriosAtras} ${t("behind", "atrás")}` : ""}</span>
          </button>
          <button type="button" className="kpi sec-kpi" data-kpi="dentro" onClick={() => irA("sec-actividad")}><b>{dentro.length}</b><span>{t("Signed in (last hour)", "Dentro (última hora)")}</span></button>
          <button type="button" className="kpi sec-kpi" data-kpi="sin-entrar" data-estado={salud.sinEntrar7d ? "aviso" : undefined} onClick={() => { setFiltroUsuarios("sin-entrar"); irA("sec-usuarios"); }}>
            <b>{salud.sinEntrar7d}</b><span>{t("Users with no sign-in in 7 days", "Usuarios sin entrar en 7 días")}</span>
          </button>
          <button type="button" className="kpi sec-kpi" data-kpi="pendientes" data-estado={salud.pendientes ? "aviso" : undefined} onClick={() => { setFiltro("pending"); irA("sec-dispositivos"); }}>
            <b>{salud.pendientes}</b><span>{t("Devices pending approval", "Dispositivos por aprobar")}</span>
          </button>
          <button type="button" className="kpi sec-kpi" data-kpi="bloqueos" data-estado={salud.bloqueos24h ? "alerta" : undefined} onClick={() => irA("sec-actividad")}>
            <b>{salud.bloqueos24h}</b><span>{t("Web blocks (24 h)", "Bloqueos web (24 h)")}</span>
          </button>
          <button type="button" className="kpi sec-kpi" data-kpi="sitios-nuevos" data-estado={sitiosNuevos.length ? "alerta" : undefined} onClick={() => irA(hayAtencion ? "sec-atencion" : "sec-actividad")}>
            <b style={sitiosNuevos.length ? { color: "var(--red)" } : undefined}>{sitiosNuevos.length}</b><span>{t("New-device sign-ins (7 d)", "Entradas desde sitio nuevo (7 d)")}</span>
          </button>
        </div>

        {/* D-940: lo que hay que hacer AHORA, junto y arriba */}
        {hayAtencion && (
          <div id="sec-atencion" className="sec-attn" style={{ marginTop: 12 }}>
            {/* Solicitudes: quien se quedó fuera y pidió entrar */}
            {dispositivos.some((d) => d.requested_at && d.status !== "approved") && (
              <div className="card" data-bloque="solicitudes" style={{ borderColor: "var(--amber)" }}>
                <b>🔔 {t("Authorization requests", "Solicitudes de autorización")}</b>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {dispositivos.filter((d) => d.requested_at && d.status !== "approved").map((d) => (
                    <li key={d.id} data-solicitud={d.id} style={{ marginBottom: 4 }}>
                      <b>{d.solicitante}</b> · {TIPO[d.kind]?.icono} {nombreDe(d)} · {fecha(d.requested_at)}
                      {d.request_note && <> — <i>«{d.request_note}»</i></>}
                      <button className="btn btn-sm btn-green" style={{ marginLeft: 8 }} disabled={ocupado} data-accion="aprobar-solicitud"
                        onClick={() => void corre(() => cambiaEstadoDeDispositivo(d.id, "approved"))}>✓ {t("Approve", "Aprobar")}</button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* D-815: quién va con una app vieja */}
            {porActualizar.length > 0 && (
              <div className="card" data-bloque="por-actualizar" style={{ borderColor: "var(--red)" }}>
                <b>⚠️ {t(`${porActualizar.length} device(s) with an old app`, `${porActualizar.length} dispositivo(s) con app vieja`)}</b>
                <span className="hint" style={{ marginLeft: 6 }}>
                  {t("They see a full-screen «Update now» and cannot work until they do. Last seen:", "Ven «Actualizar ahora» a pantalla completa y no pueden trabajar hasta hacerlo. Última vez:")}
                </span>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {porActualizar.slice(0, 20).map((d) => (
                    <li key={d.id} data-por-actualizar={d.id}>{TIPO[d.kind]?.icono} <b>{nombreDe(d)}</b> · <Version ua={d.user_agent} /> · {d.ultimo} · {fecha(d.last_seen_at)}</li>
                  ))}
                  {porActualizar.length > 20 && <li className="hint">… {porActualizar.length - 20} {t("more", "más")}</li>}
                </ul>
              </div>
            )}

            {/* D-1269: dispositivos bloqueados para entrar por intentos fallidos */}
            {entradasAbiertas.length > 0 && (
              <div className="card" data-bloque="entradas-bloqueadas-aviso" style={{ borderColor: "var(--red)" }}>
                <b>🔒 {t(`${entradasAbiertas.length} device(s) blocked after too many wrong passwords`, `${entradasAbiertas.length} dispositivo(s) bloqueado(s) por demasiadas contraseñas mal`)}</b>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {entradasAbiertas.slice(0, 10).map((b) => (
                    <li key={b.id} data-entrada-bloqueada={b.id} style={{ marginBottom: 4 }}>
                      <b>{b.persona !== "—" ? b.persona : (b.identifier ?? "—")}</b> · {String(valorEntrada("dispositivo", b) ?? "")} · {b.attempts} {t("attempts", "intentos")} · {fecha(b.blocked_at)}
                      <button className="btn btn-sm btn-green" style={{ marginLeft: 8 }} disabled={ocupado} data-accion="desbloquear-entrada-aviso" onClick={() => void desbloquea(b)}>🔓 {t("Unblock", "Desbloquear")}</button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* D-822: «avísame si ellos quieren ingresar desde otro lado» */}
            {sitiosNuevos.length > 0 && (
              <div className="card" data-bloque="sitios-nuevos" style={{ borderColor: "var(--red)" }}>
                <b>🚨 {t(`${sitiosNuevos.length} sign-in(s) from a new device in the last 7 days`, `${sitiosNuevos.length} entrada(s) desde un dispositivo nuevo en los últimos 7 días`)}</b>
                <span className="hint" style={{ marginLeft: 6 }}>
                  {t("People who already had a device and showed up on another one. Check the place: if it is not the store, revoke it.", "Gente que ya tenía un dispositivo y apareció en otro. Mira el lugar: si no es la tienda, revócalo.")}
                </span>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {sitiosNuevos.slice(0, 20).map((u) => (
                    <li key={`${u.device_id}:${u.user_id}`} data-sitio-nuevo={u.user_id}>
                      <b>{u.persona}</b> ({u.rol}{u.tienda ? ` · ${u.tienda}` : ""}) · {u.dispositivo ? `${TIPO[u.dispositivo.kind]?.icono ?? ""} ${nombreDe(u.dispositivo)}` : "—"}
                      {u.dispositivo && <> · <Version ua={u.dispositivo.user_agent} /></>} · 📍 {u.last_place ?? u.last_ip ?? t("unknown place", "lugar desconocido")} · {fecha(u.first_seen_at)}
                      {u.dispositivo && u.dispositivo.status === "approved" && (
                        <button className="btn btn-sm btn-danger" style={{ marginLeft: 8 }} disabled={ocupado} data-accion="revocar-sitio-nuevo" onClick={() => void corre(() => cambiaEstadoDeDispositivo(u.device_id, "revoked"))}>✕ {t("Revoke", "Revocar")}</button>
                      )}
                    </li>
                  ))}
                  {sitiosNuevos.length > 20 && <li className="hint">… {sitiosNuevos.length - 20} {t("more", "más")}</li>}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Los dos interruptores, lado a lado */}
        <div className="sec-switches" style={{ marginTop: 12 }}>
          <div className="card" data-bloque="politica" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", borderColor: enforced ? "var(--green)" : "var(--line)" }}>
            <span className="badge" data-politica={enforced ? "on" : "off"} style={{ background: enforced ? "var(--tint-green)" : "var(--tint-amber, #fff4d6)", color: enforced ? "var(--green)" : "var(--amber)" }}>
              {enforced ? t("RULE ON", "REGLA ENCENDIDA") : t("RULE OFF", "REGLA APAGADA")}
            </span>
            <span style={{ flex: 1, minWidth: 220 }}>
              {enforced
                ? t("Managers, sales, office and logistics only get in from approved devices. Admin, warehouse and drivers are not limited.", "Managers, ventas, oficina y logística solo entran desde dispositivos aprobados. Admin, almacén y choferes no tienen límite.")
                : t("Nothing is blocked yet. Devices are being registered so the list is ready when you turn it on.", "Todavía no se bloquea nada. Los dispositivos se van registrando para que la lista esté lista cuando la enciendas.")}
              {cambiadaEn && <span className="hint" style={{ marginLeft: 6 }}>({t("changed", "cambiada")} {fecha(cambiadaEn)})</span>}
            </span>
            {!confirmaInterruptor ? (
              <button className={enforced ? "btn btn-danger" : "btn btn-green"} disabled={ocupado || !!error} data-accion="interruptor" onClick={() => setConfirmaInterruptor(true)}>
                {enforced ? t("Turn off", "Apagar") : t("Turn on", "Encender")}
              </button>
            ) : (
              <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <b>{enforced ? t("Turn the rule off?", "¿Apagar la regla?") : t("Turn the rule on for everyone now?", "¿Encender la regla para todos ahora?")}</b>
                <button className="btn btn-sm btn-green" disabled={ocupado} data-accion="interruptor-confirma" onClick={() => { void corre(() => cambiaPolitica(!enforced)); setConfirmaInterruptor(false); }}>{t("Yes", "Sí")}</button>
                <button className="btn btn-sm btn-ghost" onClick={() => setConfirmaInterruptor(false)}>{t("No", "No")}</button>
              </span>
            )}
          </div>

          {/* D-816: la web bloqueada para manager, sales, logistics y accounting */}
          <div className="card" data-bloque="web" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", borderColor: webBloqueada ? "var(--green)" : "var(--line)" }}>
            <span className="badge" data-web={webBloqueada ? "bloqueada" : "abierta"} style={{ background: webBloqueada ? "var(--tint-green)" : "var(--tint-amber, #fff4d6)", color: webBloqueada ? "var(--green)" : "var(--amber)" }}>
              {webBloqueada ? t("WEB BLOCKED", "WEB BLOQUEADA") : t("WEB OPEN", "WEB ABIERTA")}
            </span>
            <span style={{ flex: 1, minWidth: 220 }}>
              {webBloqueada
                ? t("Managers, sales, logistics and accounting only get in from the RTG Hub desktop app (and from a phone, Time Tracker only). In a browser they see «The web app is no longer available».", "Managers, ventas, logística y contabilidad solo entran desde la app de escritorio RTG Hub (y desde el teléfono, solo Time Tracker). En un navegador ven «La web app ya no está disponible».")
                : t("Managers, sales, logistics and accounting can still use the hub from any browser.", "Managers, ventas, logística y contabilidad todavía pueden usar el hub desde cualquier navegador.")}
            </span>
            {!confirmaWeb ? (
              <button className={webBloqueada ? "btn btn-danger" : "btn btn-green"} disabled={ocupado || !!error} data-accion="web" onClick={() => setConfirmaWeb(true)}>
                {webBloqueada ? t("Open the web", "Abrir la web") : t("Block the web", "Bloquear la web")}
              </button>
            ) : (
              <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <b>{webBloqueada ? t("Open the web app again for everyone?", "¿Abrir la web otra vez para todos?") : t("Block the web for managers, sales, logistics and accounting now?", "¿Bloquear la web para managers, ventas, logística y contabilidad ahora?")}</b>
                <button className="btn btn-sm btn-green" disabled={ocupado} data-accion="web-confirma" onClick={() => { void corre(() => cambiaPoliticaWeb(!webBloqueada)); setConfirmaWeb(false); }}>{t("Yes", "Sí")}</button>
                <button className="btn btn-sm btn-ghost" onClick={() => setConfirmaWeb(false)}>{t("No", "No")}</button>
              </span>
            )}
            {/* D-826: las excepciones: personas que entran por la web aunque su rol esté bloqueado */}
            <div data-bloque="excepciones-web" style={{ flexBasis: "100%", display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", borderTop: "1px solid var(--line)", paddingTop: 8 }}>
              <span className="hint" style={{ margin: 0 }}>{t("Exceptions (they can use the web):", "Excepciones (sí pueden usar la web):")}</span>
              {exentosConNombre.length === 0 && <span className="hint" style={{ margin: 0 }}>—</span>}
              {exentosConNombre.map((e) => (
                <span key={e.id} className="chip on" data-exento={e.id}>
                  {e.persona}
                  <button type="button" className="btn btn-sm btn-ghost" style={{ padding: "0 4px", marginLeft: 4 }} disabled={ocupado} title={t("Remove", "Quitar")} data-accion="quitar-exento"
                    onClick={() => void corre(() => cambiaExcepcionesWeb(exentos.filter((x) => x !== e.id)))}>✕</button>
                </span>
              ))}
              <select value={nuevoExento} onChange={(e) => setNuevoExento(e.target.value)} data-campo="nuevo-exento" style={{ maxWidth: 240 }}>
                <option value="">{t("Add person…", "Añadir persona…")}</option>
                {candidatosAExento.map((u) => <option key={u.id} value={u.id}>{u.persona} · {u.rol}</option>)}
              </select>
              <button type="button" className="btn btn-sm" disabled={ocupado || !nuevoExento} data-accion="anadir-exento"
                onClick={() => { void corre(() => cambiaExcepcionesWeb([...exentos, nuevoExento])); setNuevoExento(""); }}>+ {t("Add", "Añadir")}</button>
            </div>
          </div>
        </div>
      </section>

      {/* ===================== USUARIOS ===================== */}
      <section id="sec-usuarios" className="sec-sec">
        <div className="sec-sec-head">
          <h2>👥 {t("Users", "Usuarios")}</h2>
          <span className="cnt">{usuarios.length}</span>
          <span className="sec-sub">· {t(`${conAppNueva} with the new app`, `${conAppNueva} con la app nueva`)}</span>
          <div className="sec-acciones">
            <button className="btn btn-sm btn-ghost" data-accion="exporta-usuarios" onClick={() => exporta("seguridad-usuarios", colsUsuarios, usuariosFiltrados, valorUsuario)}>⬇ {t("Export CSV", "Exportar CSV")}</button>
          </div>
        </div>
        <TablaDeSecurity id="usuarios" filas={usuariosFiltrados} columnas={colsUsuarios} valorDe={valorUsuario} textoDe={textoUsuario} claveDe={(p) => p.id}
          celda={celdaUsuario} vacio={t("No users.", "No hay usuarios.")} lang={lang} t={t} anchoDeAcciones={150}
          chips={
            <div className="ld-vistas" role="group" style={{ margin: 0 }}>
              {(["todos", "sin-entrar", "sin-app"] as const).map((k) => (
                <button key={k} type="button" className={`chip${filtroUsuarios === k ? " on" : ""}`} data-filtro-usuario={k} onClick={() => setFiltroUsuarios(k)}>
                  {k === "todos" ? t("All", "Todos") : k === "sin-entrar" ? t("No sign-in 7d", "Sin entrar 7d") : t("No new app", "Sin app nueva")}{" "}
                  <span className="cnt">{k === "todos" ? usuarios.length : k === "sin-entrar" ? sinEntrar7d.length : sinAppNueva.length}</span>
                </button>
              ))}
            </div>
          }
          acciones={(p) => (
            <button className="btn btn-sm btn-ghost" disabled={ocupado} data-accion="cerrar-sesiones" title={t("Signs them out of every device and app", "Lo saca de todos sus dispositivos y apps")}
              onClick={() => void cierraSesiones(p)}>
              {cerradas?.id === p.id ? t(`✓ ${cerradas.n} closed`, `✓ ${cerradas.n} cerradas`) : t("⏏ Sign out all", "⏏ Cerrar sesiones")}
            </button>
          )} />
      </section>

      {/* ===================== DISPOSITIVOS ===================== */}
      <section id="sec-dispositivos" className="sec-sec">
        <div className="sec-sec-head">
          <h2>💻 {t("Devices", "Dispositivos")}</h2>
          <span className="cnt">{dispositivos.length}</span>
          <div className="sec-acciones">
            <button className="btn btn-sm btn-ghost" data-accion="exporta-dispositivos" onClick={() => exporta("seguridad-dispositivos", colsDispositivos, lista, valorDispositivo)}>⬇ {t("Export CSV", "Exportar CSV")}</button>
          </div>
        </div>
        {seleccionados.size > 0 && (
          <div className="sec-bulk" data-bloque="aprobar-bloque">
            <b>{t(`${seleccionados.size} selected`, `${seleccionados.size} seleccionados`)}</b>
            <button className="btn btn-sm btn-green" disabled={ocupado} data-accion="aprobar-seleccionados" onClick={() => void apruebaSeleccionados()}>✓ {t("Approve selected", "Aprobar seleccionados")}</button>
            <button className="btn btn-sm btn-ghost" onClick={() => setSeleccionados(new Set())}>{t("Clear", "Limpiar")}</button>
          </div>
        )}
        <TablaDeSecurity id="dispositivos" filas={lista} columnas={colsDispositivos} valorDe={valorDispositivo} textoDe={textoDispositivo} claveDe={(d) => d.id}
          celda={celdaDispositivo} vacio={t("No devices here.", "No hay dispositivos aquí.")} lang={lang} t={t} anchoDeAcciones={190} seleccion={selDispositivos}
          chips={
            <div className="ld-vistas" role="group" style={{ margin: 0 }}>
              {(["todos", "pending", "approved", "revoked", "actualizar"] as const).map((k) => (
                <button key={k} type="button" className={`chip${filtro === k ? " on" : ""}`} data-filtro-estado={k} onClick={() => setFiltro(k)}>
                  {k === "todos" ? t("All", "Todos") : k === "actualizar" ? `⚠️ ${t("Need to update", "Por actualizar")}` : t(ESTADO[k].en, ESTADO[k].es)}{" "}
                  <span className="cnt">{k === "todos" ? dispositivos.length : k === "actualizar" ? porActualizar.length : cuenta(k)}</span>
                </button>
              ))}
            </div>
          }
          acciones={(d) => (
            <span style={{ display: "inline-flex", gap: 4 }}>
              {d.status !== "approved" && (
                <button className="btn btn-sm btn-green" disabled={ocupado} data-accion="aprobar" onClick={() => void corre(() => cambiaEstadoDeDispositivo(d.id, "approved"))}>✓ {t("Approve", "Aprobar")}</button>
              )}
              {d.status === "approved" && (
                <button className="btn btn-sm btn-danger" disabled={ocupado} data-accion="revocar" onClick={() => void corre(() => cambiaEstadoDeDispositivo(d.id, "revoked"))}>✕ {t("Revoke", "Revocar")}</button>
              )}
              <button className="btn btn-sm btn-ghost" data-accion="editar" onClick={() => setEditando(editando === d.id ? null : d.id)}>✏️</button>
              {d.status !== "approved" && (
                <button className="btn btn-sm btn-ghost" disabled={ocupado} data-accion="borrar" title={t("Delete (never approved)", "Borrar (nunca aprobado)")} onClick={() => void corre(() => borraDispositivo(d.id))}>🗑</button>
              )}
            </span>
          )}
          extra={(d) => editando === d.id ? <EdicionDeDispositivo d={d} ocupado={ocupado} corre={corre} cierra={() => setEditando(null)} /> : null}
        />
        <p className="hint">
          {t("A device is registered the first time someone opens the hub from it; it starts as pending. The code is what a blocked person sees on their screen.",
            "Un dispositivo se registra la primera vez que alguien abre el hub desde él; nace pendiente. El código es lo que ve en su pantalla una persona bloqueada.")}
        </p>
      </section>

      {/* ===================== PERMISOS (D-940 Fase A) ===================== */}
      {/* ===================== ACTIVIDAD ===================== */}
      <section id="sec-actividad" className="sec-sec">
        <div className="sec-sub-sec">
          <h3>{t("Signed in now (seen in the last hour)", "Dentro ahora (vistos en la última hora)")} <span className="cnt">{dentro.length}</span></h3>
          <TablaDeSecurity id="activos" filas={dentro} columnas={colsDentro} valorDe={valorDentro} textoDe={textoDentro} claveDe={(u) => u.user_id}
            celda={celdaDentro} vacio={t("Nobody in the last hour.", "Nadie en la última hora.")} lang={lang} t={t} />
        </div>

        {entradasBloqueadas.length > 0 && (
          <div className="sec-sub-sec" id="sec-entradas-bloqueadas" data-bloque="entradas-bloqueadas">
            <h3>🔒 {t("Sign-in blocked after failed attempts (last 7 days)", "Entrada bloqueada por intentos fallidos (últimos 7 días)")} <span className="cnt">{entradasAbiertas.length}</span></h3>
            <p className="hint" style={{ margin: "0 0 6px" }}>
              {t("5 wrong passwords in 15 minutes from one device block sign-in there until an admin unblocks it (never an admin's). 10 against one account or 30 from one IP start a wait that clears by itself (15 min, doubling up to 4 h); meanwhile only a device that account already used can sign in.",
                 "5 contraseñas mal en 15 minutos desde un dispositivo bloquean la entrada ahí hasta que un admin la desbloquee (nunca la de un admin). 10 contra una cuenta o 30 desde una IP abren una espera que vence sola (15 min, el doble cada vez, hasta 4 h); mientras, solo entra un dispositivo que esa cuenta ya usó.")}
            </p>
            <TablaDeSecurity id="entradas-bloqueadas" filas={entradasBloqueadas} columnas={colsEntradas} valorDe={valorEntrada} textoDe={textoEntrada} claveDe={(b) => String(b.id)}
              celda={celdaEntrada} anchoDeAcciones={130} acciones={(b) => b.unblocked_at ? null : (
                <button className="btn btn-sm btn-green" disabled={ocupado} data-accion="desbloquear-entrada" onClick={() => void desbloquea(b)}>🔓 {t("Unblock", "Desbloquear")}</button>
              )}
              vacio={t("No device has been blocked.", "No se ha bloqueado ningún dispositivo.")} lang={lang} t={t} />
          </div>
        )}

        {(webBloqueada || bloqueados.length > 0) && (
          <div className="sec-sub-sec">
            <h3>🚫 {t("Blocked on the web (last 7 days)", "Bloqueados en la web (últimos 7 días)")} <span className="cnt">{bloqueadosPorPersona.length}</span></h3>
            <TablaDeSecurity id="bloqueados-web" filas={bloqueadosPorPersona} columnas={colsBloqueados} valorDe={valorBloqueado} textoDe={textoBloqueado} claveDe={(b) => b.user_id}
              celda={celdaBloqueado} vacio={t("Nobody has been blocked yet.", "Todavía no se le cerró la web a nadie.")} lang={lang} t={t} />
          </div>
        )}
      </section>
    </div>
  );
}

function EdicionDeDispositivo({ d, ocupado, corre, cierra }: {
  d: DispositivoFila; ocupado: boolean; corre: (f: () => Promise<{ ok: boolean; message?: string }>) => Promise<void>; cierra: () => void;
}) {
  const { t } = usePrefs();
  const [label, setLabel] = useState(d.label ?? "");
  const [kind, setKind] = useState<TipoDeDispositivo>((d.kind as TipoDeDispositivo) || "browser");
  const [notes, setNotes] = useState(d.notes ?? "");
  return (
    <>
      <div style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
        <label className="field" style={{ minWidth: 220 }}>
          <span>{t("Name", "Nombre")}</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t("e.g. Sales McAllen 1", "p. ej. Sales McAllen 1")} />
        </label>
        <label className="field">
          <span>{t("Type", "Tipo")}</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as TipoDeDispositivo)}>
            {(["desktop", "phone", "browser"] as const).map((k) => <option key={k} value={k}>{TIPO[k].icono} {t(TIPO[k].en, TIPO[k].es)}</option>)}
          </select>
        </label>
        <label className="field" style={{ minWidth: 260, flex: 1 }}>
          <span>{t("Notes", "Notas")}</span>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <button className="btn btn-sm" disabled={ocupado} data-accion="guardar" onClick={() => { void corre(() => renombraDispositivo(d.id, label, kind, notes)); cierra(); }}>{t("Save", "Guardar")}</button>
        <button className="btn btn-sm btn-ghost" onClick={cierra}>{t("Cancel", "Cancelar")}</button>
      </div>
      <div className="hint" style={{ marginTop: 6 }}>
        {t("A phone only opens Time Tracker (and Quote Builder during a customer visit). A computer opens everything.", "Un teléfono solo abre Time Tracker (y Quote Builder durante una visita a cliente). Una computadora abre todo.")}
        {d.user_agent && <> · <span style={{ wordBreak: "break-all" }}>{d.user_agent}</span></>}
      </div>
    </>
  );
}
