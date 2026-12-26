"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { reportSalesFault } from "@/app/(app)/faltas-de-ventas-actions";
import { AvisoDeFecha } from "@/components/AvisoDeFecha";
import { revisaCupoAlGuardar, useChoferes, useFiltroDeCondado } from "@/components/CupoDeDias";
import { opcionesDeResponsable } from "@/components/ReportarFalta";
import { useConfirm } from "@/lib/confirm";
import { useData } from "@/lib/data-provider";
import {
  devolucionAbierta, faltaDelMotivo, hayDevoluciones, MAX_NOTA_DE_DEVOLUCION, MOTIVOS_DE_DEVOLUCION, palletsEntregados,
  palletsPorDevolver, porQueNoSeDevuelve, proximoNombre, puedeIniciarDevolucion, recogidaDeLaDevolucion, TEXTO_NO_SE_DEVUELVE, tiendaPropuesta,
  tiendasParaDevolver, type MotivoDeDevolucion,
} from "@/lib/devolucion";
import { maxFechaDeEntrega, problemaAlAgendar, saltaDomingo, textoDelProblema } from "@/lib/dia-de-entrega";
import { FAULT_TYPES, MAX_NOTA, puedeReportarFalta, responsableDeLaOrden, type TipoDeFalta } from "@/lib/faltas-de-ventas";
import { usePrefs } from "@/lib/prefs";
import { pideConfirmarMismoDia, preguntaMismoDia } from "@/lib/same-day";
import type { Delivery } from "@/lib/types";
import { nombreDeLaOrden, todayISO } from "@/lib/utils";

/**
 * «↩ Iniciar devolución» de una orden ya entregada (440; la regla, en `lib/devolucion`). Una tarjeta encima de la pantalla,
 * corta y ya rellena: de dónde se recoge, a qué tienda vuelve, cuántos pallets, por qué, qué día y (si se quiere) quién.
 * Nace una orden nueva «DE-…»; la original no se toca.
 *
 * El reporte del vendedor va aparte, después de crear: si falla, la devolución YA existe y solo se reintenta el reporte.
 */
export function IniciarDevolucion({ pedido, onClose }: { pedido: Delivery; onClose: () => void }) {
  const { me, deliveries, settings, users, iniciarDevolucion, notify, teaching } = useData();
  const { lang, t } = usePrefs();
  const confirmar = useConfirm();
  const choferes = useChoferes();
  const hoy = todayISO();
  const tiendas = useMemo(() => settings.stores ?? [], [settings.stores]);
  const recogida = useMemo(() => recogidaDeLaDevolucion(pedido, tiendas, settings.order_type_rules), [pedido, tiendas, settings.order_type_rules]);
  const posibles = useMemo(() => tiendasParaDevolver(recogida, tiendas), [recogida, tiendas]);
  const filtro = useFiltroDeCondado({ pickup_name: recogida.tienda?.name ?? null, store: pedido.store });
  const quedan = palletsPorDevolver(pedido, deliveries);
  const entregados = palletsEntregados(pedido) ?? 0;
  const abierta = devolucionAbierta(pedido.id, deliveries);
  // Fijo al abrir: al crearla, la lista ya la trae y el nombre pasaría al de la siguiente.
  const [nombre] = useState(() => nombreDeLaOrden({ ...pedido, invoice_num: null, invoices_extra: null, po2: null, order_suffix: null, relay_step: null, ...proximoNombre(pedido, deliveries) }));

  const [tienda, setTienda] = useState(() => tiendaPropuesta(pedido, deliveries, posibles));
  const [pallets, setPallets] = useState(() => String(quedan));
  const [motivo, setMotivo] = useState<MotivoDeDevolucion | "">("");
  const [nota, setNota] = useState("");
  const [fecha, setFecha] = useState(() => saltaDomingo(hoy));
  const [chofer, setChofer] = useState("");
  /** La base encontró una abierta que esta pantalla no tenía a la vista. */
  const [abiertaEnLaBase, setAbiertaEnLaBase] = useState(false);
  const [otra, setOtra] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** La devolución ya creada: desde aquí solo se puede reintentar el reporte. */
  const [creada, setCreada] = useState(false);

  const reporta = !teaching && puedeReportarFalta(me);
  const [conFalta, setConFalta] = useState(false);
  const [vendedor, setVendedor] = useState(responsableDeLaOrden(pedido) ?? "");
  /** `null` = sigue al motivo; elegido a mano, manda lo elegido. */
  const [tipoElegido, setTipoElegido] = useState<TipoDeFalta | null>(null);
  const tipo = tipoElegido ?? faltaDelMotivo(motivo);
  const [notaFalta, setNotaFalta] = useState("");
  const responsables = useMemo(() => opcionesDeResponsable(users, vendedor), [users, vendedor]);

  if (!me) return null;
  const n = Number(pallets);
  const palletsMal = !(n > 0 && n <= quedan);
  const fechaMal = !fecha || fecha < hoy ? "antes" : problemaAlAgendar(fecha, null, { hoy });
  const faltaNota = motivo === "other" && !nota.trim();
  const hayAbierta = !!abierta || abiertaEnLaBase;
  const listo = !!tienda && !palletsMal && !!motivo && !faltaNota && !fechaMal && !!recogida.direccion && (!hayAbierta || otra) && (!conFalta || (!!tipo && !!vendedor));

  const reportar = async (): Promise<boolean> => {
    const r = await reportSalesFault({ deliveryId: pedido.id, faultType: tipo, note: notaFalta, salespersonId: vendedor })
      .catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
    if (r.ok) return true;
    setError(t(`The return was created, but the salesperson error was not reported: ${r.message}`, `La devolución se creó, pero no se reportó el error del vendedor: ${r.message}`));
    return false;
  };

  const guardar = async () => {
    if (ocupado) return;
    if (!creada && (!listo || !motivo)) return;
    setError(null);
    if (!creada) {
      if (pideConfirmarMismoDia(fecha, null, { rol: me.role }) && !(await preguntaMismoDia(confirmar, t))) return;
      setOcupado(true);
      const cupo = await revisaCupoAlGuardar({ fecha, actual: null, rol: me.role, es: lang === "es", deliveries, choferes, filtro });
      if (cupo) { setOcupado(false); setError(cupo.aviso); if (cupo.siguiente) setFecha(cupo.siguiente); return; }
      const r = await iniciarDevolucion({ orden: pedido.id, tienda, motivo: motivo as MotivoDeDevolucion, pallets: n, fecha, chofer: chofer || null, nota, otra: hayAbierta && otra });
      if (!r.ok) {
        setOcupado(false);
        if (r.codigo === "YA_ABIERTA") setAbiertaEnLaBase(true);
        setError(r.mensaje);
        return;
      }
      setCreada(true);
      notify(t("Return created. It is ready to be planned.", "Devolución creada. Ya se puede planificar."));
    } else setOcupado(true);
    const bien = !conFalta || (await reportar());
    setOcupado(false);
    if (bien) onClose();
  };

  const cerrar = () => { if (!ocupado) onClose(); };
  const campo = { display: "block", marginTop: 12 } as const;
  return createPortal(
    <div className="overlay" style={{ zIndex: 70 }} data-iniciar-devolucion onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget && !creada) cerrar(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="devolucion-titulo" style={{ maxWidth: 560 }}>
        <h3 id="devolucion-titulo" style={{ margin: "0 0 2px" }}>↩ {t("Start return", "Iniciar devolución")} · {nombreDeLaOrden(pedido)}</h3>
        <p className="hint" style={{ margin: "0 0 12px" }}>
          {t(`Creates the pickup trip ${nombre}. The original order stays delivered. The customer is not notified and nothing is charged.`,
            `Crea el viaje ${nombre}. La orden original sigue entregada. No se avisa al cliente ni se cobra nada.`)}
        </p>

        <fieldset disabled={creada || ocupado} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <div className="card" data-recogida-de-la-devolucion style={{ padding: "10px 12px", margin: 0 }}>
            <div className="hint" style={{ margin: 0 }}>{t("Pick up at", "Recoger en")}</div>
            <b>{recogida.tienda ? "🏬 " : "📍 "}{recogida.nombre}</b>
            <div style={{ overflowWrap: "anywhere" }}>{recogida.direccion || t("(no address)", "(sin dirección)")}</div>
            {!recogida.tienda && (recogida.contacto || recogida.telefono) && <div>👤 {[recogida.contacto, recogida.telefono].filter(Boolean).join(" · ")}</div>}
            {!recogida.tienda && !recogida.punto && <div className="hint" style={{ color: "var(--amber-text)", margin: 0 }}>{t("No map pin on the original order: the route can't measure this pickup.", "La orden original no tiene punto en el mapa: la ruta no puede medir esta recogida.")}</div>}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", columnGap: 12 }}>
            <div>
              <label style={campo} htmlFor="dev-tienda">{t("Return to", "Devolver a")} <span className="req-star">*</span></label>
              <select id="dev-tienda" data-devolver-a value={tienda} onChange={(e) => setTienda(e.target.value)} style={{ width: "100%" }}>
                <option value="">{t("— pick a store —", "— elige una tienda —")}</option>
                {posibles.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label style={campo} htmlFor="dev-pallets">{t("Pallets", "Pallets")} <span className="req-star">*</span></label>
              <input id="dev-pallets" data-pallets-devueltos type="number" inputMode="decimal" min={0.1} max={quedan} step={0.1} value={pallets} onChange={(e) => setPallets(e.target.value)} style={{ width: "100%" }} />
              <div className="hint" style={{ margin: "2px 0 0", color: palletsMal && !creada ? "var(--red)" : undefined }}>
                {quedan < entregados && !creada ? t(`${quedan} of ${entregados} left to return`, `Quedan ${quedan} de ${entregados} por devolver`) : t(`${entregados} delivered`, `${entregados} entregados`)}
              </div>
            </div>
          </div>

          <label style={campo} id="dev-motivo">{t("Reason", "Motivo")} <span className="req-star">*</span></label>
          <div role="radiogroup" aria-labelledby="dev-motivo" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
            {MOTIVOS_DE_DEVOLUCION.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={motivo === m.id} data-motivo-devolucion={m.id}
                className={"btn btn-sm " + (motivo === m.id ? "btn-primary" : "btn-ghost")} onClick={() => setMotivo(m.id)}>{m[lang]}</button>
            ))}
          </div>
          <label style={campo} htmlFor="dev-nota">{t("Note", "Nota")} {motivo === "other" ? <span className="req-star">*</span> : t("(optional)", "(opcional)")}</label>
          <textarea id="dev-nota" data-nota-devolucion rows={2} maxLength={MAX_NOTA_DE_DEVOLUCION} value={nota} onChange={(e) => setNota(e.target.value)} style={{ width: "100%" }}
            placeholder={t("What has to come back?", "¿Qué hay que traer de vuelta?")} />

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", columnGap: 12 }}>
            <div>
              <label style={campo} htmlFor="dev-fecha">{t("Day", "Día")} <span className="req-star">*</span></label>
              <input id="dev-fecha" data-dia-devolucion type="date" min={hoy} max={maxFechaDeEntrega(hoy)} value={fecha} onChange={(e) => setFecha(e.target.value)} style={{ width: "100%" }} />
              {fechaMal && <div className="hint" style={{ margin: "2px 0 0", color: "var(--red)" }}>{fechaMal === "antes" ? t("Pick a day from today on.", "Elige un día de hoy en adelante.") : textoDelProblema(fechaMal, me.role, { hoy })[lang]}</div>}
            </div>
            <div>
              <label style={campo} htmlFor="dev-chofer">{t("Driver (optional)", "Chofer (opcional)")}</label>
              <select id="dev-chofer" data-chofer-devolucion value={chofer} onChange={(e) => setChofer(e.target.value)} style={{ width: "100%" }}>
                <option value="">{t("Not assigned", "Sin asignar")}</option>
                {choferes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
          </div>
          {!fechaMal && <AvisoDeFecha fecha={fecha} actual={null} rol={me.role} t={t} hoy={hoy} />}

          {hayAbierta && !creada && (
            <div data-devolucion-abierta style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "var(--amber-soft)", border: "1px solid var(--amber)" }}>
              <b>⚠ {abierta ? t(`This order already has an open return: ${nombreDeLaOrden(abierta)}.`, `Esta orden ya tiene una devolución abierta: ${nombreDeLaOrden(abierta)}.`) : t("This order already has an open return.", "Esta orden ya tiene una devolución abierta.")}</b>
              <label style={{ display: "flex", alignItems: "center", gap: 8, margin: "6px 0 0", textTransform: "none", letterSpacing: 0 }}>
                <input type="checkbox" data-otra-devolucion checked={otra} onChange={(e) => setOtra(e.target.checked)} style={{ width: "auto", margin: 0 }} />
                {t("Start another one anyway", "Iniciar otra de todos modos")}
              </label>
            </div>
          )}
        </fieldset>

        {reporta && (
          <div data-seccion-falta style={{ marginTop: 14, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, margin: 0, textTransform: "none", letterSpacing: 0, fontWeight: 700 }}>
              <input type="checkbox" data-reporta-vendedor checked={conFalta} disabled={ocupado || creada} onChange={(e) => setConFalta(e.target.checked)} style={{ width: "auto", margin: 0 }} />
              ⚠ {t("Report salesperson error", "Reportar error del vendedor")}
            </label>
            {conFalta && (
              <div>
                <p className="hint" style={{ margin: "4px 0 0" }}>{t("Internal: goes to the salesperson's HR file, on the original order. Only admins see it.", "Interno: va al expediente del vendedor, sobre la orden original. Solo lo ven los admin.")}</p>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", columnGap: 12 }}>
                  <div>
                    <label style={campo} htmlFor="dev-vendedor">{t("Responsible salesperson", "Vendedor responsable")} <span className="req-star">*</span></label>
                    <select id="dev-vendedor" data-vendedor-de-la-falta value={vendedor} disabled={ocupado} onChange={(e) => setVendedor(e.target.value)} style={{ width: "100%" }}>
                      <option value="">{t("— pick —", "— elegir —")}</option>
                      {responsables.map((u) => <option key={u.id} value={u.id}>{u.full_name ?? u.id}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={campo} htmlFor="dev-tipo-falta">{t("Fault type", "Tipo de falta")} <span className="req-star">*</span></label>
                    <select id="dev-tipo-falta" data-tipo-de-la-falta value={tipo} disabled={ocupado} onChange={(e) => setTipoElegido(e.target.value as TipoDeFalta)} style={{ width: "100%" }}>
                      <option value="" disabled>{t("— pick —", "— elegir —")}</option>
                      {FAULT_TYPES.map((f) => <option key={f.id} value={f.id}>{f[lang]}</option>)}
                    </select>
                  </div>
                </div>
                <label style={campo} htmlFor="dev-nota-falta">{t("Note for the report (optional)", "Nota del reporte (opcional)")}</label>
                <textarea id="dev-nota-falta" data-nota-de-la-falta rows={2} maxLength={MAX_NOTA} value={notaFalta} disabled={ocupado} onChange={(e) => setNotaFalta(e.target.value)} style={{ width: "100%" }} />
              </div>
            )}
          </div>
        )}

        {error && <div role="alert" data-error-devolucion style={{ marginTop: 12, color: "var(--red)", fontWeight: 600 }}>{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={cerrar} disabled={ocupado}>{creada ? t("Close without reporting", "Cerrar sin reportar") : t("Cancel", "Cancelar")}</button>
          <button type="button" className="btn btn-primary" data-crear-devolucion disabled={ocupado || (creada ? !tipo || !vendedor : !listo)} onClick={() => void guardar()}>
            {ocupado ? t("Saving…", "Guardando…") : creada ? t("Retry the report", "Reintentar el reporte") : t("Start return", "Iniciar devolución")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** El «↩» de una fila ENTREGADA del Gestor. Solo cuando de verdad se puede devolver; lo demás no pinta nada. */
export function BotonDeDevolucion({ pedido, soloLectura = false }: { pedido: Delivery; soloLectura?: boolean }) {
  const { me, deliveries, teaching } = useData();
  const { t } = usePrefs();
  const [abierto, setAbierto] = useState(false);
  if (soloLectura || teaching || pedido.stage !== "delivered" || !puedeIniciarDevolucion(me) || !hayDevoluciones(pedido) || porQueNoSeDevuelve(pedido, deliveries)) return null;
  return (
    <span className="accion-de-fila" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="btn-icono-fila" data-inicia-devolucion={pedido.id} onClick={() => setAbierto(true)}
        aria-label={t("Start return", "Iniciar devolución")} title={t("Start return: pick this material up again and take it back to a store", "Iniciar devolución: volver a recoger este material y llevarlo a una tienda")}>↩</button>
      {abierto && <IniciarDevolucion pedido={pedido} onClose={() => setAbierto(false)} />}
    </span>
  );
}

/** Lo que la ficha necesita para ofrecer la acción: `null` = no sale; `bloqueo`, sale apagada con su porqué. */
export function ofertaDeDevolucion(me: Parameters<typeof puedeIniciarDevolucion>[0], d: Delivery, todas: readonly Delivery[], teaching: boolean): { bloqueo: { en: string; es: string } | null } | null {
  if (teaching || d.stage !== "delivered" || !puedeIniciarDevolucion(me) || !hayDevoluciones(d)) return null;
  const no = porQueNoSeDevuelve(d, todas);
  return no === "ya_es_devolucion" || no === "practica" ? null : { bloqueo: no ? TEXTO_NO_SE_DEVUELVE[no] : null };
}
