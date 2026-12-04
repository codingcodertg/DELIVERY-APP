"use client";

import { useMemo, useState } from "react";
import { AddressInput } from "@/components/AddressInput";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { isStoreToStore, orderTypeRule } from "@/lib/required";
import { tipoDeCliente } from "@/lib/sales-reps";
import {
  contactoDeLaSO, facturaVacia, ordenesDeVentaDe, porQueNoSeAgenda, faltanEnLaFactura, faltanEnLaSO, filasAlGuardar, obligatoriosDeLaFactura, OBLIGATORIOS_DE_LA_SO, pestanaVacia,
  TIPOS_NUEVOS, todoLoQueFalta, type Factura, type PestanaSO, type TipoNuevo,
} from "@/lib/formulario-nuevo-borrador";
import type { Delivery, Profile } from "@/lib/types";

/**
 * BORRADOR del formulario nuevo de Roberto (junta 2026-12-03). Solo lo ve el admin con «Nuevo formulario (borrador)»
 * encendido en una orden nueva (o `?nuevo=1`). La regla y lo que se escribe están en `lib/formulario-nuevo-borrador.ts`.
 * Transfer / Intertienda Stock / Supplier / Other vuelven a la ficha de siempre (`onFichaDeSiempre`).
 */
export function FormularioNuevoBorrador({ me, onClose, onFichaDeSiempre }: {
  me: Profile;
  onClose: () => void;
  onFichaDeSiempre: () => void;
}) {
  const { settings, users, deliveries, addDelivery, deleteDelivery, setStage, notify } = useData();
  const { t } = usePrefs();
  const [tipo, setTipo] = useState<TipoNuevo | "">("");
  const [f, setF] = useState<Factura>(facturaVacia);
  const [pestanas, setPestanas] = useState<PestanaSO[]>(() => [pestanaVacia()]);
  const [activa, setActiva] = useState(0);
  const [intento, setIntento] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const tiendas = useMemo(() => settings.stores ?? [], [settings.stores]);
  const nombresDeTienda = tiendas.map((x) => x.name);
  const tipoCliente = tipoDeCliente(settings.order_types, settings.order_type_rules);
  const tipoIntertienda = (settings.order_types ?? []).find((x) => isStoreToStore(x, settings.order_type_rules) && orderTypeRule(x, settings.order_type_rules).homeIsDestination === true) ?? null;
  const direccionDe = (nombre: string) => tiendas.find((x) => x.name === nombre)?.address ?? "";
  const miTienda = (me.store ?? "").trim();

  const setFac = <K extends keyof Factura>(k: K, v: Factura[K]) => setF((p) => ({ ...p, [k]: v }));
  const setSO = <K extends keyof PestanaSO>(k: K, v: PestanaSO[K]) => setPestanas((ps) => ps.map((s, i) => (i === activa ? { ...s, [k]: v } : s)));

  const eligeTipo = (v: string) => {
    const def = TIPOS_NUEVOS.find((x) => x.valor === v);
    if (def && !def.fichaPropia) { onFichaDeSiempre(); return; }
    setTipo(v as TipoNuevo);
    // Sales Order: lo recogido para el cliente sale de la tienda del vendedor (ahí llega el material de las SO).
    if (v === "customer_sales_order" && miTienda && !f.pickup_name) setF((p) => ({ ...p, pickup_name: miTienda, pickup_address: direccionDe(miTienda) }));
  };

  // «Same invoice as a past order»: copia cliente y destino de la última orden con esa factura.
  const copiaDeFacturaPasada = () => {
    const n = f.invoice_num.trim().toLowerCase();
    const pasada = n ? deliveries.find((x) => (x.invoice_num ?? "").trim().toLowerCase() === n) : undefined;
    if (!pasada) { notify(t("No past order with that invoice #.", "No hay una orden pasada con esa factura.")); return; }
    setF((p) => ({ ...p, account: pasada.account ?? "", contact: pasada.contact ?? "", delivery_phone: pasada.delivery_phone ?? "",
      store: pasada.store ?? p.store, delivery_name: pasada.delivery_name ?? "", delivery_address: pasada.delivery_address ?? "" }));
  };

  const esSO = tipo === "customer_sales_order";
  const faltaF = new Set(tipo ? faltanEnLaFactura(f, tipo) : []);
  const reqF = new Set(tipo ? obligatoriosDeLaFactura(tipo) : []);
  const so = pestanas[activa] ?? pestanaVacia();
  const faltaSO = new Set(faltanEnLaSO(so));
  const reqSO = new Set<string>(OBLIGATORIOS_DE_LA_SO);
  const marca = (falta: boolean) => intento && falta;

  const guardar = async () => {
    if (!tipo) return;
    setIntento(true);
    const falta = todoLoQueFalta(tipo, f, pestanas);
    if (falta.length) { notify(t(`Missing: ${falta.map((x) => x.en).join(", ")}`, `Falta: ${falta.map((x) => x.es).join(", ")}`)); return; }
    if (!tipoCliente || (esSO && !tipoIntertienda)) { notify(t("Settings has no customer / Intertienda order type.", "Ajustes no tiene el tipo de cliente / Intertienda.")); return; }
    setGuardando(true);
    try {
      const { factura, ventas } = filasAlGuardar(tipo, f, pestanas, { me, tiendas, usuarios: users, tipoCliente, tipoIntertienda: tipoIntertienda ?? "" });
      // La factura nace en borrador; si alguna SO no se puede crear (p. ej. sin la 377) se borra todo y no queda media orden.
      const madre = await addDelivery({ ...factura, stage: "draft" }, { motivo: "Formulario nuevo (borrador)" });
      if (!madre) return;
      const hechas: string[] = [];
      for (const v of ventas) {
        const fila = await addDelivery({ ...v, stage: "pending", sales_order_of: madre.id }, { motivo: `SO${v.sales_order_tab} de #${madre.order_code ?? madre.order_no}` });
        if (!fila) {
          for (const id of hechas) await deleteDelivery(id);
          await deleteDelivery(madre.id);
          notify(t("Could not create the sales orders (does the database have migration 377?). Nothing was saved.", "No se pudieron crear las órdenes de venta (¿la base tiene la migración 377?). No se guardó nada."));
          return;
        }
        hechas.push(fila.id);
      }
      await setStage(madre.id, "pending");
      notify(t(`Order #${madre.order_code ?? madre.order_no} created${hechas.length ? ` with ${hechas.length} sales order(s)` : ""}.`,
        `Orden #${madre.order_code ?? madre.order_no} creada${hechas.length ? ` con ${hechas.length} orden(es) de venta` : ""}.`));
      onClose();
    } finally { setGuardando(false); }
  };

  const campo = (label: string, val: string, on: (v: string) => void, req: boolean, invalido: boolean, type = "text", disabled = false) => (
    <div className="field">
      <label>{label}{req && <span className="req-star"> *</span>}</label>
      <input className={invalido ? "invalid" : ""} type={type} value={val} disabled={disabled} onChange={(e) => on(e.target.value)} />
    </div>
  );
  const lista = (label: string, val: string, opts: string[], on: (v: string) => void, req: boolean, invalido: boolean) => (
    <div className="field">
      <label>{label}{req && <span className="req-star"> *</span>}</label>
      <select className={invalido ? "invalid" : ""} value={val} onChange={(e) => on(e.target.value)}>
        <option value="">—</option>
        {opts.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
  const fac = (k: keyof Factura, label: string, type = "text") => campo(label, f[k], (v) => setFac(k, v), reqF.has(k), marca(faltaF.has(k)), type);

  return (
    <div data-formulario-nuevo>
      <div className="hint" style={{ marginBottom: 8 }}>
        {t("Draft of Roberto's new order form — only admins see it. Turn it off to use the current form.",
          "Borrador del formulario nuevo de Roberto — solo lo ven los admin. Apáguelo para usar la ficha de siempre.")}
      </div>
      <div className="grid g2">
        <div className="field">
          <label>{t("Order type", "Tipo de orden")}<span className="req-star"> *</span></label>
          <select value={tipo} onChange={(e) => eligeTipo(e.target.value)}>
            <option value="">{t("Select order type", "Seleccione tipo de orden")}</option>
            {TIPOS_NUEVOS.map((x) => <option key={x.valor} value={x.valor}>{t(x.texto.en, x.texto.es)}</option>)}
          </select>
        </div>
      </div>

      {tipo && (
        <>
          <div className="section-label">{esSO ? t("1 · Invoice (the customer)", "1 · Factura (el cliente)") : t("Customer invoice", "Customer invoice")}</div>
          <div className="grid g2">
            {fac("invoice_num", t("Invoice #", "Factura #"))}
            <div className="field" style={{ alignSelf: "end" }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={copiaDeFacturaPasada}>{t("Same invoice as a past order", "Misma factura que una orden pasada")}</button>
            </div>
          </div>
          {!esSO && (
            <div className="grid g2">
              {fac("delivery_date", t("Delivery date (empty = pending date)", "Fecha de entrega (vacía = fecha pendiente)"), "date")}
              {fac("delivery_windows", t("Delivery time window", "Ventana de entrega"))}
            </div>
          )}
          {esSO && (
            <div className="hint" data-espera-so style={{ marginBottom: 8 }}>
              {t("The customer delivery stays on pending date until all sales orders arrive at the store.", "La entrega al cliente se queda con fecha pendiente hasta que lleguen a la tienda todas las órdenes de venta.")}
            </div>
          )}
          <div className="grid g3">
            {fac("account", t("Account", "Cuenta"))}
            {fac("contact", t("Contact name", "Nombre de contacto"))}
            {fac("delivery_phone", t("Phone number", "Número de teléfono"), "tel")}
          </div>
          <div className="grid g2">
            {fac("delivery_fee", t("Delivery fee ($)", "Costo de entrega ($)"), "number")}
            {fac("est_pallets", t("Est. pallets", "Pallets estimadas"), "number")}
          </div>
          <div className="grid g2">
            {lista(t("Store sold from", "Vendido desde"), f.store, nombresDeTienda, (v) => setFac("store", v), true, marca(faltaF.has("store")))}
            <div />
            {lista(t("Pickup warehouse", "Almacén de recolección"), f.pickup_name, nombresDeTienda, (v) => setF((p) => ({ ...p, pickup_name: v, pickup_address: direccionDe(v) })), true, marca(faltaF.has("pickup_name")))}
            {fac("pickup_address", t("Pickup address", "Dirección de recolección"))}
            {fac("delivery_name", t("Dropoff name", "Nombre de destino"))}
            <AddressInput label={t("Dropoff address", "Dirección de destino")} value={f.delivery_address} onChange={(v) => setFac("delivery_address", v)} invalid={marca(faltaF.has("delivery_address"))} />
          </div>
          <div className="field">
            <label>{t("Notes", "Notas")}</label>
            <textarea value={f.notes} onChange={(e) => setFac("notes", e.target.value)} rows={2} />
          </div>
        </>
      )}

      {esSO && (
        <>
          <div className="section-label">{t("2 · Sales orders (one per store the material comes from)", "2 · Órdenes de venta (una por tienda de donde viene el material)")}</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }} role="tablist">
            {pestanas.map((_, i) => (
              <button key={i} type="button" role="tab" aria-selected={i === activa} className={`btn btn-sm${i === activa ? " btn-primary" : ""}`} onClick={() => setActiva(i)}>SO{i + 1}</button>
            ))}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setPestanas((ps) => [...ps, pestanaVacia()]); setActiva(pestanas.length); }}>+ {t("Add SO", "Agregar SO")}</button>
            {pestanas.length > 1 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setPestanas((ps) => ps.filter((_, i) => i !== activa)); setActiva(0); }}>− {t(`Remove SO${activa + 1}`, `Quitar SO${activa + 1}`)}</button>
            )}
          </div>
          <div className="grid g2">
            {campo(t("Delivery date", "Fecha de entrega"), so.delivery_date, (v) => setSO("delivery_date", v), true, marca(faltaSO.has("delivery_date")), "date")}
            {campo(t("Est. pallets", "Pallets estimadas"), so.est_pallets, (v) => setSO("est_pallets", v), true, marca(faltaSO.has("est_pallets")), "number")}
          </div>
          <div className="grid g3">
            {campo("SO #", so.so_num, (v) => setSO("so_num", v), reqSO.has("so_num"), marca(faltaSO.has("so_num")))}
            {campo(t("PO # (office)", "PO # (oficina)"), so.po2, (v) => setSO("po2", v), false, false)}
            {campo(t("Invoice # (office)", "Factura # (oficina)"), so.invoice_num, (v) => setSO("invoice_num", v), false, false)}
          </div>
          <div className="grid g2">
            {lista(t("Store sold from", "Vendido desde"), so.store, nombresDeTienda, (v) => setSO("store", v), true, marca(faltaSO.has("store")))}
            <div />
            {lista(t("Pickup warehouse", "Almacén de recolección"), so.pickup_name, nombresDeTienda, (v) => setPestanas((ps) => ps.map((s, i) => (i === activa ? { ...s, pickup_name: v, pickup_address: direccionDe(v) } : s))), true, marca(faltaSO.has("pickup_name")))}
            {campo(t("Pickup address", "Dirección de recolección"), so.pickup_address, (v) => setSO("pickup_address", v), true, marca(faltaSO.has("pickup_address")))}
            {campo(t("Dropoff name (your store, auto)", "Nombre de destino (su tienda, automático)"), miTienda, () => {}, false, false, "text", true)}
            {campo(t("Dropoff address (auto)", "Dirección de destino (automática)"), direccionDe(miTienda), () => {}, false, false, "text", true)}
          </div>
          <div className="sub" style={{ marginBottom: 8 }}>
            {t(`Automatic: account ${miTienda || "your store"} · contact ${contactoDeLaSO(so.pickup_name, { tiendas, usuarios: users }).contact ?? "—"} (warehouse supervisor of the pickup store) · rep ${me.full_name}.`, `Automático: cuenta ${miTienda || "su tienda"} · contacto ${contactoDeLaSO(so.pickup_name, { tiendas, usuarios: users }).contact ?? "—"} (supervisor de almacén de la tienda de recogida) · vendedor ${me.full_name}.`)}
          </div>
          <div className="field">
            <label>{t("Notes", "Notas")}</label>
            <textarea value={so.notes} onChange={(e) => setSO("notes", e.target.value)} rows={2} />
          </div>
        </>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
        <button type="button" className="btn" onClick={onClose}>{t("Cancel", "Cancelar")}</button>
        <button type="button" className="btn btn-primary" disabled={!tipo || guardando} onClick={() => void guardar()}>
          {guardando ? t("Saving…", "Guardando…") : t("Submit for approval", "Enviar a aprobación")}
        </button>
      </div>
    </div>
  );
}

/** En la ficha de una factura con SO (377): sus órdenes de venta y su etapa, todo en la misma orden, y por qué no se agenda. */
export function OrdenesDeVentaDeLaFactura({ factura, todas }: { factura: Delivery; todas: readonly Delivery[] }) {
  const { t, lang } = usePrefs();
  const ventas = ordenesDeVentaDe(todas, factura.id);
  if (!ventas.length) return null;
  const espera = porQueNoSeAgenda(factura, todas);
  return (
    <div data-ordenes-de-venta style={{ marginBottom: 10 }}>
      <div className="section-label">{t("Sales orders of this order", "Órdenes de venta de esta orden")}</div>
      {ventas.map((s) => (
        <div key={s.id} className="detail-row">
          <span className="dk">SO{s.sales_order_tab ?? "?"} · #{s.order_code ?? s.order_no}</span>
          <span className="dv">{s.pickup_name ?? "—"} → {s.delivery_name ?? "—"} · {s.stage}{s.so_num ? ` · SO# ${s.so_num}` : ""}</span>
        </div>
      ))}
      {espera && <div className="hint">{espera[lang === "es" ? "es" : "en"]}</div>}
    </div>
  );
}
