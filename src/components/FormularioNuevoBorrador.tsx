"use client";

import { useEffect, useMemo, useState } from "react";
import { AddressInput } from "@/components/AddressInput";
import { AvisoDeTiendaSinAcceso } from "@/components/AvisoDeTiendaSinAcceso";
import { CupoDeDias } from "@/components/CupoDeDias";
import { BotonesDeTarifa } from "@/components/BotonesDeTarifa";
import { MapView } from "@/components/MapView";
import { PastillaDeZona } from "@/components/ZonaDeLaEntrega";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { isStoreToStore, orderTypeRule } from "@/lib/required";
import { eligeVendedorEnSalesOrder, tipoDeCliente, vendedoresParaLaOrden } from "@/lib/sales-reps";
import { suggestDeliveryFee } from "@/lib/pricing";
import { zonaDecidida } from "@/lib/zona-decidida";
import { bloqueoPorTarifaMinima, ofreceDescuento, textoTarifaMinima } from "@/lib/tarifa-minima";
import { clienteDeLaCuenta, contactoDeLaCuenta, opcionesDeCuenta, type ClienteParaOrden } from "@/lib/clientes-para-ordenes";
import { ordenConEsaFactura } from "@/lib/misma-factura";
import { CUENTA_DE_MOSTRADOR, CUENTA_DE_MOSTRADOR_EN, esCuentaDeMostrador } from "@/lib/customer-type";
import { minFechaDeEntrega } from "@/lib/fecha-de-entrega";
import { maxFechaDeEntrega } from "@/lib/dia-de-entrega";
import { LOCAL_LATLNG } from "@/lib/zonas-de-entrega";
import { useStoreMarkers } from "@/lib/useStoreMarkers";
import { createClient } from "@/lib/supabase/client";
import { stageLabel } from "@/lib/constants";
import { ventanaPorDefecto } from "@/lib/delivery-windows";
import { etapaDeLaFacturaAlGuardar, PEND_MAT } from "@/lib/pendiente-de-material";
import { motivosDeAprobacion, reglasDeAprobacion } from "@/lib/aprobacion-por-hora-y-cupo";
import { consultaDelCupo } from "@/lib/franjas-del-dia";
import { etapaDelFormularioNuevo } from "@/lib/etapa-del-formulario-nuevo";
import { aprobacionAlGuardar, aprobacionDeLaSOAlCrear } from "@/lib/aprueba-la-oficina";
import { avisosAlGuardarOrden } from "@/lib/avisos-al-guardar-orden";
import { pareceSalesOrder, problemaDeNumeroDeFactura } from "@/lib/factura-no-es-so";
import {
  estadoDeLlegada, etapaDeLaFacturaAlCrear, etiquetaDeLaSO, facturaVacia, faltaParaAgendarAlLlegar, llevaSO, faltanEnLaFactura, faltanEnLaSO, filasAlGuardar, obligatoriosDeLaFactura, OBLIGATORIOS_DE_LA_SO,
  ordenesDeVentaDe, pestanaVacia, porQueNoSeAgenda, TIPOS_NUEVOS, todoLoQueFalta, type Factura, type PestanaSO, type TipoNuevo,
} from "@/lib/formulario-nuevo-borrador";
import { avisoDeProblemas, avisoDeSOFallida, conSuMotivo, creaFacturaConSusSO, problemasDeLasSO } from "@/lib/alta-con-sus-so";
import { recogeElCliente } from "@/lib/recogida-del-cliente";
import type { Delivery, Profile } from "@/lib/types";

/**
 * Los campos de la ficha de siempre (viven en OrderModal). Llegan como props y no por import: OrderModal se carga en
 * diferido desde un solo punto (`order-modal-lazy`), y este archivo solo lo monta OrderModal.
 */
export type CamposDeLaFicha = {
  AccountCombo: React.ComponentType<{ val: unknown; on: (v: string) => void; options: string[]; marca?: (o: string) => string | null; fija?: { valor: string; etiqueta: string }; disabled?: boolean; placeholder?: string; invalid?: boolean; req?: boolean; t: (en: string, es: string) => string }>;
  BuscaFactura: React.ComponentType<{ busca: (numero: string) => Delivery | null; onPick: (invoice: string) => void; t: (en: string, es: string) => string }>;
  Txt: React.ComponentType<{ label: string; val: unknown; on: (v: string) => void; type?: string; disabled?: boolean; invalid?: boolean; min?: string; max?: string }>;
  WindowSel: React.ComponentType<{ val: unknown; fecha?: string | null; on: (v: string) => void; disabled?: boolean; invalid?: boolean; req?: boolean; t: (en: string, es: string) => string }>;
};

/** Un aviso con motivo se lee despacio: los 2,6 s de siempre no alcanzan. */
const MS_PARA_LEER = 9000;

/**
 * BORRADOR del formulario nuevo de Roberto (D-1268; revisado en la junta del 2026-12-04, D-1269). Solo lo ve el admin con
 * «Nuevo formulario (borrador)» encendido. Se llega DESPUÉS de la primera pantalla «Nueva orden» de siempre (tipo, tienda,
 * dirección, pin y tarifa), que la ficha (OrderModal) sigue enseñando; lo que se eligió allí llega aquí en `semilla`.
 * Bloques en azul marino (`.fn-bloque`, el color de la barra de arriba, `--ink`): 1 Factura · 2 Órdenes de venta · y en la
 * ficha de la orden ya guardada, 3 Factura al llegar (`OrdenesDeVentaDeLaFactura`). La regla vive en
 * `lib/formulario-nuevo-borrador.ts`; los campos son los de la ficha de siempre (exportados de `OrderModal`).
 */
export function FormularioNuevoBorrador({ me, tipo, semilla, onClose, onAtras, campos }: {
  me: Profile;
  campos: CamposDeLaFicha;
  tipo: TipoNuevo;
  /** Lo del primer paso: tienda, dirección, pin, millas y tarifa. */
  semilla: Partial<Delivery>;
  onClose: () => void;
  onAtras: () => void;
}) {
  const { settings, users, deliveries, addDelivery, deleteDelivery, updateDelivery, setStage, notify, pushNotifs } = useData();
  const { AccountCombo, BuscaFactura, WindowSel } = campos;
  const { t, lang } = usePrefs();
  const idioma = lang === "es" ? "es" : "en";
  const tiendas = useMemo(() => settings.stores ?? [], [settings.stores]);
  const direccionDe = (nombre: string) => tiendas.find((x) => x.name === nombre)?.address ?? "";
  const esSO = llevaSO(tipo);
  // El cliente la recoge en la tienda a donde llegan las SO (474): sin dirección, fecha tentativa, tarifa ni pin.
  const recoge = tipo === "customer_pickup";
  // La tienda del vendedor (a donde llegan las SO). Un admin sin tienda: la que vende (Store sold from del primer paso).
  const [tiendaVende, setTiendaVende] = useState(semilla.store ?? "");
  const miTienda = (me.store ?? "").trim() || tiendaVende.trim();

  const [f, setF] = useState<Factura>(() => {
    const base = facturaVacia();
    const tienda = semilla.store ?? "";
    // Sales Order: lo del cliente sale de la tienda del vendedor (ahí llega el material de las SO).
    const sale = esSO && miTienda ? miTienda : (semilla.pickup_name ?? tienda);
    return {
      ...base,
      store: tienda,
      pickup_name: sale, pickup_address: semilla.pickup_address ?? direccionDe(sale),
      delivery_address: semilla.delivery_address ?? "",
      delivery_fee: semilla.delivery_fee == null ? "" : String(semilla.delivery_fee),
      pin: semilla.delivery_lat != null && semilla.delivery_lng != null ? [semilla.delivery_lat, semilla.delivery_lng] : null,
      pin_source: semilla.delivery_pin_source ?? null,
      route_miles: semilla.route_miles ?? null,
      fee_discounted: !!semilla.fee_discounted,
    };
  });
  const [pestanas, setPestanas] = useState<PestanaSO[]>(() => [pestanaVacia()]);
  const [activa, setActiva] = useState(0);
  const [intento, setIntento] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [verMapa, setVerMapa] = useState(false);
  const [mismaFactura, setMismaFactura] = useState(false);
  // Quien captura la Sales Order de otro elige al vendedor, con la lista de la ficha de siempre; no se rellena solo (dueño, 2026-12-28).
  const pideVendedor = esSO && eligeVendedorEnSalesOrder(me.role);
  const [vendedor, setVendedor] = useState("");
  const vendedores = useMemo(() => vendedoresParaLaOrden(users, f.store, vendedor, tiendas, me.role === "admin"), [users, f.store, vendedor, tiendas, me.role]);
  const faltaVendedor = pideVendedor && !vendedor;

  const tipoCliente = tipoDeCliente(settings.order_types, settings.order_type_rules);
  const tipoIntertienda = (settings.order_types ?? []).find((x) => isStoreToStore(x, settings.order_type_rules) && orderTypeRule(x, settings.order_type_rules).homeIsDestination === true) ?? null;
  const nombresDeTienda = tiendas.map((x) => x.name);
  const marcadores = useStoreMarkers(tiendas);

  // La cuenta: la lista de Clientes (203) + las guardadas + las de órdenes pasadas, como en la ficha de siempre.
  const [clientes, setClientes] = useState<ClienteParaOrden[]>([]);
  useEffect(() => {
    let vivo = true;
    void createClient().rpc("cuentas_de_clientes").then(({ data, error }) => { if (vivo && !error && Array.isArray(data)) setClientes(data as ClienteParaOrden[]); });
    return () => { vivo = false; };
  }, []);
  const guardadas = useMemo(() => settings.accounts ?? [], [settings.accounts]);
  const opciones = useMemo(() => opcionesDeCuenta({ clientes, guardadas, pasadas: deliveries.map((x) => x.account) }), [clientes, guardadas, deliveries]);
  const origen = useMemo(() => new Map(clientes.length ? opciones.map((o) => [o.nombre, o.origen] as const) : []), [opciones, clientes.length]);

  // La ventana sigue a la fecha: «todo el día» de ese día (8:30-5:30, o la de sábado), sin pisar una elegida a mano.
  useEffect(() => {
    setF((p) => { const w = ventanaPorDefecto(p.delivery_date, p.delivery_windows); return w === p.delivery_windows ? p : { ...p, delivery_windows: w }; });
  }, [f.delivery_date]);

  const setFac = <K extends keyof Factura>(k: K, v: Factura[K]) => setF((p) => ({ ...p, [k]: v }));
  const setSO = <K extends keyof PestanaSO>(k: K, v: PestanaSO[K]) => setPestanas((ps) => ps.map((s, i) => (i === activa ? { ...s, [k]: v } : s)));

  const eligeCuenta = (elegida: string) => {
    const v = esCuentaDeMostrador(elegida) ? CUENTA_DE_MOSTRADOR : elegida;
    if (esCuentaDeMostrador(v)) { setF((p) => ({ ...p, account: v, contact: "", delivery_phone: "" })); return; }
    const guardada = guardadas.find((a) => a.name.toLowerCase() === v.toLowerCase());
    const ficha = contactoDeLaCuenta(clienteDeLaCuenta(clientes, v), guardada);
    const pasada = ficha ? undefined : [...deliveries].filter((x) => (x.account ?? "").trim().toLowerCase() === v.trim().toLowerCase()).sort((a, b) => b.order_no - a.order_no)[0];
    setF((p) => ({
      ...p, account: v,
      contact: ficha?.contact ?? pasada?.contact ?? p.contact,
      delivery_phone: ficha?.phone ?? pasada?.delivery_phone ?? p.delivery_phone,
      delivery_address: p.delivery_address.trim() ? p.delivery_address : (ficha?.address ?? pasada?.delivery_address ?? ""),
    }));
  };

  // La tarifa: la misma sugerencia que la ficha de siempre (zona por pin o ciudad, o por millas del primer paso).
  const sugerida = suggestDeliveryFee({ delivery_address: f.delivery_address, route_miles: f.route_miles, delivery_lat: f.pin?.[0], delivery_lng: f.pin?.[1] }, settings);
  const zona = zonaDecidida(sugerida, f.route_miles, t, sugerida.zoneSource === "pin" && f.pin ? (f.pin_source === "geocoded" ? "geocoded" : "manual") : null);
  const descuento = ofreceDescuento(me.role, f.store, tiendas) ? sugerida.discount : null;
  const bajoMinimo = recoge ? null : bloqueoPorTarifaMinima({ rol: me.role, tienda: f.store, tiendas, tipo: tipoCliente, reglas: settings.order_type_rules, tarifa: f.delivery_fee === "" ? null : Number(f.delivery_fee) });

  const faltaF = new Set(faltanEnLaFactura(f, tipo));
  const reqF = new Set(obligatoriosDeLaFactura(tipo));
  const so = pestanas[activa] ?? pestanaVacia();
  const faltaSO = new Set(faltanEnLaSO(so));
  const reqSO = new Set<string>(OBLIGATORIOS_DE_LA_SO);
  // Lo obligatorio que falta sale en rojo desde el principio, como en la ficha de siempre (Roberto, 2026-12-28).
  const marca = (falta: boolean) => falta;
  const faltantes = todoLoQueFalta(tipo, f, pestanas, faltaVendedor);
  const [faltanAbierto, setFaltanAbierto] = useState(false);
  /** El mínimo se dice debajo del costo y solo con un número por debajo, o al intentar enviar: vacío ya va en rojo. */
  const avisaMinimo = bajoMinimo && (f.delivery_fee !== "" || intento) ? textoTarifaMinima(bajoMinimo) : null;
  // Junta 2026-12-16 (Robert): una Sales Order no va en un campo de factura (la de la factura y la de cada SO).
  const soQueCoincide = (inv: string) => pestanas.find((p) => pareceSalesOrder(inv, p.so_num))?.so_num ?? null;
  const malF = problemaDeNumeroDeFactura(f.invoice_num, { soDeLaOrden: soQueCoincide(f.invoice_num) });
  const malSO = problemaDeNumeroDeFactura(so.invoice_num, { soDeLaOrden: so.so_num });
  const malasAlGuardar = [malF, ...pestanas.map((p, i) => { const m = problemaDeNumeroDeFactura(p.invoice_num, { soDeLaOrden: p.so_num }); return m && { en: `SO${i + 1}: ${m.en}`, es: `SO${i + 1}: ${m.es}` }; })].filter((x): x is { en: string; es: string } => !!x);

  // Las filas tal como se van a guardar, y las SO que las guardas de `addDelivery` rechazarían (D-267/D-276): el choque se
  // dice al lado del campo en cuanto se elige la tienda; lo que solo falta, al enviar.
  const filas = () => filasAlGuardar(tipo, f, pestanas, { me: { ...me, store: miTienda }, tiendas, usuarios: users, tipoCliente: tipoCliente ?? "", tipoIntertienda: tipoIntertienda ?? "", vendedor: pideVendedor ? vendedor || null : undefined });
  const problemasSO = problemasDeLasSO(filas().ventas, settings.order_type_rules, tiendas).filter((p) => p.choque || intento);
  const problemaDe = (k: keyof PestanaSO) => problemasSO.find((p) => p.indice === activa && p.campo === k) ?? null;

  /** La etapa de una Customer Invoice al guardarse: el cupo se cuenta justo al pulsar, como en la ficha de siempre. */
  const etapaAlGuardar = async (orden: Partial<Delivery>) => {
    const reglas = reglasDeAprobacion(settings.approval_rules);
    const ventana = orden.delivery_windows ?? "";
    const url = ventana in reglas.cupo ? consultaDelCupo(orden.delivery_date, null, true) : null;
    let ocupadas: Record<string, number> | null = null;
    if (url) {
      try { const r = await fetch(url, { cache: "no-store" }); ocupadas = r.ok ? ((await r.json()) as { ocupadas?: Record<string, number> }).ocupadas ?? null : null; } catch { ocupadas = null; }
    }
    const motivos = motivosDeAprobacion(orden, new Date(), ocupadas, reglas);
    return etapaDelFormularioNuevo({ yo: me, tienda: orden.store, cuenta: orden.account, tiendas, cuentas: settings.accounts, motivos });
  };

  const guardar = async () => {
    setIntento(true);
    const falta = todoLoQueFalta(tipo, f, pestanas, faltaVendedor);
    if (falta.length) { setFaltanAbierto(true); notify(t("Missing: " + falta.map((x) => x.en).join(", "), "Falta: " + falta.map((x) => x.es).join(", "))); return; }
    if (malasAlGuardar.length) { notify(t(malasAlGuardar.map((x) => x.en).join(" "), malasAlGuardar.map((x) => x.es).join(" "))); return; }
    if (bajoMinimo) { const m = textoTarifaMinima(bajoMinimo); notify(t(m.en, m.es)); return; }
    if (!tipoCliente || (esSO && !tipoIntertienda)) { notify(t("Settings has no customer / Intertienda order type.", "Ajustes no tiene el tipo de cliente / Intertienda.")); return; }
    setGuardando(true);
    try {
      const { factura, ventas } = filas();
      // Primero se revisan todas las SO; si alguna no pasaría no se crea nada. La factura nace en borrador; si alguna SO no
      // se puede crear por otra causa se borra todo y no queda media orden (`creaFacturaConSusSO`).
      // La fecha tentativa va DESPUÉS, aparte: sin la 392 la base no tiene la columna y el alta entera fallaría.
      const { tentative_date: tentativa, ...sinTentativa } = factura;
      const alta = await creaFacturaConSusSO({
        ventas, reglas: settings.order_type_rules, tiendas,
        crearFactura: async () => {
          const nueva = await addDelivery({ ...sinTentativa, stage: "draft" }, { motivo: "Formulario nuevo (borrador)" });
          if (nueva && tentativa) await updateDelivery(nueva.id, { tentative_date: tentativa }, { quiet: true });
          return nueva;
        },
        crearSO: (v, de, alFallar) => addDelivery({ ...v, ...aprobacionDeLaSOAlCrear(me, v, de.id, settings.accounts, new Date().toISOString()), sales_order_of: de.id }, { motivo: "SO" + v.sales_order_tab + " of #" + (de.order_code ?? de.order_no), alFallar }),
        borrar: deleteDelivery,
      });
      if (alta.tipo === "rechazada") { setActiva(alta.problemas[0].indice); notify(avisoDeProblemas(alta.problemas, idioma), { ms: MS_PARA_LEER }); return; }
      if (alta.tipo === "sin-factura") return; // `addDelivery` ya dijo por qué, y nada lo tapa
      if (alta.tipo === "so-fallida") { setActiva(alta.indice); notify(avisoDeSOFallida(alta, alta.madre.order_code ?? alta.madre.order_no, idioma), { ms: MS_PARA_LEER }); return; }
      const { madre, filasSO } = alta;
      // Si la factura no puede salir del borrador, el motivo que da `setStage` va dentro del aviso final, que si no lo tapa.
      let motivo: string | null = null;
      const alFallar = (m: string) => { motivo = m; };
      // Los mismos avisos que la ficha de siempre (matriz 2026-12-07), con la misma función: cada SO nace enviada
      // (como «Crear» en la ficha) y la factura avisa al salir del borrador. Un borrador no avisa de nada.
      const avisa = (antes: Delivery | null, despues: Delivery) =>
        void pushNotifs(avisosAlGuardarOrden({ antes, despues, descuento: recoge ? null : sugerida.discount, users, actorId: me.id, tiendas: settings.stores }));
      for (const fila of filasSO) avisa(null, fila);
      // Cada SO va a aprobación («Pending Approval»), o nace aprobada si la hizo la oficina completa (`aprueba-la-oficina`). La factura de una Sales Order ya no se queda en borrador: entra en
      // Pending Material (392) y espera sus SO; pasa sola a Programmed cuando se entregan. Sin SO (Customer Invoice), como antes.
      const n = madre.order_code ?? madre.order_no;
      if (etapaDeLaFacturaAlGuardar(filasSO.length > 0, etapaDeLaFacturaAlCrear(f)) === PEND_MAT) {
        const ok = await setStage(madre.id, PEND_MAT, undefined, undefined, undefined, { alFallar });
        if (ok === false) { notify(conSuMotivo(t("Order #" + n + " was saved as a draft but could not be put in Pending Material.", "La orden #" + n + " se guardó como borrador pero no se pudo poner en Pendiente de material."), motivo, idioma), { ms: MS_PARA_LEER }); onClose(); return; }
        avisa(madre, { ...madre, stage: PEND_MAT });
        const porAprobar = filasSO.filter((x) => x.stage !== "approved").length;
        notify(t("Order #" + n + " saved: Pending Material until its " + filasSO.length + " sales order(s) arrive. " + (porAprobar ? porAprobar + " of them went for approval." : "They are already approved."),
          "Orden #" + n + " guardada: Pendiente de material hasta que lleguen sus " + filasSO.length + " orden(es) de venta. " + (porAprobar ? porAprobar + " fueron a aprobación." : "Ya están aprobadas.")));
      } else if (etapaDeLaFacturaAlCrear(f) === "pending") {
        // Customer Invoice: la MISMA regla que «Crear» en la ficha de siempre (tienda que aprueba sola, cuenta marcada,
        // hora de corte y cupo). Antes iba siempre a Pending Approval (bug 12–15 dic).
        const etapa = await etapaAlGuardar(sinTentativa);
        const ok = await setStage(madre.id, etapa, undefined, undefined, undefined, { alFallar });
        if (ok === false) { notify(conSuMotivo(t("Order #" + n + " was saved as a draft but could not be sent.", "La orden #" + n + " se guardó como borrador pero no se pudo enviar."), motivo, idioma), { ms: MS_PARA_LEER }); onClose(); return; }
        avisa(madre, { ...madre, stage: etapa });
        notify(etapa === "approved"
          ? t("Order #" + n + " created and approved.", "Orden #" + n + " creada y aprobada.")
          : t("Order #" + n + " sent for approval.", "Orden #" + n + " enviada a aprobación."));
      } else {
        notify(t("Order #" + n + " saved as a draft.", "Orden #" + n + " guardada como borrador."));
      }
      onClose();
    } finally { setGuardando(false); }
  };

  const fac = (k: "invoice_num" | "contact" | "delivery_phone" | "delivery_fee" | "est_pallets" | "pickup_address" | "delivery_name" | "delivery_date", label: string, type = "text") => (
    <Campo label={label} req={reqF.has(k)} invalido={marca(faltaF.has(k)) || (k === "invoice_num" && !!malF)}>
      <input className={marca(faltaF.has(k)) || (k === "invoice_num" && !!malF) ? "invalid" : ""} type={type} value={f[k]} min={type === "date" ? minFechaDeEntrega() : undefined} max={type === "date" ? maxFechaDeEntrega() : undefined}
        inputMode={type === "number" ? "decimal" : undefined} onChange={(e) => setFac(k, e.target.value)} />
      {k === "invoice_num" && malF && <div className="hint" data-factura-es-so style={{ color: "var(--red, #b91c1c)", fontWeight: 600 }}>⚠ {t(malF.en, malF.es)}</div>}
      {k === "delivery_fee" && avisaMinimo && <div className="hint" data-tarifa-minima style={{ color: "var(--red)" }}>{t(avisaMinimo.en, avisaMinimo.es)}</div>}
    </Campo>
  );
  const lista = (label: string, val: string, on: (v: string) => void, req: boolean, invalido: boolean, nota?: React.ReactNode) => (
    <Campo label={label} req={req} invalido={invalido}>
      <select className={invalido ? "invalid" : ""} value={val} onChange={(e) => on(e.target.value)}>
        <option value="">—</option>
        {nombresDeTienda.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
      {nota}
    </Campo>
  );
  /** El aviso de una SO que no se podría crear, al lado del campo que la persona puede cambiar. */
  const notaSO = (k: keyof PestanaSO) => {
    const p = problemaDe(k);
    return p && <div className="hint" role="alert" data-problema-so={k} style={{ color: "var(--red, #b91c1c)", fontWeight: 600 }}>⚠ {p[idioma]}</div>;
  };
  const soCampo = (k: keyof PestanaSO, label: string, type = "text") => (
    <Campo label={label} req={reqSO.has(k)} invalido={marca(faltaSO.has(k)) || (k === "invoice_num" && !!malSO) || !!problemaDe(k)}>
      <input className={marca(faltaSO.has(k)) || (k === "invoice_num" && !!malSO) || problemaDe(k) ? "invalid" : ""} type={type} value={so[k]} min={type === "date" ? minFechaDeEntrega() : undefined}
        inputMode={type === "number" ? "decimal" : undefined} onChange={(e) => setSO(k, e.target.value)} />
      {k === "invoice_num" && malSO && <div className="hint" data-factura-es-so style={{ color: "var(--red, #b91c1c)", fontWeight: 600 }}>⚠ {t(malSO.en, malSO.es)}</div>}
      {notaSO(k)}
    </Campo>
  );
  const textoTipo = TIPOS_NUEVOS.find((x) => x.valor === tipo)?.texto;

  return (
    <div data-formulario-nuevo>
      <div className="fn-tipo">
        <span className="fn-chip-tipo" data-tipo-elegido>{textoTipo ? t(textoTipo.en, textoTipo.es) : tipo}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onAtras}>← {t("Back to first screen", "Volver a la primera pantalla")}</button>
      </div>

      {/* ---------- 1 · FACTURA ---------- */}
      <section className="fn-bloque" data-bloque="factura">
        <div className="fn-cab"><span>{esSO ? t("1 · Invoice (the customer)", "1 · Factura (el cliente)") : t("Customer invoice", "Factura del cliente")}</span></div>
        <div className="fn-cuerpo">
          {pideVendedor && (
            <div className="fn-g fn-g2" data-vendedor>
              <Campo label={t("Sales rep", "Vendedor")} req invalido={marca(faltaVendedor)}>
                <select className={marca(faltaVendedor) ? "invalid" : ""} value={vendedor} onChange={(e) => setVendedor(e.target.value)}>
                  <option value="">{t("Select sales rep…", "Seleccione vendedor…")}</option>
                  {vendedores.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                </select>
              </Campo>
            </div>
          )}
          <div className="fn-g fn-g2">
            {fac("invoice_num", esSO ? t("Invoice # (optional for now)", "Factura # (opcional por ahora)") : t("Invoice #", "Factura #"))}
            <div className="field fn-misma">
              <label className="fn-check"><input type="checkbox" checked={mismaFactura} onChange={(e) => setMismaFactura(e.target.checked)} /> 🔗 {t("Same invoice as a past order", "Misma factura que una orden anterior")}</label>
              {mismaFactura && (
                <BuscaFactura busca={(n) => ordenConEsaFactura(deliveries, n)} t={t} onPick={(inv) => {
                  const pasada = ordenConEsaFactura(deliveries, inv);
                  setF((p) => ({ ...p, invoice_num: inv, ...(pasada ? { account: pasada.account ?? p.account, contact: pasada.contact ?? p.contact, delivery_phone: pasada.delivery_phone ?? p.delivery_phone,
                    delivery_name: pasada.delivery_name ?? p.delivery_name, delivery_address: pasada.delivery_address ?? p.delivery_address } : {}) }));
                }} />
              )}
            </div>
          </div>
          {esSO && !recoge && (
            <div className="fn-g fn-g2" data-fecha-tentativa>
              <Campo label={t("Tentative date (optional)", "Fecha tentativa (opcional)")}>
                <input type="date" data-campo="tentative_date" value={f.tentative_date} min={minFechaDeEntrega()} max={maxFechaDeEntrega()} onChange={(e) => setFac("tentative_date", e.target.value)} />
              </Campo>
              <div className="hint" style={{ alignSelf: "center", margin: 0, fontSize: 12 }}>{t("Only informs: it does not schedule, nor count for the daily quota or routes. You pick the real date when the material arrives.",
                "Solo informa: no programa ni cuenta para el cupo ni las rutas. La fecha real se elige cuando llega el material.")}</div>
            </div>
          )}
          {!esSO && (
            <>
              <div className="fn-g fn-g2">
                {fac("delivery_date", t("Delivery date (empty = pending date)", "Fecha de entrega (vacía = fecha pendiente)"), "date")}
                <WindowSel val={f.delivery_windows} fecha={f.delivery_date} on={(v) => setFac("delivery_windows", v)} t={t} />
              </div>
              {f.delivery_date && <CupoDeDias fecha={f.delivery_date} rol={me.role} es={lang === "es"} onElige={(v) => setFac("delivery_date", v)} orden={{ pickup_name: f.pickup_name, store: f.store }} />}
            </>
          )}
          <div className="fn-g fn-g3">
            <AccountCombo req val={f.account} on={eligeCuenta} options={opciones.map((o) => o.nombre)} invalid={marca(faltaF.has("account"))} t={t}
              marca={(o) => (origen.get(o) === "fuera" ? t("not in Customers", "no está en Clientes") : origen.get(o) === "interna" ? t("internal store", "tienda interna") : null)}
              fija={{ valor: CUENTA_DE_MOSTRADOR, etiqueta: t(CUENTA_DE_MOSTRADOR_EN, CUENTA_DE_MOSTRADOR) }} placeholder={t("Select account…", "Seleccione cuenta…")} />
            {fac("contact", t("Contact name", "Nombre de contacto"))}
            {fac("delivery_phone", t("Phone number", "Número de teléfono"), "tel")}
          </div>
          <div className={recoge ? "fn-g fn-g2" : "fn-g fn-g-tarifa"}>
            {lista(t("Store sold from", "Vendido desde"), f.store, (v) => { setFac("store", v); setTiendaVende(v); }, reqF.has("store"), marca(faltaF.has("store")))}
            {!recoge && fac("delivery_fee", t("Delivery fee ($)", "Costo de entrega ($)"), "number")}
            {fac("est_pallets", t("Total Pallets", "Pallets totales"), "number")}
          </div>
          <AvisoDeTiendaSinAcceso yo={me} orden={f} t={t} />
          {!recoge && f.delivery_address.trim() && (
            <div className="fn-tarifa" data-tarifa>
              <PastillaDeZona zona={zona} t={t}>
                {zona.city && <span className="hint" style={{ margin: 0 }}>{zona.city}</span>}
                {zona.miles != null && <span className="hint" style={{ margin: 0 }}>· {zona.miles} mi</span>}
              </PastillaDeZona>
              {(sugerida.list != null || sugerida.discount != null)
                ? <BotonesDeTarifa tarifa={f.delivery_fee === "" ? null : Number(f.delivery_fee)} list={sugerida.list} discount={descuento} descontada={f.fee_discounted}
                    alDescontar={(v) => setFac("fee_discounted", v)} elegir={(v) => setFac("delivery_fee", v == null ? "" : String(v))} t={t} />
                : <div className="hint">{t("Go back to the first screen to calculate the route and price it by miles.", "Vuelva a la primera pantalla para calcular la ruta y cotizar por millas.")}</div>}
            </div>
          )}
          {recoge ? <RecogeEnLaTienda tienda={miTienda} direccion={direccionDe(miTienda)} t={t} /> : (<>
          <div className="fn-g fn-g2">
            {lista(t("Pickup warehouse", "Almacén de recolección"), f.pickup_name, (v) => setF((p) => ({ ...p, pickup_name: v, pickup_address: direccionDe(v) })), true, marca(faltaF.has("pickup_name")))}
            {fac("pickup_address", t("Pickup Address", "Dirección de recolección"))}
            {fac("delivery_name", t("Dropoff name", "Nombre de destino"))}
            <AddressInput label={t("Dropoff Address", "Dirección de destino") + (reqF.has("delivery_address") ? " *" : "")} value={f.delivery_address}
              onChange={(v) => setF((p) => ({ ...p, delivery_address: v, ...(p.pin_source === "geocoded" ? { pin: null, pin_source: null } : {}) }))} invalid={marca(faltaF.has("delivery_address"))} />
          </div>
          <PinDelMapa pin={f.pin} fuente={f.pin_source} abierto={verMapa} setAbierto={setVerMapa} tiendas={marcadores}
            onPin={(p) => setF((x) => ({ ...x, pin: p, pin_source: p ? "manual" : null }))} t={t} />
          </>)}
          <Campo label={t("Notes", "Notas")}><textarea value={f.notes} onChange={(e) => setFac("notes", e.target.value)} rows={2} /></Campo>
        </div>
      </section>

      {/* ---------- 2 · ÓRDENES DE VENTA ---------- */}
      {esSO && (
        <section className="fn-bloque" data-bloque="ordenes-de-venta">
          <div className="fn-cab"><span>{t("2 · Sales orders", "2 · Órdenes de venta")}</span><span className="fn-cab-nota">{t("one per store the material comes from", "una por tienda de donde viene el material")}</span></div>
          <div className="fn-cuerpo">
            <div className="fn-tabs" role="tablist">
              {pestanas.map((p, i) => (
                <button key={i} type="button" role="tab" aria-selected={i === activa} className={"btn btn-sm" + (i === activa ? " btn-primary" : "")} onClick={() => setActiva(i)}>
                  SO{i + 1}{p.so_num.trim() ? ": " + p.so_num.trim() : ""}{problemasSO.some((x) => x.indice === i) ? " ⚠" : ""}
                </button>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setPestanas((ps) => [...ps, pestanaVacia()]); setActiva(pestanas.length); }}>+ {t("Add SO", "Agregar SO")}</button>
              {pestanas.length > 1 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setPestanas((ps) => ps.filter((_, i) => i !== activa)); setActiva(0); }}>− {t("Remove SO" + (activa + 1), "Quitar SO" + (activa + 1))}</button>
              )}
            </div>
            <div className="fn-g fn-g-fecha">
              {soCampo("delivery_date", t("Arrival date (office)", "Fecha de llegada (oficina)"), "date")}
              {soCampo("est_pallets", t("Pending Pallets", "Pallets pendientes"), "number")}
            </div>
            {so.delivery_date && <CupoDeDias fecha={so.delivery_date} rol={me.role} es={lang === "es"} onElige={(v) => setSO("delivery_date", v)} orden={{ pickup_name: so.pickup_name, store: so.store }} />}
            <div className="fn-g fn-g2">
              {soCampo("so_num", "SO #")}
              {soCampo("po2", t("PO # (office)", "PO # (oficina)"))}
              {lista(t("Store sold from", "Vendido desde"), so.store, (v) => setSO("store", v), true, marca(faltaSO.has("store")) || !!problemaDe("store"), notaSO("store"))}
              {soCampo("invoice_num", t("Store Sold From Invoice #", "Factura # de la tienda vendedora"))}
              {lista(t("Pickup warehouse", "Almacén de recolección"), so.pickup_name, (v) => setPestanas((ps) => ps.map((s, i) => (i === activa ? { ...s, pickup_name: v, pickup_address: direccionDe(v) } : s))), true, marca(faltaSO.has("pickup_name")) || !!problemaDe("pickup_name"), notaSO("pickup_name"))}
              {soCampo("pickup_address", t("Pickup Address", "Dirección de recolección"))}
              <Campo label={t("Dropoff name", "Nombre de destino")}><input value={miTienda} disabled /></Campo>
              <Campo label={t("Address (auto: your store)", "Dirección (automática: su tienda)")}><input value={direccionDe(miTienda)} disabled /></Campo>
            </div>
            <div className="hint" data-oficina-so>🏢 {t("The office creates the Intertienda: it puts the PO # and the arrival date before approving this SO. You don't need them.",
              "La Intertienda la hace la oficina: pone el PO # y la fecha de llegada antes de aprobar esta SO. Usted no los necesita.")}</div>
            <div className="hint" data-pin-so>📍 {t("Map pin: your store's location (automatic).", "Pin en el mapa: la ubicación de su tienda (automático).")}</div>
            <Campo label={t("Notes", "Notas")}><textarea value={so.notes} onChange={(e) => setSO("notes", e.target.value)} rows={2} /></Campo>
          </div>
        </section>
      )}
      {esSO && (
        <div className="hint" data-espera-so>
          {recoge ? t("3 · When all sales orders arrive at the store, the order is ready for the customer to pick up. The invoice # goes in by the time they take it.",
            "3 · Cuando lleguen a la tienda todas las órdenes de venta, la orden queda lista para que el cliente la recoja. La factura # va a más tardar al entregársela.")
          : t("3 · When all sales orders arrive at the store, the invoice # becomes required and you choose the customer's delivery date and window (in the saved order).",
            "3 · Cuando lleguen a la tienda todas las órdenes de venta, la factura # pasa a ser obligatoria y se elige la fecha y ventana de entrega al cliente (en la orden guardada).")}
        </div>
      )}

      {/* Lo que falta, abajo y plegado, como en la ficha de siempre; se abre solo cuando para el envío (dueño, 2026-12-28). */}
      {faltantes.length > 0 && (
        <details className="card" data-faltan open={faltanAbierto} onToggle={(e) => setFaltanAbierto(e.currentTarget.open)} style={{ marginTop: 10, marginBottom: 0, background: "var(--red-tint)", borderColor: "var(--red)" }}>
          <summary style={{ cursor: "pointer", color: "var(--red)", fontWeight: 700 }}>{t("Still missing", "Faltan")} ({faltantes.length})</summary>
          <ul style={{ margin: "6px 0 0 18px", fontSize: 12.5, lineHeight: 1.5 }}>
            {faltantes.map((x) => <li key={x.en}>{t(x.en, x.es)}</li>)}
          </ul>
        </details>
      )}

      <div className="fn-acciones">
        <button type="button" className="btn" onClick={onClose}>{t("Cancel", "Cancelar")}</button>
        <button type="button" className="btn btn-primary" disabled={guardando} onClick={() => void guardar()}>
          {guardando ? t("Saving…", "Guardando…") : t("Submit for approval", "Enviar a aprobación")}
        </button>
      </div>
    </div>
  );
}

/** Dónde la recoge el cliente (474): la tienda a donde llegan las SO. No se elige aquí. */
function RecogeEnLaTienda({ tienda, direccion, t }: { tienda: string; direccion: string; t: (en: string, es: string) => string }) {
  return (
    <div className="hint" data-recoge-en-tienda style={{ marginBottom: 8 }}>
      🏬 {t("The customer picks it up at", "El cliente la recoge en")} <b>{tienda || "—"}</b>{direccion ? ` · ${direccion}` : ""}. {t("No delivery address, date or fee.", "Sin dirección, fecha ni costo de entrega.")}
    </div>
  );
}

function Campo({ label, req, invalido, children }: { label: string; req?: boolean; invalido?: boolean; children: React.ReactNode }) {
  return (
    <div className="field" data-invalido={invalido ? "" : undefined}>
      <label>{label}{req && <span className="req-star"> *</span>}</label>
      {children}
    </div>
  );
}

/** «Map pin»: el punto exacto soltando un pin en el mapa, como en la ficha de siempre (la dirección se ubica sola al guardar). */
function PinDelMapa({ pin, fuente, abierto, setAbierto, tiendas, onPin, t }: {
  pin: [number, number] | null; fuente: "manual" | "geocoded" | null; abierto: boolean; setAbierto: (v: boolean) => void;
  tiendas: ReturnType<typeof useStoreMarkers>; onPin: (p: [number, number] | null) => void; t: (en: string, es: string) => string;
}) {
  return (
    <div data-pin>
      <div className="fn-pin">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(!abierto)}>📍 {t("Map pin", "Pin en el mapa")}</button>
        {pin && <span className="hint" style={{ margin: 0 }}>{fuente === "manual" ? t("Exact pin set — the driver navigates straight to it.", "Pin exacto marcado — el chofer navega directo a él.") : t("Location found from the address.", "Ubicación encontrada a partir de la dirección.")}</span>}
        {pin && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPin(null)}>{t("Clear pin", "Quitar pin")}</button>}
      </div>
      {abierto && (
        <div className="card" style={{ margin: "6px 0 10px" }}>
          <div className="hint" style={{ marginBottom: 6 }}>{t("Right-click (or tap) the map to drop the pin.", "Clic derecho (o toque) en el mapa para marcar el pin.")}</div>
          <MapView pickable zone={LOCAL_LATLNG} stores={tiendas} pickedPoint={pin} center={pin ?? undefined} zoom={pin ? 16 : undefined} onPick={(lat, lng) => onPin([lat, lng])} height={260} />
        </div>
      )}
    </div>
  );
}

/**
 * En la ficha de una factura con SO (377), ya guardada: «2 · Órdenes de venta» con su etapa, y «3 · Factura al llegar»
 * (junta 2026-12-04). Hasta que TODAS las SO lleguen a la tienda el tercer bloque está cerrado; al llegar sale «Arrived» y
 * pide Invoice #, fecha y ventana (con el cupo por día); solo entonces se agenda la entrega al cliente.
 */
export function OrdenesDeVentaDeLaFactura({ factura, todas, me, campos }: { factura: Delivery; todas: readonly Delivery[]; me: Profile; campos: CamposDeLaFicha }) {
  const { Txt, WindowSel } = campos;
  const { t, lang } = usePrefs();
  const { updateDelivery, setStage, notify, pushNotifs, users, settings } = useData();
  const ventas = ordenesDeVentaDe(todas, factura.id);
  const llegada = estadoDeLlegada(factura, todas);
  const [v, setV] = useState({ invoice_num: factura.invoice_num ?? "", delivery_date: factura.delivery_date ?? "", delivery_windows: ventanaPorDefecto(factura.delivery_date, factura.delivery_windows) });
  const [intento, setIntento] = useState(false);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { setV({ invoice_num: factura.invoice_num ?? "", delivery_date: factura.delivery_date ?? "", delivery_windows: ventanaPorDefecto(factura.delivery_date, factura.delivery_windows) }); }, [factura.invoice_num, factura.delivery_date, factura.delivery_windows]);
  // Al elegir la fecha del tercer paso, la ventana sigue a la fecha (8:30-5:30 o la de sábado), sin pisar una elegida a mano.
  useEffect(() => {
    setV((p) => { const w = ventanaPorDefecto(p.delivery_date, p.delivery_windows); return w === p.delivery_windows ? p : { ...p, delivery_windows: w }; });
  }, [v.delivery_date]);
  if (!ventas.length) return null;
  const recoge = recogeElCliente(factura);
  const espera = porQueNoSeAgenda(factura, todas);
  const falta = recoge ? [] : faltaParaAgendarAlLlegar(v);
  // Junta 2026-12-16: el Invoice # del tercer paso tampoco puede ser una SO (ni el SO # de alguna de sus órdenes de venta).
  const malV = problemaDeNumeroDeFactura(v.invoice_num, { antes: factura.invoice_num ?? "", soDeLaOrden: ventas.find((s) => pareceSalesOrder(v.invoice_num, s.so_num))?.so_num ?? factura.so_num });
  const puedeEditar = me.role !== "driver" && me.role !== "warehouse" && factura.stage !== "delivered" && factura.stage !== "canceled";
  const guardar = async () => {
    setIntento(true);
    if (falta.length) { notify(t("Missing: " + falta.map((x) => x.en).join(", "), "Falta: " + falta.map((x) => x.es).join(", "))); return; }
    if (malV) { notify(t(malV.en, malV.es)); return; }
    setGuardando(true);
    const ok = await updateDelivery(factura.id, { invoice_num: v.invoice_num.trim(), delivery_windows: v.delivery_windows, delivery_date: v.delivery_date });
    // La factura que esperaba en borrador (las de antes de la 392) se envía a aprobación ahora que tiene número. Una en
    // Pending Material ya pasó sola a Programmed al llegar el material: aquí solo se agenda.
    const enviada = ok && (factura.stage === "draft" || factura.stage === "rejected") ? await setStage(factura.id, "pending") : ok;
    // Si volvió a Pending Approval al llegar el material y la hizo la oficina, agendarla aquí la completa: queda aprobada.
    const extra = ok ? aprobacionAlGuardar({ yo: me, rolDelCreador: users.find((u) => u.id === factura.created_by)?.role, antes: factura, cuentas: settings.accounts, reglas: settings.order_type_rules, tiendas: settings.stores,
      guardado: { invoice_num: v.invoice_num.trim(), delivery_windows: v.delivery_windows, delivery_date: v.delivery_date } }) : null;
    if (extra) await setStage(factura.id, "approved", undefined, extra);
    setGuardando(false);
    // Igual que la ficha de siempre: al agendar (recibe fecha) o al enviar el borrador, la misma función de avisos.
    if (ok && enviada !== false) {
      const despues = { ...factura, invoice_num: v.invoice_num.trim(), delivery_windows: v.delivery_windows, delivery_date: v.delivery_date,
        stage: factura.stage === "draft" || factura.stage === "rejected" ? "pending" : factura.stage } as Delivery;
      void pushNotifs(avisosAlGuardarOrden({ antes: factura, despues, descuento: null, users, actorId: me.id, tiendas: settings.stores }));
    }
    if (ok && enviada !== false) notify(t("Customer delivery scheduled" + (factura.stage === "draft" ? " and sent for approval." : "."), "Entrega al cliente agendada" + (factura.stage === "draft" ? " y enviada a aprobación." : ".")));
  };
  // La que recoge el cliente (474) no se agenda: aquí solo se le pone el Invoice #.
  const guardaFactura = async () => {
    if (malV) { notify(t(malV.en, malV.es)); return; }
    if (!v.invoice_num.trim()) { notify(t("Enter the invoice #.", "Ponga el número de factura.")); return; }
    setGuardando(true);
    const guardado = { invoice_num: v.invoice_num.trim() };
    const ok = await updateDelivery(factura.id, guardado);
    const extra = ok ? aprobacionAlGuardar({ yo: me, rolDelCreador: users.find((u) => u.id === factura.created_by)?.role, antes: factura, cuentas: settings.accounts, reglas: settings.order_type_rules, tiendas: settings.stores, guardado }) : null;
    if (extra) await setStage(factura.id, "approved", undefined, extra);
    setGuardando(false);
    if (ok) notify(t("Invoice # saved.", "Factura # guardada."));
  };
  const rojo = (k: string) => intento && falta.some((x) => x.en.toLowerCase().startsWith(k));
  // Fecha tentativa (SOP 2026-12-10): se cambia mientras espera el material; al llegar, es la sugerencia para agendar.
  const tentativa = (factura.tentative_date ?? "").slice(0, 10);
  const cambiaTentativa = async (x: string) => { await updateDelivery(factura.id, { tentative_date: x || null }); };
  return (
    <div data-ordenes-de-venta>
      {!recoge && <section className="fn-bloque" data-bloque="fecha-tentativa">
        <div className="fn-cab"><span>{t("Tentative date", "Fecha tentativa")}</span><span className="fn-cab-nota">{t("informative only: not scheduled", "solo informa: no programa")}</span></div>
        <div className="fn-cuerpo">
          {puedeEditar && !llegada.llegaron
            ? <input type="date" data-campo="tentative_date" defaultValue={tentativa} key={tentativa} min={minFechaDeEntrega()} max={maxFechaDeEntrega()} onBlur={(e) => { if (e.target.value !== tentativa) void cambiaTentativa(e.target.value); }} style={{ maxWidth: 200 }} />
            : <span data-tentativa-valor>{tentativa || "—"}</span>}
        </div>
      </section>}
      <section className="fn-bloque" data-bloque="ordenes-de-venta">
        <div className="fn-cab"><span>{t("2 · Sales orders", "2 · Órdenes de venta")}</span><span className="fn-cab-nota">{llegada.llegadas}/{llegada.total} {t("at the store", "en la tienda")}</span></div>
        <div className="fn-cuerpo">
          {ventas.map((s) => (
            <div key={s.id} className="detail-row" data-so={s.sales_order_tab ?? ""}>
              <span className="dk">SO{s.sales_order_tab ?? "?"} · #{s.order_code ?? s.order_no}{s.so_num ? " · SO# " + s.so_num : ""}{s.po2 ? " · PO# " + s.po2 : ""}</span>
              <span className="dv">{s.pickup_name ?? "—"} → {s.delivery_name ?? "—"}{s.delivery_date ? " · " + s.delivery_date : ""}{s.est_pallets != null ? " · " + s.est_pallets + " pl" : ""} · <b>{stageLabel(s.stage, lang === "es" ? "es" : "en")}</b>{s.delivery_notes ? " · " + s.delivery_notes : ""}</span>
            </div>
          ))}
        </div>
      </section>
      <section className={"fn-bloque" + (llegada.llegaron || recoge ? "" : " fn-cerrado")} data-bloque="factura-al-llegar">
        <div className="fn-cab">
          <span>{recoge ? t("3 · Customer pickup", "3 · Recoge el cliente") : t("3 · Invoice (on arrival)", "3 · Factura (al llegar)")}</span>
          {llegada.llegaron
            ? <span className="fn-llego" data-arrived>✓ {t("Arrived", "Llegó")}</span>
            : <span className="fn-cab-nota">{t("waiting for the sales orders", "esperando las órdenes de venta")}</span>}
        </div>
        <div className="fn-cuerpo">
          {recoge ? (
            <>
              <div className="hint" data-listo-para-recoger>
                {factura.stage === "delivered" ? t("The customer already picked it up.", "El cliente ya la recogió.")
                  : factura.stage === "canceled" ? t("Canceled.", "Cancelada.")
                  : llegada.llegaron ? t(`The material is at ${factura.pickup_name || factura.store || "the store"}: ready for the customer to pick up.`, `El material ya está en ${factura.pickup_name || factura.store || "la tienda"}: listo para que el cliente lo recoja.`)
                  : t("When all its sales orders arrive at the store, it is ready for the customer to pick up.", "Cuando lleguen a la tienda todas sus órdenes de venta, queda lista para que el cliente la recoja.")}
              </div>
              {!(factura.invoice_num ?? "").trim() && puedeEditar && (
                <fieldset disabled={guardando} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                  <div className="fn-g fn-g2">
                    <Campo label={t("Invoice # (by the time they take it)", "Factura # (a más tardar al entregársela)")} invalido={!!malV}>
                      <input className={malV ? "invalid" : ""} data-factura-de-la-recogida value={v.invoice_num} onChange={(e) => setV((p) => ({ ...p, invoice_num: e.target.value }))} />
                      {malV && <div className="hint" data-factura-es-so style={{ color: "var(--red, #b91c1c)", fontWeight: 600 }}>⚠ {t(malV.en, malV.es)}</div>}
                    </Campo>
                  </div>
                  <div className="fn-acciones">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void guardaFactura()} data-guardar-factura>
                      {guardando ? t("Saving…", "Guardando…") : t("Save invoice #", "Guardar factura #")}
                    </button>
                  </div>
                </fieldset>
              )}
            </>
          ) : (<>
          {espera && <div className="hint">{espera[lang === "es" ? "es" : "en"]}</div>}
          {llegada.llegaron && tentativa && !v.delivery_date && puedeEditar && (
            <div className="hint" data-sugerencia-tentativa>
              {t("Suggested: the tentative date ", "Sugerencia: la fecha tentativa ")}<b>{tentativa}</b>{" "}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setV((p) => ({ ...p, delivery_date: tentativa }))}>{t("Use it", "Usarla")}</button>
            </div>
          )}
          <fieldset disabled={!llegada.llegaron || !puedeEditar || guardando} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <div className="fn-g fn-g2">
              <Campo label={t("Invoice #", "Factura #")} req invalido={rojo("invoice") || !!malV}>
                <input className={rojo("invoice") || malV ? "invalid" : ""} value={v.invoice_num} onChange={(e) => setV((p) => ({ ...p, invoice_num: e.target.value }))} />
                {malV && <div className="hint" data-factura-es-so style={{ color: "var(--red, #b91c1c)", fontWeight: 600 }}>⚠ {t(malV.en, malV.es)}</div>}
              </Campo>
              <div />
              <Txt label={t("Delivery date", "Fecha de entrega") + " *"} type="date" val={v.delivery_date} on={(x) => setV((p) => ({ ...p, delivery_date: x }))} invalid={rojo("delivery date")} min={minFechaDeEntrega()} max={maxFechaDeEntrega()} />
              <WindowSel req val={v.delivery_windows} fecha={v.delivery_date} on={(x) => setV((p) => ({ ...p, delivery_windows: x }))} invalid={rojo("delivery time")} t={t} />
            </div>
            {llegada.llegaron && <CupoDeDias fecha={v.delivery_date || null} excluir={factura.id} rol={me.role} es={lang === "es"} onElige={(x) => setV((p) => ({ ...p, delivery_date: x }))} orden={factura} />}
            {puedeEditar && (
              <div className="fn-acciones">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void guardar()} data-agendar-factura>
                  {guardando ? t("Saving…", "Guardando…") : t("Schedule customer delivery", "Agendar entrega al cliente")}
                </button>
              </div>
            )}
          </fieldset>
          </>)}
        </div>
      </section>
    </div>
  );
}

/** «SO1 de factura 12345» (SOP 2026-12-10): junto al número de una SO, en la lista y en la ficha. Nada si no es una SO. */
export function EtiquetaDeSO({ d, todas, lang, style }: { d: Pick<Delivery, "sales_order_of" | "sales_order_tab">; todas: readonly Delivery[]; lang: "en" | "es"; style?: React.CSSProperties }) {
  const e = etiquetaDeLaSO(d, todas);
  if (!e) return null;
  return <span className="sema" data-so-de-factura style={{ background: "var(--bg-soft, #eef2f7)", color: "var(--text, #1f2937)", fontWeight: 600, display: "inline-block", maxWidth: "100%", whiteSpace: "normal", lineHeight: 1.25, ...style }}>{e[lang]}</span>;
}
