import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SATURDAY_WINDOW, WEEKDAY_ALL_DAY_WINDOW } from "./constants";
import { saleElCuadroDeFranjas } from "./delivery-windows";
import { filasAlGuardar, facturaVacia, opcionesDeLaFichaPara, pestanaVacia, TIPOS_NUEVOS, tipoNuevoAlAbrir, tiposNuevosPara } from "./formulario-nuevo-borrador";
import { opcionesDeTipo, SUFIJO_IT_CLIENTE, TEXTO_DEL_SUBTIPO } from "./intertienda-cliente";

/** Lo pedido en la junta del 2026-12-28 para el formulario de orden nueva. */
const modal = readFileSync(join(__dirname, "../components/OrderModal.tsx"), "utf8").replace(/\r\n/g, "\n");
const TIPOS = ["Customer", "Transfer", "Intertienda", "Proveedor", "Other"];
const VALORES = opcionesDeTipo(TIPOS, "Intertienda", "Customer").map((o) => o.value);
const ficha = (rol: string, ...conserva: string[]) => opcionesDeLaFichaPara(rol, VALORES, TIPOS, "Intertienda", conserva);

describe("«Stock para tienda»: solo cambia el texto", () => {
  it("se lee igual en la primera pantalla, en la ficha y en el encabezado", () => {
    const nuevo = { en: "For Stock from Store", es: "Stock para tienda" };
    expect(TIPOS_NUEVOS.find((x) => x.valor === "intertienda_stock")?.texto).toEqual(nuevo);
    expect(TEXTO_DEL_SUBTIPO.stock).toEqual(nuevo);
    for (const l of ["en", "es"] as const) expect(opcionesDeTipo(TIPOS, "Intertienda", "Customer", l).find((o) => o.value === "Intertienda")?.label).toBe(nuevo[l]);
  });
  it("lo guardado sigue siendo el tipo Intertienda", () => {
    expect(VALORES).toEqual(["Customer", "Transfer", "Intertienda", "Intertienda" + SUFIJO_IT_CLIENTE, "Proveedor", "Other"]);
  });
});

describe("el tipo que ya viene elegido", () => {
  it("Office y Office Manager: Customer Sales Order; los demás, ninguno", () => {
    expect(["accounting", "manager"].map(tipoNuevoAlAbrir)).toEqual(["customer_sales_order", "customer_sales_order"]);
    expect(["sales", "admin", "logistics", "driver", "warehouse", null].map(tipoNuevoAlAbrir)).toEqual(["", "", "", "", "", ""]);
  });
});

describe("ventas: sin Transfer, Stock para tienda ni Supplier", () => {
  it("en la primera pantalla", () => {
    expect(tiposNuevosPara("sales").map((x) => x.valor)).toEqual(["customer_invoice", "customer_sales_order", "customer_pickup", "other"]);
    for (const r of ["accounting", "manager", "admin", "logistics", "driver"]) expect(tiposNuevosPara(r)).toEqual([...TIPOS_NUEVOS]);
  });
  it("en la ficha completa, sin perder el tipo que la orden ya tiene (ni el que tenía al abrirla)", () => {
    expect(ficha("sales", "Other")).toEqual(["Customer", "Intertienda" + SUFIJO_IT_CLIENTE, "Other"]);
    expect(ficha("sales", "Transfer")).toContain("Transfer");
    expect(ficha("sales", "Customer", "Intertienda")).toContain("Intertienda");
    expect(ficha("sales", "Intertienda")).not.toContain("Transfer");
    expect(ficha("accounting", "Customer")).toEqual(VALORES);
  });
  it("sus órdenes de venta (SO) se siguen creando como Intertienda", () => {
    const { ventas } = filasAlGuardar("customer_sales_order", facturaVacia(), [pestanaVacia()], { me: { id: "v", full_name: "Vendedor", store: "Norte" }, tiendas: [], tipoCliente: "Customer", tipoIntertienda: "Intertienda" });
    expect(ventas.map((v) => v.order_type)).toEqual(["Intertienda"]);
  });
});

describe("el cuadro de franjas", () => {
  it("no sale con «todo el día» (entre semana o sábado); con otra ventana, una a medida o ninguna, vuelve", () => {
    expect([WEEKDAY_ALL_DAY_WINDOW, SATURDAY_WINDOW].map((v) => saleElCuadroDeFranjas(v, false))).toEqual([false, false]);
    expect(["0830-1200", "0900-1100", "", null].map((v) => saleElCuadroDeFranjas(v, false))).toEqual([true, true, true, true]);
  });
  it("en Stock para tienda no sale nunca", () => {
    expect(["0830-1200", "", WEEKDAY_ALL_DAY_WINDOW].map((v) => saleElCuadroDeFranjas(v, true))).toEqual([false, false, false]);
  });
  it("el desplegable de la ventana no depende del cuadro", () => {
    expect(modal).toContain('<WindowSel val={d.delivery_windows} fecha={d.delivery_date} on={(v) => set("delivery_windows", v)} disabled={!salesFields || fechaPendiente}');
  });
});

describe("la lista roja «Faltan»", () => {
  it("sale cerrada, con la cuenta en su renglón", () => {
    expect(modal).toContain("const [faltanAbierto, setFaltanAbierto] = useState(false);");
    expect(modal).toMatch(/<details className="card" data-faltan open=\{faltanAbierto\}[^\n]*\n\s*<summary[^\n]*\(\{missing\.length\}\)<\/summary>/);
  });
  it("se abre sola cuando algo que falta para el envío", () => {
    const bloqueo = modal.slice(modal.indexOf("const blockSubmit ="), modal.indexOf("const fechaNoVale ="));
    expect(bloqueo.split("setFaltanAbierto(true);").length - 1).toBe(2);
    expect(modal).toContain("{ setFaltanAbierto(true); return false; }");
  });
});
