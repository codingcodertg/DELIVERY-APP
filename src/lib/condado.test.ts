import { describe, it, expect } from "vitest";
import { condadoDeOrden, condadoDeTienda, condadoDelChofer } from "./condado";
import { cupoLocal, type Calendario } from "./usa-cupo-de-dias";

// Las tiendas de Ajustes como están en producción (2026-12-03).
const TIENDAS = [
  { name: "RDZ Brownsville", address: "3913 North Expy, Brownsville, TX 78520, United States" },
  { name: "RDZ Weslaco", address: "1102 W Expressway 83, Weslaco, TX 78596" },
  { name: "RDZ Pharr", address: "1120, East Expressway 83, Pharr, Hidalgo County, Texas, 78577" },
  { name: "RDZ McAllen", address: "4301 W U.S. Business 83, McAllen, TX 78501" },
  { name: "RDZ Edinburg", address: "4201 W University Dr, Edinburg, TX 78539" },
  { name: "Bodega Azul", address: "5216 N Expressway 77/83 Expy, Brownsville, TX 78520" },
];

describe("condado (375)", () => {
  it("Brownsville, BRO, Harlingen, San Benito y Cameron son Cameron; lo demás, Hidalgo", () => {
    expect(condadoDeTienda("RDZ Brownsville", TIENDAS)).toBe("Cameron");
    expect(condadoDeTienda("BRO")).toBe("Cameron");
    expect(condadoDeTienda("RDZ Harlingen")).toBe("Cameron");
    expect(condadoDeTienda("RDZ San Benito")).toBe("Cameron");
    expect(condadoDeTienda("Cameron Park")).toBe("Cameron");
    for (const t of ["RDZ Pharr", "RDZ McAllen", "RDZ Edinburg", "RDZ Weslaco", "RDZ Mission"]) expect(condadoDeTienda(t, TIENDAS)).toBe("Hidalgo");
    expect(condadoDeTienda(null)).toBe("Hidalgo");
    expect(condadoDeTienda("  ")).toBe("Hidalgo");
  });

  it("la dirección de Ajustes cuenta: una bodega en Brownsville es Cameron", () => {
    expect(condadoDeTienda("Bodega Azul", TIENDAS)).toBe("Cameron");
    expect(condadoDeTienda("Bodega Azul")).toBe("Hidalgo"); // sin Ajustes no hay dirección
  });

  it("la orden va por su tienda de recogida; si no es tienda (proveedor) o falta, por la que vendió", () => {
    expect(condadoDeOrden({ pickup_name: "RDZ Weslaco", store: "RDZ Brownsville" }, TIENDAS)).toBe("Hidalgo");
    expect(condadoDeOrden({ pickup_name: "RDZ Brownsville", store: "RDZ Pharr" }, TIENDAS)).toBe("Cameron");
    expect(condadoDeOrden({ pickup_name: "DALTILE", store: "RDZ Brownsville" }, TIENDAS)).toBe("Cameron");
    expect(condadoDeOrden({ pickup_name: null, store: "RDZ McAllen" }, TIENDAS)).toBe("Hidalgo");
    expect(condadoDeOrden({ pickup_name: "", store: "" }, TIENDAS)).toBe("Hidalgo");
    expect(condadoDeOrden(null)).toBe("Hidalgo");
  });

  it("el chofer va por su base de Ajustes; si no tiene, por la tienda del perfil", () => {
    expect(condadoDelChofer("RDZ Brownsville", null, TIENDAS)).toBe("Cameron");
    expect(condadoDelChofer("RDZ McAllen", "RDZ Brownsville", TIENDAS)).toBe("Hidalgo");
    expect(condadoDelChofer(" ", "RDZ Brownsville", TIENDAS)).toBe("Cameron");
    expect(condadoDelChofer(null, null)).toBe("Hidalgo");
  });
});

describe("cupo por condado en el demo (cupoLocal, 375)", () => {
  const LUN = "2026-12-07";
  const choferes = [
    { id: "max", nombre: "Maximo", tienda: "RDZ Brownsville" },
    { id: "jul", nombre: "Julio", tienda: "RDZ Pharr" },
    { id: "ern", nombre: "Ernesto", tienda: "RDZ McAllen" },
  ];
  const cal: Calendario = {
    semana: choferes.map((c) => ({ dow: 1, driver_id: c.id })), excepciones: [], cerrados: [],
    topes: choferes.map((c) => ({ driver_id: c.id, max_orders: 2, max_miles: 200 })),
  };
  // Dos órdenes de Brownsville llenan Cameron (un chofer, tope 2); Hidalgo (dos choferes, tope 4) sigue abierto.
  const filas = [
    { id: "1", delivery_date: LUN, stage: "approved", pickup_name: "RDZ Brownsville", store: "RDZ Brownsville" },
    { id: "2", delivery_date: LUN, stage: "approved", pickup_name: "DALTILE", store: "RDZ Brownsville" },
    { id: "3", delivery_date: LUN, stage: "approved", pickup_name: "RDZ Weslaco", store: "RDZ Brownsville" },
  ];
  it("cada condado cuenta sus choferes y sus órdenes", () => {
    const [cam] = cupoLocal(cal, choferes, filas, LUN, 1, null, [], { condado: "Cameron", tiendas: TIENDAS });
    const [hid] = cupoLocal(cal, choferes, filas, LUN, 1, null, [], { condado: "Hidalgo", tiendas: TIENDAS });
    expect(cam.choferes).toBe(1);
    expect(cam.usado.ordenes).toBe(2);
    expect(cam.estado).toBe("lleno");
    expect(hid.choferes).toBe(2);
    expect(hid.usado.ordenes).toBe(1);
    expect(hid.estado).toBe("abierto");
  });
  it("sin condado, toda la compañía como antes", () => {
    const [todo] = cupoLocal(cal, choferes, filas, LUN, 1);
    expect(todo.choferes).toBe(3);
    expect(todo.usado.ordenes).toBe(3);
  });
  it("un condado sin choferes ese día queda cerrado (sin_choferes) solo para él", () => {
    const sinMax = { ...cal, excepciones: [{ day: LUN, driver_id: "max", works: false }] };
    expect(cupoLocal(sinMax, choferes, filas, LUN, 1, null, [], { condado: "Cameron", tiendas: TIENDAS })[0].motivo).toBe("sin_choferes");
    expect(cupoLocal(sinMax, choferes, filas, LUN, 1, null, [], { condado: "Hidalgo", tiendas: TIENDAS })[0].estado).toBe("abierto");
  });
});
