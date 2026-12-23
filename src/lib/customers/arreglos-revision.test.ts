import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PrefsProvider } from "@/lib/prefs";
import { SolicitudesDeCliente } from "@/app/customers/SolicitudesDeCliente";
import { almacenDeLaBase, VISTA_DE_CLIENTES, VISTA_DE_SOLICITUDES } from "./almacen";
import { almacenDemo } from "./demo";
import { nombreDelExcel } from "./excel-de-la-lista";
import { celda, clienteDeLaBase, fecha, nombreDeComision } from "./reglas";
import { solicitudDeLaBase } from "./solicitud-de-cliente";
import { leeTratos } from "./tratos-de-la-base";
import { conVendedores } from "./vendedores";

/* Los defectos de la revisión del 2026-12-22 en Clientes (los que no piden migración). */
const en = (a: string) => a;
const leer = (p: string) => readFileSync(p, "utf8").split("\r\n").join("\n");
const pinta = (mas: Record<string, unknown>) => renderToStaticMarkup(createElement(PrefsProvider, null, createElement(SolicitudesDeCliente, { solicitudes: [], clientes: [], esAdmin: true, almacen: almacenDemo(), onDecidida: () => {}, onClose: () => {}, t: en, ...mas })));
type Fila = Record<string, unknown>;
type Llamada = { tabla: string; cols: string; op: unknown; filtros: [string, string, unknown][]; rango: [number, number] | null };
/** Una base de mentira: aplica eq / in / gte y range, y apunta cada consulta. `responde` puede contestar con un error. */
function base(datos: Record<string, Fila[]>, responde?: (l: Llamada) => { code: string; message: string } | null) {
  const llamadas: Llamada[] = [];
  const from = (tabla: string) => ({ select: (cols: string, op?: unknown) => {
    const l: Llamada = { tabla, cols, op, filtros: [], rango: null };
    llamadas.push(l);
    const q = {
      eq: (c: string, v: unknown) => { l.filtros.push(["eq", c, v]); return q; },
      in: (c: string, v: unknown) => { l.filtros.push(["in", c, v]); return q; },
      gte: (c: string, v: unknown) => { l.filtros.push(["gte", c, v]); return q; },
      ilike: () => q, order: () => q,
      range: (a: number, b: number) => { l.rango = [a, b]; return q; },
      then: (ok: (r: unknown) => unknown, no?: (e: unknown) => unknown) => {
        const error = responde?.(l) ?? (tabla in datos ? null : { code: "PGRST205", message: "no table" });
        let filas = error ? null : datos[tabla]!.filter((f) => l.filtros.every(([t, c, v]) => (t === "eq" ? f[c] === v : t === "in" ? (v as unknown[]).includes(f[c]) : String(f[c]) >= String(v))));
        const count = filas?.length ?? null;
        if (filas && l.rango) filas = filas.slice(l.rango[0], l.rango[1] + 1);
        return Promise.resolve({ data: (op as { head?: boolean })?.head ? null : filas, error, count }).then(ok, no);
      },
    };
    return q;
  } });
  return { sb: { from, schema: () => ({ from }) } as never, llamadas };
}

describe("5 · el nombre del vendedor, nunca su id (D-707)", () => {
  const perfiles = [
    { id: "u-ana", full_name: "Ana Demo", left_at: null, role: "sales" },
    { id: "u-ido", full_name: "Ido Demo", left_at: "2026-10-01", role: "sales" },
    { id: "u-jefe", full_name: "Jefe Demo", left_at: null, role: "manager" },
  ];
  const filas = ["u-ana", "u-ido", "u-jefe", "u-nadie"].map((rep_id, i) => ({ id: i + 1, store: "MCA", account: "A" + i, rep_id, rep2_id: rep_id === "u-ana" ? "u-ido" : null }));
  it("el que se fue y el que cambió de puesto siguen con su nombre, también al releer", async () => {
    const { sb, llamadas } = base({ perfiles_publicos: perfiles, [VISTA_DE_CLIENTES]: filas });
    const a = almacenDeLaBase(sb);
    for (let i = 0; i < 2; i++) {
      const r = await a.leer();
      expect(r.ok && r.valor.map((c) => c.rep_name)).toEqual(["Ana Demo", "Ido Demo", "Jefe Demo", null]);
      expect(r.ok && r.valor[0]!.rep2_name).toBe("Ido Demo");
    }
    // Una lectura de vendedores y UNA de los que faltaban: a quien no existe no se le vuelve a preguntar.
    expect(llamadas.filter((l) => l.tabla === "perfiles_publicos")).toHaveLength(2);
    // Para elegir, solo los activos (D-707).
    const v = await a.vendedores();
    expect(v.ok && v.valor.map((x) => x.id)).toEqual(["u-ana"]);
  });
  it("si los nombres no se pudieron leer, no se dan por leídos: la siguiente vez salen", async () => {
    let falla = true;
    const { sb } = base({ perfiles_publicos: perfiles, [VISTA_DE_CLIENTES]: filas.slice(0, 1) }, (l) => (falla && l.tabla === "perfiles_publicos" ? { code: "57014", message: "timeout" } : null));
    const a = almacenDeLaBase(sb);
    const r = await a.leer();
    expect(r.ok && r.valor[0]!.rep_name).toBeNull();
    falla = false;
    const r2 = await a.leer();
    expect(r2.ok && r2.valor[0]!.rep_name).toBe("Ana Demo");
  });
  it("sin nombre conocido se dice que no se sabe, en la lista y en la ficha; el id no sale", () => {
    const [c] = conVendedores([clienteDeLaBase({ id: 1, store: "MCA", account: "A", rep_id: "u-nadie" })], new Map());
    expect(nombreDeComision(c!, en)).toBe("Name not available");
    expect(celda(c!, "rep_id", (_e, es) => es)).toBe("Nombre no disponible");
    for (const f of ["HistorialDelCliente", "SolicitudesDeCliente", "NotasInternas"]) expect(readFileSync(`src/app/customers/${f}.tsx`, "utf8"), f).not.toContain("slice(0, 8)");
    expect(readFileSync("src/app/customers/FichaDeCliente.tsx", "utf8")).not.toContain("<option value={valor}>{valor}</option>");
  });
});

describe("5 · y en las solicitudes: el vendedor pedido sale con su nombre", () => {
  it("un segundo vendedor propuesto llega con nombre a la tarjeta, y el primero no toma el del otro", async () => {
    const { filaDeSolicitud, cambiosParaLaFicha } = await import("./revision-de-solicitud");
    const { sb } = base({ [VISTA_DE_SOLICITUDES]: [{ ...solicitud(3, "pending", "2026-12-01T10:00:00Z"), kind: "edicion", customer_id: 1, payload: { rep2_id: "u-dos" }, before: { rep2_id: null } }], perfiles_publicos: [{ id: "u-dos", full_name: "Dos Demo" }, { id: "u-ana", full_name: "Ana Demo" }] });
    const r = await almacenDeLaBase(sb).solicitudes();
    if (!r.ok) throw new Error(r.error);
    const hoy = { ...clienteDeLaBase({ id: 1, store: "MCA", account: "A", rep_id: "u-uno" }), rep_name: "Uno Demo" };
    const fila = filaDeSolicitud(r.valor[0]!, hoy);
    expect([fila.rep_name, fila.rep2_name]).toEqual(["Uno Demo", "Dos Demo"]);
    expect(cambiosParaLaFicha(r.valor[0]!, hoy)!.anterior.rep2_name).toBeNull();
    // Y si lo pedido es cambiar el primero, el nombre es el del nuevo, no el de hoy.
    expect(filaDeSolicitud({ ...r.valor[0]!, payload: { rep_id: "u-ana" }, nombres_de_vendedor: { "u-ana": "Ana Demo" } }, hoy).rep_name).toBe("Ana Demo");
  });
});

const solicitud = (id: number, status: string, created_at: string): Fila => ({ id, requested_by: "u-ana", stores: ["MCA"], payload: { account: "S" + id }, status, created_at, kind: "alta", created_ids: [] });

describe("9 · una solicitud pendiente nunca se queda fuera", () => {
  const aprobadas = Array.from({ length: 700 }, (_, i) => solicitud(i + 1, "approved", "2026-12-01T10:00:00Z"));
  const abiertas = [solicitud(901, "pending", "2026-09-01T10:00:00Z"), solicitud(902, "review", "2026-09-02T10:00:00Z")];
  it("con 700 aprobadas, la pendiente y la de revisar llegan igual (con la 432 y sin ella)", async () => {
    for (const tabla of [VISTA_DE_SOLICITUDES, "customer_requests"]) {
      const { sb } = base({ [tabla]: [...aprobadas, ...abiertas], perfiles_publicos: [] });
      const r = await almacenDeLaBase(sb).solicitudes();
      if (!r.ok) throw new Error(r.error);
      expect(r.valor.filter((s) => s.status === "pending" || s.status === "review").map((s) => s.id), tabla).toEqual([901, 902]);
      expect(r.valor.filter((s) => s.status === "approved"), tabla).toHaveLength(500);
    }
  });
  it("más de mil abiertas se leen por páginas, y si una de las dos lecturas falla se dice", async () => {
    const muchas = Array.from({ length: 1200 }, (_, i) => solicitud(i + 1, "pending", "2026-12-01T10:00:00Z"));
    const r = await almacenDeLaBase(base({ [VISTA_DE_SOLICITUDES]: muchas, perfiles_publicos: [] }).sb).solicitudes();
    expect(r.ok && r.valor.length).toBe(1200);
    const mal = await almacenDeLaBase(base({ [VISTA_DE_SOLICITUDES]: muchas, perfiles_publicos: [] }, (l) => (l.filtros.some((f) => f[1] === "status" && (f[2] as string[]).includes("approved")) ? { code: "57014", message: "timeout" } : null)).sb).solicitudes();
    expect(mal.ok).toBe(false);
  });
});

describe("7 · un fallo no se pinta como vacío", () => {
  const panel = (mas: Record<string, unknown>) => pinta({ solicitudes: [], ...mas });
  it("las solicitudes que no se pudieron leer: el motivo y «Reintentar», no «aún no hay»", () => {
    expect(panel({})).toContain("No requests yet");
    const html = panel({ fallo: "It took too long. Try again.", onReintentar: () => {} });
    expect(html).toContain("It took too long.");
    expect(html).toContain("data-reintentar");
    expect(html).not.toContain("No requests yet");
    expect(html).not.toMatch(/class="cnt">0</);
    // Con las de antes a la vista, se siguen viendo y se avisa.
    const conViejas = panel({ fallo: "x", onReintentar: () => {}, solicitudes: [solicitudDeLaBase(solicitud(7, "pending", "2026-12-01T10:00:00Z"))] });
    expect(conViejas).toContain("data-reintentar");
    expect(conViejas).toMatch(/class="cnt">1</);
  });
  it("órdenes y cotizaciones: sin permiso no es lo mismo que un fallo", async () => {
    const lee = (code: string) => leeTratos(base({ deliveries: [], estimator_quotes: [] }, (l) => (l.tabla === "deliveries" ? { code, message: "x" } : null)).sb, { id: 1, account: "A" });
    expect(await lee("42501")).toMatchObject({ fallan: ["orden"], sinPermiso: ["orden"] });
    expect(await lee("57014")).toMatchObject({ fallan: ["orden"], sinPermiso: [] });
    const h = leer("src/app/customers/HistorialDeTratos.tsx");
    expect(h).toContain("leido.fallan.length === 0 && filas.length === 0");
  });
  it("los archivos que no se pudieron leer no son «sin archivos» ni «falta el formulario»; la búsqueda en toda la empresa, tampoco", () => {
    const f = leer("src/app/customers/FichaDeCliente.tsx");
    const archivos = f.slice(f.indexOf("function ArchivosDeLaFicha("), f.indexOf("Editar los contactos (D-668)"));
    expect(archivos).not.toContain("setArchivos([]);\n    setAviso(");
    expect(archivos).toContain("data-archivos-no-leidos");
    const c = leer("src/app/customers/Clientes.tsx");
    expect(c).toContain("data-busqueda-fallida");
    expect(c).toMatch(/const porQueVacia = \(\) => \{\n(.*\n)?\s*if \(falloDeBusqueda\)/);
  });
});

describe("8 · las fechas son de Texas, no de Londres", () => {
  it("la noche del día 1 es el día 1, en invierno y en verano; una fecha sin hora no se mueve", async () => {
    expect(fecha("2026-12-02T03:30:00+00:00")).toBe("12/01/2026");
    expect(fecha("2026-07-02T04:30:00Z")).toBe("07/01/2026");
    expect(fecha("2026-12-02")).toBe("12/02/2026");
    expect(nombreDelExcel(new Date("2026-12-02T03:30:00Z"))).toBe("customers-2026-12-01.xlsx");
    const { diaDe, momentoDe } = await import("./fechas");
    expect([diaDe("2026-12-02T03:30:00Z"), diaDe("2026-12-02"), diaDe(null)]).toEqual(["2026-12-01", "2026-12-02", ""]);
    expect([momentoDe("2026-12-02T03:30:00Z"), momentoDe("2026-07-02T04:30:00.123+00:00")]).toEqual(["12/01/2026 21:30", "07/01/2026 23:30"]);
  });
  it("la casilla del filtro «Actualizado» es el mismo día que enseña la celda", async () => {
    const { opcionesDeColumna } = await import("./cabeceras");
    const { agrupaEnEmpresas } = await import("./empresas");
    const { FILTRO_INICIAL } = await import("./reglas");
    const c = clienteDeLaBase({ id: 1, store: "MCA", account: "A", updated_at: "2026-12-02T03:30:00Z" });
    const op = opcionesDeColumna(agrupaEnEmpresas([c], FILTRO_INICIAL), {}, "updated_at", en);
    expect(JSON.stringify(op)).toContain("2026-12-01");
    expect(celda(c, "updated_at", en)).toBe("12/01/2026");
  });
  it("las solicitudes enseñan el día de aquí", () => {
    const html = pinta({ solicitudes: [solicitudDeLaBase(solicitud(7, "pending", "2026-12-02T03:30:00Z"))] });
    expect(html).toContain("2026-12-01");
    expect(html).not.toContain("2026-12-02");
  });
});

describe("3 · releer solo lo que cambió", () => {
  const filas = [{ id: 1, store: "MCA", account: "A", updated_at: "2026-12-01T10:00:00Z" }, { id: 2, store: "MCA", account: "B", updated_at: "2026-12-03T10:00:00Z" }];
  it("las filas tocadas desde esa hora, por la vista (o la tabla sin la 432), y cuántas ve ahora", async () => {
    for (const con432 of [true, false]) {
      const { sb, llamadas } = base({ customers: filas, ...(con432 ? { [VISTA_DE_CLIENTES]: filas } : {}), perfiles_publicos: [] });
      const r = await almacenDeLaBase(sb).cambiados!("2026-12-02T00:00:00.000Z");
      expect(r.ok && [r.valor.filas.map((c) => c.id), r.valor.total, r.valor.completa]).toEqual([[2], 2, true]);
      // El conteo no baja filas ni pide crédito: solo «id», sin cuerpo.
      expect(llamadas.filter((l) => l.op)).toMatchObject([{ tabla: "customers", cols: "id", op: { count: "exact", head: true } }]);
    }
  });
  it("de las solicitudes, solo cuáles siguen abiertas y en qué estado", async () => {
    const { sb, llamadas } = base({ customer_requests: [solicitud(1, "approved", "x"), solicitud(2, "pending", "x")] });
    const r = await almacenDeLaBase(sb).solicitudesAbiertas!();
    expect(r.ok && r.valor).toEqual(["2:pending"]);
    expect(llamadas[0]!.cols).toBe("id, status");
  });
});
