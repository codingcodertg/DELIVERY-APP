import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mkDelivery } from "./__fixtures";
import { ofertaDeDevolucion } from "@/components/IniciarDevolucion";
import { accionesDeLaFicha, type EntradaDeAcciones } from "./acciones-de-la-ficha";
import { driverKpis, salesRepStatsThisMonth } from "./analytics";
import { noFeeCharged } from "./attention";
import { decidirAviso } from "./avisos-cliente";
import {
  argumentosDeDevolucion, codigoDeDevolucion, devolucionesDe, faltaDelMotivo, filaDeLaDevolucion, hayDevoluciones, mensajeDeDevolucion, notaEnLaOriginal,
  palletsPorDevolver, porQueNoSeDevuelve, problemaDeLaDevolucion, puedeIniciarDevolucion, recogidaDeLaDevolucion, tiendaPropuesta, tiendasParaDevolver,
  type DatosDeDevolucion,
} from "./devolucion";
import { direccionesIncorrectas } from "./direccion-incorrecta-ventas";
import { sitioDeRecogida } from "./reportes-choferes/arma";
import { esDevolucion, numeroConFormaDeDevolucion } from "./devolucion-etiqueta";
import { etiquetaDeOrden } from "./etiqueta-de-parada";
import { numeroDeLaOrden } from "./numero-de-la-orden";
import { codeLabel } from "./order-code";
import { origenEsDestino } from "./order-endpoints";
import { filasSinAsignar } from "./ordenes-del-dia";
import { COLUMNAS_OPCIONALES_DE_LA_LISTA } from "./columnas-de-la-lista";
import { coincideConLaBusqueda } from "./ordenes-visibles";
import { recogidaParaElChofer } from "./recogida-y-ruta-del-dia";
import { porQueNoSeActiva } from "./relevo";
import { mensajeDelRelevo } from "./relevo-etiqueta";
import { missingFields, submitBlockers, type OrderTypeRules } from "./required";
import { COLUMNAS_OPCIONALES_DE_ORDEN, entradaDelDia, puntoDeRecogida, puntoDeTienda, type DatosDelDia } from "./route-plan/entrada";
import { facturaYId } from "./route-plan/etiqueta";
import { conTiendaDeLaRecogida } from "./transferencia-sin-venta";
import type { Delivery, NamedLocation, Profile, UserRole } from "./types";
import { nombreDeLaOrden, orderLabel } from "./utils";

/** Iniciar devolución (440). Tiendas, personas y direcciones inventadas. */
const HOY = "2026-12-28"; // lunes
const TIENDAS: NamedLocation[] = [
  { name: "Tienda Norte", address: "1 Calle Uno, Norte TX", lat: 26.3, lng: -98.2 },
  { name: "Tienda Sur", address: "2 Calle Dos, Sur TX", lat: 26.1, lng: -98.2 },
  { name: "Tienda Relevo", address: "3 Calle Tres, Relevo TX", lat: 26.2, lng: -98.0 },
  { name: "Sin Direccion", address: "" },
];
const REGLAS: OrderTypeRules = {
  Customer: { storeToStore: false, docRef: "invoice" },
  Intertienda: { storeToStore: true, docRef: "any", homeIsDestination: true },
  Transfer: { storeToStore: true, docRef: "estimate" },
};
/** El caso del dueño: se entregó en Sur, tiene que volver a Norte. */
const inter = mkDelivery({ id: "inter", order_no: 487, order_code: "FZ487", order_type: "Intertienda", stage: "delivered", store: "Tienda Norte", pickup_name: "Tienda Norte",
  pickup_address: TIENDAS[0].address, delivery_name: "Tienda Sur", delivery_address: TIENDAS[1].address, est_pallets: 3, actual_pallets: 4, assigned_sales_rep: "v1" });
const cliente = mkDelivery({ id: "cli", order_no: 500, order_code: "FZ500", order_type: "Customer", stage: "delivered", store: "Tienda Norte", pickup_name: "Tienda Norte", invoice_num: "170059",
  delivery_name: "Obra Uno", account: "Cliente Uno", contact: "Persona Uno", delivery_phone: "(956) 555-0100", delivery_address: "9 Calle Nueve, Norte TX", delivery_lat: 26.4, delivery_lng: -98.3, est_pallets: 2 });
const pide = (o: Delivery, extra: Partial<DatosDeDevolucion> = {}): DatosDeDevolucion => ({ orden: o.id, tienda: "Tienda Norte", motivo: "wrong_product", pallets: 1, fecha: HOY, chofer: null, nota: "", otra: false, ...extra });
const nace = (o: Delivery, todas: Delivery[] = [o], extra: Partial<DatosDeDevolucion> = {}, id = "r-" + o.id): Delivery =>
  ({ ...mkDelivery({ id, order_no: 900 }), ...filaDeLaDevolucion(o, todas, pide(o, extra), null, TIENDAS, REGLAS) }) as Delivery;

describe("el nombre: DE- y el número de la original", () => {
  it("sin factura, su código; con factura, la factura y el código al lado", () => {
    const a = nace(inter), b = nace(cliente);
    expect([orderLabel(a), nombreDeLaOrden(a), codeLabel(a)]).toEqual(["DE-FZ487", "#DE-FZ487", "DE-FZ487"]);
    expect([orderLabel(b), nombreDeLaOrden(b)]).toEqual(["DE-FZ500", "DE-170059"]);
    expect(facturaYId(b)).toEqual({ principal: "DE-170059", id: "#DE-FZ500", esFactura: true, tipo: "factura" });
    expect(etiquetaDeOrden(b)).toMatchObject({ texto: "DE-170059", suplente: false, codigo: "DE-FZ500" });
    // No lleva factura propia: solo el nombre de la otra.
    expect(b.invoice_num).toBeNull();
  });
  it("la segunda se distingue", () => {
    const una = nace(cliente);
    const dos = nace(cliente, [cliente, una], {}, "r2");
    expect([orderLabel(dos), nombreDeLaOrden(dos), dos.devolucion_num]).toEqual(["DE-FZ500-2", "DE-170059-2", 2]);
    expect(devolucionesDe("cli", [dos, una]).map((d) => d.id)).toEqual(["r-cli", "r2"]);
  });
  it("la letra: una carga de la ORIGINAL va pegada; una carga de la DEVOLUCIÓN, con guion; el último paso de un relevo, sin ella", () => {
    expect(orderLabel(nace({ ...inter, order_suffix: "a" }))).toBe("DE-FZ487a");
    expect(orderLabel({ ...nace(inter), order_suffix: "a" })).toBe("DE-FZ487-a");
    expect(nombreDeLaOrden({ ...nace(cliente), order_suffix: "b" })).toBe("DE-170059-b");
    expect(orderLabel(nace({ ...inter, order_suffix: "b", relay_step: 2 }))).toBe("DE-FZ487");
  });
  it("lo que hace devolución a una orden es SOLO su marca; el código, aunque diga DE-123, no", () => {
    expect([esDevolucion({ devolucion_num: 1 }), esDevolucion({ devolucion_num: null }), esDevolucion({}), esDevolucion(null)]).toEqual([true, false, false, false]);
    expect(esDevolucion(mkDelivery({ order_code: "DE-123" }))).toBe(false);
    // La forma del texto solo decide dónde va el guion de la letra.
    expect([numeroConFormaDeDevolucion("DE-FZ487"), numeroConFormaDeDevolucion("DE487"), numeroConFormaDeDevolucion("DE-SUR"), numeroConFormaDeDevolucion(null)]).toEqual([true, false, false, false]);
  });
  it("lo demás se nombra igual que antes: Tr-, cargas, facturas, PO y el cambio con regreso", () => {
    const n = (d: Partial<Delivery>) => numeroDeLaOrden({ po2: null, order_code: "FA100", ...d }).texto;
    expect([n({ relay_step: 1, order_suffix: "a" }), n({ relay_step: 2, order_suffix: "b", invoice_num: "1234" }), n({ order_suffix: "a" }), n({ invoice_num: "1234" }), n({ po2: "77" }), n({ has_return: true, invoice_num: "1234" }), n({ return_of: "x" })])
      .toEqual(["#Tr-FA100-a", "Tr-1234-b", "#FA100a", "1234", "PO 77", "1234", "#FA100"]);
    expect(esDevolucion({ ...mkDelivery({ has_return: true, return_of: "x" }) })).toBe(false);
  });
  it("se encuentra por «DE-», la etiqueta entera, la factura, el número de la original y «devolución», en Órdenes y en el Gestor", () => {
    const d = nace(cliente);
    for (const q of ["DE-", "de-170059", "170059", "fz500", "DE-FZ500", "Devolución", "return"]) {
      expect(coincideConLaBusqueda(d, q), q).toBe(true);
      expect(filasSinAsignar([d], HOY, "dia", ["ready"], "dia", q), q).toHaveLength(1);
    }
    expect(coincideConLaBusqueda(cliente, "DE-")).toBe(false);
  });
});

describe("quién puede", () => {
  const u = (role: UserRole, permissions: string[] | null = null) => ({ role, permissions });
  it("admin, logística, gerente, oficina y quien planifica rutas; el chofer nunca, ni con ese permiso", () => {
    for (const r of ["admin", "logistics", "manager", "accounting"] as UserRole[]) expect(puedeIniciarDevolucion(u(r)), r).toBe(true);
    for (const r of ["sales", "warehouse", "driver"] as UserRole[]) expect(puedeIniciarDevolucion(u(r)), r).toBe(false);
    expect(puedeIniciarDevolucion(u("warehouse", ["route_plan"]))).toBe(true);
    expect(puedeIniciarDevolucion(u("driver", ["route_plan"]))).toBe(false);
    expect(puedeIniciarDevolucion(null)).toBe(false);
  });
  it("sin la 440 (la lista no baja la columna) no sale; con ella, sí; en enseñanza, no", () => {
    const sin = { ...inter }, con = { ...inter, devolucion_num: null };
    expect(hayDevoluciones(sin, false)).toBe(false);
    expect(hayDevoluciones(con, false)).toBe(true);
    expect(ofertaDeDevolucion(u("logistics"), sin, [sin], false)).toBeNull();
    expect(ofertaDeDevolucion(u("logistics"), con, [con], false)).toEqual({ bloqueo: null });
    expect(ofertaDeDevolucion(u("logistics"), con, [con], true)).toBeNull();
    expect(ofertaDeDevolucion(u("driver", ["route_plan"]), con, [con], false)).toBeNull();
    expect(ofertaDeDevolucion(u("logistics"), { ...con, stage: "ready" }, [con], false)).toBeNull();
  });
  it("en el menú de la ficha: solo en una entregada y si la ficha la ofrece; en una DE- no hay reentrega ni duplicar", () => {
    const menu = (extra: Partial<EntradaDeAcciones>, stage: Delivery["stage"] = "delivered") => {
      const r = accionesDeLaFicha({
        yo: { id: "yo", role: "manager", full_name: "Yo", permissions: null }, pedido: { stage, created_by: "yo", assigned_sales_rep: null, assigned_driver: null, store: "x" },
        edicion: "nada", etapaDeEnvio: "pending", puedeRecibirla: false, deshaceAqui: false, borraAqui: false, ocupado: false, salidaEn: null, llegadaEn: null,
        abierto: { anular: false, rechazar: false, recoger: false, dejar: false, pod: false, motivoDeSalto: false, reentrega: false, recogerSinListo: false }, ...extra,
      });
      return [...(r.principal ? [r.principal] : []), ...r.menu];
    };
    const antes = menu({}).map((a) => a.id);
    expect(antes).not.toContain("iniciar_devolucion");
    expect(menu({ devolucion: { bloqueo: null } }).map((a) => a.id).filter((x) => x !== "iniciar_devolucion")).toEqual(antes);
    expect(menu({ devolucion: { bloqueo: null } }).find((a) => a.id === "iniciar_devolucion")).toMatchObject({ texto: { en: "↩ Start return", es: "↩ Iniciar devolución" }, deshabilitada: null });
    expect(menu({ devolucion: { bloqueo: { en: "x", es: "y" } } }).find((a) => a.id === "iniciar_devolucion")?.deshabilitada).toEqual({ en: "x", es: "y" });
    expect(menu({ devolucion: { bloqueo: null } }, "ready").map((a) => a.id)).not.toContain("iniciar_devolucion");
    expect(antes).toContain("reentrega");
    const enUnaDE = menu({ esDevolucion: true }).map((a) => a.id);
    expect(enUnaDE).not.toContain("reentrega");
    expect(enUnaDE).not.toContain("duplicar");
  });
});

describe("qué orden, de dónde y a dónde", () => {
  it("cualquier tipo entregado; entera o partida; de un relevo, el último paso", () => {
    expect(porQueNoSeDevuelve(inter, [inter])).toBeNull();
    expect(porQueNoSeDevuelve({ ...cliente, order_suffix: "a" }, [])).toBeNull();
    expect(porQueNoSeDevuelve({ ...inter, stage: "picked_up" }, [])).toBe("etapa");
    expect(porQueNoSeDevuelve(nace(inter), [])).toBe("etapa");
    expect(porQueNoSeDevuelve({ ...nace(inter), stage: "delivered" }, [])).toBe("ya_es_devolucion");
    const a = { ...inter, id: "a", relay_step: 1, order_suffix: "a" }, b = { ...inter, id: "b", relay_step: 2, order_suffix: "b" };
    expect([porQueNoSeDevuelve(a, [a]), porQueNoSeDevuelve(b, [a, b])]).toEqual(["paso", null]);
    expect(porQueNoSeDevuelve({ ...inter, est_pallets: null, actual_pallets: null }, [])).toBe("sin_pallets");
    expect(porQueNoSeDevuelve({ ...inter, is_training: true }, [])).toBe("practica");
  });
  it("los pallets: lo entregado (el conteo real) menos lo devuelto y lo que viene; una anulada no cuenta", () => {
    const r = (id: string, est: number | null, stage: Delivery["stage"]) => ({ ...nace(inter), id, est_pallets: est, stage });
    expect(palletsPorDevolver(inter, [inter])).toBe(4);
    expect(palletsPorDevolver(inter, [r("x", 1.5, "delivered"), r("y", 1, "approved"), r("z", 4, "canceled")])).toBe(1.5);
    expect(porQueNoSeDevuelve(inter, [r("x", 4, "delivered")])).toBe("todo_devuelto");
    // Una viva sin cuenta de pallets se lo lleva todo.
    expect(palletsPorDevolver(inter, [r("x", null, "approved")])).toBe(0);
  });
  it("se recoge en la tienda que la recibió, o en casa del cliente con su contacto y su punto", () => {
    expect(recogidaDeLaDevolucion(inter, TIENDAS, REGLAS)).toMatchObject({ nombre: "Tienda Sur", direccion: TIENDAS[1].address, contacto: "", punto: null });
    expect(recogidaDeLaDevolucion(cliente, TIENDAS, REGLAS)).toEqual({ tienda: null, nombre: "Obra Uno", direccion: "9 Calle Nueve, Norte TX", contacto: "Persona Uno", telefono: "(956) 555-0100", punto: { lat: 26.4, lng: -98.3 } });
    // El chofer la dejó en otra dirección: esa, con el punto de la entrega, no el pin de la pedida.
    expect(recogidaDeLaDevolucion({ ...cliente, delivered_address: "8 Otra, Sur TX", pod_lat: 26.0, pod_lng: -98.1 }, TIENDAS, REGLAS)).toMatchObject({ direccion: "8 Otra, Sur TX", punto: { lat: 26.0, lng: -98.1 } });
    expect(recogidaDeLaDevolucion({ ...cliente, delivered_address: "8 Otra, Sur TX" }, TIENDAS, REGLAS).punto).toBeNull();
  });
  it("vuelve a la tienda de donde salió, no a la de relevo; nunca al sitio donde se recoge ni a una sin dirección", () => {
    const posibles = tiendasParaDevolver(recogidaDeLaDevolucion(inter, TIENDAS, REGLAS), TIENDAS);
    expect(posibles.map((s) => s.name)).toEqual(["Tienda Norte", "Tienda Relevo"]);
    expect(tiendaPropuesta(inter, [inter], posibles)).toBe("Tienda Norte");
    const a = { ...inter, id: "a", relay_step: 1, order_suffix: "a", delivery_name: "Tienda Relevo" }, b = { ...inter, id: "b", relay_step: 2, order_suffix: "b", pickup_name: "Tienda Relevo" };
    expect(tiendaPropuesta(b, [a, b], posibles)).toBe("Tienda Norte");
    expect(tiendaPropuesta({ ...cliente, pickup_name: "Patio sin nombre", store: "Tienda Relevo" }, [], posibles)).toBe("Tienda Relevo");
    expect(tiendaPropuesta({ ...cliente, pickup_name: null, store: null }, [], posibles)).toBe("");
  });
  it("las comprobaciones, una por una", () => {
    const p = (extra: Partial<DatosDeDevolucion>, todas = [inter]) => problemaDeLaDevolucion(inter, todas, pide(inter, extra), TIENDAS, REGLAS, HOY);
    expect(p({})).toBeNull();
    expect(p({ motivo: "nada" as never })).toBe("MOTIVO");
    expect([p({ motivo: "other" }), p({ motivo: "other", nota: "se mojó" }), p({ nota: "x".repeat(501) })]).toEqual(["NOTA", null, "NOTA"]);
    expect([p({ fecha: "2026-12-27" }), p({ fecha: "2027-01-03" }), p({ fecha: "" }), p({ fecha: "2027-01-04" })]).toEqual(["FECHA", "FECHA", "FECHA", null]);
    expect([p({ pallets: 4 }), p({ pallets: 4.1 }), p({ pallets: 0 }), p({ pallets: NaN })]).toEqual([null, "PALLETS: at most 4", "PALLETS: at most 4", "PALLETS: at most 4"]);
    expect([p({ tienda: "Tienda Sur" }), p({ tienda: "Sin Direccion" }), p({ tienda: "Otra" })]).toEqual(["MISMO_SITIO", "TIENDA", "TIENDA"]);
    const abierta = [inter, nace(inter)];
    expect([p({}, abierta), p({ otra: true }, abierta)]).toEqual(["YA_ABIERTA", null]);
  });
  it("el tipo de falta sale del motivo, y los errores de la base se dicen en claro", () => {
    expect([faltaDelMotivo("wrong_product"), faltaDelMotivo("wrong_quantity"), faltaDelMotivo("damaged"), faltaDelMotivo("")]).toEqual(["wrong_material", "wrong_material", "", ""]);
    expect(codigoDeDevolucion("DEVOLUCION_YA_ABIERTA: this order already has an open return")).toBe("YA_ABIERTA");
    expect(mensajeDeDevolucion("DEVOLUCION_PALLETS: at most 2.50 pallet(s) can be returned", "es")).toBe("Se pueden devolver 2.5 pallet(s) como máximo.");
    expect(mensajeDeDevolucion("Day 2026-12-31 is closed", "en")).toContain("Day 2026-12-31 is closed");
    expect(mensajeDelRelevo("DEVOLUCION_TIPO: a return keeps its order type", "en")).toBe("This is a return: its order type can't be changed.");
  });
});

describe("la orden que nace", () => {
  it("entre tiendas: la prepara la tienda que la tiene; a un cliente: ya está lista, con su contacto", () => {
    const a = nace(inter), b = nace(cliente);
    expect(a).toMatchObject({ order_type: "Transfer", stage: "approved", store: "Tienda Sur", pickup_name: "Tienda Sur", delivery_name: "Tienda Norte", account: "Tienda Norte", devolucion_de: "inter", contact: "" });
    expect(b).toMatchObject({ stage: "ready", store: "Tienda Norte", pickup_name: "Obra Uno", contact: "Persona Uno", pickup_point_lat: 26.4, delivery_name: "Tienda Norte" });
    expect(b.delivery_notes).toContain("Pick up from Persona Uno, (956) 555-0100");
    expect(notaEnLaOriginal(a)).toBe("Return started #DE-FZ487: Tienda Sur → Tienda Norte, 1 pallet(s), unassigned");
    for (const d of [a, b]) expect([d.return_of, d.has_return, d.relay_step, d.redelivery_of].every((x) => x == null)).toBe(true);
  });
  it("no pide factura ni PO, y se puede abrir y guardar: ni «mismo sitio» ni la tienda borrada", () => {
    for (const d of [nace(inter), nace(cliente)]) {
      expect(missingFields(d, REGLAS)).toEqual([]);
      expect(submitBlockers(d, REGLAS, TIENDAS)).toEqual([]);
      expect(origenEsDestino(d, REGLAS.Transfer, TIENDAS)).toBe(false);
      expect(conTiendaDeLaRecogida(d, TIENDAS, REGLAS.Transfer).store).toBe(d.store);
    }
    // Un Transfer cualquiera sigue igual: sin tienda de recogida, su tienda se vacía.
    expect(conTiendaDeLaRecogida(mkDelivery({ order_code: "FA100", pickup_name: "Otro sitio", store: "Tienda Sur" }), TIENDAS, REGLAS.Transfer).store).toBe("");
  });
  it("no es una venta: sin tarifa que reclamar, sin sumar al vendedor, sin avisar al cliente; el chofer sí la cuenta, como Transfer", () => {
    const d = { ...nace(cliente), stage: "delivered" as const, assigned_driver: "Chofer Uno", created_by: "v1", delivery_date: HOY, created_at: "2026-12-28T10:00:00Z", customer_email: "a@example.com", notify_pref: "both" as const };
    expect(noFeeCharged([{ ...d, stage: "ready" }])).toEqual([]);
    expect(noFeeCharged([{ ...d, stage: "ready", order_code: "FA100", devolucion_num: null }])).toHaveLength(1);
    expect(salesRepStatsThisMonth([d], [{ id: "v1", full_name: "Vendedor" } as Profile], new Date("2026-12-28T12:00:00Z"))).toEqual([]);
    for (const tipo of ["night_before", "on_the_way"] as const) expect(decidirAviso(d as never, tipo as never, REGLAS, new Set())).toMatchObject({ ok: false, motivo: "sin_cliente" });
    expect(driverKpis([d], () => 12, undefined, REGLAS)[0]).toMatchObject({ transfers: 1 });
  });
  it("una orden normal a la que alguien llamó «DE-123» sigue siendo una venta: se cuenta, se cobra, pide su factura y avisa", () => {
    const base = mkDelivery({ id: "n", order_code: "FA123", order_type: "Customer", stage: "ready", store: "Tienda Norte", pickup_name: "Tienda Norte", created_by: "v1", created_at: "2026-12-28T10:00:00Z",
      delivery_date: HOY, delivery_name: "Obra Uno", delivery_address: "9 Calle Nueve, Norte TX", invoice_num: null, po2: null, delivery_fee: null, customer_email: "a@example.com", notify_pref: "both" });
    const falsa = { ...base, order_code: "DE-123" };
    const falta = missingFields(falsa, REGLAS);
    expect(falta).toEqual(missingFields(base, REGLAS));
    expect(falta.length).toBeGreaterThan(0);
    expect(submitBlockers(falsa, REGLAS, TIENDAS)).toEqual(submitBlockers(base, REGLAS, TIENDAS));
    expect(JSON.stringify([falta, submitBlockers(falsa, REGLAS, TIENDAS)])).toMatch(/invoice/i);
    expect(noFeeCharged([falsa])).toHaveLength(1);
    expect(salesRepStatsThisMonth([falsa], [{ id: "v1", full_name: "Vendedor" } as Profile], new Date("2026-12-28T12:00:00Z"))).toHaveLength(1);
    expect(decidirAviso(falsa as never, "night_before" as never, REGLAS, new Set())).toEqual(decidirAviso(base as never, "night_before" as never, REGLAS, new Set()));
    expect(porQueNoSeActiva(falsa, [])).toBe(porQueNoSeActiva(base, []));
    expect(conTiendaDeLaRecogida({ ...falsa, order_type: "Transfer", pickup_name: "Otro" }, TIENDAS, REGLAS.Transfer).store).toBe("");
    expect(porQueNoSeDevuelve({ ...falsa, stage: "delivered", est_pallets: 1 }, [])).toBeNull();
  });
  it("cada consulta que aplica una regla pide `devolucion_num`, y sin la 440 se lee sin ella", () => {
    const leer = (r: string) => readFileSync(r, "utf8");
    const kpis = leer("src/app/(app)/faltas-de-ventas-actions.ts");
    expect(kpis).toMatch(/leeConOpcionales[\s\S]{0,420}\["devolucion_num"\]/);
    expect(COLUMNAS_OPCIONALES_DE_ORDEN).toContain("devolucion_num");
    expect(COLUMNAS_OPCIONALES_DE_LA_LISTA).toContain("devolucion_num");
    // El patrón del código no se usa fuera de escribir el número.
    const usan = execFileSync("git", ["grep", "-l", "-e", "numeroConFormaDeDevolucion", "--", "src"], { encoding: "utf8" }).trim().split("\n").filter((f) => !f.endsWith(".test.ts")).sort();
    expect(usan.filter((f) => !["src/lib/devolucion-etiqueta.ts", "src/lib/relevo-etiqueta.ts"].includes(f))).toEqual([]);
  });
  it("el GPS no la da por recogida en la tienda a la que vuelve: sin punto del cliente, no se sabe dónde se recoge", () => {
    const tiendas = TIENDAS.filter((s) => s.lat != null).map((s) => ({ name: s.name, lat: s.lat as number, lng: s.lng as number }));
    const d = nace(cliente);
    expect(sitioDeRecogida(d as never, tiendas)).toMatchObject({ lat: 26.4, lng: -98.3, nombre: "Obra Uno" });
    expect(sitioDeRecogida({ ...d, pickup_point_lat: null, pickup_point_lng: null } as never, tiendas)).toBeNull();
    expect(sitioDeRecogida(nace(inter) as never, tiendas)).toMatchObject({ nombre: "Tienda Sur" });
    // Una orden normal sigue cayendo en «Vendido desde», también si se llama DE-123.
    expect(sitioDeRecogida(mkDelivery({ order_code: "DE-123", pickup_name: "Otro sitio", store: "Tienda Norte" }) as never, tiendas)).toMatchObject({ nombre: "Tienda Norte" });
  });
  it("«Dirección incorrecta» en una devolución no se le carga a quien la inició; en una orden normal, sí", () => {
    const personas = [{ id: "c1", full_name: "Chofer Uno" }];
    const cuenta = (d: Delivery) => direccionesIncorrectas({ ordenes: [{ ...d, assigned_driver: "Chofer Uno", created_by: "jefe" }], personas, desde: HOY, hasta: HOY,
      eventos: [{ delivery_id: d.id, kind: "wrong_address", created_by: "c1", created_at: HOY + "T18:00:00Z" }] as never }).length;
    expect([cuenta(nace(cliente)), cuenta({ ...cliente, order_code: "DE-123" })]).toEqual([0, 1]);
  });
  it("una devolución no se lleva por relevo; un Transfer normal, sí", () => {
    const d = nace(inter);
    expect(porQueNoSeActiva(d, [])).toBe("devolucion");
    expect(porQueNoSeActiva({ ...d, order_code: "FA100", devolucion_num: null }, [])).toBeNull();
  });
  it("para el chofer: la tienda, o el nombre y la dirección del cliente", () => {
    expect(recogidaParaElChofer(nace(inter), TIENDAS, REGLAS)).toEqual({ enTienda: true, tienda: "Tienda Sur" });
    expect(recogidaParaElChofer(nace(cliente), TIENDAS, REGLAS)).toEqual({ enTienda: false, nombre: "Obra Uno", direccion: "9 Calle Nueve, Norte TX" });
  });
  it("entra al planificador con su P y su D: de tienda a tienda, y de la casa del cliente a la tienda", () => {
    const datos = (ordenes: Delivery[]): DatosDelDia => ({
      ordenes: ordenes as unknown as DatosDelDia["ordenes"], choferes: [{ id: "c1", full_name: "Chofer Uno", role: "driver" }],
      ajustesDeChofer: [{ profile_id: "c1", base_store: "Tienda Norte", capacity_pallets: 10, shift_start: "08:00", shift_end: "17:30", returns_to_base: true, routable: true }],
      settings: { stores: TIENDAS, order_type_rules: REGLAS, accounts: [], default_truck_capacity: 12 } as unknown as DatosDelDia["settings"],
    });
    const a = nace(inter), b = nace(cliente);
    const e = entradaDelDia(datos([a, b]));
    const de = (id: string) => e.entrada.ordenes.find((o) => o.id === id);
    expect(de(a.id)).toMatchObject({ origen: puntoDeTienda("Tienda Sur"), destino: puntoDeTienda("Tienda Norte"), pallets: 1 });
    expect(de(b.id)).toMatchObject({ origen: puntoDeRecogida(b.id), destino: puntoDeTienda("Tienda Norte") });
    expect(e.puntos[puntoDeRecogida(b.id)]).toEqual({ lat: 26.4, lng: -98.3 });
    // Sin punto va sin origen (el motor la deja «sin punto»): nunca la hace salir de la tienda a la que vuelve.
    const sin = entradaDelDia(datos([{ ...b, pickup_point_lat: null, pickup_point_lng: null }]));
    expect(sin.entrada.ordenes[0]).toMatchObject({ id: b.id, origen: null });
  });
});

describe("la migración 440 y lo que la pantalla le manda", () => {
  const sql = readFileSync("supabase/migrations/440_iniciar_devolucion.sql", "utf8").split("\r\n").join("\n");
  it("los argumentos son los de la función", () => {
    const firma = /function public\.iniciar_devolucion\(([\s\S]*?)\)\n\s*returns uuid/.exec(sql)?.[1] ?? "";
    expect([...firma.matchAll(/(p_[a-z]+) /g)].map((m) => m[1]).sort()).toEqual(Object.keys(argumentosDeDevolucion(pide(inter))).sort());
    expect(argumentosDeDevolucion(pide(inter, { nota: "  " })).p_nota).toBeNull();
  });
  it("cada error de la función tiene su texto", () => {
    const fn = sql.slice(sql.indexOf("create or replace function public.iniciar_devolucion("));
    const codigos = [...new Set([...fn.matchAll(/raise exception 'DEVOLUCION_([A-Z_]+)/g)].map((m) => m[1]))];
    expect(codigos.length).toBeGreaterThan(12);
    for (const c of codigos) expect(mensajeDeDevolucion(`DEVOLUCION_${c}: x`, "en"), c).not.toContain("DEVOLUCION_");
  });
  it("el chofer se rechaza de forma explícita, la visibilidad niega lo que no es «sí», y los permisos son los de la casa", () => {
    expect(sql).toContain("coalesce(r, '') <> 'driver'");
    expect(sql).toMatch(/\) is not true then\n\s*raise exception 'DEVOLUCION_NO_ENCONTRADA/);
    expect(sql).toMatch(/\)\) is not true then\n\s*raise exception 'DEVOLUCION_FORBIDDEN/);
    expect(sql).toContain("revoke all on function public.iniciar_devolucion(uuid, text, text, numeric, date, uuid, text, boolean) from public, anon;");
    expect(sql.replace(/--.*$/gm, "")).not.toMatch(/alter (role|database)|^\s*(begin|commit);/im);
    expect(sql.replace(/--.*$/gm, "")).not.toMatch(/function public\.guard_delivery_stage\(\)\s*\n?\s*returns/);
  });
  it("la marca y los códigos DE- están reservados: escribirlos a mano se rechaza, y el mensaje se entiende", () => {
    const guard = sql.slice(sql.indexOf("function public.guard_devolucion()"), sql.indexOf("revoke all on function public.guard_devolucion()"));
    expect(guard).toContain("NEW.order_code ~* '^\\s*DE-' and NEW.devolucion_num is null");
    expect(guard.match(/DEVOLUCION_MARCA/g)).toHaveLength(2);
    expect(mensajeDelRelevo("DEVOLUCION_CODIGO: x", "en")).toBe("Order codes starting with DE- are only for returns.");
    expect(mensajeDelRelevo("DEVOLUCION_MARCA: x", "es")).toContain("Iniciar devolución");
  });
  it("su suma de control es la del texto de arriba", () => {
    const [arriba, abajo] = sql.split("-- @ledger-below");
    const suma = /'([0-9a-f]{64})'/.exec(abajo)?.[1];
    expect(createHash("sha256").update(arriba).digest("hex") === suma || createHash("sha256").update(arriba.trimEnd()).digest("hex") === suma || createHash("sha256").update(arriba.trimEnd() + "\n").digest("hex") === suma).toBe(true);
  });
});
