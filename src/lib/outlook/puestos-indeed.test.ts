import { describe, expect, it } from "vitest";
import { puestosDisponibles, puestoParaTitulo } from "./puestos-indeed";

// Datos como los de producción (2026-12-07).
const ROLES = ["Sales Representative", "Warehouse Associate", "Accounting Associate"];
const CONJUNTOS = [
  { id: "acc", name: "Accounting", role: "Accounting Associate" },
  { id: "def", name: "Default", role: null },
  { id: "drv", name: "Driver", role: "Driver" },
  { id: "inv", name: "Inventory Coordinator", role: "Inventory Coordinator" },
  { id: "sal", name: "Sales Representative", role: "Sales" },
  { id: "wha", name: "Warehouse Associate", role: "Warehouse Associate" },
  { id: "whs", name: "Warehouse Supervisor", role: "Warehouse Supervisor" },
];
const PREGUNTAS = [
  { role: "Sales", set_id: "sal", active: true },
  { role: "Sales Representative", set_id: "sal", active: true },
  { role: "all", set_id: "def", active: true },
];

describe("puestosDisponibles", () => {
  it("Ajustes + puestos de los conjuntos, sin repetir el conjunto de ventas", () => {
    const p = puestosDisponibles(ROLES, CONJUNTOS, PREGUNTAS);
    expect(p.map((x) => x.puesto)).toEqual([
      "Accounting Associate",
      "Driver",
      "Inventory Coordinator",
      "Sales Representative",
      "Warehouse Associate",
      "Warehouse Supervisor",
    ]);
    expect(p.find((x) => x.puesto === "Sales Representative")?.conjunto).toBe("Sales Representative");
    expect(p.find((x) => x.puesto === "Inventory Coordinator")?.conjunto).toBe("Inventory Coordinator");
  });
});

describe("puestoParaTitulo (regla del dueño)", () => {
  const roles = ["Sales Representative", "Warehouse Associate", "Accounting Associate"];
  it.each([
    ["Inventory and Warehouse Coordinator", "Warehouse Associate"],
    ["Warehouse Associate", "Warehouse Associate"],
    ["Inventory Coordinator", "Warehouse Associate"],
    ["Delivery Driver", "Warehouse Associate"],
    ["Forklift Operator", "Warehouse Associate"],
    ["Inside Sales Representative", "Sales Representative"],
    ["Sales Associate", "Sales Representative"],
    ["Staff Accountant", "Accounting Associate"],
    ["Accounting Clerk", "Accounting Associate"],
    ["Bookkeeper", "Accounting Associate"],
    ["sales representative", "Sales Representative"],
    ["Cashier", "Warehouse Associate"],
    ["", "Warehouse Associate"],
  ])("%s → %s", (titulo, puesto) => expect(puestoParaTitulo(titulo, roles)).toBe(puesto));
  it("sin título → Warehouse Associate", () => {
    expect(puestoParaTitulo(null, roles)).toBe("Warehouse Associate");
    expect(puestoParaTitulo(undefined, roles)).toBe("Warehouse Associate");
  });
  it("null si el puesto de la regla ya no está en Ajustes", () => expect(puestoParaTitulo("Sales Rep", ["Warehouse Associate"])).toBeNull());
});
