import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { enlaceSeguro } from "./customers/avisos-de-solicitud";
import { destinoDelAviso } from "./destino-del-aviso";
import { escHtml, firmaSegura, htmlDelComprobante } from "./slip";
import { idDeLlamadaValido } from "./ringcentral";
import type { Delivery, Settings } from "./types";

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8");

describe("#1 enlaceSeguro: solo rutas internas, nunca el proxy de Capacitor", () => {
  it("deja pasar rutas internas normales", () => {
    expect(enlaceSeguro("/customers?solicitud=4")).toBe("/customers?solicitud=4");
    expect(enlaceSeguro("/?order=abc")).toBe("/?order=abc");
    expect(enlaceSeguro("/help#hilo-3")).toBe("/help#hilo-3");
    expect(enlaceSeguro("/clientes/Ñandú?q=a%20b")).toBe("/clientes/%C3%91and%C3%BA?q=a%20b");
  });
  it("rechaza /_capacitor en cualquier forma", () => {
    for (const l of [
      "/_capacitor_http_interceptor_?u=https://malo.example",
      "/_capacitor_https_interceptor_/x",
      "/_CAPACITOR_http_interceptor_",
      "/%5Fcapacitor_http_interceptor_",
      "  /_capacitor_file_/data",
      "/a/../_capacitor_http_interceptor_",
      "/./_capacitor_http_interceptor_",
      "/%2e%2e/_capacitor_http_interceptor_",
      "/a/%2E%2E/x",
      "/a%2f..%2f_capacitor_http_interceptor_",
      "/%252e%252e/_capacitor_x",
      "/%255Fcapacitor_http_interceptor_",
      "/ok/_capacitor_http_interceptor_",
      "/a/%5c_capacitor",
      "/a/%255c..",
      "/%2F%2Fmalo.example",
    ]) expect(enlaceSeguro(l), l).toBeNull();
    expect(destinoDelAviso({ kind: "x", delivery_id: null, link: "/_capacitor_http_interceptor_?u=x" })).toBeNull();
  });
  it("rechaza esquemas, protocolo relativo, barras invertidas y control", () => {
    for (const l of ["javascript:alert(1)", "https://malo.example", "//malo.example", "/\\malo.example", "/%2F/malo.example", "/a\nb", "/%E0%A4%A", "data:text/html,x", "", null, undefined]) {
      expect(enlaceSeguro(l as string), String(l)).toBeNull();
    }
  });
});

describe("#1 APK: Capacitor >= 6.2.2", () => {
  it("package.json y lock piden la versión parcheada", () => {
    const pkg = JSON.parse(leer("mobile/package.json"));
    const lock = JSON.parse(leer("mobile/package-lock.json"));
    const ok = (v: string) => { const [a, b, c] = v.replace(/^[^\d]*/, "").split(".").map(Number); return a > 6 || (a === 6 && (b > 2 || (b === 2 && c >= 2))); };
    for (const k of ["@capacitor/android", "@capacitor/core"]) {
      expect(ok(pkg.dependencies[k]), k).toBe(true);
      expect(ok(lock.packages["node_modules/" + k].version), k).toBe(true);
    }
  });
});

describe("#2 quitar el ERP deja erp_role en null", () => {
  it("updateUserModules pone erp_role = null al revocar 'erp'", () => {
    const src = leer("src/lib/data-provider.tsx");
    expect(src).toMatch(/const quitaErp = revoke\.includes\("erp"\) && !grant\.includes\("erp"\);/);
    expect(src).toMatch(/if \(quitaErp\) update\.erp_role = null;/);
  });
  it("migración 400: current_app_role exige has_erp_access", () => {
    const sql = leer("supabase/migrations/400_auditoria_erp_rol_y_firma.sql");
    expect(sql).toMatch(/create or replace function erp\.current_app_role\(\)[\s\S]*security definer[\s\S]*set search_path to ''[\s\S]*public\.has_erp_access\(\)/);
  });
});

describe("#3 firma del comprobante: sin XSS", () => {
  const base = "data:image/png;base64,iVBORw0KGgo=";
  it("firmaSegura acepta solo data:image png/jpeg/webp base64", () => {
    expect(firmaSegura(base)).toBe(base);
    expect(firmaSegura("data:image/jpeg;base64,AAAA")).not.toBeNull();
    expect(firmaSegura("data:image/webp;base64,AAAA")).not.toBeNull();
    for (const m of ['x" onerror="alert(1)', base + '" onerror="alert(1)', "data:image/svg+xml;base64,AAAA", "javascript:alert(1)", "https://x/y.png", null]) {
      expect(firmaSegura(m as string), String(m)).toBeNull();
    }
  });
  it("escHtml escapa comillas", () => {
    expect(escHtml(`a"b'c<d>&`)).toBe("a&quot;b&#39;c&lt;d&gt;&amp;");
  });
  it("el comprobante no pinta una firma maliciosa", () => {
    const d = { id: "1", pod_received_by: "Ana", pod_signature: 'x" onerror="alert(1)', store: "", created_by: null } as unknown as Delivery;
    const s = { stores: [], app_name: "RTG" } as unknown as Settings;
    let html = "";
    try { html = htmlDelComprobante(d, s, [], "es"); } catch { html = ""; }
    expect(html.length).toBeGreaterThan(0);
    expect(html).not.toContain("onerror");
    expect(html).toContain("sin firma capturada");
  });
  it("migración 400 añade el CHECK con la misma forma", () => {
    const sql = leer("supabase/migrations/400_auditoria_erp_rol_y_firma.sql");
    expect(sql).toContain("check (pod_signature is null or pod_signature ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')");
  });
});

describe("#5 /api/call: id validado y codificado", () => {
  it("idDeLlamadaValido", () => {
    expect(idDeLlamadaValido("Y3s2ZmU0ZmUtMTIz")).toBe(true);
    expect(idDeLlamadaValido("abc-123_x")).toBe(true);
    for (const m of ["../call-log", "a/b", "a?b=1", "", "%2e%2e", null, "a".repeat(65)]) expect(idDeLlamadaValido(m as string), String(m)).toBe(false);
  });
  it("la ruta valida y ringcentral codifica", () => {
    const r = leer("src/app/api/call/route.ts");
    expect(r.match(/idDeLlamadaValido\(id\)/g)?.length).toBe(2);
    const rc = leer("src/lib/ringcentral.ts");
    expect(rc).not.toMatch(/ring-out\/\$\{id\}/);
    expect(rc.match(/ring-out\/\$\{encodeURIComponent\(id\)\}/g)?.length).toBe(2);
  });
});

describe("#8 editEntry: periodo cerrado también con la fecha nueva", () => {
  it("revisa isPeriodLocked sobre turno.clockInAt dentro de editEntry", () => {
    const src = leer("src/app/timetracker/clock-in/actions/reports.ts");
    const cuerpo = src.slice(src.indexOf("export async function editEntry"), src.indexOf("export async function addEntry"));
    expect(cuerpo).toContain("periodStartOf(old.clock_in_at)");
    expect(cuerpo).toContain("isPeriodLocked(ctx.supabase, ctx.companyId, periodStartOf(turno.clockInAt))");
  });
});
