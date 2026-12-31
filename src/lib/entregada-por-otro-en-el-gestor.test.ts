import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Cableado en el Gestor de Rutas (texto del código): el botón «Cambiar entrega» solo para admin y solo en las
// entregadas; Guardar hace UN updateDelivery con el parche y luego la nota; y nada de window.prompt ni window.confirm.
const pagina = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8").split("\r\n").join("\n");

const bloque = (desde: string, hasta: string) => {
  const i = pagina.indexOf(desde);
  const j = pagina.indexOf(hasta, i);
  expect(i).toBeGreaterThan(-1);
  expect(j).toBeGreaterThan(i);
  return pagina.slice(i, j);
};

describe("«Cambiar entrega» en el Gestor", () => {
  it("el botón está una sola vez, dentro del bloque que solo ve el admin en una entregada, y abre esa orden", () => {
    expect(pagina.split("data-cambiar-entrega={d.id}").length - 1).toBe(1);
    const admin = bloque('{me.role === "admin" && fp.tipo === "D" && hecho && !soloLectura && (', "data-cambiar-entrega={d.id}");
    expect(admin).toContain('<div className="acciones-de-parada" data-admin-mueve-entregada>');
    expect(admin).not.toContain("</tr>");
    expect(pagina).toContain("onClick={() => abreCambioDeEntrega(d)} data-cambiar-entrega={d.id}");
    expect(pagina).toContain('{t("Change delivery", "Cambiar entrega")}</button>');
    expect(pagina).not.toContain("No fue este chofer");
  });

  it("Guardar escribe UN updateDelivery con el parche, y después la nota", () => {
    const cuerpo = bloque("const guardaCambioDeEntrega = async", "\n  };");
    expect(cuerpo.split("await updateDelivery(").length - 1).toBe(1);
    expect(cuerpo.indexOf("await updateDelivery(")).toBeLessThan(cuerpo.indexOf("await addNote(x.order.id, notaDeCambioDeEntrega(x.order, x))"));
    expect(cuerpo).not.toContain("stage");
    expect(cuerpo).not.toContain("window.");
  });

  it("el día siempre se puede elegir, hasta hoy, y se avisa cuando se quita la hora", () => {
    const dialogo = bloque("{cambioDeEntrega && (() => {", "{renombrando != null && (");
    expect(dialogo).toContain('type="date" max={hoy} value={x.dia}');
    expect(dialogo).toContain("data-entregada-quita-hora");
    expect(dialogo).toContain("disabled={motivo != null}");
  });

  it("una orden ya entregada no pasa por las reglas de agendar cuando la corrige el admin", () => {
    const dp = readFileSync(join(process.cwd(), "src/lib/data-provider.tsx"), "utf8");
    expect(dp).toContain("(!!patchIn.pod_delivered_at || yaEntregada)");
  });
});
