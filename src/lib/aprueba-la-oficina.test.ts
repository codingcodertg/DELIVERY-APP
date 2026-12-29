import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { aprobacionAlGuardar, aprobacionDeLaSOAlCrear, rolQueAprueba } from "./aprueba-la-oficina";
import { faltaParaAprobarLaSO } from "./formulario-nuevo-borrador";
import type { AccountRecord, Delivery, NamedLocation, UserRole } from "./types";

const AHORA = "2026-12-28T15:00:00.000Z";
const cuentas = [{ name: "Tienda Marcada", requires_approval: true }] as unknown as AccountRecord[];
const reglas = { Intertienda: { storeToStore: true, docRef: "po" as const, homeIsDestination: true }, Customer: { docRef: "invoice" as const } };
const tiendas = [{ name: "Tienda A", address: "1 A St" }, { name: "Tienda B", address: "2 B St" }] as NamedLocation[];
const venta = { order_type: "Intertienda", account: "Tienda B", po2: "PO-1", delivery_date: "2026-12-30", est_pallets: 4,
  store: "Tienda A", pickup_name: "Tienda A", pickup_address: "1 A St", delivery_name: "Tienda B", delivery_address: "2 B St" } as Partial<Delivery>;
const OFICINA: UserRole[] = ["accounting", "manager", "admin"];

describe("la SO del formulario nuevo", () => {
  const nace = (role: UserRole, v: Partial<Delivery> = {}) => aprobacionDeLaSOAlCrear({ id: "u1", role }, { ...venta, ...v }, "f1", cuentas, AHORA);
  it("de la oficina y completa: nace aprobada, firmada como en la ficha de siempre", () => {
    for (const rol of OFICINA) expect(nace(rol), rol).toEqual({ stage: "approved", approved_by: "u1", approved_at: AHORA });
  });
  it("sin PO # o sin fecha: pendiente y sin firma, también la del admin", () => {
    for (const rol of OFICINA) for (const v of [{ po2: null }, { po2: " " }, { delivery_date: null }]) expect(nace(rol, v), rol).toEqual({ stage: "pending" });
  });
  it("la cuenta marcada manda también sobre la oficina", () => {
    expect(nace("accounting", { account: "tienda marcada" })).toEqual({ stage: "pending" });
  });
  it("ventas y los demás roles, como siempre: pendiente", () => {
    for (const rol of ["sales", "driver", "warehouse", "logistics"] as UserRole[]) expect(nace(rol), rol).toEqual({ stage: "pending" });
  });
});

describe("al guardar la edición de una pendiente", () => {
  const antes = { ...venta, id: "o1", stage: "pending", sales_order_of: "f1", po2: null, delivery_date: null } as unknown as Delivery;
  const guarda = (o: { rol?: UserRole; creador?: string | null; antes?: Partial<Delivery>; guardado?: Partial<Delivery> } = {}) => aprobacionAlGuardar({
    yo: { role: o.rol ?? "accounting" }, rolDelCreador: o.creador === undefined ? "accounting" : o.creador,
    antes: { ...antes, ...o.antes }, guardado: { po2: "PO-1", delivery_date: "2026-12-30", ...o.guardado }, cuentas, reglas, tiendas,
  });
  it("de la oficina y ya completa: se aprueba, y el extra deja pasar la guarda de setStage con la orden vieja", () => {
    for (const rol of OFICINA) {
      const extra = guarda({ rol });
      expect(extra, rol).toEqual({ po2: "PO-1", delivery_date: "2026-12-30" });
      expect(faltaParaAprobarLaSO(antes, "approved")).not.toBeNull();
      expect(faltaParaAprobarLaSO(antes, "approved", extra)).toBeNull();
    }
  });
  it("si ya estuvo aprobada y alguien la regresó, no se aprueba sola", () => {
    expect(guarda({ antes: { approved_at: AHORA } })).toBeNull();
  });
  it("si el dato ya estaba, se aprueba igual y no se reescribe", () => {
    expect(guarda({ antes: { po2: "PO-1", delivery_date: "2026-12-30" } })).toEqual({});
  });
  it("sigue pendiente: falta un dato, cuenta marcada, la creó ventas, no se sabe quién, o la guarda ventas", () => {
    for (const rol of OFICINA) expect(guarda({ rol, guardado: { delivery_date: null } }), rol).toBeNull();
    expect(guarda({ guardado: { account: "Tienda Marcada" } })).toBeNull();
    for (const creador of ["sales", "logistics", null]) expect(guarda({ creador }), String(creador)).toBeNull();
    for (const rol of ["sales", "driver", "warehouse", "logistics"] as UserRole[]) expect(guarda({ rol }), rol).toBeNull();
  });
  it("una de cliente sin factura no se aprueba sola, tampoco para el admin", () => {
    const cliente = { sales_order_of: null, order_type: "Customer", invoice_num: null } as Partial<Delivery>;
    for (const rol of OFICINA) expect(guarda({ rol, antes: cliente }), rol).toBeNull();
  });
  it("la factura que volvió a pendiente al llegar el material: al ponerle factura y fecha queda aprobada", () => {
    const factura = { sales_order_of: null, order_type: "Customer", account: "Cliente", contact: "X", delivery_phone: "1", invoice_num: null, delivery_fee: 50, delivery_windows: "0830-1730" } as Partial<Delivery>;
    expect(guarda({ antes: factura, guardado: { invoice_num: "123", po2: null } })).toEqual({ invoice_num: "123", delivery_date: "2026-12-30" });
  });
  it("solo desde pendiente", () => {
    for (const stage of ["draft", "rejected", "approved"] as const) expect(guarda({ antes: { stage } }), stage).toBeNull();
  });
});

describe("dónde se aplica", () => {
  it("logística no aprueba: el guard se lo rechaza", () => {
    expect(OFICINA.every(rolQueAprueba)).toBe(true);
    expect(["logistics", "sales", "warehouse", "driver", "", null].some(rolQueAprueba)).toBe(false);
  });
  it("la ficha aprueba con el mismo setStage que el botón, y se cierra", () => {
    const ficha = readFileSync("src/components/OrderModal.tsx", "utf8");
    const bloque = ficha.slice(ficha.indexOf("const extra = aprobacionAlGuardar("), ficha.indexOf('notify(t("Saved and approved"') + 90);
    expect(bloque).toContain('await setStage(existing!.id, "approved", undefined, extra)');
    expect(bloque).toContain("onClose()");
  });
});
