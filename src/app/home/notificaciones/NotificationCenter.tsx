"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BarraDeApp } from "@/components/BarraDeApp";
import { MenuDeCuenta, OpcionPersonalizar, OpcionSalir } from "@/components/MenuDeCuenta";
import { CentroDeAvisos } from "@/components/CentroDeAvisos";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { useAvisosPropios } from "@/components/customers/CampanaDeClientes";
import { cargarAvisosRrhh, marcarRrhhLeidos } from "@/components/NotificationBell";
import { usePrefs } from "@/lib/prefs";
import { accionDelAviso, unificarAvisos, type AvisoRrhh, type AvisoUnificado } from "@/lib/notificaciones-todas";
import {
  COLUMNAS_DE_PUESTO, NOMBRE_DE_COLUMNA, textoDeCelda, type CeldaDeAviso, type ColumnaDePuesto, type RenglonDeAviso,
} from "@/lib/avisos-config";
import type { UserRole } from "@/lib/types";
import { avisosDeSusApps, seAbreAqui } from "@/lib/centro-de-avisos";
import type { CoberturaDeTardanzas, SinDestinatario } from "@/lib/clockin/gerentes-de-tienda";
import { normalizeModules, roleHome } from "@/lib/constants";
import { guardaCeldaDeAviso, guardaRenglonDeAviso } from "./actions";

type Estado = "ok" | "demo" | "sin-migracion" | "error";
type Pestana = "mias" | "config";
const LIMITE = 200;

/**
 * Notification Center (D-NEXT): la app de avisos del hub, a pantalla completa, con la barra de todas las apps y sus dos
 * pestañas DENTRO de ella (un solo renglón). «My notifications» es el centro de avisos de la campana, en grande y en su
 * propia pantalla; «Settings» (solo admin) es la matriz del Excel. Quien no es admin solo tiene la primera: sin pestañas.
 */
export function NotificationCenter({ me, config, estado, cobertura = null, soloApps = null, rrhhDemo }: {
  me: { id: string; role: UserRole; module_access: string[] | null; nombre: string };
  config: RenglonDeAviso[];
  estado: Estado;
  /** Solo admin: quién recibe los avisos de tardanza de cada tienda. */
  cobertura?: CoberturaDeTardanzas | null;
  /** En un teléfono limitado, las únicas apps que se abren; `null` = sin límite. */
  soloApps?: string[] | null;
  /** Solo en el demo con `?como=`: sus avisos de fichaje, en vez de pedirlos. */
  rrhhDemo?: AvisoRrhh[];
}) {
  const { t } = usePrefs();
  const esAdmin = me.role === "admin";
  const [pestana, setPestana] = useState<Pestana>("mias");
  useEffect(() => {
    // ?tab=settings abre la configuración (enlace directo del admin).
    if (esAdmin && new URLSearchParams(window.location.search).get("tab") === "settings") setPestana("config");
  }, [esAdmin]);

  return (
    <div className="nc-app">
      <BarraDeApp nombre="Notification Center" deliveriesRole={me.role} moduleAccess={me.module_access}>
        {/* El chofer no tiene casa en la barra (D-173): sin esto no podría volver a su ruta, donde viven su GPS y su turno. */}
        {me.role === "driver" && (
          <Link href={normalizeModules(me.module_access).includes("deliveries") ? roleHome("driver") : "/home"} className="tab" data-nc-volver>{t("My route", "Mi ruta")}</Link>
        )}
        {esAdmin && <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={pestana === "mias"} className={"tab" + (pestana === "mias" ? " active" : "")}
            onClick={() => setPestana("mias")} data-nc-tab="mias">{t("My notifications", "Mis notificaciones")}</button>
          <button type="button" role="tab" aria-selected={pestana === "config"} className={"tab" + (pestana === "config" ? " active" : "")}
            onClick={() => setPestana("config")} data-nc-tab="config">{t("Settings", "Configuración")}</button>
        </div>}
        <MenuDeCuenta nombre={me.nombre}>
          {(cierra) => (<><OpcionPersonalizar alPulsar={cierra} /><OpcionSalir /></>)}
        </MenuDeCuenta>
      </BarraDeApp>
      {pestana === "mias" ? <MisNotificaciones me={me} soloApps={soloApps} rrhhDemo={rrhhDemo} demoYo={estado === "demo" ? me.id : undefined} /> : <Configuracion inicial={config} estado={estado} cobertura={cobertura} />}
    </div>
  );
}

// ---- Mis notificaciones ------------------------------------------------------------------------------------------

function MisNotificaciones({ me, soloApps, rrhhDemo, demoYo }: { me: { role: UserRole; module_access: string[] | null }; soloApps: string[] | null; rrhhDemo?: AvisoRrhh[]; demoYo?: string }) {
  const { t } = usePrefs();
  const router = useRouter();
  const { avisos, marcaLeido, marcaVarios } = useAvisosPropios({ canal: "centro", demoYo, limite: LIMITE });
  const [rrhh, setRrhh] = useState<AvisoRrhh[]>(rrhhDemo ?? []);
  const [abierta, setAbierta] = useState<string | null>(null);
  const conDemo = !!rrhhDemo;
  useEffect(() => {
    if (conDemo) return;
    let vivo = true;
    void cargarAvisosRrhh().then((r) => { if (vivo) setRrhh(r); }).catch(() => {});
    return () => { vivo = false; };
  }, [conDemo]);
  const todos = useMemo(() => avisosDeSusApps(unificarAvisos({ base: avisos, rrhh }), me), [avisos, rrhh, me]);
  const seAbre = useCallback((href: string) => seAbreAqui(href, soloApps), [soloApps]);

  const marcaRrhh = (ids: string[]) => {
    if (!ids.length) return;
    const set = new Set(ids);
    setRrhh((prev) => prev.map((n) => (set.has(n.id) ? { ...n, read: true } : n)));
    marcarRrhhLeidos(ids);
  };
  const onPick = (n: AvisoUnificado) => {
    if (!n.read) { if (n.base) void marcaLeido(n.id); else marcaRrhh([n.id]); }
    const accion = accionDelAviso(n, "hub");
    if (accion.tipo === "ir") { router.push(accion.href); return; }
    setAbierta((k) => (k === n.key ? null : n.key));
  };
  const onMarcar = (items: AvisoUnificado[]) => {
    const sin = items.filter((n) => !n.read);
    void marcaVarios(sin.filter((n) => n.base).map((n) => n.id));
    marcaRrhh(sin.filter((n) => !n.base).map((n) => n.id));
  };

  return (
    <div className="nc-cuerpo nc-mias">
      <CentroDeAvisos enLinea todos={todos} appActual="hub" abierta={abierta} onPick={onPick} onMarcar={onMarcar} onCerrar={() => {}} seAbre={seAbre}
        pie={t(`Loaded: your last ${LIMITE} notifications from every app, and the last 60 from HR.`,
          `Se cargan tus últimos ${LIMITE} avisos de todas las apps y los últimos 60 de RR. HH.`)} />
    </div>
  );
}

// ---- Configuración (solo admin) ------------------------------------------------------------------------------------

function Interruptor({ on, onCambia, deshabilitado, etiqueta }: { on: boolean; onCambia: (v: boolean) => void; deshabilitado?: boolean; etiqueta: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={etiqueta} title={etiqueta} disabled={deshabilitado}
      className={"nc-switch" + (on ? " on" : "")} onClick={(e) => { e.stopPropagation(); onCambia(!on); }}>
      <span className="nc-switch-bola" />
    </button>
  );
}

function CeldaDePuesto({ cel, deshabilitada, onCambia }: { cel: CeldaDeAviso | undefined; deshabilitada: boolean; onCambia: (c: CeldaDeAviso) => void }) {
  const { t } = usePrefs();
  if (!cel) return <span className="nc-vacia" title={t("Not sent to this role", "No se manda a este puesto")}>—</span>;
  return (
    <span className="nc-celda">
      <button type="button" className={"nc-canal" + (cel.campana ? " on" : "")} disabled={deshabilitada} aria-pressed={cel.campana}
        title={t("Bell (in the app)", "Campana (en la app)")} onClick={(e) => { e.stopPropagation(); onCambia({ ...cel, campana: !cel.campana }); }}>
        🔔
      </button>
      <button type="button" className={"nc-canal" + (cel.push ? " on" : "")} disabled={deshabilitada} aria-pressed={cel.push}
        title={t("Push (phone)", "Push (teléfono)")} onClick={(e) => { e.stopPropagation(); onCambia({ ...cel, push: !cel.push }); }}>
        📱
      </button>
    </span>
  );
}

const POR_QUE: Record<SinDestinatario, readonly [en: string, es: string]> = {
  sin_tienda: ["no store set", "sin tienda puesta"],
  sin_gerente: ["the store has no manager", "la tienda no tiene gerente"],
  es_el_gerente: ["is the store's only manager", "es el único gerente de la tienda"],
};

/** Los avisos de tardanza del Time Tracker van al gerente de cada tienda, no por puesto: aquí se ve a quién, y a quién le falta. */
function TardanzasPorTienda({ cobertura }: { cobertura: CoberturaDeTardanzas | null }) {
  const { t } = usePrefs();
  const n = cobertura?.sinDestinatario.length ?? 0;
  return (
    <details className={"nc-aviso" + (!cobertura || n ? " nc-aviso-fuerte" : "")} data-nc-tardanzas>
      <summary style={{ cursor: "pointer" }}>
        <b>{t("Late alerts (Time Tracker) go to each store's manager", "Los avisos de tardanza (Time Tracker) van al gerente de cada tienda")}</b>
        {!cobertura && <> · {t("could not read the stores", "no se pudieron leer las tiendas")}</>}
        {n > 0 && <> · {t(`${n} without anyone to tell`, `${n} sin nadie a quien avisar`)}</>}
      </summary>
      {cobertura && (
        <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
          {cobertura.tiendas.map((x) => <li key={x.tienda}>{x.tienda}: {x.gerentes.length ? x.gerentes.join(", ") : <b>{t("no manager", "sin gerente")}</b>}</li>)}
        </ul>
      )}
      {cobertura && n > 0 && (
        <>
          <p style={{ margin: "10px 0 0" }}><b>{t("With a schedule, but nobody gets their late alert:", "Con horario, pero nadie recibe su aviso de tardanza:")}</b></p>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {cobertura.sinDestinatario.map((x) => <li key={x.nombre}>{x.nombre}{x.tienda ? ` (${x.tienda})` : ""}: {t(...POR_QUE[x.motivo])}</li>)}
          </ul>
        </>
      )}
    </details>
  );
}

function Configuracion({ inicial, estado, cobertura }: { inicial: RenglonDeAviso[]; estado: Estado; cobertura: CoberturaDeTardanzas | null }) {
  const { t, lang } = usePrefs();
  const [filas, setFilas] = useState<RenglonDeAviso[]>(inicial);
  const [abierto, setAbierto] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(0);
  const soloLectura = estado === "sin-migracion" || estado === "error";
  const enMemoria = estado === "demo";

  const cambiaRenglon = useCallback(async (fila: number, encendido: boolean) => {
    const antes = filas;
    setFilas((fs) => fs.map((r) => (r.fila === fila ? { ...r, encendido } : r)));
    if (enMemoria) return;
    setGuardando((n) => n + 1);
    const r = await guardaRenglonDeAviso(fila, encendido).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    setGuardando((n) => n - 1);
    if (!r.ok) { setFilas(antes); setError(r.error); }
  }, [filas, enMemoria]);

  const cambiaCelda = useCallback(async (fila: number, cel: CeldaDeAviso) => {
    const antes = filas;
    setFilas((fs) => fs.map((r) => (r.fila === fila ? { ...r, celdas: r.celdas.map((c) => (c.columna === cel.columna ? cel : c)) } : r)));
    if (enMemoria) return;
    setGuardando((n) => n + 1);
    const r = await guardaCeldaDeAviso(fila, cel.columna, cel.campana, cel.push).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    setGuardando((n) => n - 1);
    if (!r.ok) { setFilas(antes); setError(r.error); }
  }, [filas, enMemoria]);

  const titulo = useCallback((r: RenglonDeAviso) => (lang === "es" ? r.titulo_es : r.titulo_en), [lang]);
  const celdaDe = (r: RenglonDeAviso, col: ColumnaDePuesto) => r.celdas.find((c) => c.columna === col);
  const bloqueada = (r: RenglonDeAviso) => soloLectura || !r.controlable;

  const columnas = useMemo<ColumnaEstandar<RenglonDeAviso>[]>(() => [
    { key: "fila", en: "#", es: "#", ancho: 48, numerico: true, fija: true, valor: (r) => r.fila },
    { key: "categoria", en: "Category", es: "Categoría", ancho: 110, valor: (r) => r.categoria },
    { key: "aviso", en: "Notification / Trigger", es: "Aviso / Cuándo", ancho: 260, fija: true, envuelve: true, valor: (r) => titulo(r),
      celda: (r) => (
        <span className="nc-titulo">
          {titulo(r)}
          {!r.controlable && <span className="nc-candado" title={r.nota ?? ""}> 🔒</span>}
        </span>
      ) },
    { key: "encendido", en: "On", es: "Activo", ancho: 70, valor: (r) => (r.encendido ? "On" : "Off"),
      celda: (r) => <Interruptor on={r.encendido} deshabilitado={bloqueada(r)} etiqueta={t("Turn this notification on or off for everyone", "Encender o apagar este aviso para todos")} onCambia={(v) => void cambiaRenglon(r.fila, v)} /> },
    ...COLUMNAS_DE_PUESTO.map((col): ColumnaEstandar<RenglonDeAviso> => ({
      key: col, en: NOMBRE_DE_COLUMNA[col].en, es: NOMBRE_DE_COLUMNA[col].es, ancho: 84,
      valor: (r) => textoDeCelda(celdaDe(r, col)),
      celda: (r) => <CeldaDePuesto cel={celdaDe(r, col)} deshabilitada={bloqueada(r) || !r.encendido} onCambia={(c) => void cambiaCelda(r.fila, c)} />,
    })),
    { key: "nota", en: "Notes", es: "Notas", ancho: 220, oculta: true, envuelve: true, valor: (r) => r.nota ?? null },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [lang, filas, soloLectura]);

  const apagados = filas.filter((r) => r.controlable && !r.encendido).length;
  const leyenda = (
    <span className="nc-leyenda">
      🔔 {t("bell", "campana")} · 📱 {t("push", "push")} · — {t("not sent to that role", "no se manda a ese puesto")} · 🔒 {t("not switchable here yet", "aún no se cambia aquí")}
      {apagados > 0 && <> · <b>{t(`${apagados} off`, `${apagados} apagados`)}</b></>}
      {guardando > 0 && <> · {t("Saving…", "Guardando…")}</>}
    </span>
  );
  const abiertoR = filas.find((r) => r.fila === abierto) ?? null;
  
  return (
    <div className="nc-cuerpo nc-config wrap">
      <div className="page-head">
        <h2>{t("Who gets what", "Quién recibe qué")}</h2>
        <span className="count-tag">{filas.length}</span>
      </div>
      {estado === "demo" && <div className="nc-aviso">{t("Demo: changes stay in this page only.", "Demo: los cambios se quedan solo en esta página.")}</div>}
      {estado === "sin-migracion" && (
        <div className="nc-aviso nc-aviso-fuerte">
          {t("Migration 387 is not applied yet: this shows what the app sends today, and nothing can be changed until the owner approves it.",
             "La migración 387 aún no está aplicada: esto enseña lo que la app manda hoy, y no se puede cambiar hasta que el dueño la apruebe.")}
        </div>
      )}
      {estado === "error" && <div className="nc-aviso nc-aviso-fuerte">{t("Could not read the settings. Reload the page.", "No se pudo leer la configuración. Recarga la página.")}</div>}
      {error && (
        <div className="nc-aviso nc-aviso-fuerte" role="alert">
          {t("Not saved: ", "No se guardó: ")}{error} <button type="button" className="btn btn-ghost btn-sm" onClick={() => setError(null)}>✕</button>
        </div>
      )}
      <TardanzasPorTienda cobertura={cobertura} />
      <TablaEstandar id="notif-center-matriz" filas={filas} claveDe={(r) => String(r.fila)} columnas={columnas}
        barra={leyenda} onFila={(r) => setAbierto(r.fila)} claseDeFila={(r) => (!r.encendido ? "nc-apagado" : !r.controlable ? "nc-bloqueado" : undefined)}
        vacio={t("No notifications.", "Sin avisos.")} />

      {abiertoR && (
        <div className="overlay" onClick={() => setAbierto(null)}>
          <div className="modal nc-tarjeta" style={{ maxWidth: 460 }} role="dialog" aria-modal="true" aria-label={titulo(abiertoR)} onClick={(e) => e.stopPropagation()}>
            <div className="nc-tarjeta-cabeza">
              <div>
                <div className="hint">#{abiertoR.fila} · {abiertoR.categoria}</div>
                <h3>{titulo(abiertoR)}</h3>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(null)} aria-label={t("Close", "Cerrar")}>✕</button>
            </div>
            {abiertoR.nota && <p className="hint">{abiertoR.nota}</p>}
            <label className="nc-tarjeta-general">
              <Interruptor on={abiertoR.encendido} deshabilitado={bloqueada(abiertoR)} etiqueta={t("On for everyone", "Activo para todos")} onCambia={(v) => void cambiaRenglon(abiertoR.fila, v)} />
              <span>{abiertoR.encendido ? t("On for everyone", "Activo para todos") : t("Off for everyone", "Apagado para todos")}</span>
            </label>
            <table className="nc-tarjeta-tabla">
              <thead><tr><th>{t("Role", "Puesto")}</th><th>🔔 {t("Bell", "Campana")}</th><th>📱 Push</th></tr></thead>
              <tbody>
                {abiertoR.celdas.map((cel) => (
                  <tr key={cel.columna}>
                    <td>{t(NOMBRE_DE_COLUMNA[cel.columna].en, NOMBRE_DE_COLUMNA[cel.columna].es)}</td>
                    <td><Interruptor on={cel.campana} deshabilitado={bloqueada(abiertoR) || !abiertoR.encendido} etiqueta={t("Bell", "Campana")} onCambia={(v) => void cambiaCelda(abiertoR.fila, { ...cel, campana: v })} /></td>
                    <td><Interruptor on={cel.push} deshabilitado={bloqueada(abiertoR) || !abiertoR.encendido} etiqueta="Push" onCambia={(v) => void cambiaCelda(abiertoR.fila, { ...cel, push: v })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint">
              {t("Roles not listed don't get this notification. Bell off + push on: it still rings the phone and shows as read.",
                 "Los puestos que no salen no reciben este aviso. Campana apagada y push encendido: suena en el teléfono y aparece ya leído.")}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
