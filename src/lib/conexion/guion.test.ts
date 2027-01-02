import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GUION_DE_CONEXION } from "./guion";

// Ejecuta el guion tal como va en la página, con un documento de mentira que solo sabe lo que el guion usa.
class Nodo {
  attrs: Record<string, string> = {}; style = { cssText: "" }; hijos: Nodo[] = []; padre: Nodo | null = null;
  textContent = ""; src = ""; href = ""; rel = ""; async = false;
  constructor(public tagName: string) {}
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  hasAttribute(k: string) { return k in this.attrs; }
  appendChild(n: Nodo) { n.padre = this; this.hijos.push(n); }
  insertBefore(n: Nodo) { n.padre = this; this.hijos.unshift(n); }
  get firstChild() { return this.hijos[0] ?? null; }
  remove() { if (this.padre) this.padre.hijos = this.padre.hijos.filter((x) => x !== this); }
}
type Ventana = { __rtgFranja: (e: string) => void; recargas: number };

function monta(red: { version: () => unknown; fichero: () => { status: number } }) {
  const oyentes: Record<string, (ev: unknown) => void> = {};
  const head = new Nodo("HEAD"), body = new Nodo("BODY");
  let propio = false;
  const d = { head, body, documentElement: { lang: "es" }, createElement: (t: string) => new Nodo(t.toUpperCase()), getElementsByTagName: () => head.hijos, querySelector: () => (propio ? {} : null) };
  const w = { recargas: 0, location: { reload: () => { w.recargas++; } }, addEventListener: (t: string, f: (ev: unknown) => void) => { oyentes[t] = f; } } as unknown as Ventana & { location: unknown };
  const almacen = new Map<string, string>();
  const pedidos: string[] = [];
  const fetch = async (url: string) => {
    pedidos.push(url);
    if (url === "/api/version") { const v = red.version(); return { status: v === NUESTRO_404 ? 404 : 200, headers: { get: () => (v === NUESTRO_404 ? "none" : null) }, json: async () => v }; }
    const { status } = red.fichero();
    return { status, ok: status === 200, arrayBuffer: async () => new ArrayBuffer(1) };
  };
  new Function("window", "document", "fetch", "sessionStorage", GUION_DE_CONEXION)(w, d, fetch, { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => almacen.set(k, v) });
  const rompe = (attrs: Record<string, string> = {}) => {
    const s = new Nodo("SCRIPT"); s.src = "https://x/_next/static/chunks/main.js"; s.attrs = attrs; head.appendChild(s);
    oyentes.error({ target: s });
    return s;
  };
  const aMedias = () => {
    const s = new Nodo("SCRIPT"); s.src = "https://x/_next/static/chunks/main.js"; head.appendChild(s);
    oyentes.error({ target: w, filename: s.src, error: new SyntaxError("Unexpected end of input") });
    return s;
  };
  return { w, head, body, pedidos, rompe, aMedias, ponPropio: (v: boolean) => { propio = v; } };
}
/** El dominio de las tarjetas: /api/version no existe, pero quien contesta es nuestro sitio. */
const NUESTRO_404 = "404";
const BIEN = { versions: { deliveries: "1" } };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("el guion de arranque", () => {
  it("un fichero del arranque que no bajó: quita la etiqueta, espera al sitio y pone otra", async () => {
    let hay = false;
    const p = monta({ version: () => { if (!hay) throw new Error("sin red"); return BIEN; }, fichero: () => ({ status: 200 }) });
    const rota = p.rompe();
    expect(p.head.hijos).not.toContain(rota);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(p.head.hijos).toHaveLength(0);
    expect(p.body.hijos[0].textContent).toBe("Sin conexión, reintentando…");
    hay = true;
    await vi.advanceTimersByTimeAsync(9_000);
    expect(p.head.hijos.map((n) => n.src)).toEqual(["https://x/_next/static/chunks/main.js"]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(p.body.hijos).toHaveLength(0);
    expect(p.w.recargas).toBe(0);
  });
  it("en el dominio de las tarjetas nuestra 404 también es el sitio contestando", async () => {
    const p = monta({ version: () => NUESTRO_404, fichero: () => ({ status: 200 }) });
    p.rompe();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(p.head.hijos).toHaveLength(1);
  });
  it("si ya no existe recarga UNA vez, no en bucle", async () => {
    const p = monta({ version: () => BIEN, fichero: () => ({ status: 404 }) });
    p.rompe(); await vi.advanceTimersByTimeAsync(2_000);
    p.rompe(); await vi.advanceTimersByTimeAsync(5_000);
    expect(p.w.recargas).toBe(1);
  });
  it("roto siempre: deja de pedirlo", async () => {
    const p = monta({ version: () => BIEN, fichero: () => ({ status: 500 }) });
    p.rompe();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(p.pedidos.filter((u) => u !== "/api/version")).toHaveLength(5);
    expect(p.w.recargas).toBe(0);
  });
  it("uno que llegó a medias también se cambia por otro", async () => {
    const p = monta({ version: () => BIEN, fichero: () => ({ status: 200 }) });
    const mala = p.aMedias();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(p.head.hijos).toHaveLength(1);
    expect(p.head.hijos[0]).not.toBe(mala);
  });
  it("las etiquetas de webpack las reintenta otro", async () => {
    const p = monta({ version: () => BIEN, fichero: () => ({ status: 200 }) });
    p.rompe({ "data-webpack": "x" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(p.pedidos).toEqual([]);
  });
  it("la franja no sale si la pantalla ya lo dice, ni «recuperada» sin haber dicho que se fue", () => {
    const p = monta({ version: () => BIEN, fichero: () => ({ status: 200 }) });
    p.w.__rtgFranja("vuelve");
    expect(p.body.hijos).toHaveLength(0);
    p.w.__rtgFranja("sin_internet");
    expect(p.body.hijos).toHaveLength(1);
    p.ponPropio(true);
    p.w.__rtgFranja("sin_internet");
    expect(p.body.hijos).toHaveLength(0);
  });
  it("va en la raíz, y los avisos que ya había llevan la marca que la apaga", () => {
    const lee = (f: string) => readFileSync(f, "utf8");
    expect(lee("src/app/layout.tsx")).toContain("__html: GUION_DE_CONEXION");
    expect(lee("src/components/timetracker/OfflineIndicator.tsx")).toContain("data-aviso-sin-conexion");
    expect(lee("src/components/OfflineBanner.tsx")).toContain("offline-banner");
    expect(GUION_DE_CONEXION).not.toContain("\\");
    expect(GUION_DE_CONEXION).not.toContain("</script");
  });
});
