import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DIAS_DE_BORRADOR, enLaVentanaDeOrdenes, ordenesVisibles, type ContextoDeLista } from "./ordenes-visibles";
import { pastillasDeOrdenes, PASTILLA_TODAS } from "./pastillas-de-ordenes";
import { PESTANA_ATRASADAS } from "./atrasadas";
import { ROLE_INFO } from "./constants";
import { mkDelivery } from "./__fixtures";
import { seesAllHistory, shiftDateISO, todayISO, withinRetention } from "./utils";
import type { OrderTypeRules } from "./required";
import type { Delivery, NamedLocation, UserRole } from "./types";

/**
 * D-392. El dueño, 2026-09-25: *«ONLY LOGISTICS AND admin CAN SEE DAYS BEFORE YESTERDAY»*.
 *
 * En Órdenes, quien no es admin ni logística no ve **nada** con fecha anterior a ayer: ni la atrasada
 * abierta (que D-384 le daba en «Outdated»), ni lo que encuentre buscando. La pastilla «Outdated» no le
 * sale. Admin y logística siguen como en D-384.
 *
 * **D-404 (2026-09-26)** mueve TODA atrasada abierta a «Outdated», también la de ayer, y la pastilla
 * vuelve a salir a todos: la ventana de arriba no cambia, así que quien no es admin ni logística
 * encuentra allí solo las de ayer.
 */

const leer = (r: string) => readFileSync(r, "utf8").split("\r\n").join("\n");
const plano = (s: string) => s.replace(/\s+/g, " ");
const ids = (l: readonly Delivery[]) => l.map((d) => d.id).sort();

const HOY = todayISO();
const AYER = shiftDateISO(HOY, -1);
const ANTEAYER = shiftDateISO(HOY, -2);
const HACE_DIEZ = shiftDateISO(HOY, -10);
const MANANA = shiftDateISO(HOY, 1);

const REGLAS: OrderTypeRules = { SinDocumento: { docRef: "none" } };
const TIENDAS: NamedLocation[] = [{ name: "Norte" }] as NamedLocation[];
const YO = "u-yo";

const orden = (id: string, stage: Delivery["stage"], delivery_date: string | null) =>
  mkDelivery({ id, stage, delivery_date, order_type: "SinDocumento", store: "Norte", created_by: YO, invoice_num: "F-" + id });

/**
 * Datos que contradicen: la abierta vieja es justo la que D-374/D-384 dejaban ver (por atrasada), la
 * entregada vieja la que dejaba ver la búsqueda, y la de ayer la que tiene que seguir saliendo. Todas
 * son de quien mira y de etapas que almacén ve, para que lo único que las separe sea la fecha.
 */
const DIA = [
  orden("vieja-abierta", "ready", HACE_DIEZ),
  orden("anteayer-abierta", "approved", ANTEAYER),
  orden("vieja-entregada", "delivered", HACE_DIEZ),
  orden("ayer-abierta", "approved", AYER),
  orden("hoy", "approved", HOY),
  orden("manana", "approved", MANANA),
  orden("sin-fecha", "approved", null),
];
const VIEJAS = ["anteayer-abierta", "vieja-abierta", "vieja-entregada"];

const ctxDe = (role: UserRole, over: Partial<ContextoDeLista> = {}): ContextoDeLista => ({
  me: { id: YO, role, store: "Norte" },
  teaching: false,
  // El primer eslabón de la cadena, no un booleano inventado: `ROLE_CAPS` → `seesAllHistory`.
  veTodoElHistorial: seesAllHistory(role),
  busqueda: "",
  reglas: REGLAS,
  tiendas: TIENDAS,
  tiendasDeAlmacen: role === "warehouse" ? ["norte"] : [],
  ...over,
});

// Se recorre `ROLE_INFO`: un rol nuevo entra solo en el lado que no ve días viejos.
const TODOS = Object.keys(ROLE_INFO) as UserRole[];
const SIN_DIAS_VIEJOS = TODOS.filter((r) => !seesAllHistory(r));
const CON_DIAS_VIEJOS = TODOS.filter((r) => seesAllHistory(r));

describe("quién ve los días anteriores a ayer", () => {
  it("de fábrica, solo admin y logística", () => {
    expect([...CON_DIAS_VIEJOS].sort()).toEqual(["admin", "logistics"]);
  });
});

describe("D-531 · un BORRADOR dura 7 días en Órdenes («draft quedan hata 7 dias es lo unico que no tiene la reglas de ayer hoyy y manana»)", () => {
  const HOY_FIJO = "2026-10-12"; // lunes: el caso medido (borrador del sábado 10)
  it("el borrador del sábado sigue el lunes, y hasta 7 días atrás", () => {
    expect(DIAS_DE_BORRADOR).toBe(7);
    expect(enLaVentanaDeOrdenes({ stage: "draft", delivery_date: "2026-10-10" }, HOY_FIJO)).toBe(true);
    expect(enLaVentanaDeOrdenes({ stage: "draft", delivery_date: "2026-10-05" }, HOY_FIJO)).toBe(true);  // justo 7
    expect(enLaVentanaDeOrdenes({ stage: "draft", delivery_date: "2026-10-04" }, HOY_FIJO)).toBe(false); // 8: fuera
  });
  it("solo el borrador: la misma fecha en cualquier otra etapa sigue con el corte de ayer", () => {
    for (const stage of ["pending", "approved", "ready", "picked_up", "delivered", "canceled", "rejected"]) {
      expect(enLaVentanaDeOrdenes({ stage, delivery_date: "2026-10-10" }, HOY_FIJO), stage).toBe(false);
      expect(enLaVentanaDeOrdenes({ stage, delivery_date: "2026-10-11" }, HOY_FIJO), stage).toBe(true);
    }
  });
  it("sin fecha, el borrador sigue saliendo siempre, como antes", () => {
    expect(enLaVentanaDeOrdenes({ stage: "draft", delivery_date: null }, HOY_FIJO)).toBe(true);
  });
  it("la lista de Órdenes de un vendedor lo aplica (pasa por `pasaLaVentana`)", () => {
    const sabado = mkDelivery({ id: "b", stage: "draft", delivery_date: "2026-10-10", created_by: "u-ventas", store: "RDZ McAllen" });
    const src = readFileSync("src/lib/ordenes-visibles.ts", "utf8");
    expect(src).toContain("if (d.stage === \"draft\") return d.delivery_date.slice(0, 10) >= shiftDateISO(hoy, -DIAS_DE_BORRADOR);");
    expect(src).toMatch(/export function pasaLaVentana[\s\S]*?return enLaVentanaDeOrdenes\(d\);/);
    expect(sabado.stage).toBe("draft");
  });
});

describe("`enLaVentanaDeOrdenes`: ayer, hoy, futuro y sin fecha; nada más", () => {
  it("anteayer no, ayer sí", () => {
    expect(enLaVentanaDeOrdenes({ delivery_date: ANTEAYER })).toBe(false);
    expect(enLaVentanaDeOrdenes({ delivery_date: AYER })).toBe(true);
  });
  it("hoy, mañana y sin fecha, sí", () => {
    for (const f of [HOY, MANANA, null]) expect(enLaVentanaDeOrdenes({ delivery_date: f }), String(f)).toBe(true);
  });
  it("con el día fijado, el suelo se mueve con él", () => {
    expect(enLaVentanaDeOrdenes({ delivery_date: "2026-09-21" }, "2026-09-23")).toBe(false);
    expect(enLaVentanaDeOrdenes({ delivery_date: "2026-09-22" }, "2026-09-23")).toBe(true);
  });
  it("y NO es `withinRetention`: esa sigue dejando pasar la atrasada abierta, para almacén y chofer", () => {
    const abiertaVieja = { delivery_date: HACE_DIEZ, stage: "ready" };
    expect(withinRetention(abiertaVieja)).toBe(true);
    expect(enLaVentanaDeOrdenes(abiertaVieja)).toBe(false);
  });
});

describe("en Órdenes, quien no es admin ni logística no ve nada anterior a ayer", () => {
  for (const role of SIN_DIAS_VIEJOS) {
    it(`${role}: ni en la lista, ni en «Outdated»; la de ayer, en las dos (D-407)`, () => {
      const { visibles, atrasadas } = ordenesVisibles(DIA, ctxDe(role));
      for (const v of VIEJAS) expect(ids(visibles), v).not.toContain(v);
      // Control: la de ayer sí le sale y la de hoy en la lista, así que el corte es de fecha y no de
      // rol. La de ayer, en «Outdated» Y en la lista: hasta D-407 se exigía que NO estuviera en la
      // lista (D-404); el dueño, 2026-09-26 por la tarde, *«outdated que también salga en all»*.
      expect(ids(atrasadas)).toEqual(["ayer-abierta"]);
      expect(ids(visibles)).toContain("ayer-abierta");
      expect(ids(visibles)).toContain("hoy");
    });

    it(`${role}: buscando la factura de una orden de hace 10 días, no la encuentra`, () => {
      const { visibles, atrasadas } = ordenesVisibles(DIA, ctxDe(role, { busqueda: "F-vieja-abierta" }));
      // D-1213: el manager SÍ la encuentra buscándola (el dueño, 2026-11-28).
      expect(ids(visibles)).toEqual(role === "manager" ? ["vieja-abierta"] : []);
      expect(ids(atrasadas)).toEqual(role === "manager" ? ["vieja-abierta"] : []);
      // Control: la misma búsqueda de la de ayer sí encuentra, en la lista normal (buscando, la
      // atrasada sale también ahí, D-384/D-404) y en «Outdated».
      const deAyer = ordenesVisibles(DIA, ctxDe(role, { busqueda: "F-ayer-abierta" }));
      expect(ids(deAyer.visibles)).toEqual(["ayer-abierta"]);
      expect(ids(deAyer.atrasadas)).toEqual(["ayer-abierta"]);
    });
  }
});

describe("admin y logística, como en D-384", () => {
  for (const role of CON_DIAS_VIEJOS) {
    it(`${role}: las abiertas atrasadas —ayer incluida— en «Outdated», la entregada vieja en la lista`, () => {
      const { visibles, atrasadas } = ordenesVisibles(DIA, ctxDe(role));
      expect(ids(atrasadas)).toEqual(["anteayer-abierta", "ayer-abierta", "vieja-abierta"]);
      expect(ids(visibles)).toContain("vieja-entregada");
    });

    it(`${role}: buscando, encuentra la de hace 10 días`, () => {
      expect(ids(ordenesVisibles(DIA, ctxDe(role, { busqueda: "F-vieja-abierta" })).visibles)).toEqual(["vieja-abierta"]);
    });
  }

  it("quien mira «como» otro rol sigue viendo como admin: cuenta el rol REAL (D-239)", () => {
    // La pantalla calcula `veTodoElHistorial` con `realRole`; aquí, un admin viendo como office.
    const { atrasadas } = ordenesVisibles(DIA, ctxDe("accounting", { veTodoElHistorial: seesAllHistory("admin") }));
    expect(ids(atrasadas)).toEqual(["anteayer-abierta", "ayer-abierta", "vieja-abierta"]);
  });
});

describe("la pastilla «Outdated» (D-404: para todos, como «Factura pendiente»)", () => {
  // Las cuentas salen de la lista real de cada rol, no de un número inventado.
  const filaDe = (role: UserRole) => {
    const { atrasadas } = ordenesVisibles(DIA, ctxDe(role));
    return pastillasDeOrdenes({ etapas: ["approved", "ready"], todasAprueban: false, cuentas: { [PESTANA_ATRASADAS]: atrasadas.length }, filtro: PASTILLA_TODAS, pendientesSinTienda: false });
  };

  for (const role of SIN_DIAS_VIEJOS) {
    it(`${role}: le sale, con la de ayer (1)`, () => {
      expect(filaDe(role).find((p) => p.key === PESTANA_ATRASADAS)?.cuenta).toBe(1);
    });
  }
  for (const role of CON_DIAS_VIEJOS) {
    it(`${role}: le sale, con las tres`, () => {
      expect(filaDe(role).find((p) => p.key === PESTANA_ATRASADAS)?.cuenta).toBe(3);
    });
  }
});

describe("la pantalla usa todo esto", () => {
  const pagina = plano(leer("src/app/(app)/page.tsx"));

  it("la ventana de fechas se decide con el rol REAL y la capacidad `history`, la misma pregunta de D-392", () => {
    expect(pagina).toContain("const veTodoElHistorial = seesAllHistory(realRole, me?.permissions);");
    // Y la fila de pastillas ya no la recibe: «Outdated» sale para todos (D-404).
    expect(pagina).not.toContain("veDiasViejos");
  });

  it("`pasaLaVentana` corta con `enLaVentanaDeOrdenes`, navegando y buscando", () => {
    const lib = plano(leer("src/lib/ordenes-visibles.ts"));
    // Hasta D-407 llevaba delante la exención de D-313 (`pendientesEntran`); ya no existe.
    expect(lib).toContain("if (teaching || veTodoElHistorial) return true; // D-1213: el manager ve lo pasado SOLO si lo busca en la barra (el dueño, 2026-11-28: «solamente si lo buscan directamente // en el search bar»; Patricia no encontraba la 180450 para ver sus fotos). Navegando, la ventana de siempre. if (ctx.me?.role === \"manager\" && (ctx.busqueda ?? \"\").trim()) return true; if (ctx.me?.role === \"sales\" && ctx.chip === \"all\") return enLaVentanaDeOrdenes(d, todayISO(), DIAS_ATRAS_DE_VENTAS_EN_TODAS); return enLaVentanaDeOrdenes(d); }"); // D-803
    expect(lib).not.toContain("pendientesEntran &&");
  });
});
