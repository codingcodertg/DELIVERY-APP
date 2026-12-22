import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { origenDeLaRecogida, recogidaLibre, recogidaLibreDeLaOrden } from "./recogida-libre";
import { aplicaTipo, type ContextoDelUsuario } from "./order-sites";
import { eligeOrigen, eligeRecogida, opcionesDeRecogida } from "./order-endpoints";
import { origenesPermitidos, origenFijo } from "./origen-libre";
import { recogidaParaElChofer } from "./recogida-y-ruta-del-dia";
import { zonaDeLaRecogida } from "./zonas";
import { direccionesARevisar } from "./direccion-completa";
import { entradaDelDia, filasDeParadas, puntoDeRecogida, type DatosDelDia } from "./route-plan/entrada";
import type { NamedLocation, OrderTypeRule } from "./types";

/**
 * Una Intertienda con «Origen libre» marcado en Datos no pierde su recogida (D-NEXT).
 *
 * Las reglas son las de producción, leídas el 2026-12-21: Intertienda lleva `anyOrigin` ADEMÁS de `storeToStore` y
 * `homeIsDestination`. Las órdenes, las tiendas y los puntos son inventados.
 */
const REGLAS: Record<string, OrderTypeRule> = {
  Other: { docRef: "none", anyOrigin: true },
  Customer: { docRef: "invoice", storeToStore: false },
  Transfer: { docRef: "estimate", storeToStore: true },
  Proveedor: { docRef: "hidden", hasCustomer: false, storeToStore: false },
  Intertienda: { docRef: "po", anyOrigin: true, storeToStore: true, homeIsDestination: true },
};
/** La misma, sin la casilla: tiene que dar lo mismo. */
const SIN_CASILLA = { ...REGLAS, Intertienda: { ...REGLAS.Intertienda, anyOrigin: false } };
const TIENDAS: NamedLocation[] = [
  { name: "Tienda Norte", address: "100 Norte Ave, Villa Norte, TX 70001", lat: 30.1, lng: -99.1 },
  { name: "Tienda Sur", address: "200 Sur Blvd, Villa Sur, TX 70002", lat: 30.2, lng: -99.2 },
  { name: "Tienda Este", address: "300 Este Rd, Villa Este, TX 70003", lat: 30.3, lng: -99.3 },
];
const [NORTE, SUR, ESTE] = TIENDAS;
const CIUDADES = ["Villa Norte", "Villa Sur", "Villa Este", "Pueblo Lejano"];

type Orden = Record<string, unknown> & { order_type: string; store?: string | null; pickup_name?: string | null; pickup_address?: string | null; pickup_point_lat?: number | null; pickup_point_lng?: number | null };
const IT: Orden = { id: "it1", order_type: "Intertienda", store: NORTE.name, pickup_name: SUR.name, pickup_address: SUR.address, pickup_point_lat: null, pickup_point_lng: null };
const TECLEADA = { pickup_name: "Bodega Inventada", pickup_address: "9 Bodega Ln, Pueblo Lejano, TX 70009", pickup_point_lat: 30.9, pickup_point_lng: -99.9 };

const dia = (o: Orden, reglas = REGLAS, conZonas = false) => entradaDelDia({
  settings: { stores: TIENDAS, order_type_rules: reglas },
  choferes: conZonas ? [{ id: "c1", full_name: "Chofer Uno", role: "driver" }] : [],
  ajustesDeChofer: conZonas ? [{ profile_id: "c1", base_store: NORTE.name, base_location: NORTE.name, does_routes: true, preferred_zones: ["Villa Sur"] }] : [],
  basesDelDia: [], planPublicado: null, bloqueadas: [],
  ordenes: [{ id: "x", stage: "ready", order_code: "X", delivery_name: ESTE.name, delivery_address: ESTE.address, delivery_lat: null, delivery_lng: null, delivery_windows: null, est_pallets: 1, actual_pallets: null, pickup_duration: null, delivery_duration: null, assigned_driver: null, input_date: null, input_time: null, account: null, customer_type: null, is_training: false, updated_at: "", ...o }],
} as unknown as DatosDelDia);
const orden = (o: Orden, reglas = REGLAS) => dia(o, reglas).entrada.ordenes[0];

describe("el motor («Planificar el día» y «Repartir entre varios»): de dónde sale la orden", () => {
  it("Intertienda sin punto tecleado: la tienda de la recogida, con su carga fija y sin nombre tecleado", () => {
    const o = orden(IT);
    expect(o.origen).toBe("tienda:tienda sur");
    expect(o.nombreDeRecogida).toBeUndefined();
    expect(o.cargaFijaMin).toBeTypeOf("number");
    expect(dia(IT).puntos["tienda:tienda sur"]).toEqual({ lat: SUR.lat, lng: SUR.lng });
  });
  it("con la casilla o sin ella, la entrada entera es la misma", () => {
    for (const o of [IT, { ...IT, pickup_name: null, pickup_address: null }, { ...IT, pickup_name: "Sin Tienda", pickup_address: "x" }]) {
      expect(dia(o)).toEqual(dia(o, SIN_CASILLA));
    }
  });
  it("sin nombre de recogida, o con uno que no es tienda y sin punto: manda `store`", () => {
    expect(orden({ ...IT, pickup_name: null, pickup_address: null }).origen).toBe("tienda:tienda norte");
    expect(orden({ ...IT, pickup_name: "", pickup_address: "" }).origen).toBe("tienda:tienda norte");
    expect(orden({ ...IT, pickup_name: "Bodega Inventada", pickup_address: "9 Bodega Ln" }).origen).toBe("tienda:tienda norte");
    expect(orden({ ...IT, store: null, pickup_name: "Nadie" }).origen).toBeNull();
  });
  it("con un punto tecleado, gana el punto, aunque el nombre sea el de una tienda", () => {
    for (const nombre of [TECLEADA.pickup_name, SUR.name]) {
      const o = { ...IT, ...TECLEADA, pickup_name: nombre };
      const d = dia(o);
      expect(d.entrada.ordenes[0].origen).toBe(puntoDeRecogida("it1"));
      expect(d.puntos[puntoDeRecogida("it1")]).toEqual({ lat: 30.9, lng: -99.9 });
      expect(d.entrada.ordenes[0].nombreDeRecogida).toBe(nombre);
    }
  });
  it("un punto con el nombre y la dirección de la tienda no lo tecleó nadie: es la tienda (una sola visita)", () => {
    expect(orden({ ...IT, pickup_point_lat: 30.2001, pickup_point_lng: -99.2001 }).origen).toBe("tienda:tienda sur");
    // Un punto viejo (de otra tienda) tampoco manda sobre la tienda elegida.
    expect(orden({ ...IT, pickup_point_lat: ESTE.lat, pickup_point_lng: ESTE.lng }).origen).toBe("tienda:tienda sur");
    // Y un punto huérfano, sin dirección, tampoco.
    expect(orden({ ...IT, pickup_name: null, pickup_address: null, pickup_point_lat: 30.9, pickup_point_lng: -99.9 }).origen).toBe("tienda:tienda norte");
  });
  it("Otro y Proveedor, como hasta hoy: su punto, o sin origen", () => {
    for (const order_type of ["Other", "Proveedor"]) {
      expect(orden({ ...IT, ...TECLEADA, order_type }).origen).toBe(puntoDeRecogida("it1"));
      expect(orden({ ...IT, ...TECLEADA, order_type, pickup_point_lat: null, pickup_point_lng: null }).origen).toBeNull();
      // El nombre de una tienda con la dirección de otro sitio NO es la tienda (D-782).
      expect(orden({ ...IT, order_type, pickup_address: TECLEADA.pickup_address }).origen).toBeNull();
      expect(orden({ ...IT, order_type, pickup_name: null, pickup_address: null }).origen).toBeNull();
      expect(orden({ ...IT, ...TECLEADA, order_type, pickup_name: SUR.name, pickup_address: SUR.address }).origen).toBe(puntoDeRecogida("it1"));
    }
  });
  it("Otro y Proveedor con el nombre Y la dirección de una tienda, sin punto (el paso B de un relevo): el punto de esa tienda", () => {
    for (const order_type of ["Other", "Proveedor"]) {
      const o = orden({ ...IT, order_type });
      expect(o.origen).toBe("tienda:tienda sur");
      expect(o.nombreDeRecogida).toBeUndefined();
    }
  });
  it("un tipo sin «Origen libre» no cambia: ni mira el punto", () => {
    for (const order_type of ["Customer", "Transfer"]) {
      expect(orden({ ...IT, order_type }).origen).toBe("tienda:tienda sur");
      expect(orden({ ...IT, ...TECLEADA, order_type }).origen).toBe("tienda:tienda norte");
    }
  });
  it("la parada P del plan se llama como la tienda", () => {
    const d = dia(IT);
    const filas = filasDeParadas({ rutas: [{ chofer: "c1", paradas: [{ tipo: "P", orden: "it1", punto: d.entrada.ordenes[0].origen, etiqueta: "P1", visita: 1, llegada: 0, salida: 0, esperaMin: 0, servicioMin: 0, tardeMin: 0, cargaAlSalir: 1, tramoMin: 0, tramoMillas: 0, fijada: false }] }] } as never,
      d.entrada, d.puntos, TIENDAS);
    expect(filas[0]).toMatchObject({ place: SUR.name, lat: SUR.lat, lng: SUR.lng });
  });
});

describe("la función compartida", () => {
  it("por tipo: solo Otro y Proveedor se teclean", () => {
    expect(Object.keys(REGLAS).filter((k) => recogidaLibre(REGLAS[k]))).toEqual(["Other", "Proveedor"]);
  });
  it("por orden: una Intertienda es libre solo con un punto tecleado", () => {
    expect(recogidaLibreDeLaOrden(IT, REGLAS, TIENDAS)).toBe(false);
    expect(recogidaLibreDeLaOrden({ ...IT, ...TECLEADA }, REGLAS, TIENDAS)).toBe(true);
    expect(recogidaLibreDeLaOrden({ ...IT, ...TECLEADA }, SIN_CASILLA, TIENDAS)).toBe(false);
    expect(recogidaLibreDeLaOrden({ ...IT, order_type: "Other" }, REGLAS, TIENDAS)).toBe(true);
  });
  it("una tienda sin punto en Ajustes no vale como origen: se pasa a `store`", () => {
    const sinPin = TIENDAS.map((t) => (t.name === SUR.name ? { name: t.name, address: t.address } : t));
    expect(origenDeLaRecogida(IT, sinPin, REGLAS)).toMatchObject({ libre: false, tienda: { name: NORTE.name } });
  });
});

describe("lo que se enseña", () => {
  it("al chofer, la tienda (sin dirección); con un punto tecleado, el sitio y su dirección", () => {
    expect(recogidaParaElChofer(IT, TIENDAS, REGLAS)).toEqual({ enTienda: true, tienda: SUR.name });
    expect(recogidaParaElChofer({ ...IT, pickup_name: null, pickup_address: null }, TIENDAS, REGLAS)).toEqual({ enTienda: true, tienda: NORTE.name });
    expect(recogidaParaElChofer({ ...IT, ...TECLEADA }, TIENDAS, REGLAS)).toEqual({ enTienda: false, nombre: TECLEADA.pickup_name, direccion: TECLEADA.pickup_address });
    expect(recogidaParaElChofer({ ...IT, order_type: "Other" }, TIENDAS, REGLAS)).toEqual({ enTienda: false, nombre: SUR.name, direccion: SUR.address });
  });
  it("la ciudad de recogida: la de la tienda, también sin dirección escrita; con punto tecleado, la de su dirección", () => {
    expect(zonaDeLaRecogida(IT, TIENDAS, CIUDADES, REGLAS)).toBe("Villa Sur");
    expect(zonaDeLaRecogida({ ...IT, pickup_name: null, pickup_address: null }, TIENDAS, CIUDADES, REGLAS)).toBe("Villa Norte");
    expect(zonaDeLaRecogida({ ...IT, ...TECLEADA }, TIENDAS, CIUDADES, REGLAS)).toBe("Pueblo Lejano");
  });
  it("al guardar, la dirección de una tienda nuestra no se revisa ni se busca en el mapa", () => {
    expect(direccionesARevisar({ ...IT, delivery_address: ESTE.address }, null, TIENDAS, REGLAS)).toEqual([]);
    expect(direccionesARevisar({ ...IT, order_type: "Other", delivery_address: "" }, null, TIENDAS, REGLAS)).toHaveLength(1);
  });
});

describe("la ficha", () => {
  const ctx = (miTienda: string | null): ContextoDelUsuario => ({ rol: miTienda ? "sales" : "admin", miTienda, tipos: Object.keys(REGLAS), tiendas: TIENDAS, reglas: REGLAS });
  const cliente = { order_type: "Customer", store: SUR.name, pickup_name: SUR.name, pickup_address: SUR.address, delivery_name: "", delivery_address: "" };
  it("pasar a Intertienda conserva la tienda de recogida (quien no tiene tienda propia)", () => {
    expect(aplicaTipo(cliente, "Intertienda", ctx(null))).toMatchObject({ store: SUR.name, pickup_name: SUR.name, pickup_address: SUR.address });
  });
  it("quien tiene tienda la recibe y elige a quién le compra: las dos puntas vacías (D-312), y elegirla rellena la recogida", () => {
    const d = aplicaTipo(cliente, "Intertienda", ctx(NORTE.name));
    expect(d).toMatchObject({ delivery_name: NORTE.name, store: "", pickup_name: "" });
    expect(eligeOrigen(d, SUR.name, TIENDAS)).toMatchObject({ store: SUR.name, pickup_name: SUR.name, pickup_address: SUR.address });
  });
  it("a Otro y a Proveedor se sigue vaciando (D-753)", () => {
    for (const tipo of ["Other", "Proveedor"]) expect(aplicaTipo(cliente, tipo, ctx(null))).toMatchObject({ pickup_name: "", pickup_address: "" });
  });
  it("la recogida ofrece nuestras tiendas menos la que recibe", () => {
    expect(opcionesDeRecogida({ delivery_name: NORTE.name }, TIENDAS)).toEqual([SUR.name, ESTE.name]);
  });
  it("«Vendido desde» sigue ofreciendo todas las tiendas a ventas: eso es lo que da «Origen libre»", () => {
    const yo = { role: "sales", store: NORTE.name } as never;
    const todas = TIENDAS.map((t) => t.name);
    expect(origenesPermitidos(todas, yo, REGLAS.Intertienda, NORTE.name, TIENDAS)).toEqual(todas);
    expect(origenFijo(yo, REGLAS.Intertienda, TIENDAS)).toBe(false);
  });
  it("elegir una tienda suelta el punto que traía la recogida anterior; sin punto, no escribe esas columnas", () => {
    const vieja = { ...IT, pickup_point_lat: 30.9, pickup_point_lng: -99.9 };
    expect(eligeOrigen(vieja, ESTE.name, TIENDAS)).toMatchObject({ pickup_name: ESTE.name, pickup_point_lat: null, pickup_point_lng: null });
    expect(eligeRecogida(vieja, ESTE.name, TIENDAS)).toMatchObject({ pickup_name: ESTE.name, pickup_point_lat: null, pickup_point_lng: null });
    expect(eligeRecogida({ store: NORTE.name }, ESTE.name, TIENDAS)).not.toHaveProperty("pickup_point_lat");
    expect(eligeOrigen({}, ESTE.name, TIENDAS)).not.toHaveProperty("pickup_point_lat");
  });
  it("en pantalla: «Vendido desde» y la recogida de una Intertienda dependen de la regla del tipo", () => {
    const modal = readFileSync("src/components/OrderModal.tsx", "utf8");
    expect(modal).toContain("const recogidaLibreDelTipo = recogidaLibre(reglaDelTipo);");
    expect(modal).toContain("opts={opcionesDeRecogida(d, settings.stores)}");
  });
});
