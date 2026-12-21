import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TarjetasDeLaFicha } from "@/app/customers/FichaDeCliente";
import { clienteDeLaBase } from "./reglas";
import { cambiosParaLaFicha, filaDeSolicitud } from "./revision-de-solicitud";

/** El dueño, 2026-12-20: «everto is seeing credit and terms, sales rep should not see that in customers» (D-728 en «Solicitudes»). */
const t = (en: string, _es: string) => en;
const hoy = clienteDeLaBase({ id: 1, store: "MCA", account: "ACME", terms: "Net 30", credit_limit: 20000, phone: "(956) 555-0100" });
const s = { kind: "edicion" as const, customer_id: 1, stores: ["MCA"], status: "pending" as const, before: { terms: "Net 30", credit_limit: 20000, phone: "(956) 555-0100" }, payload: { terms: "Net 15", credit_limit: 25000, phone: "(956) 555-0199" } };
const pinta = (esVendedor: boolean) => renderToStaticMarkup(createElement(TarjetasDeLaFicha, { cliente: filaDeSolicitud(s, hoy), cambios: cambiosParaLaFicha(s, hoy) ?? undefined, esVendedor, t }));

describe("la solicitud no enseña crédito ni términos al vendedor", () => {
  it("ni la tarjeta, ni lo cambiado suelto en «Contacto»", () => {
    const html = pinta(true);
    expect(html).not.toContain('data-grupo="credito"');
    for (const x of ["15 days", "30 days", "Net 15", "25,000", "20,000"]) expect(html).not.toContain(x);
    expect(html).toContain("(956) 555-0199");
  });
  it("el admin, la oficina y el gerente la siguen viendo", () => {
    const html = pinta(false);
    expect(html).toContain('data-grupo="credito"');
    expect(html).toContain("15 days");
    expect(html).toContain("$25,000");
  });
  it("el panel de solicitudes recibe quién mira y lo pasa a las dos fichas", () => {
    const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8");
    expect(leer("src/app/customers/Clientes.tsx")).toContain("esAdmin={puedeDecidirSolicitudes} esVendedor={esVendedor} almacen={almacen}");
    const panel = leer("src/app/customers/SolicitudesDeCliente.tsx");
    expect(panel.match(/<TarjetasDeLaFicha/g)).toHaveLength(2);
    expect(panel.match(/esVendedor=\{esVendedor\}/g)).toHaveLength(3);
    expect(panel).toContain("correccionesDelAdmin(s).filter((c) => veElCampo(c.key, { esVendedor, alta: false }))");
  });
});
