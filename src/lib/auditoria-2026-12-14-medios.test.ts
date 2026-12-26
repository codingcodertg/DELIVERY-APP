import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "node:url";
import { join } from "node:path";
import { esCorreoDeLaEmpresa, planDeAlta, type EstadoActual, type PlanDeAlta } from "@/lib/altas/plan-de-alta";
import { endpointDePush } from "@/lib/clockin/endpoint-push";
import { toCSV as toCSVRecruiting } from "@/lib/recruiting/utils";
import { nombreDeRuta, partesDeRuta } from "@/lib/ayuda-ubicacion";
import { tiendasDelKpi } from "@/lib/almacen-ops/kpi-entregas";
import { sinParametrosSsl, conexionVerificada } from "../../scripts/db/conexion-verificada.mjs";

// Lote de hallazgos MEDIOS de la auditoría de seguridad 2026-12-14 (C:/CLAUDE/auditorias/2026-12-14).
const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const cuerpo = (src: string, fn: string) => { const i = src.indexOf(`export async function ${fn}(`); return src.slice(i, src.indexOf("\nexport ", i + 10)); };

describe("#6 alta en un clic: el correo de entrada solo de la empresa (X-903c63a203)", () => {
  it("dominio exacto, sin subdominios ni parecidos", () => {
    expect(esCorreoDeLaEmpresa("salesrtg@rdztilegroup.net")).toBe(true);
    expect(esCorreoDeLaEmpresa(" SalesRTG@RDZTILEGROUP.NET ")).toBe(true);
    for (const malo of ["x@gmail.com", "x@users.rdztilegroup.net", "x@baja.users.rdztilegroup.net", "x@rdztilegroup.net.evil.com",
      "x@rdztilegroup-net.com", "x@evil.com@rdztilegroup.net", "@rdztilegroup.net", "", null, undefined]) {
      expect(esCorreoDeLaEmpresa(malo as string)).toBe(false);
    }
  });
  const estado = (): EstadoActual => ({
    perfil: { id: "p1", role: "sales", store: "RDZ Edinburg", visible_stores: ["RDZ Edinburg"], module_access: ["deliveries"], permissions: null,
      recruiting_role: null, timetracker_role: null, erp_role: null, customers_role: null, warehouse_ops_role: null, left_at: null },
    expediente: { id: "f1", profile_id: "p1", full_name: "Nuevo", email: null, phone: null, personal_phone: null, ringcentral_ext: null,
      department: null, job_title: "Sales Representative", store: "Edinburg", directory_group: null, date_left: null },
    clockin: { store_id: "s", active: true }, timetracker: null, chofer: null, correoDeEntrada: "nuevo@users.rdztilegroup.net",
  });
  const op = { perfil: "ventas" as const, tienda: "RDZ Edinburg", clockinStoreId: "s", timeTracker: false, correoComoEntrada: true };
  const relevo = (correo: string) => ({ expedienteId: "f0", nombre: "Baja", correo, ext: null, activos: [] });
  it("un correo externo plantado en el expediente NO se vuelve correo de entrada; se avisa", () => {
    const p = planDeAlta(estado(), { ...op, relevo: relevo("atacante@gmail.com") }) as PlanDeAlta;
    expect(p.parches.correoDeEntrada).toBeNull();
    expect(p.pasos.some((x) => x.clave === "login_email_externo" && x.tipo === "manual")).toBe(true);
  });
  it("el de la empresa sigue funcionando como antes", () => {
    const p = planDeAlta(estado(), { ...op, relevo: relevo("salesrtg@rdztilegroup.net") }) as PlanDeAlta;
    expect(p.parches.correoDeEntrada).toBe("salesrtg@rdztilegroup.net");
  });
  it("y la escritura en Auth lo vuelve a revisar", () => {
    const s = leer("src/app/recruiting/actions/alta-un-clic.ts");
    const i = s.indexOf("async correoDeEntrada(");
    expect(s.slice(i, i + 400)).toMatch(/if \(!esCorreoDeLaEmpresa\(email\)\) throw/);
  });
});

describe("#7 RR. HH. no toca cuentas de admin del hub (F-98870c8663)", () => {
  const s = leer("src/app/recruiting/actions/hr.ts");
  it.each(["setHubAccess", "deactivateEmployee", "reactivateEmployee"])("%s revisa el rol ANTES de escribir", (fn) => {
    const c = cuerpo(s, fn);
    const guarda = c.indexOf("puedeTocarCuenta(userId");
    expect(guarda).toBeGreaterThan(0);
    for (const escritura of [".update(", "ponAcceso(", "liberaCredenciales("]) {
      const j = c.indexOf(escritura);
      if (j >= 0) expect(guarda).toBeLessThan(j);
    }
  });
  it("la guarda rechaza admin si quien llama no es admin y no falla abierta", () => {
    const i = s.indexOf("async function puedeTocarCuenta(");
    const g = s.slice(i, s.indexOf("\n}\n", i));
    expect(g).toMatch(/if \(error\) return \{ ok: false/);
    expect(g).toMatch(/rol\(profileId\) === "admin" && rol\(callerId\) !== "admin"/);
  });
});

describe("#9 team.ts: solo gente de mi equipo (F-73efb8de3b)", () => {
  const s = leer("src/app/timetracker/clock-in/actions/team.ts");
  it.each(["setEmployeeSchedule", "setEmployeeActive", "setEmployeePosition", "setEmployeeRunner", "setEmployeeVehicle", "setEmployeeStore"])("%s pide deMiEquipo", (fn) => {
    const c = cuerpo(s, fn);
    expect(c).toMatch(/deMiEquipo\(ctx, id\)/);
    expect(c.indexOf("deMiEquipo(ctx, id)")).toBeLessThan(c.indexOf(".update("));
  });
  it("setEmployeeStore: ni la propia fila ni tiendas ajenas, salvo el dueño", () => {
    const c = cuerpo(s, "setEmployeeStore");
    expect(c).toMatch(/id === ctx\.user\.id/);
    expect(c).toMatch(/visibleStores\(ctx\.me\.role, ctx\.me\.store_id, ctx\.me\.extra_store_ids\)/);
  });
  it("el dueño no pasa por personaDeMiEquipo (que ante un fallo devuelve [])", () => {
    expect(s).toMatch(/if \(ctx\.role === "owner"\) return \{ ok: true \};/);
  });
});

describe("#10 reviewTimeOff (F-95cc04f187)", () => {
  const c = cuerpo(leer("src/app/timetracker/clock-in/actions/timeoff.ts"), "reviewTimeOff");
  it("solo pendientes, nunca la propia, con alcance de tienda y centinela", () => {
    expect(c).toMatch(/clockinManagerCtx\(\)/);
    expect(c).toMatch(/\.eq\("status", "pending"\)/);
    expect(c).toMatch(/\.neq\("employee_id", ctx\.user\.id\)/);
    expect(c).toMatch(/ids\.length \? ids : NO_MATCH/);
    expect(c).toMatch(/maybeSingle\(\)/);
    expect(c).toMatch(/if \(!updated\)/);
  });
});

describe("#4 y #36-39: TLS verificado en los scripts de base (X-9017f1187f…)", () => {
  it("quita sslmode y demás de la URL (pg dejaría que la URL mande)", () => {
    expect(sinParametrosSsl("postgres://u:p@h:5432/db?sslmode=no-verify&application_name=x"))
      .toBe("postgres://u:p@h:5432/db?application_name=x");
    const o = conexionVerificada("postgres://u:p@h:5432/db?sslmode=require");
    expect(o.ssl.rejectUnauthorized).toBe(true);
    expect(o.ssl.ca).toMatch(/BEGIN CERTIFICATE/);
    expect(o.connectionString).not.toMatch(/sslmode/);
  });
  it.each(["scripts/db/aplica-migracion.mjs", "scripts/db/security-policy.mjs", "scripts/erp-handoff/_db.mjs", "scripts/respaldo/respaldo.mjs",
    "scripts/leads/importa-leads.mjs", "docs/orquestador/apply_one.mjs"])("%s ya no apaga la verificación", (f) => {
    const s = leer(f);
    expect(s).not.toMatch(/rejectUnauthorized:\s*false/);
    expect(s).toMatch(/conexionVerificada\(/);
  });
});

describe("#11 una page con % suelto no tumba la bandeja de ayuda (F-16f9d82209)", () => {
  it("no lanza", () => {
    expect(() => nombreDeRuta("/timetracker/%E0%A4%A")).not.toThrow();
    expect(() => partesDeRuta("/recruiting/100%")).not.toThrow();
  });
});

describe("CSV sin fórmulas (F-edf548a2f7, F-23e9b3876d, F-6264001e1d, goals)", () => {
  it("toCSV de RR. HH. neutraliza = + - @", () => {
    const csv = toCSVRecruiting(["a", "b"], [["=HYPERLINK(\"x\")", -5], ["@SUM(1)", "+1"]]);
    expect(csv).toContain("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csv).toContain(",-5");
    expect(csv).toContain("'@SUM(1)");
    expect(csv).toContain("'+1");
  });
  it.each(["src/lib/erp/export.ts", "src/components/timetracker/ManagerReports.tsx", "src/app/(app)/goals/page.tsx"])("%s usa celdaSegura", (f) => {
    expect(leer(f)).toMatch(/celdaSegura\(/);
  });
});

describe("push solo a servicios de push (F-134d57352b, F-91bbeec8b0)", () => {
  it("lista", () => {
    for (const ok of ["https://web.push.apple.com/abc", "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://wns2-par02p.notify.windows.com/w/?token=x"]) expect(endpointDePush(ok)).toBe(ok);
    for (const malo of ["http://web.push.apple.com/x", "https://169.254.169.254/latest", "https://localhost/x", "https://web.push.apple.com.evil.com/x",
      "https://evil.com/?h=fcm.googleapis.com", "https://u:p@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "notaurl", "", null]) {
      expect(endpointDePush(malo)).toBeNull();
    }
  });
  it("ningún host que `URL` y el `url.parse` de web-push lean distinto (revisión 2026-12-26)", () => {
    const interno = "169.254.169.254";
    for (const c of [";", "{", "`", "'", '"', "\\", "@", "|", "^", "}", " ", "<", ">", "%3b", "#", "?", "/", "\t", "\n", ":80@", ":x@"]) {
      for (const crudo of [`https://${interno}${c}.push.apple.com/x`, `https://${interno}${c}web.push.apple.com/x`, `https://web.push.apple.com${c}@${interno}/x`, `https://web.push.apple.com${c}${interno}/x`]) {
        const limpio = endpointDePush(crudo);
        // O se rechaza, o lo que se guarda y se llama es el servicio de push también para el lector viejo.
        if (limpio !== null) {
          expect(parse(limpio).hostname, crudo).toBe(new URL(limpio).hostname);
          expect(parse(limpio).hostname, crudo).toMatch(/\.push\.apple\.com$/);
        }
      }
    }
    expect(parse(`https://${interno};.push.apple.com/x`).hostname).not.toBe(new URL(`https://${interno};.push.apple.com/x`).hostname); // el ataque era real
    expect(endpointDePush(`https://${interno};.push.apple.com/x`)).toBeNull();
    expect(endpointDePush("https://user@web.push.apple.com/x")).toBeNull();
    expect(endpointDePush("https://malpush.apple.com/x")).toBeNull();
    expect(endpointDePush("https://WEB.push.apple.com:443/x")).toBe("https://web.push.apple.com/x");
  });
  it("se revisa al guardar y antes de cada envío", () => {
    expect(leer("src/lib/avisos-web/servidor.ts")).toMatch(/endpointDePush\(endpoint\)/);
    expect(leer("src/lib/web-push-envio.ts")).toMatch(/endpointDePush\(sub\.endpoint\)/);
  });
});

describe("puertas de servidor (F-f1f782f6d6, F-47150fb497, F-c21b4fa1f2)", () => {
  it("geocodeForMap exige el ctx de gerente antes de gastar la clave", () => {
    const c = cuerpo(leer("src/app/timetracker/clock-in/actions/sites.ts"), "geocodeForMap");
    expect(c.indexOf("clockinManagerCtx()")).toBeGreaterThan(0);
    expect(c.indexOf("clockinManagerCtx()")).toBeLessThan(c.indexOf("fetch("));
  });
  it("la página de salud revisa admin antes de la llave de servicio", () => {
    const s = leer("src/app/security/salud/page.tsx");
    const guarda = s.indexOf('if (yo?.role !== "admin")');
    expect(guarda).toBeGreaterThan(0);
    expect(guarda).toBeLessThan(s.indexOf("const sb = clienteDeServicio()"));
  });
  it("KPI: sin tienda no ve ninguna", () => {
    expect(tiendasDelKpi({ role: "manager" })).toEqual([]);
    expect(tiendasDelKpi({ role: "admin" })).toBeNull();
  });
});
