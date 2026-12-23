"use client";

import { mensajeDeError } from "@/lib/mensaje-de-error";
import { TablaEstandar } from "@/components/TablaEstandar";
import { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "@/components/erp/ui/input";
import { cn } from "@/lib/erp/utils";
import type { AlmacenDeClientes } from "@/lib/customers/almacen";
import { contactosDe, enEdicion, type ContactoEnEdicion } from "@/lib/customers/contactos";
import { textoDeValor } from "@/lib/customers/edicion-como-solicitud";
import { CAMPOS_EN_MAYUSCULAS } from "@/lib/customers/formato";
import { redesDe, redesEnEdicion, type RedesEnEdicion } from "@/lib/customers/redes";
import { avisoDeErrores, dondeEstaElError, etiquetaDeTienda, formDe, veElCampo, type Cliente } from "@/lib/customers/reglas";
import {
  accionesDeSolicitud, cambiosParaLaFicha, correccionesDelAdmin, cuentaPorEstado, estadosAVer, ETIQUETA_DE_ESTADO, filaDeSolicitud,
  filtraPorEstado, notaValida, payloadCorregido,
} from "@/lib/customers/revision-de-solicitud";
import { textoDeSolicitudDeAsociacion } from "@/lib/customers/asociaciones";
import { resumenDeSolicitud, sinCapturarEnQb, type EstadoDeSolicitud, type SolicitudDeCliente } from "@/lib/customers/solicitud-de-cliente";
import { NOMBRE_NO_DISPONIBLE, sinIdInterno, vendedoresEnOrden, type Vendedor } from "@/lib/customers/vendedores";
import { diaDe } from "@/lib/customers/fechas";
import { AvisoDeFallo } from "@/components/AvisoDeFallo";
import { TarjetasDeLaFicha } from "./FichaDeCliente";

type T = (en: string, es: string) => string;

/** La pastilla de estado (`.sema`, blanco sobre su color: `globals.css`). */
const Estado = ({ status, t }: { status: EstadoDeSolicitud; t: T }) => (
  <span className={cn("sema", `sema-sol-${status}`)} data-pastilla-estado={status}>{t(ETIQUETA_DE_ESTADO[status].en, ETIQUETA_DE_ESTADO[status].es)}</span>
);

const Clase = ({ s, t }: { s: SolicitudDeCliente; t: T }) => (
  <span className="text-xs text-slate-600">{s.kind === "asociacion" ? `🤝 ${t("Association", "Asociación")}` : s.kind === "tienda" ? `🏬 ${t("Store", "Tienda")}` : s.kind === "edicion" ? `✏️ ${t("Edit", "Edición")}` : `✨ ${t("New", "Nuevo")}`}</span>
);

/** La lista vacía dice por qué: no hay ninguna, o no hay en ese estado (solo texto). */
const vaciaPorEstado = (e: EstadoDeSolicitud, total: number, esAdmin: boolean, t: T) => {
  if (total === 0) return esAdmin ? t("No requests yet. Sales and managers send them from the list.", "Aún no hay solicitudes. Las mandan ventas y gerentes desde la lista.") : t("You haven't requested anything yet.", "Aún no has pedido nada.");
  if (e === "pending") return t("Nothing waiting for a decision.", "Nada esperando decisión.");
  if (e === "review") return t("Nothing sent back to check.", "Nada devuelto para revisar.");
  if (e === "approved") return t("No approved requests.", "Ninguna solicitud aprobada.");
  return t("No denied requests.", "Ninguna solicitud rechazada.");
};

const cuentaDe = (s: SolicitudDeCliente, viva?: Cliente | null) => (s.kind === "tienda" ? viva?.account ?? `#${s.customer_id ?? "?"}` : s.kind === "edicion" ? textoDeValor(s.before?.account) : s.kind === "asociacion" ? textoDeValor(s.payload.account) : resumenDeSolicitud(s).cuenta);
/** La tienda (o tiendas) de la solicitud como «RDZ McAllen (MCA)»: el QuickBooks donde hay que capturarla. */
const tiendasDe = (s: SolicitudDeCliente) => s.stores.map((c) => etiquetaDeTienda(c)).join(", ");
/** D-NEXT (429): el texto de la columna QuickBooks: solo las aprobadas tienen algo que capturar. */
const textoDeQb = (s: SolicitudDeCliente, t: T) => (s.status !== "approved" ? "" : s.qb_entered_at ? `✓ ${diaDe(s.qb_entered_at)}${s.qb_entered_name ? ` · ${s.qb_entered_name}` : ""}` : t("Not entered", "Sin capturar"));
/** El chip extra de la lista: «Aprobadas sin capturar en QB». */
type Filtro = EstadoDeSolicitud | "sin_qb";
const enMayusculas = (k: string, v: string) => ((CAMPOS_EN_MAYUSCULAS as readonly string[]).includes(k) ? v.toUpperCase() : v);

/**
 * Las solicitudes de cliente: de alta (D-743, 216) y de edición (D-780, 221). D-865 (242): una FILA por solicitud, con
 * chips por estado (abre en Pendiente), y al pulsarla su tarjeta con la solicitud entera: un alta, agrupada como la ficha;
 * una edición, cada campo con el valor de hoy → lo pedido. En la tarjeta el admin aprueba, rechaza (con nota), la pasa a
 * «Revisar» (con nota) o la corrige antes de aprobar. Vendedor y gerente ven las suyas, solo para leer.
 * Cada decisión la escribe la base con su función; aquí solo se pinta lo que vuelve.
 */
export function SolicitudesDeCliente({ inicial = null, solicitudes, clientes, esAdmin, esVendedor = false, almacen, onDecidida, onClose, t, fallo = null, onReintentar }: {
  /** La última lectura falló: el motivo. Las que ya se tenían se siguen viendo; sin ninguna, no se dice que no haya. */
  fallo?: string | null;
  onReintentar?: () => void;
  /** D-867: la solicitud que abre el enlace de un aviso (`?solicitud=N`): se abre su tarjeta, en su pestaña. */
  inicial?: number | null;
  solicitudes: readonly SolicitudDeCliente[];
  /** La lista de clientes que ya se leyó: de ahí sale el valor de hoy de una edición. */
  clientes: readonly Cliente[];
  esAdmin: boolean;
  esVendedor?: boolean;
  almacen: AlmacenDeClientes;
  /** Tras decidir o corregir: quien llama relee la lista de clientes y las solicitudes. */
  onDecidida: () => void;
  onClose: () => void;
  t: T;
}) {
  const [filtro, setFiltro] = useState<Filtro>("pending");
  const [abierta, setAbierta] = useState<number | null>(null);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  // Sin la 242 en la base no hay «Revisar» ni corrección (se esconden); con ella, sí.
  const [revision, setRevision] = useState(false);
  useEffect(() => {
    let vivo = true;
    if (esAdmin) void almacen.revisionDeSolicitudes().then((r) => { if (vivo) setRevision(r); });
    return () => { vivo = false; };
  }, [almacen, esAdmin]);

  // Las solicitudes pueden llegar después de abrir el panel: se abre en cuanto aparece, una sola vez por enlace.
  const [yaAbierta, setYaAbierta] = useState<number | null>(null);
  useEffect(() => {
    if (inicial === null || inicial === yaAbierta) return;
    const una = solicitudes.find((x) => x.id === inicial);
    if (!una) return;
    setYaAbierta(inicial);
    setFiltro(una.status);
    setAbierta(inicial);
  }, [inicial, yaAbierta, solicitudes]);

  const noSeSabe = fallo !== null && solicitudes.length === 0;
  const cuentas = useMemo(() => cuentaPorEstado(solicitudes), [solicitudes]);
  const sinQb = useMemo(() => solicitudes.filter(sinCapturarEnQb), [solicitudes]);
  const filas = useMemo(() => (filtro === "sin_qb" ? sinQb : filtraPorEstado(solicitudes, filtro)), [solicitudes, sinQb, filtro]);
  const s = abierta === null ? null : solicitudes.find((x) => x.id === abierta) ?? null;
  const abre = (id: number) => { setAviso(null); setAbierta(id); };

  return (
    <div className="overlay cli-panel" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} data-solicitudes-de-cliente>
      <div className="modal" style={{ maxWidth: s ? 1180 : 960 }} role="dialog" aria-modal="true" aria-label={t("Customer requests", "Solicitudes de cliente")}>
        <div className="flex items-start gap-3 border-b border-slate-200 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-900">📝 {t("Customer requests", "Solicitudes de cliente")}</h2>
            <p className="text-xs text-slate-500">
              {esAdmin
                ? t("New customers, edits and store requests from sales and managers. Click a row to review it.", "Clientes nuevos, ediciones y pedidos de tienda de ventas y gerentes. Pulsa una fila para revisarla.")
                : t("What you have requested and how it was decided.", "Lo que has pedido y en qué quedó.")}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded px-2 text-lg text-slate-400 hover:bg-slate-100" aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        {aviso && <p className={cn("mt-2 rounded-md p-2 text-sm", aviso.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")} role="status">{aviso.texto}</p>}
        {fallo !== null && (
          <AvisoDeFallo className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-800" data-solicitudes-no-leidas onReintentar={onReintentar}
            texto={`${t("The requests could not be read", "No se pudieron leer las solicitudes")}: ${fallo}`} />
        )}

        {s ? (
          <TarjetaDeSolicitud
            key={s.id}
            s={s}
            actual={s.customer_id === null ? null : clientes.find((c) => c.id === s.customer_id) ?? null}
            esAdmin={esAdmin}
            esVendedor={esVendedor}
            revision={revision}
            almacen={almacen}
            onVolver={() => setAbierta(null)}
            onHecho={(texto, cerrar) => { setAviso({ ok: true, texto }); if (cerrar) setAbierta(null); onDecidida(); }}
            onFallo={(texto) => setAviso({ ok: false, texto })}
            t={t}
          />
        ) : (
          <>
            <div className="cli-estados mt-3 flex flex-wrap gap-2" role="group" aria-label={t("Status", "Estado")} data-chips-de-estado>
              {estadosAVer(revision, cuentas).map((e) => (
                <button key={e} type="button" className={cn("chip", e === "pending" && "chip-pend", filtro === e && "on")} onClick={() => setFiltro(e)} data-chip-estado={e} aria-pressed={filtro === e}>
                  {t(ETIQUETA_DE_ESTADO[e].en, ETIQUETA_DE_ESTADO[e].es)}<span className="cnt">{noSeSabe ? "—" : cuentas[e]}</span>
                </button>
              ))}
              {esAdmin && (
                <button type="button" className={cn("chip", filtro === "sin_qb" && "on")} onClick={() => setFiltro("sin_qb")} data-chip-estado="sin_qb" aria-pressed={filtro === "sin_qb"}>
                  {t("Approved, not in QB", "Aprobadas sin capturar en QB")}<span className="cnt">{noSeSabe ? "—" : sinQb.length}</span>
                </button>
              )}
            </div>
            <div className="mt-3">
              <TablaEstandar id="clientes-solicitudes" data-tabla="tabla-de-solicitudes" filas={filas} claveDe={(x) => String(x.id)} onFila={(x) => abre(x.id)}
                vacio={noSeSabe ? t("The requests could not be read, so it is not known if there are any.", "No se pudieron leer las solicitudes; no se sabe si hay alguna.") : filtro === "sin_qb" ? t("Everything approved is already in QuickBooks.", "Todo lo aprobado ya está capturado en QuickBooks.") : vaciaPorEstado(filtro, solicitudes.length, esAdmin, t)}
                columnas={[
                  { key: "clase", en: "Type", es: "Clase", ancho: 150, valor: (x) => x.kind, celda: (x) => <Clase s={x} t={t} /> },
                  { key: "cuenta", en: "Account", es: "Cuenta", ancho: 220, fija: true, valor: (x) => cuentaDe(x, x.customer_id === null ? null : clientes.find((c) => c.id === x.customer_id)), clase: "font-medium text-slate-900" },
                  { key: "tienda", en: "Store / QuickBooks", es: "Tienda / QuickBooks", ancho: 190, valor: (x) => tiendasDe(x), clase: "font-medium text-slate-900" },
                  { key: "pidio", en: "Requested by", es: "Pidió", ancho: 160, valor: (x) => x.requested_name ?? t(NOMBRE_NO_DISPONIBLE.en, NOMBRE_NO_DISPONIBLE.es) },
                  { key: "fecha", en: "Date", es: "Fecha", ancho: 110, clase: "tabular-nums", valor: (x) => diaDe(x.created_at) },
                  { key: "qb", en: "In QuickBooks", es: "En QuickBooks", ancho: 170, valor: (x) => textoDeQb(x, t), celda: (x) => <span className={cn("text-xs", x.status === "approved" && !x.qb_entered_at ? "font-semibold text-amber-700" : "text-slate-600")} data-qb-de-la-fila={x.id}>{textoDeQb(x, t)}</span> },
                  { key: "estado", en: "Status", es: "Estado", ancho: 130, valor: (x) => t(ETIQUETA_DE_ESTADO[x.status].en, ETIQUETA_DE_ESTADO[x.status].es), celda: (x) => <Estado status={x.status} t={t} /> },
                ]} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** La tarjeta de una solicitud: todo lo pedido y, para el admin, las acciones y la corrección. */
function TarjetaDeSolicitud({ s, actual, esAdmin, esVendedor, revision, almacen, onVolver, onHecho, onFallo, t }: {
  s: SolicitudDeCliente;
  actual: Cliente | null;
  esAdmin: boolean;
  /** D-728: el vendedor tampoco ve «Crédito y términos» en sus solicitudes. */
  esVendedor: boolean;
  revision: boolean;
  almacen: AlmacenDeClientes;
  onVolver: () => void;
  onHecho: (texto: string, cerrar: boolean) => void;
  onFallo: (texto: string) => void;
  t: T;
}) {
  const edicion = s.kind === "edicion";
  // D-886 (250): una propuesta de asociación: se aprueba o rechaza (o «Revisar»), pero no se corrige.
  const asociacion = s.kind === "asociacion";
  // D-NEXT (429): pedir otra tienda: se aprueba, rechaza o pasa a «Revisar»; no se corrige (copia la fila tal cual).
  const tienda = s.kind === "tienda";
  const acciones = { ...accionesDeSolicitud(s.status, { esAdmin, revision }), ...(asociacion || tienda ? { corregir: false } : {}), ...(tienda && !actual ? { aprobar: false } : {}) };
  const fila = useMemo(() => filaDeSolicitud(s, actual), [s, actual]);
  const cambios = useMemo(() => cambiosParaLaFicha(s, actual), [s, actual]);
  const cuentaCambiada = cambios?.lista.find((c) => c.key === "account");
  const corregidas = useMemo(() => correccionesDelAdmin(s).filter((c) => veElCampo(c.key, { esVendedor, alta: false })), [s, esVendedor]);
  const [nota, setNota] = useState("");
  const [pideNota, setPideNota] = useState(false);
  const notaRef = useRef<HTMLTextAreaElement>(null);
  const [ocupada, setOcupada] = useState(false);

  // Corregir: el formulario de la ficha sobre lo pedido.
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [contactos, setContactos] = useState<ContactoEnEdicion[]>([]);
  const [redes, setRedes] = useState<RedesEnEdicion>(() => redesEnEdicion({}));
  const [contactoElegido, setContactoElegido] = useState(0);
  const [vendedores, setVendedores] = useState<Vendedor[]>([]);
  const empiezaACorregir = () => {
    setForm(formDe(fila));
    setContactos(enEdicion(contactosDe(fila)));
    setRedes(redesEnEdicion(redesDe(fila)));
    setContactoElegido(0);
    setCorrigiendo(true);
    if (!vendedores.length) void almacen.vendedores().then((r) => { if (r.ok) setVendedores(vendedoresEnOrden(r.valor)); });
  };
  const correccion = useMemo(() => (corrigiendo ? payloadCorregido(s, actual, form, contactos, redes) : null), [corrigiendo, s, actual, form, contactos, redes]);
  const errores = correccion?.errores ?? [];
  const textoDeErrores = errores.includes("nada")
    ? t("Nothing would change on the customer: undo a correction or deny the request.", "Nada cambiaría en el cliente: deshaz alguna corrección o rechaza la solicitud.")
    : errores.length ? avisoDeErrores(errores, t) : "";

  const corre = async (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, prefijo: [string, string], hecho: string) => {
    setOcupada(true);
    const r = await fn();
    setOcupada(false);
    if (!r.ok) { onFallo(t(prefijo[0], prefijo[1]) + mensajeDeError(r.error)); return; }
    onHecho(hecho, true);
  };
  /** Guarda la corrección en la solicitud (242). Sin cambios no escribe nada. */
  const guardaCorreccion = async (): Promise<boolean> => {
    if (!correccion || correccion.errores.length) return false;
    if (!correccion.cambiado) return true;
    setOcupada(true);
    const r = await almacen.corregirSolicitud(s.id, correccion.payload);
    setOcupada(false);
    if (!r.ok) { onFallo(t("Corrections not saved: ", "No se guardó la corrección: ") + mensajeDeError(r.error)); return false; }
    return true;
  };
  const aprobar = async () => {
    if (corrigiendo && !(await guardaCorreccion())) return;
    if (asociacion) {
      if (!almacen.aprobarAsociacion) { onFallo(t("Not approved: migration 250 is missing.", "No se aprobó: falta la migración 250.")); return; }
      const aprueba = almacen.aprobarAsociacion;
      await corre(() => aprueba(s.id, nota), ["Not approved: ", "No se aprobó: "], t("Approved ✓ The association was updated.", "Aprobada ✓ La asociación quedó actualizada."));
      return;
    }
    if (edicion) {
      await corre(() => almacen.aprobarEdicion(s.id, nota), ["Not approved: ", "No se aprobó: "], t("Approved ✓ The customer was updated.", "Aprobada ✓ El cliente quedó actualizado."));
      return;
    }
    setOcupada(true);
    const r = await almacen.aprobarSolicitud(s.id);
    setOcupada(false);
    if (!r.ok) { onFallo(t("Not approved: ", "No se aprobó: ") + mensajeDeError(r.error)); return; }
    onHecho(t(`Approved ✓ ${r.valor.length} customer row(s) created.`, `Aprobada ✓ ${r.valor.length} fila(s) de cliente creadas.`), true);
  };
  // Junta 2026-12-16, Robert: «I'm admin I should be able to deny». La base ya se lo dejaba (es_admin_de_clientes); el botón
  // salía gris hasta escribir la nota y el porqué solo era un title (invisible en el teléfono). Ahora se pulsa siempre: sin
  // nota, se marca la caja y se pide ahí mismo. También mientras se corrige.
  const rechazar = () => {
    if (!notaValida(nota)) { setPideNota(true); notaRef.current?.focus(); return; }
    return corre(() => almacen.rechazarSolicitud(s.id, nota.trim()), ["Not denied: ", "No se rechazó: "], t("Denied. The requester sees your note.", "Rechazada. Quien la pidió ve tu nota."));
  };
  const revisar = () => corre(() => almacen.revisarSolicitud(s.id, nota.trim()), ["Not moved: ", "No se movió: "], t("Moved to Needs check.", "Pasada a Revisar."));
  const guardarSolo = async () => {
    if (await guardaCorreccion()) { setCorrigiendo(false); onHecho(t("Corrections saved on the request ✓", "Corrección guardada en la solicitud ✓"), false); }
  };

  const conNota = notaValida(nota);
  const hayAcciones = acciones.aprobar || acciones.rechazar || acciones.revisar;

  return (
    <div className="mt-3 space-y-4" data-tarjeta-de-solicitud={s.id} data-estado={s.status} data-clase={s.kind}>
      {/* Cabecera: volver, la cuenta (editable al corregir un alta) y sus pastillas. */}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onVolver} data-volver-a-la-lista>← {t("All requests", "Todas las solicitudes")}</button>
        <Clase s={s} t={t} />
        {corrigiendo && !edicion ? (
          <Input className={cn("h-9 max-w-80 font-semibold", errores.includes("account") && "border-red-400 ring-1 ring-red-300")} value={form.account ?? ""} aria-label={t("Account", "Cuenta")}
            onChange={(e) => { const v = enMayusculas("account", e.target.value); setForm((f) => ({ ...f, account: v })); }} data-corregir-cuenta />
        ) : (
          cuentaCambiada && !corrigiendo ? (
          <h3 className="flex flex-wrap items-baseline gap-x-2 text-lg font-semibold" data-cuenta-cambiada>
            <span className="text-red-600">{cuentaCambiada.despues}</span>
            <span className="text-sm font-normal text-slate-400 line-through">{cuentaCambiada.antes}</span>
          </h3>
        ) : (
          <h3 className="text-lg font-semibold text-slate-900">{edicion ? cuentaDe(s) : tienda ? cuentaDe(s, actual) : fila.account || "—"}</h3>
        )
        )}
        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-sm font-semibold text-amber-900 ring-1 ring-amber-300" title={t("Store: the QuickBooks it goes into", "Tienda: el QuickBooks donde va")} data-tienda-de-la-solicitud>🏬 {tiendasDe(s)}</span>
        <Estado status={s.status} t={t} />
        <span className="ml-auto text-xs text-slate-500">#{s.id} · {s.requested_name ?? t(NOMBRE_NO_DISPONIBLE.en, NOMBRE_NO_DISPONIBLE.es)} · {diaDe(s.created_at)}</span>
      </div>

      {/* Las notas: por qué se pidió, qué hay que revisar, qué decidió el admin, qué corrigió. */}
      {(s.note || s.review_note || s.decision_note || corregidas.length > 0) && (
        <div className="space-y-1 text-sm">
          {s.note && <p className="text-slate-700">📝 {t("Why", "Por qué")}: {s.note}</p>}
          {s.review_note && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900" data-nota-de-revision>⚠️ {t("To check", "Por revisar")}: {s.review_note}</p>}
          {s.decision_note && <p className="text-slate-700">🗒️ {t("Admin", "Admin")}: {s.decision_note}</p>}
          {corregidas.length > 0 && (
            <p className="text-xs text-slate-500" data-correcciones-del-admin>
              ✏️ {t("Corrected by the admin", "Corregida por el admin")}: {corregidas.map((c) => `${t(c.en, c.es)}: ${sinIdInterno(c.antes, t, s.nombres_de_vendedor)} → ${sinIdInterno(c.despues, t, s.nombres_de_vendedor)}`).join(" · ")}
            </p>
          )}
        </div>
      )}

      {/* D-886 (250): una asociación: qué se añade o se quita. */}
      {asociacion && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-asociacion-pedida>
          <p className="text-sm font-semibold text-slate-900">🤝 {textoDeSolicitudDeAsociacion(s.payload, t)}</p>
          <p className="mt-1 text-xs text-slate-500">{t("Nothing changes until it is approved. Denying leaves the associations as they are.", "Nada cambia hasta aprobarla. Rechazarla deja las asociaciones como están.")}</p>
        </section>
      )}

      {/* Ayuda (Robert, solicitud #51): una edición se ve como la ficha del cliente, con lo cambiado en rojo y lo de antes en gris. */}
      {edicion && !corrigiendo && (
        <div data-cambios-pedidos>
          <p className="mb-2 text-xs text-slate-500" data-leyenda-de-cambios>
            <span className="font-semibold text-red-600">{t("Red", "Rojo")}</span>: {t("requested", "lo pedido")} · <span className="text-slate-400 line-through">{t("Gray", "Gris")}</span>: {t("what it was", "lo que había")} · {t("Black: unchanged", "Negro: sin cambio")}
            {cambios && cambios.lista.length === 0 && <> · {t("Nothing differs from the customer today.", "Nada distinto del cliente de hoy.")}</>}
          </p>
          <TarjetasDeLaFicha cliente={fila} cambios={cambios ?? undefined} esVendedor={esVendedor} t={t} />
          {!actual && <p className="mt-2 text-xs text-slate-500">{t("The customer row is not in this list: gray is what the requester saw.", "La fila del cliente no está en esta lista: el gris es lo que vio quien pidió.")}</p>}
        </div>
      )}

      {/* D-NEXT (429): pedir otra tienda: qué fila se copia y a dónde. */}
      {tienda && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-tienda-pedida-en-la-solicitud>
          <p className="text-sm font-semibold text-slate-900">
            🏬 {s.payload.modo === "cambiar" ? t("Move to", "Cambiar a") : t("Add", "Agregar")} <span className="text-amber-800">{tiendasDe(s)}</span>
            {" "}{t("for", "para")} {cuentaDe(s, actual)} · {t("today in", "hoy en")} {etiquetaDeTienda(actual?.store ?? null)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {s.payload.modo === "cambiar"
              ? t("Approving creates the row in the new store (same company). The current row stays: archive it by hand if it no longer buys there.", "Aprobar crea la fila en la tienda nueva (misma empresa). La fila de hoy se queda: archívala a mano si ya no compra ahí.")
              : t("Approving copies this customer to that store, same company, like adding it by hand.", "Aprobar copia este cliente a esa tienda, misma empresa, como agregarlo a mano.")}
          </p>
          {!actual && <p className="mt-2 rounded-md bg-red-50 p-2 text-sm font-semibold text-red-800" role="alert" data-sin-fila-viva>{t("The customer row is missing or you cannot see it: this request cannot be approved.", "La fila del cliente no existe o no la ves: esta solicitud no se puede aprobar.")}</p>}
        </section>
      )}

      {/* Un alta, o cualquiera al corregir: las tarjetas de la ficha. Pedir tienda: la fila de origen. */}
      {(corrigiendo || (!edicion && !asociacion && !(tienda && !actual))) && (
        <div data-ficha-de-solicitud>
          <TarjetasDeLaFicha
            cliente={fila}
            form={corrigiendo ? form : undefined}
            editando={corrigiendo}
            errores={errores}
            onCampo={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
            contactos={corrigiendo ? contactos : undefined}
            onContactos={setContactos}
            contactoElegido={contactoElegido}
            onEligeContacto={setContactoElegido}
            redes={corrigiendo ? redes : undefined}
            onRedes={setRedes}
            vendedores={vendedores}
            esVendedor={esVendedor}
            t={t}
          />
        </div>
      )}

      {corrigiendo && correccion && (correccion.faltan.length > 0 || textoDeErrores) && (
        <div className="space-y-1 text-sm">
          {textoDeErrores && <p className="rounded-md bg-red-50 p-2 text-red-800" role="alert" data-errores-de-correccion>{textoDeErrores}</p>}
          {correccion.faltan.length > 0 && (
            <p className="rounded-md bg-amber-50 p-2 text-amber-900" data-faltan>
              {t("Still missing for a complete customer: ", "Aún falta para un cliente completo: ")}{[...new Set(correccion.faltan.map((k) => dondeEstaElError(k, t)))].join(" · ")}
            </p>
          )}
        </div>
      )}

      {/* D-NEXT (429): ya aprobada: la oficina la captura en el QuickBooks de esa tienda y la marca aquí. */}
      {s.status === "approved" && (esAdmin || s.qb_entered_at) && (
        <div className={cn("flex flex-wrap items-center gap-2 rounded-xl border p-3 text-sm", s.qb_entered_at ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900")} data-capturada-en-qb={s.qb_entered_at ? "si" : "no"}>
          <span className="font-semibold">
            {s.qb_entered_at
              ? `✓ ${t("Entered in QuickBooks", "Capturada en QuickBooks")} · ${diaDe(s.qb_entered_at)}${s.qb_entered_name ? ` · ${s.qb_entered_name}` : ""}`
              : `⏳ ${t("Not entered in QuickBooks yet", "Aún sin capturar en QuickBooks")} — ${tiendasDe(s)}`}
          </span>
          {esAdmin && almacen.marcarCapturadaEnQb && (
            <button type="button" className={cn("btn btn-sm ml-auto", s.qb_entered_at ? "btn-ghost" : "btn-green")} disabled={ocupada}
              onClick={() => { const marca = almacen.marcarCapturadaEnQb!; void corre(() => marca(s.id, !s.qb_entered_at), ["Not saved: ", "No se guardó: "], s.qb_entered_at ? t("QuickBooks mark removed.", "Marca de QuickBooks quitada.") : t("Marked as entered in QuickBooks ✓", "Marcada como capturada en QuickBooks ✓")); }}
              data-marcar-qb={s.id}>
              {s.qb_entered_at ? t("Undo", "Quitar marca") : `✓ ${t("Entered in QB", "Capturada en QB")}`}
            </button>
          )}
        </div>
      )}

      {/* Las acciones del admin. */}
      {hayAcciones && (
        <div className="space-y-2 border-t border-slate-200 pt-3" data-acciones-de-solicitud>
          <label className="block space-y-1">
            <span className="text-xs text-slate-600">{t("Note for the requester (required to deny or send to Needs check)", "Nota para quien lo pidió (obligatoria para rechazar o pasar a Revisar)")}</span>
            <textarea ref={notaRef} rows={2} value={nota} onChange={(e) => { setNota(e.target.value); if (notaValida(e.target.value)) setPideNota(false); }} className={cn("w-full rounded-md border bg-white px-2 py-1.5 text-sm", pideNota ? "border-red-500" : "border-slate-300")} aria-invalid={pideNota} data-nota-de-decision />
            {pideNota && <span className="block text-xs font-semibold text-red-700" data-falta-nota>{t("Write why it is denied — the requester will see it — then press Deny again.", "Escribe por qué se rechaza —quien la pidió lo verá— y pulsa Rechazar otra vez.")}</span>}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {corrigiendo ? (
              <>
                <button type="button" className="btn btn-green" disabled={ocupada || errores.length > 0} onClick={() => void aprobar()} data-guardar-y-aprobar>✓ {t("Save & approve", "Guardar y aprobar")}</button>
                <button type="button" className="btn btn-primary" disabled={ocupada || errores.length > 0 || !correccion?.cambiado} onClick={() => void guardarSolo()} data-guardar-correccion>💾 {t("Save corrections", "Guardar corrección")}</button>
                <button type="button" className="btn btn-ghost" disabled={ocupada} onClick={() => setCorrigiendo(false)} data-cancelar-correccion>{t("Cancel", "Cancelar")}</button>
                {acciones.rechazar && <button type="button" className="btn btn-danger" disabled={ocupada} onClick={() => void rechazar()} data-confirmar-rechazo={s.id}>✕ {t("Deny", "Rechazar")}</button>}
              </>
            ) : (
              <>
                {acciones.aprobar && <button type="button" className="btn btn-green" disabled={ocupada} onClick={() => void aprobar()} data-aprobar={s.id}>{ocupada ? "…" : `✓ ${t("Approve", "Aprobar")}`}</button>}
                {acciones.revisar && <button type="button" className="btn btn-amber" disabled={ocupada || !conNota} onClick={() => void revisar()} data-pedir-revisar={s.id} title={conNota ? undefined : t("Write what must be checked", "Escribe qué hay que comprobar")}>⚠️ {t("Needs check", "Revisar")}</button>}
                {acciones.rechazar && <button type="button" className="btn btn-danger" disabled={ocupada} onClick={() => void rechazar()} data-confirmar-rechazo={s.id}>✕ {t("Deny", "Rechazar")}</button>}
                {acciones.corregir && <button type="button" className="btn btn-ghost ml-auto" disabled={ocupada} onClick={empiezaACorregir} data-corregir={s.id}>✏️ {t("Correct before approving", "Corregir antes de aprobar")}</button>}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
