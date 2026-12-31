import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mkDelivery } from "@/lib/__fixtures";
import { cargaDe, cargasAlGuardar, COLUMNAS_PROPIAS_DE_LA_CARGA, etapaDeLaFamilia, hermanasDe, sePuedenJuntar, sePuedePartir } from "@/lib/cargas-partidas";
import { codeLabel } from "@/lib/order-code";
import { nombreDeLaOrden, orderLabel } from "@/lib/utils";
import { etiquetaDeOrden, facturaYId } from "@/lib/route-plan/etiqueta";
import { nombreEnElMapa } from "@/lib/gestor/nombre-en-el-mapa";
import { textoQueAbreLaOrden } from "@/lib/valores-del-gestor";
import { etiquetaDeLaOrden } from "@/lib/tomar-orden";
import { tratoDeOrden } from "@/lib/customers/tratos";
import { filasDeLaFoto } from "@/lib/foto-de-la-ruta";
import { coincideConLaBusqueda } from "@/lib/ordenes-visibles";
import { coincideConLaBusqueda as coincideEnElGestor } from "@/lib/ordenes-del-dia";
import { notificationsForStage } from "@/lib/notifications";
import { COLUMNAS_OPCIONALES_DE_LA_LISTA } from "@/lib/columnas-de-la-lista";
import type { Delivery, NamedLocation, Profile } from "@/lib/types";
import { decidirAviso } from "@/lib/avisos-cliente";
import { claseDeLaOrden } from "@/lib/route-plan/celdas-del-plan";
import { faltaLaCuenta } from "@/lib/cuenta-obligatoria";
import { tipoDeClienteDeLaOrden } from "@/lib/customer-type";
import {
  alActivar, alDeshacer, avisosDeRelevo, entraEnElCamion, esPasoDeRelevo, estadoDelRelevo, etiquetaDeRelevo, mensajeDeEspera, mensajeDelRelevo, numeroConLetra,
  pasoAnterior, pasosDelRelevo, pasosParaVer, porQueNoSeActiva, porQueNoSeRecoge, primerDiaDelPasoB, problemaDelDiaDelPasoB, puedeGestionarRelevo,
  relevoParaElAviso, sePuedeDeshacer, textoDelEstado, textoDeRelevoParaBuscar, tiendasDeRelevo, notaDelRelevoYaRecogido, TEXTO_NO_SE_ACTIVA,
  estadoDelPasoAnterior, TEXTO_DEL_PASO_ANTERIOR,
} from "./relevo";
import { esIntertiendaCliente } from "./intertienda-cliente";

/**
 * TRANSFERENCIA POR RELEVO (D-898, migración 256). El dueño, 2026-11-05: una intertienda McAllen → Brownsville que Julio
 * lleva de McAllen a Weslaco y, más tarde, Max de Weslaco a Brownsville; los pasos se llaman «Tr-1111-a» y «Tr-1111-b».
 *
 * Aquí: cómo se nombran (y que una carga partida de las de siempre sigue siendo «1111a»), qué se escribe al activar, la
 * regla del orden (el b no se recoge antes de que el a esté entregado), deshacer, quién puede, el estado de la orden
 * entera, los avisos al planificar, la búsqueda, y que el SQL de la 256 dice lo mismo.
 */

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").replace(/\r\n/g, "\n");
const t = (en: string, _es: string) => en;

const TIENDAS: NamedLocation[] = [
  { name: "RDZ McAllen", address: "1 Main St, McAllen, TX", lat: 26.2, lng: -98.23 },
  { name: "RDZ Weslaco", address: "2 Texas Blvd, Weslaco, TX", lat: 26.16, lng: -97.99 },
  { name: "RDZ Brownsville", address: "3 Boca Chica, Brownsville, TX", lat: 25.9, lng: -97.5 },
  { name: "RDZ Pharr", address: "4 Cage Blvd, Pharr, TX" },
];

/** La intertienda del ejemplo: McAllen → Brownsville, aprobada, 6 pallets. */
const intertienda = (over: Partial<Delivery> = {}): Delivery => mkDelivery({
  id: "madre", order_no: 1111, order_code: "FV111", order_type: "Intertienda", stage: "approved",
  store: "RDZ McAllen", pickup_name: "RDZ McAllen", pickup_address: "1 Main St, McAllen, TX",
  delivery_name: "RDZ Brownsville", delivery_address: "3 Boca Chica, Brownsville, TX", delivery_lat: 25.9, delivery_lng: -97.5, delivery_pin_source: "geocoded",
  delivery_date: "2026-11-06", est_pallets: 6, delivery_fee: 40, assigned_driver: "Ines Prueba", route_seq: 2, pickup_seq: 1.5, po2: "PO-9", invoice_num: "170059",
  ...over,
});

/** El relevo ya activado por Weslaco: [paso a, paso b]. */
function relevo(over: { a?: Partial<Delivery>; b?: Partial<Delivery>; fecha?: string } = {}): [Delivery, Delivery] {
  const madre = intertienda();
  const r = alActivar(madre, TIENDAS[1], over.fecha ?? "2026-11-06", { id: "paso-b", ahora: "2026-11-05T15:00:00.000Z", creador: "logi" })!;
  return [{ ...madre, ...r.madre, ...over.a }, { ...r.paso, ...over.b }];
}

describe("cómo se nombra: «Tr-1111-a» para un paso de relevo, «1111a» para una carga partida", () => {
  it("la regla de formato", () => {
    expect(etiquetaDeRelevo("1111", "a")).toBe("Tr-1111-a");
    expect(numeroConLetra("1111", { order_suffix: "b", relay_step: 2 })).toBe("Tr-1111-b");
    expect(numeroConLetra("1111", { order_suffix: "b", relay_step: null })).toBe("1111b");
    expect(numeroConLetra("1111", { order_suffix: "b" })).toBe("1111b");
    expect(numeroConLetra("1111", { order_suffix: null })).toBe("1111");
    // El dato admite más pasos: c, d.
    expect(numeroConLetra("1111", { order_suffix: "c", relay_step: 3 })).toBe("Tr-1111-c");
    expect(numeroConLetra("1111", { relay_step: 4 })).toBe("Tr-1111-d");
  });

  it("`orderLabel` y `codeLabel`, que son la base de todo lo que pinta un número de orden", () => {
    const [a, b] = relevo();
    expect(orderLabel(a)).toBe("Tr-FV111-a");
    expect(orderLabel(b)).toBe("Tr-FV111-b");
    expect(codeLabel(b)).toBe("Tr-FV111-b");
    expect(orderLabel({ order_no: 1111, order_code: null, order_suffix: "a", relay_step: 1 })).toBe("Tr-1111-a");
    // Una carga partida de las de siempre (D-452) NO cambia.
    expect(orderLabel({ order_no: 1111, order_code: "FV111", order_suffix: "a" })).toBe("FV111a");
    expect(orderLabel({ order_no: 1111, order_code: "FV111", order_suffix: "b", relay_step: null })).toBe("FV111b");
    expect(orderLabel({ order_no: 1111, order_code: "FV111", order_suffix: null })).toBe("FV111");
    expect(codeLabel({ order_code: "FV111", order_suffix: "a" })).toBe("FV111a");
  });

  it("donde lo que nombra la orden es la FACTURA (el Gestor, el mapa, «Mi ruta», la hoja de la ruta): «Tr-170059-a»", () => {
    const [a, b] = relevo();
    expect(facturaYId(a)).toMatchObject({ principal: "Tr-170059-a", id: "#Tr-FV111-a", esFactura: true });
    expect(facturaYId({ ...b, invoice_num: null, po2: null })).toMatchObject({ principal: "#Tr-FV111-b", id: null, esFactura: false });
    expect(textoQueAbreLaOrden(b)).toEqual({ texto: "Tr-170059-b", esFactura: true });
    expect(nombreEnElMapa(a, t)).toBe("Tr-170059-a");
    expect(nombreEnElMapa({ ...a, invoice_num: null, po2: null }, t)).toBe("#Tr-FV111-a (no invoice)");
    expect(nombreDeLaOrden(b)).toBe("Tr-170059-b");
    expect(etiquetaDeOrden(a, false)).toBe("#Tr-FV111-a · Inv. 170059");
    expect(filasDeLaFoto([a, b]).map((f) => f.orden)).toEqual(["Tr-170059-a", "Tr-170059-b"]);
    // Y las de siempre, igual que antes.
    const carga = mkDelivery({ order_no: 7, order_code: "FV007", order_suffix: "a", invoice_num: "555" });
    expect(facturaYId(carga)).toEqual({ principal: "555", id: "#FV007a", esFactura: true, tipo: "factura" });
    expect(textoQueAbreLaOrden(carga)).toEqual({ texto: "555", esFactura: true });
    expect(nombreDeLaOrden(carga)).toBe("555");
    expect(nombreDeLaOrden({ ...carga, invoice_num: null })).toBe("#FV007a");
    expect(filasDeLaFoto([carga])[0].orden).toBe("555");
  });

  it("el chofer que toma una orden ajena y el historial del cliente también", () => {
    expect(etiquetaDeLaOrden({ order_no: 1111, order_suffix: "b", relay_step: 2, invoice_num: "170059" })).toBe("#Tr-1111-b · INV 170059");
    expect(etiquetaDeLaOrden({ order_no: 1111, order_suffix: "b", invoice_num: null })).toBe("#1111b");
    expect(tratoDeOrden({ id: "x", order_code: "FV111", order_suffix: "a", relay_step: 1 }).numero).toBe("Tr-FV111-a");
    expect(tratoDeOrden({ id: "x", order_code: "FV111", order_suffix: "a" }).numero).toBe("FV111a");
  });

  it("un paso de relevo NO es «carga 1 de 2»; dos cargas partidas lo siguen siendo", () => {
    const [a, b] = relevo();
    expect(cargaDe(a, hermanasDe([a, b], a))).toBeNull();
    const x = mkDelivery({ id: "x", order_no: 5, order_suffix: "a" }), y = mkDelivery({ id: "y", order_no: 5, order_suffix: "b" });
    expect(cargaDe(y, hermanasDe([x, y], y))).toEqual({ numero: 2, de: 2 });
  });
});

describe("activar: la orden pasa a ser el paso a y nace el paso b", () => {
  it("el ejemplo del dueño: McAllen → Weslaco (a) y Weslaco → Brownsville (b)", () => {
    const madre = intertienda();
    const r = alActivar(madre, TIENDAS[1], "2026-11-09", { id: "paso-b", ahora: "2026-11-05T15:00:00.000Z", creador: "logi" })!;
    // El paso a es la MISMA fila: conserva chofer, día, puesto, tarifa y pallets; solo cambia a dónde va.
    expect(r.madre).toMatchObject({ order_suffix: "a", relay_step: 1, delivery_name: "RDZ Weslaco", delivery_address: "2 Texas Blvd, Weslaco, TX", delivery_lat: 26.16, delivery_lng: -97.99, delivery_pin_source: "geocoded" });
    expect(Object.keys(r.madre)).not.toContain("assigned_driver");
    expect(Object.keys(r.madre)).not.toContain("delivery_date");
    // El paso b: de la tienda de relevo al destino FINAL, el día elegido, sin chofer ni puesto, listo, con TODOS los pallets.
    expect(r.paso).toMatchObject({
      id: "paso-b", order_no: 1111, order_code: "FV111", order_suffix: "b", relay_step: 2, stage: "ready",
      pickup_name: "RDZ Weslaco", pickup_address: "2 Texas Blvd, Weslaco, TX",
      delivery_name: "RDZ Brownsville", delivery_address: "3 Boca Chica, Brownsville, TX", delivery_lat: 25.9,
      delivery_date: "2026-11-09", assigned_driver: null, route_seq: null, pickup_seq: null,
      est_pallets: 6, store: "RDZ McAllen", po2: "PO-9", invoice_num: "170059", order_type: "Intertienda", created_by: "logi",
    });
    // La tarifa, solo en el paso a: ningún total la suma dos veces.
    expect(r.paso.delivery_fee).toBeNull();
    expect(r.paso.delivery_notes).toContain("Relay transfer Tr-FV111-b: RDZ Weslaco → RDZ Brownsville.");
  });

  it("una tienda sin punto verificado deja el destino sin punto (se geocodifica después), y la tienda tiene que ser OTRA", () => {
    const madre = intertienda();
    expect(alActivar(madre, TIENDAS[3], "2026-11-06", { id: "b", ahora: "x", creador: null })!.madre).toMatchObject({ delivery_lat: null, delivery_lng: null, delivery_pin_source: null });
    expect(alActivar(madre, TIENDAS[0], "2026-11-06", { id: "b", ahora: "x", creador: null })).toBeNull();   // el origen
    expect(alActivar(madre, TIENDAS[2], "2026-11-06", { id: "b", ahora: "x", creador: null })).toBeNull();   // el destino
    expect(tiendasDeRelevo(madre, TIENDAS).map((s) => s.name)).toEqual(["RDZ Weslaco", "RDZ Pharr"]);
  });

  it("la tienda dueña vale de relevo si no es el origen ni el destino (475); sin recogida, cuenta como origen", () => {
    const dePharr = { ...intertienda(), store: "RDZ Pharr", pickup_name: "RDZ McAllen", delivery_name: "RDZ Weslaco" };
    const pharr = TIENDAS.find((s) => s.name === "RDZ Pharr")!;
    expect(tiendasDeRelevo(dePharr, TIENDAS).map((s) => s.name)).toEqual(["RDZ Brownsville", "RDZ Pharr"]);
    const r = alActivar(dePharr, pharr, "2026-11-06", { id: "b", ahora: "x", creador: null })!;
    expect(r.madre.delivery_name).toBe("RDZ Pharr");
    // Es un traslado de stock: pasar por la tienda dueña no lo vuelve una orden de venta.
    expect(esIntertiendaCliente({ ...dePharr, ...r.madre } as Delivery)).toBe(false);
    expect(esIntertiendaCliente({ ...dePharr, ...r.madre, order_type: "Customer" } as Delivery)).toBe(true);
    expect(tiendasDeRelevo({ ...dePharr, pickup_name: "" }, TIENDAS).map((s) => s.name)).not.toContain("RDZ Pharr");
    expect(alActivar({ ...dePharr, pickup_name: "" }, pharr, "2026-11-06", { id: "b", ahora: "x", creador: null })).toBeNull();
  });

  it("qué orden lo admite: CUALQUIER tipo (también de cliente), aprobada, sin recoger, sin partir y sin relevo", () => {
    const d = intertienda();
    expect(porQueNoSeActiva(d, [d])).toBeNull();
    expect(porQueNoSeActiva({ ...d, stage: "ready" }, [d])).toBeNull();
    expect(porQueNoSeActiva({ ...d, order_type: "Transfer" }, [d])).toBeNull();
    expect(porQueNoSeActiva({ ...d, order_type: "Customer", delivery_name: "Juan Pérez" }, [d])).toBeNull();   // #1629: a un cliente
    expect(porQueNoSeActiva({ ...d, order_type: "Delivery", delivery_name: "A job site" }, [d])).toBeNull();
    for (const stage of ["draft", "pending", "delivered", "canceled"] as const) expect(porQueNoSeActiva({ ...d, stage }, [d])).toBe("etapa");
    // 321: ya recogida también (el paso a nace entregado en la tienda de relevo).
    expect(porQueNoSeActiva({ ...d, stage: "picked_up" }, [d])).toBeNull();
    expect(porQueNoSeActiva({ ...d, order_suffix: "a" }, [d, mkDelivery({ id: "otra", order_no: 1111, order_suffix: "b" })])).toBe("partida");
    const [a] = relevo();
    expect(porQueNoSeActiva(a, [a])).toBe("ya_es_relevo");
  });

  it("el día del paso b: el mismo día que el a o cualquier día futuro; por defecto, el mismo", () => {
    expect(primerDiaDelPasoB("2026-11-06", "2026-11-05")).toBe("2026-11-06");
    expect(primerDiaDelPasoB("2026-11-01", "2026-11-05")).toBe("2026-11-05");   // el a va atrasado: desde hoy
    expect(primerDiaDelPasoB(null, "2026-11-05")).toBe("2026-11-05");
    expect(problemaDelDiaDelPasoB("2026-11-06", "2026-11-06", "2026-11-05")).toBeNull();
    expect(problemaDelDiaDelPasoB("2026-11-20", "2026-11-06", "2026-11-05")).toBeNull();
    expect(problemaDelDiaDelPasoB("2026-11-05", "2026-11-06", "2026-11-05")).toBe("antes");
    expect(problemaDelDiaDelPasoB("2026-11-04", null, "2026-11-05")).toBe("antes");
    expect(problemaDelDiaDelPasoB("2026-11-08", "2026-11-06", "2026-11-05")).toBe("domingo");
    expect(problemaDelDiaDelPasoB("", "2026-11-06", "2026-11-05")).toBe("falta");
  });
});

describe("la regla del orden: el paso b no se recoge antes de que el a esté entregado en la tienda de relevo", () => {
  it("bloquea con un mensaje claro mientras el a no esté entregado, y deja pasar cuando lo está", () => {
    for (const stage of ["approved", "fulfilling", "ready", "picked_up", "canceled"] as const) {
      const [a, b] = relevo({ a: { stage } });
      const no = porQueNoSeRecoge(b, [a, b]);
      expect(no?.en).toBe("Not yet: transfer step Tr-FV111-a has not been delivered at RDZ Weslaco. This step can only be picked up after that.");
      expect(no?.es).toContain("el paso Tr-FV111-a de la transferencia no se ha entregado en RDZ Weslaco");
    }
    const [a, b] = relevo({ a: { stage: "delivered" } });
    expect(porQueNoSeRecoge(b, [a, b])).toBeNull();
  });

  it("al paso a no le afecta, ni a una orden normal, ni a una carga partida", () => {
    const [a, b] = relevo();
    expect(porQueNoSeRecoge(a, [a, b])).toBeNull();
    const x = mkDelivery({ id: "x", order_no: 5, order_suffix: "a", stage: "ready" }), y = mkDelivery({ id: "y", order_no: 5, order_suffix: "b", stage: "ready" });
    expect(porQueNoSeRecoge(y, [x, y])).toBeNull();
    expect(pasoAnterior([a, b], b)?.id).toBe("madre");
    expect(pasoAnterior([a, b], a)).toBeNull();
  });

  it("un chofer no ve el paso de otro chofer: aquí no se decide (lo decide la base) y su error se dice en claro", () => {
    const [, b] = relevo();
    expect(porQueNoSeRecoge(b, [b])).toBeNull();
    expect(mensajeDelRelevo("RELEVO_ORDEN: this transfer step cannot be picked up before the previous step is delivered at the relay store (previous step: ready)", "es"))
      .toBe("Todavía no: el paso anterior de la transferencia no se ha entregado en la tienda de relevo. Este paso solo se puede recoger después.");
    expect(mensajeDelRelevo("RELEVO_ORDEN_DESHACER: the next transfer step was already picked up", "en")).toContain("can't be undone");
    expect(mensajeDelRelevo("RELEVO_FORBIDDEN: only route planners", "en")).toContain("Only route planners");
    expect(mensajeDelRelevo("driver cannot move an order from ready to delivered", "en")).toBeNull();
  });

  it("qué escrituras frena: entrar en recogido o entregado desde antes (también el «entregar ya» de oficina)", () => {
    expect(entraEnElCamion("ready", "picked_up")).toBe(true);
    expect(entraEnElCamion("approved", "delivered")).toBe(true);
    expect(entraEnElCamion("picked_up", "delivered")).toBe(false);   // ya pasó la regla al recoger
    expect(entraEnElCamion("delivered", "picked_up")).toBe(false);   // deshacer una entrega
    expect(entraEnElCamion("approved", "ready")).toBe(false);
  });

  it("los dos proveedores de datos la aplican antes de escribir la etapa", () => {
    for (const f of ["src/lib/data-provider.tsx", "src/lib/local-data-provider.tsx"]) {
      const codigo = leer(f);
      expect(codigo).toMatch(/entraEnElCamion\(\w+\.stage, stage\)/);
      expect(codigo).toContain("porQueNoSeRecoge(");
    }
    expect(leer("src/lib/data-provider.tsx")).toContain("mensajeDelRelevo(error.message, lang)");
  });
});

describe("deshacer el relevo, mientras el paso b no haya salido", () => {
  it("vuelve a ser UNA orden con su destino final; el otro paso se borra", () => {
    const [a, b] = relevo({ b: { assigned_driver: "Max", delivery_date: "2026-11-09" } });
    expect(sePuedeDeshacer([a, b])).toBe(true);
    const r = alDeshacer([a, b])!;
    expect(r.id).toBe("madre");
    expect(r.borrar).toEqual(["paso-b"]);
    expect(r.cambio).toMatchObject({ order_suffix: null, relay_step: null, delivery_name: "RDZ Brownsville", delivery_address: "3 Boca Chica, Brownsville, TX", delivery_lat: 25.9, delivery_lng: -97.5 });
    const vuelta = { ...a, ...r.cambio };
    expect(orderLabel(vuelta)).toBe("FV111");
    expect(esPasoDeRelevo(vuelta)).toBe(false);
    // Lo que era de la orden antes del relevo sigue ahí.
    expect(vuelta).toMatchObject({ assigned_driver: "Ines Prueba", delivery_date: "2026-11-06", est_pallets: 6, delivery_fee: 40 });
  });

  it("con el paso b ya recogido o entregado no se deshace", () => {
    for (const stage of ["picked_up", "delivered"] as const) {
      const [a, b] = relevo({ b: { stage } });
      expect(sePuedeDeshacer([a, b])).toBe(false);
      expect(alDeshacer([a, b])).toBeNull();
    }
    const [a] = relevo();
    expect(sePuedeDeshacer([a])).toBe(false);   // sin el otro paso a la vista no hay qué deshacer
  });

  it("con el paso a ya recogido, sí: sigue recogida con su chofer y va al destino final", () => {
    const [a, b] = relevo({ a: { stage: "picked_up", assigned_driver: "Ines Prueba" } });
    expect(sePuedeDeshacer([a, b])).toBe(true);
    const r = alDeshacer([a, b])!;
    expect(r.cambio.stage).toBeUndefined();
    expect(r.cambio.assigned_driver).toBeUndefined();
    expect(r.cambio.delivery_name).toBe("RDZ Brownsville");
  });

  it("con el paso a ENTREGADO en la tienda de relevo, la orden sale de ALLÍ: lista, sin chofer y sin marcas de entrega", () => {
    const [a, b] = relevo({ a: { stage: "delivered", assigned_driver: "Ines Prueba", pod_delivered_at: "2026-11-06T16:00:00.000Z", delivered_address: TIENDAS[1].address, pickup_gps_at: "2026-11-06T15:00:00.000Z" } });
    expect(sePuedeDeshacer([a, b])).toBe(true);
    const r = alDeshacer([a, b])!;
    expect(r.id).toBe("madre");
    expect(r.borrar).toEqual(["paso-b"]);
    expect(r.cambio).toMatchObject({
      stage: "ready", pickup_name: "RDZ Weslaco", pickup_address: "2 Texas Blvd, Weslaco, TX", assigned_driver: null,
      pod_delivered_at: null, delivered_address: null, pickup_gps_at: null, delivery_name: "RDZ Brownsville", order_suffix: null, relay_step: null,
    });
  });
});

describe("quién puede: quien planifica rutas (y un admin)", () => {
  it("el mismo permiso que el Gestor de Rutas (`route_plan`)", () => {
    expect(puedeGestionarRelevo({ role: "admin" })).toBe(true);
    expect(puedeGestionarRelevo({ role: "logistics" })).toBe(true);
    for (const role of ["sales", "driver", "warehouse", "manager", "accounting"] as const) expect(puedeGestionarRelevo({ role })).toBe(false);
    expect(puedeGestionarRelevo({ role: "manager", permissions: ["route_plan"] })).toBe(true);
  });
});

describe("el estado de la orden ENTERA: entregada solo cuando lo está el último paso", () => {
  it("pendiente → en tránsito → entregada", () => {
    const en = (a: Delivery["stage"], b: Delivery["stage"]) => estadoDelRelevo(relevo({ a: { stage: a }, b: { stage: b } }));
    expect(en("approved", "ready")).toEqual({ etapa: "pendiente", entregados: 0, de: 2 });
    expect(en("picked_up", "ready")).toEqual({ etapa: "en_reparto", entregados: 0, de: 2 });
    // El paso a llegó a la tienda de relevo: la orden NO está entregada.
    expect(en("delivered", "ready")).toEqual({ etapa: "en_reparto", entregados: 1, de: 2 });
    expect(en("delivered", "picked_up")).toEqual({ etapa: "en_reparto", entregados: 1, de: 2 });
    expect(en("delivered", "delivered")).toEqual({ etapa: "entregada", entregados: 2, de: 2 });
    expect(textoDelEstado(en("delivered", "ready"), false)).toBe("In transit: 1 of 2 steps delivered");
    expect(textoDelEstado(en("delivered", "delivered"), true)).toBe("Orden entregada: todos los pasos llegaron");
    // Es la misma lectura de familia que las cargas partidas (D-452).
    expect(etapaDeLaFamilia(relevo({ a: { stage: "delivered" } }))).toBe("en_reparto");
  });

  it("la tarjeta enseña cada paso con quién y cuándo, del historial", () => {
    const [a, b] = relevo({ a: { stage: "delivered", pod_delivered_at: "2026-11-06T17:10:00.000Z" }, b: { assigned_driver: "Max" } });
    const eventos = [
      { delivery_id: "madre", kind: "picked_up", created_by: "u-julio", created_at: "2026-11-06T15:00:00.000Z" },
      { delivery_id: "madre", kind: "delivered", created_by: "u-julio", created_at: "2026-11-06T17:10:05.000Z" },
    ];
    const nombre = (id: string | null) => (id === "u-julio" ? "Ines Prueba" : null);
    const pasos = pasosParaVer(pasosDelRelevo([b, a], b), eventos, nombre);
    expect(pasos.map((p) => p.relay_step)).toEqual([1, 2]);
    expect(pasos[0]).toMatchObject({ stage: "delivered", pickup_name: "RDZ McAllen", delivery_name: "RDZ Weslaco", picked_up_by: "Ines Prueba", picked_up_at: "2026-11-06T15:00:00.000Z", delivered_by: "Ines Prueba", delivered_at: "2026-11-06T17:10:00.000Z" });
    expect(pasos[1]).toMatchObject({ stage: "ready", assigned_driver: "Max", pickup_name: "RDZ Weslaco", delivery_name: "RDZ Brownsville", picked_up_at: null, delivered_at: null });
  });

  it("el aviso de «entregada» de un paso que no es el último dice que la orden aún NO llegó", () => {
    const [a, b] = relevo();
    const usuarios = [{ id: "ventas", role: "sales", full_name: "V" }] as unknown as Profile[];
    const aviso = (d: Delivery) => notificationsForStage({ stage: "delivered", order_no: d.order_no, order_code: d.order_code, delivery_id: d.id, creatorId: "ventas", actorId: "chofer", users: usuarios, ...relevoParaElAviso(d, [a, b]) })[0].message;
    expect(aviso(a)).toBe("Transfer step #Tr-FV111-a reached the relay store — the order is not delivered yet, the next step is still to go");
    expect(aviso(b)).toBe("Transfer step #Tr-FV111-b was delivered — the order is complete");
    // Un chofer que solo ve su paso a: sigue sabiendo que queda otro.
    expect(relevoParaElAviso(a, [a])).toEqual({ etiqueta: "#Tr-FV111-a", faltanPasos: true });
    // Una orden normal, como siempre.
    const normal = mkDelivery({ order_no: 9, order_code: "FV009" });
    expect(relevoParaElAviso(normal, [normal])).toEqual({});
    expect(notificationsForStage({ stage: "delivered", order_no: 9, order_code: "FV009", delivery_id: "n", creatorId: "ventas", actorId: "chofer", users: usuarios })[0].message).toBe("Order #FV009 was delivered");
  });
});

describe("los avisos al planificar", () => {
  it("el paso b agendado ANTES que el a", () => {
    const [a, b] = relevo({ a: { delivery_date: "2026-11-10" }, b: { delivery_date: "2026-11-09" } });
    const avisos = avisosDeRelevo([a, b]);
    expect(avisos.map((x) => x.tipo)).toEqual(["b_antes_que_a"]);
    expect(avisos[0].en).toBe("Tr-FV111-b is scheduled for 2026-11-09, before Tr-FV111-a (2026-11-10): it can't be picked up until Tr-FV111-a is delivered.");
  });

  it("el mismo día en rutas distintas: se avisa (el motor no ordena una ruta respecto de otra)", () => {
    const [a, b] = relevo({ b: { assigned_driver: "Max" } });
    const avisos = avisosDeRelevo([a, b]);
    expect(avisos.map((x) => x.tipo)).toEqual(["mismo_dia_otra_ruta"]);
    expect(avisos[0].en).toContain("make sure Max reaches RDZ Weslaco after Ines Prueba drops it");
    expect(avisos[0].ids).toEqual(["madre", "paso-b"]);
  });

  it("el mismo día con el mismo chofer: solo si la recogida del b va delante de la entrega del a", () => {
    expect(avisosDeRelevo(relevo({ a: { route_seq: 3 }, b: { assigned_driver: "Ines Prueba", pickup_seq: 2.5, route_seq: 5 } })).map((x) => x.tipo)).toEqual(["mismo_chofer_al_reves"]);
    expect(avisosDeRelevo(relevo({ a: { route_seq: 3 }, b: { assigned_driver: "Ines Prueba", pickup_seq: 3.5, route_seq: 5 } }))).toEqual([]);
    // Sin puesto todavía en la lista (recién asignado): no se sabe, y se dice (medido en el demo: la lista provisional puso
    // la recogida del b delante de la del a).
    expect(avisosDeRelevo(relevo({ b: { assigned_driver: "Ines Prueba" } })).map((x) => x.tipo)).toEqual(["mismo_chofer_sin_orden"]);
  });

  it("nada que avisar: días distintos en orden, el b sin chofer, el a ya entregado, o sin relevos", () => {
    expect(avisosDeRelevo(relevo({ fecha: "2026-11-09", b: { assigned_driver: "Max" } }))).toEqual([]);
    expect(avisosDeRelevo(relevo())).toEqual([]);
    expect(avisosDeRelevo(relevo({ a: { stage: "delivered" }, b: { assigned_driver: "Max" } }))).toEqual([]);
    expect(avisosDeRelevo([mkDelivery({ order_suffix: "a" }), mkDelivery({ order_suffix: "b" })])).toEqual([]);
  });
});

describe("la búsqueda: «1111» encuentra los dos pasos; la etiqueta entera, el suyo", () => {
  it("en Órdenes y en las tablas del Gestor", () => {
    const [a, b] = relevo();
    for (const d of [a, b]) {
      expect(coincideConLaBusqueda(d, "1111")).toBe(true);
      expect(coincideConLaBusqueda(d, "FV111")).toBe(true);
      expect(coincideConLaBusqueda(d, "170059")).toBe(true);
      expect(coincideEnElGestor(d, "1111")).toBe(true);
      expect(coincideEnElGestor(d, "transfer")).toBe(true);
    }
    expect(coincideConLaBusqueda(a, "tr-fv111-a")).toBe(true);
    expect(coincideConLaBusqueda(b, "tr-fv111-a")).toBe(false);
    expect(coincideConLaBusqueda(b, "Tr-170059-b")).toBe(true);
    expect(coincideEnElGestor(b, "tr-1111-b")).toBe(true);
    expect(textoDeRelevoParaBuscar(mkDelivery({ order_suffix: "a" }))).toBe("");
  });
});

describe("las cargas partidas siguen como estaban, y un paso de relevo no entra en sus gestos", () => {
  it("✂ partir, ⤵ juntar y el partir solo al guardar no tocan un paso de relevo", () => {
    const [a, b] = relevo({ a: { est_pallets: 18 }, b: { est_pallets: 18 } });
    expect(sePuedePartir(a, 10)).toBe(false);
    expect(sePuedePartir({ ...a, relay_step: null }, 10)).toBe(true);
    expect(sePuedenJuntar({ ...a, est_pallets: 2 }, { ...b, est_pallets: 2, stage: "approved" }, 10)).toBe(false);
    expect(cargasAlGuardar({ ...a, assigned_driver: null }, { assigned_driver: "Ines Prueba" }, () => 10, "logistics")).toEqual([]);
    expect(cargasAlGuardar({ ...a, assigned_driver: null, relay_step: null }, { assigned_driver: "Ines Prueba" }, () => 10, "logistics")).toEqual([10, 8]);
  });
});

/** La orden de cliente del caso real (#1629, FX112): recogida en RDZ Pharr, entrega a un cliente en Sullivan City. */
const cliente = (over: Partial<Delivery> = {}): Delivery => mkDelivery({
  id: "1629", order_no: 1629, order_code: "FX112", order_type: "Customer", stage: "ready",
  store: "RDZ Pharr", pickup_name: "RDZ Pharr", pickup_address: "4 Cage Blvd, Pharr, TX",
  delivery_name: "Juan Pérez", delivery_address: "100 Ranch Rd, Sullivan City, TX", delivery_lat: 26.55, delivery_lng: -98.4, delivery_pin_source: "geocoded",
  delivery_phone: "+19565550101", customer_email: "juan@example.com", notify_pref: "both", customer_lang: "es",
  account: "Cuenta X", customer_type: "builder", delivery_notes: "Llamar antes de llegar",
  delivery_date: "2026-11-16", est_pallets: 4, delivery_fee: 90, assigned_driver: "Ines Prueba", invoice_num: "170100",
  ...over,
});

describe("una orden de CLIENTE (#1629): el paso a va a la tienda de relevo, el b al cliente", () => {
  const dia = "2026-11-17";
  const r = () => alActivar(cliente(), TIENDAS[1], dia, { id: "paso-b", ahora: "2026-11-16T15:00:00.000Z", creador: "logi" })!;

  it("el paso a: la misma orden, destino = la tienda de relevo, y su tipo de orden NO cambia", () => {
    const { madre } = r();
    expect(madre).toMatchObject({ order_suffix: "a", relay_step: 1, delivery_name: "RDZ Weslaco", delivery_address: "2 Texas Blvd, Weslaco, TX", delivery_lat: 26.16, delivery_lng: -97.99 });
    expect(madre).not.toHaveProperty("order_type");
    expect(madre).not.toHaveProperty("delivery_phone");
  });

  it("el paso b: de la tienda de relevo al CLIENTE, con su dirección, coordenadas, contacto, cuenta y tipo de orden", () => {
    const { paso } = r();
    expect(paso).toMatchObject({
      id: "paso-b", order_suffix: "b", relay_step: 2, stage: "ready",
      pickup_name: "RDZ Weslaco", pickup_address: "2 Texas Blvd, Weslaco, TX", pickup_point_lat: null,
      delivery_name: "Juan Pérez", delivery_address: "100 Ranch Rd, Sullivan City, TX", delivery_lat: 26.55, delivery_lng: -98.4, delivery_pin_source: "geocoded",
      delivery_phone: "+19565550101", customer_email: "juan@example.com", notify_pref: "both", customer_lang: "es",
      order_type: "Customer", account: "Cuenta X", customer_type: "builder",
      delivery_date: dia, assigned_driver: null, delivery_fee: null, est_pallets: 4, invoice_num: "170100",
    });
    expect(paso.delivery_notes).toContain("Llamar antes de llegar");
    expect(paso.delivery_notes).toContain("Relay transfer Tr-FX112-b: RDZ Weslaco → Juan Pérez.");
  });

  it("sin nombre de cliente en la orden, el paso b sigue yendo a su dirección (la nota dice «?»)", () => {
    const { paso } = alActivar(cliente({ delivery_name: null }), TIENDAS[1], dia, { id: "b", ahora: "x", creador: null })!;
    expect(paso).toMatchObject({ delivery_name: null, delivery_address: "100 Ranch Rd, Sullivan City, TX", order_type: "Customer" });
    expect(paso.delivery_notes).toContain("RDZ Weslaco → ?.");
  });

  it("la tienda de relevo sigue siendo OTRA que el origen (RDZ Pharr) y que el destino; cualquier otra tienda vale", () => {
    expect(alActivar(cliente(), TIENDAS[3], dia, { id: "b", ahora: "x", creador: null })).toBeNull();   // RDZ Pharr: es el origen
    expect(alActivar(cliente(), TIENDAS[0], dia, { id: "b", ahora: "x", creador: null })).not.toBeNull();   // RDZ McAllen
    expect(alActivar(cliente({ pickup_name: "RDZ Weslaco" }), TIENDAS[1], dia, { id: "b", ahora: "x", creador: null })).toBeNull();
  });

  it("el paso a NO recibe avisos al cliente (va a una tienda); el b sí, como cualquier entrega a cliente", () => {
    const { madre, paso } = r();
    const aA = { ...cliente(), ...madre, id: "1629" } as Delivery;
    expect(porQueNoSeActiva(aA, [aA])).toBe("ya_es_relevo");
    expect(decidirAviso({ ...aA, stage: "ready" }, "night_before", undefined, new Set())).toEqual({ ok: false, motivo: "tramo_de_relevo" });
    expect(decidirAviso({ ...aA, stage: "picked_up" }, "on_the_way", undefined, new Set())).toEqual({ ok: false, motivo: "tramo_de_relevo" });
    expect(decidirAviso({ ...paso, stage: "ready" }, "night_before", undefined, new Set())).toMatchObject({ ok: true, sms: "+19565550101", email: "juan@example.com" });
    expect(decidirAviso({ ...paso, stage: "picked_up" }, "on_the_way", undefined, new Set())).toMatchObject({ ok: true, sms: "+19565550101" });
  });

  it("el paso a no es «entrega a cliente» para la ruta, ni para la cuenta; el b sí", () => {
    const { madre, paso } = r();
    const aA = { ...cliente(), ...madre } as Delivery;
    expect(claseDeLaOrden(aA, undefined)).toBe("intertienda");
    expect(tipoDeClienteDeLaOrden(aA, undefined)).toBeNull();
    expect(faltaLaCuenta("sales", { ...aA, account: "" }, undefined)).toBe(false);
    expect(claseDeLaOrden(paso, undefined)).toBe("builder");
    expect(tipoDeClienteDeLaOrden(paso, undefined)).toBe("builder");
    expect(faltaLaCuenta("sales", { ...paso, account: "" }, undefined)).toBe(true);
  });

  it("la pantalla lo ofrece para cualquier orden: el paso a de un relevo de cliente se nombra «Tr-FX112-a»", () => {
    const { madre } = r();
    expect(esPasoDeRelevo(madre)).toBe(true);
    expect(numeroConLetra("FX112", madre)).toBe("Tr-FX112-a");
    expect(mensajeDeEspera({ ...cliente(), ...madre }).en).toContain("Tr-FX112-a");
  });
});

describe("la migración 312 (relevo en cualquier orden) dice lo mismo", () => {
  const sql = leer("supabase/migrations/313_relevo_cualquier_orden.sql");
  const [cuerpo, registro] = sql.split("-- @ledger-below");
  const sinComentarios = cuerpo.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("su fila del registro está al día con el texto de arriba", () => {
    const sha = createHash("sha256").update(cuerpo, "utf8").digest("hex");
    expect(registro.trim()).toBe(`insert into public.schema_migrations (name, checksum) values ('313_relevo_cualquier_orden.sql', '${sha}') on conflict (name) do nothing;`);
  });

  it("activar_relevo ya no exige que el destino sea una tienda, pero sí la tienda de relevo y el día", () => {
    const activar = sinComentarios.slice(sinComentarios.indexOf("create or replace function public.activar_relevo"), sinComentarios.indexOf("revoke execute on function public.activar_relevo"));
    expect(activar).not.toContain("is not a store-to-store order");
    expect(activar).toContain("RELEVO_TIENDA");
    expect(activar).toContain("p_fecha < greatest(hoy, coalesce(madre.delivery_date, hoy))");
    expect(activar).toContain("'relay_step', 2");
    expect(activar).toContain("fila := to_jsonb(madre)");
    // El paso a no toca el tipo de orden: solo su destino y su letra.
    expect(activar).not.toMatch(/order_type\s*=|'order_type'/);
  });

  it("deshacer_relevo y los disparadores no cambian", () => {
    expect(sinComentarios).not.toMatch(/create (or replace )?function public\.(deshacer_relevo|guard_relevo|guard_relevo_fecha)\b/i);
    expect(sinComentarios).not.toMatch(/create trigger|drop trigger/i);
  });
});

describe("la migración 256 dice lo mismo", () => {
  const sql = leer("supabase/migrations/256_transferencia_por_relevo.sql");
  const [cuerpo, registro] = sql.split("-- @ledger-below");
  const sinComentarios = cuerpo.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("su fila del registro está al día, sin begin/commit propios y sin el número de la decisión dentro", () => {
    const sha = createHash("sha256").update(cuerpo, "utf8").digest("hex");
    expect(registro.trim()).toBe(`insert into public.schema_migrations (name, checksum) values ('256_transferencia_por_relevo.sql', '${sha}') on conflict (name) do nothing;`);
    expect(sinComentarios).not.toMatch(/^\s*(begin|commit)\s*;/im);
    expect(sql).not.toMatch(/D-898|D-\d{3}/);
  });

  it("una columna nueva y nada más: no reescribe el guard de etapas, ni políticas, ni las funciones de las cargas", () => {
    expect(sinComentarios).toContain("alter table public.deliveries add column if not exists relay_step smallint;");
    expect(sinComentarios).not.toMatch(/create (or replace )?function public\.(guard_delivery_stage|partir_carga|juntar_cargas|reparte_cargas|rutas_del_dia|publish_route_plan)\b/i);
    expect(sinComentarios).not.toMatch(/create policy|drop policy|alter policy|create table/i);
    // La lista la pide como columna opcional: el código sale antes de que se aplique la migración.
    expect(COLUMNAS_OPCIONALES_DE_LA_LISTA).toContain("relay_step");
  });

  it("la regla del orden vive en la base, para todos los roles", () => {
    expect(sinComentarios).toContain("create trigger deliveries_guard_relevo before insert or update or delete on public.deliveries");
    const guard = sinComentarios.slice(sinComentarios.indexOf("function public.guard_relevo()"), sinComentarios.indexOf("drop trigger if exists deliveries_guard_relevo"));
    expect(guard).toContain("security definer");                       // lee el paso de otro chofer
    expect(guard).toContain("NEW.relay_step > 1 and NEW.stage in ('picked_up', 'delivered') and OLD.stage not in ('picked_up', 'delivered')");
    expect(guard).toContain("if otro is distinct from 'delivered' then");
    expect(guard).toContain("RELEVO_ORDEN_DESHACER");
    expect(guard).not.toMatch(/current_user_role|'admin'/);            // sin salida para el admin: no es un permiso
  });

  it("quién puede: quien planifica rutas, y las funciones lo comprueban", () => {
    const puede = sinComentarios.slice(sinComentarios.indexOf("function public.puede_relevo()"), sinComentarios.indexOf("function public.relevo_norm"));
    expect(puede).toContain("public.has_deliveries_access()");
    expect(puede).toContain("p.role in ('admin', 'logistics') or 'route_plan' = any(coalesce(p.permissions, '{}'))");
    for (const f of ["activar_relevo(p_id uuid, p_tienda text, p_fecha date)", "deshacer_relevo(p_id uuid)"]) {
      const desde = sinComentarios.indexOf(`function public.${f}`);
      expect(sinComentarios.slice(desde, desde + 700)).toContain("if auth.uid() is null or not public.puede_relevo() then");
    }
    expect(sinComentarios).toContain("revoke execute on function public.activar_relevo(uuid, text, date) from public, anon;");
    expect(sinComentarios).toContain("revoke execute on function public.deshacer_relevo(uuid) from public, anon;");
  });

  it("activar escribe lo mismo que `alActivar`: la misma lista de columnas propias que una carga, más las del relevo", () => {
    const activar = sinComentarios.slice(sinComentarios.indexOf("function public.activar_relevo"), sinComentarios.indexOf("function public.deshacer_relevo"));
    expect(activar).toContain("madre.stage not in ('approved', 'fulfilling', 'ready')");
    expect(activar).toContain("p_fecha < greatest(hoy, coalesce(madre.delivery_date, hoy))");
    expect(activar).toContain("America/Chicago");
    // Cada pallet va en los dos pasos: ninguno de los dos campos se toca en el paso b.
    const propias = COLUMNAS_PROPIAS_DE_LA_CARGA.filter((c) => c !== "est_pallets" && c !== "actual_pallets");
    for (const c of propias) expect(activar, c).toContain(`'${c}',`);
    expect(activar).not.toMatch(/'est_pallets'|'actual_pallets'/);
    for (const c of ["relay_step", "stage", "pickup_name", "pickup_address", "delivery_date", "assigned_driver", "delivery_fee"]) expect(activar, c).toContain(`'${c}',`);
    // Lo mismo, medido en TypeScript: el paso b no arrastra nada «hecho» de la madre.
    const madre = intertienda({ pickup_gps_at: "x", pod_signature: "firma", photos: ["f"], departed_at: "x", csat_rating: 5 });
    const paso = alActivar(madre, TIENDAS[1], "2026-11-06", { id: "b", ahora: "x", creador: null })!.paso;
    expect(paso).toMatchObject({ pickup_gps_at: null, pod_signature: null, photos: null, departed_at: null, csat_rating: null });
  });

  it("deshacer solo mientras ningún paso haya salido, y por la función (un paso no se borra ni se parte por otro camino)", () => {
    const deshacer = sinComentarios.slice(sinComentarios.indexOf("function public.deshacer_relevo"), sinComentarios.indexOf("function public.pasos_del_relevo"));
    expect(deshacer).toContain("security definer");
    expect(deshacer).toContain("not public.la_ve_quien_llama(x)");
    expect(deshacer).toContain("RELEVO_YA_SALIO");
    expect(deshacer).toContain("d.stage in ('picked_up', 'delivered')");
    expect(deshacer).toContain("delivery_name       = ultimo.delivery_name");
    expect(sinComentarios).toContain("if OLD.relay_step is not null and marca <> OLD.order_no::text then");
    expect(sinComentarios).toContain("if NEW.relay_step is not null and marca <> NEW.order_no::text then");
  });
});

describe("321/359: el relevo de una orden YA RECOGIDA: el paso a sigue recogido (el chofer va en camino)", () => {
  const recogida = (over: Partial<Delivery> = {}) => intertienda({ stage: "picked_up", pickup_gps_at: "2026-11-06T15:00:00.000Z", departed_at: "2026-11-06T15:05:00.000Z", ...over });

  it("#1629 recogida por Steven en Pharr, con relevo en McAllen: el paso a sigue recogido (359), el b mañana", () => {
    const madre = recogida({
      order_no: 1629, order_code: "FX112", order_type: "Customer", store: "RDZ Pharr",
      pickup_name: "RDZ Pharr", pickup_address: "4 Cage Blvd, Pharr, TX",
      delivery_name: "Juan Pérez", delivery_address: "100 Ranch Rd, Sullivan City, TX", delivery_date: "2026-11-17", assigned_driver: "Steven",
    });
    const r = alActivar(madre, TIENDAS[0], "2026-11-18", { id: "paso-b", ahora: "2026-11-17T16:00:00.000Z", creador: "logi" })!;
    expect(r.madre).toMatchObject({
      order_suffix: "a", relay_step: 1, delivery_name: "RDZ McAllen", delivery_address: "1 Main St, McAllen, TX",
    });
    // 359 (D-1207): nada de entregado al activar; se entrega al llegar a la tienda de relevo.
    expect(r.madre).not.toHaveProperty("stage");
    expect(r.madre).not.toHaveProperty("pod_delivered_at");
    expect(r.madre).not.toHaveProperty("delivered_address");
    // El paso a conserva su recogida, su chofer y su día: nada de eso va en el cambio.
    for (const k of ["pickup_name", "pickup_address", "assigned_driver", "pickup_gps_at", "departed_at", "delivery_date"]) expect(Object.keys(r.madre)).not.toContain(k);
    expect(r.paso).toMatchObject({
      id: "paso-b", order_suffix: "b", relay_step: 2, stage: "ready",
      pickup_name: "RDZ McAllen", delivery_name: "Juan Pérez", delivery_address: "100 Ranch Rd, Sullivan City, TX",
      delivery_date: "2026-11-18", assigned_driver: null, pickup_gps_at: null, departed_at: null, pod_delivered_at: null,
    });
  });

  it("una orden que NO está recogida no cambia en nada: el paso a no se toca en la etapa", () => {
    for (const stage of ["approved", "fulfilling", "ready"] as const) {
      const r = alActivar(intertienda({ stage }), TIENDAS[1], "2026-11-06", { id: "b", ahora: "x", creador: null })!;
      expect(r.madre).not.toHaveProperty("stage");
      expect(r.madre).not.toHaveProperty("pod_delivered_at");
      expect(r.madre).not.toHaveProperty("delivered_address");
    }
  });

  it("la nota es la del dueño, y va en los dos pasos", () => {
    expect(notaDelRelevoYaRecogido("RDZ McAllen", "Steven")).toBe("Relevo activado con la orden en camino: Steven la lleva a RDZ McAllen; el paso a sigue recogido hasta que la entregue ahí");
    expect(notaDelRelevoYaRecogido("RDZ McAllen", null)).toBe("Relevo activado con la orden en camino: ? la lleva a RDZ McAllen; el paso a sigue recogido hasta que la entregue ahí");
    const codigo = leer("src/lib/local-data-provider.tsx");
    expect(codigo).toMatch(/madre\.stage === "picked_up"[\s\S]*notaDelRelevoYaRecogido\(/);
    expect(leer("supabase/migrations/321_relevo_de_orden_recogida.sql")).toContain("'Relevo con el paso a ya hecho: dejado en %s por %s'");
    const m359 = leer("supabase/migrations/359_relevo_recogido_sigue_en_camino.sql");
    expect(m359).toContain("'Relevo activado con la orden en camino: %s la lleva a %s; el paso a sigue recogido hasta que la entregue ahí'");
    expect(m359).not.toContain("then 'delivered' else stage");
    expect(m359).toContain("values (p_id, 'note', nota_ya, auth.uid())");
  });

  it("qué orden lo admite: también la ya recogida; una entregada, no. El mensaje ya dice «entregado»", () => {
    const d = recogida();
    expect(porQueNoSeActiva(d, [d])).toBeNull();
    expect(porQueNoSeActiva({ ...d, stage: "delivered" }, [d])).toBe("etapa");
    expect(TEXTO_NO_SE_ACTIVA.etapa.en).toContain("not been delivered yet");
  });

  it("la pantalla avisa en la ficha de una orden ya recogida: el paso a queda entregado en la tienda y el b se programa", () => {
    const codigo = leer("src/components/RelevoDeLaOrden.tsx");
    expect(codigo).toContain("const yaRecogida = !esRelevo && pedido.stage === \"picked_up\";");
    expect(codigo).toContain("This order is already on the truck: step a will be marked delivered at ${tienda || \"…\"} and step b scheduled for the chosen day.");
    expect(codigo).toContain("Esta orden ya va en el camión: el paso a se marcará entregado en");
  });
});

describe("la migración 321 (relevo de una orden ya recogida) dice lo mismo", () => {
  const sql = leer("supabase/migrations/321_relevo_de_orden_recogida.sql");
  const [cuerpo, registro] = sql.split("-- @ledger-below");
  const sinComentarios = cuerpo.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("su fila del registro está al día con el texto de arriba, sin begin/commit ni el número de la decisión", () => {
    const sha = createHash("sha256").update(cuerpo, "utf8").digest("hex");
    expect(registro.trim()).toBe(`insert into public.schema_migrations (name, checksum) values ('321_relevo_de_orden_recogida.sql', '${sha}') on conflict (name) do nothing;`);
    expect(sinComentarios).not.toMatch(/^\s*(begin|commit)\s*;/im);
    expect(cuerpo.slice(0, cuerpo.indexOf("-- 1. guard_delivery_stage"))).not.toMatch(/D-\d{3}/);   // (la copia del guard, de la 173, sí los trae)
    expect(sinComentarios).not.toMatch(/create trigger|drop trigger/i);
  });

  it("el guard es la copia de la 173 letra por letra, salvo el bloque del paso a de la orden recogida (tras las invariantes, antes de admin)", () => {
    const trozo = (t: string) => t.slice(t.indexOf("create or replace function public.guard_delivery_stage()"), t.indexOf("end $function$", t.indexOf("create or replace function public.guard_delivery_stage()")));
    // El bloque nuevo: desde su primer comentario hasta su «end if;» de dos espacios.
    const sinBloque = (t: string) => t.replace(/  -- 321: el paso a de un relevo[\s\S]*?\n  end if;\n\n/, "");
    expect(sinBloque(trozo(cuerpo))).toBe(trozo(leer("supabase/migrations/173_reprogramar_orden.sql")));
    const guard = trozo(sinComentarios);
    // La versión que cedía sin condición (un GUC cualquiera) ya no está.
    expect(guard).not.toContain("NEW.relay_step is not null and current_setting('rtg.relevo'");
    expect(guard).toContain("if TG_OP = 'UPDATE' and OLD.stage = 'picked_up' and NEW.stage = 'delivered'");
    expect(guard).toContain("and OLD.relay_step is null and NEW.relay_step = 1");
    expect(guard).toContain("and current_setting('rtg.relevo', true) = NEW.order_no::text");
    expect(guard).toContain("to_jsonb(NEW) - array['order_suffix'");
    // Después de las invariantes de la anulación (122), y antes de la salida de admin.
    expect(guard.indexOf("A cancellation reason is history")).toBeLessThan(guard.indexOf("rtg.relevo"));
    expect(guard.indexOf("rtg.relevo")).toBeLessThan(guard.indexOf("if r = 'admin' then return NEW; end if;"));
  });

  it("activar_relevo acepta la orden recogida, deja el paso a entregado con su hora y sigue con las mismas comprobaciones", () => {
    const activar = sinComentarios.slice(sinComentarios.indexOf("create or replace function public.activar_relevo"), sinComentarios.indexOf("revoke execute on function public.activar_relevo"));
    expect(activar).toContain("if madre.stage not in ('approved', 'fulfilling', 'ready', 'picked_up') then");
    expect(activar).toContain("RELEVO_STAGE: a relay is set up on an approved order that has not been delivered");
    expect(activar).toContain("ya_salio := madre.stage = 'picked_up';");
    expect(activar).toMatch(/stage\s+= case when ya_salio then 'delivered' else stage end,/);
    expect(activar).toMatch(/pod_delivered_at\s+= case when ya_salio then now\(\) else pod_delivered_at end,/);
    expect(activar).toMatch(/delivered_address\s+= case when ya_salio then tienda->>'address' else delivered_address end/);
    expect(activar).toContain("(p_id, 'delivered', nota_ya, auth.uid())");
    expect(activar).toContain("'id', nueva_id, 'order_suffix', 'b', 'relay_step', 2, 'stage', 'ready',");
    expect(activar).toContain("'delivery_date', p_fecha, 'assigned_driver', null,");
    expect(activar).toContain("RELEVO_TIENDA");
    expect(activar).toContain("p_fecha < greatest(hoy, coalesce(madre.delivery_date, hoy))");
    expect(activar).toContain("puede_relevo()");
    expect(activar).not.toMatch(/order_type\s*=|'order_type'/);
  });

  it("la pantalla de la base no cambia: deshacer_relevo y los disparadores de la 256 siguen", () => {
    expect(sinComentarios).not.toMatch(/create (or replace )?function public\.(deshacer_relevo|guard_relevo|guard_relevo_fecha)\b/i);
  });
});

describe("322: deshacer el relevo mientras el paso b no haya salido (la base y la pantalla dicen lo mismo)", () => {
  const sql = leer("supabase/migrations/322_deshacer_relevo.sql");
  const [cuerpo, registro] = sql.split("-- @ledger-below");
  const sinComentarios = cuerpo.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("su fila del registro está al día con el texto de arriba", () => {
    const sha = createHash("sha256").update(cuerpo, "utf8").digest("hex");
    expect(registro.trim()).toBe(`insert into public.schema_migrations (name, checksum) values ('322_deshacer_relevo.sql', '${sha}') on conflict (name) do nothing;`);
  });

  it("deshacer_relevo: security definer, quien planifica, quien ve la orden, y el paso b (no el a) decide si sale", () => {
    const f = sinComentarios.slice(sinComentarios.indexOf("function public.deshacer_relevo"), sinComentarios.indexOf("do $chk$"));
    expect(f).toContain("security definer");
    expect(f).toContain("not public.puede_relevo()");
    expect(f).toContain("not public.la_ve_quien_llama(x)");
    expect(f).toContain("d.relay_step > 1");
    expect(f).toContain("(d.stage in ('picked_up', 'delivered') or d.pickup_gps_at is not null or d.pod_delivered_at is not null)");
    expect(f).toContain("RELEVO_YA_SALIO");
    expect(f).toContain("delete from public.deliveries d");
    expect(f).toContain("entregada := a.stage = 'delivered';");
    expect(f).toContain("stage               = case when entregada then 'ready' else d.stage end");
  });

  it("el guard se amplía SOLO para la escritura de deshacer: marca, relay_step de 1 a nulo, columnas exactas y etapa", () => {
    const g = sinComentarios.slice(sinComentarios.indexOf("create or replace function public.guard_delivery_stage()"), sinComentarios.indexOf("create or replace function public.deshacer_relevo"));
    expect(g).toContain("OLD.relay_step = 1 and NEW.relay_step is null");
    expect(g).toContain("current_setting('rtg.relevo', true) = NEW.order_no::text");
    expect(g).toContain("(NEW.stage = OLD.stage or (OLD.stage = 'delivered' and NEW.stage = 'ready'))");
    for (const col of ["order_suffix", "relay_step", "delivery_name", "stage", "pickup_name", "assigned_driver", "pickup_gps_at", "pod_delivered_at", "delivered_address", "updated_at"]) {
      expect(g).toContain(`'${col}'`);
    }
    // Lo que ya estaba: la rama de la 321 y la salida de admin siguen.
    expect(g).toContain("OLD.stage = 'picked_up' and NEW.stage = 'delivered'");
    expect(g).toContain("if r = 'admin' then return NEW; end if;");
  });

  it("permisos: anon no la ejecuta; authenticated sí", () => {
    expect(sql).toContain("revoke execute on function public.deshacer_relevo(uuid) from public, anon;");
    expect(sql).toContain("grant execute on function public.deshacer_relevo(uuid) to authenticated;");
  });

  it("el error de «paso b ya salió» llega en español a la pantalla", () => {
    expect(mensajeDelRelevo("RELEVO_YA_SALIO: the relay can no longer be undone", "es")).toContain("paso b");
    expect(mensajeDelRelevo("RELEVO_YA_SALIO: the relay can no longer be undone", "en")).toContain("step b");
  });
});

describe("el paso b dice si el paso a ya llegó a la tienda de relevo (chip junto a la pastilla)", () => {
  it("el paso a no tiene paso anterior: null; una orden que no es relevo, también", () => {
    const [a] = relevo();
    expect(estadoDelPasoAnterior(a, [a])).toBeNull();
    const normal = mkDelivery({ id: "solo", order_no: 2222, stage: "approved" });
    expect(estadoDelPasoAnterior(normal, [normal])).toBeNull();
  });

  it("el paso b con el a ENTREGADO en la tienda de relevo: «entregado»", () => {
    const [a, b] = relevo({ a: { stage: "delivered" } });
    expect(estadoDelPasoAnterior(b, [a, b])).toBe("entregado");
    expect(TEXTO_DEL_PASO_ANTERIOR.entregado("a")).toEqual({ en: "✓ A delivered", es: "✓ A entregado" });
  });

  it("el a en aprobada, lista o recogida: «pendiente»; cancelado también", () => {
    for (const stage of ["approved", "ready", "picked_up", "canceled"] as const) {
      const [a, b] = relevo({ a: { stage } });
      expect(estadoDelPasoAnterior(b, [a, b])).toBe("pendiente");
    }
    expect(TEXTO_DEL_PASO_ANTERIOR.pendiente("a")).toEqual({ en: "⏳ A not delivered yet", es: "⏳ A sin entregar" });
  });

  it("el a no está a la vista (un chofer no ve el paso de otro): null, no se afirma nada", () => {
    const [, b] = relevo({ a: { stage: "delivered" } });
    expect(estadoDelPasoAnterior(b, [b])).toBeNull();
  });

  it("cadena de tres: el c mira al b, no al a", () => {
    const [a, b] = relevo({ a: { stage: "delivered" }, b: { stage: "approved" } });
    const c = { ...b, id: "paso-c", relay_step: 3, order_suffix: "c", stage: "ready" };
    expect(estadoDelPasoAnterior(c, [a, b, c])).toBe("pendiente");
    expect(estadoDelPasoAnterior({ ...b, stage: "delivered" }, [a, { ...b, stage: "delivered" }, c])).toBe("entregado");
  });

  it("la prueba y la de verdad no se mezclan: un paso b de prueba mira a su a de prueba", () => {
    const [a, b] = relevo({ a: { stage: "approved" } });
    const aPrueba = { ...a, id: "a-prueba", is_training: true, stage: "delivered" };
    const bPrueba = { ...b, id: "b-prueba", is_training: true };
    expect(estadoDelPasoAnterior(b, [a, b, aPrueba, bPrueba])).toBe("pendiente");
    expect(estadoDelPasoAnterior(bPrueba, [a, b, aPrueba, bPrueba])).toBe("entregado");
  });
});
