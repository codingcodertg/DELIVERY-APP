import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { canReachHub, HUB_TOOLS, ROLE_ORDER, soloAdminReal } from "./constants";
import { OPCIONES_DEL_MENU } from "./account-menu";
import type { UserRole } from "./types";

/**
 * «Vista móvil» y «Cambiar de usuario» son herramientas del hub, solo para el admin real (D-306).
 *
 * El dueño: «la vista móvil y el switch usuario, pásalos al hub, porque eso es general del hub… no
 * solo delivery app». Vivían en la barra de Entregas (D-278 y D-247).
 *
 * «Admin real» son dos cosas y las dos se prueban: el rol de la sesión es admin, y **no está dentro
 * de la sesión de otra persona** (D-243). Lo segundo no lo sabe `role` —dentro de una impersonación
 * la sesión ES la del suplantado— y por eso `visible` recibe `suplantando`, que el lobby lee de la
 * cookie de retorno en el servidor, una vez.
 */

const leer = (r: string) => readFileSync(r, "utf8").split("\r\n").join("\n");
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const NUEVAS = ["vista-movil", "switch-user"] as const;
// «my-help» llegó después (ayuda-chat): «Mis solicitudes», para todos. No es de esta decisión, pero la
// lista se afirma entera para que ninguna herramienta aparezca o desaparezca sin que una prueba lo diga.
// «usuarios-permisos» (D-936) se SACÓ del hub en D-940 (quedó en standby, mal ubicada): ya no está en esta lista.
const VIEJAS = ["users", "directory", "tutorials", "my-help", "help-requests"] as const;
// D-811: Security va la primera y es del admin REAL, como las nuevas.
const SEGURIDAD = ["security"] as const;
// Fallas de la app (2026-11-25, migración 352): «Fallas de la app», solo el admin real, como Seguridad.
const FALLAS = ["fallas"] as const;
// RingCentral de los choferes (migración 329): herramienta del hub solo para el admin real, como Seguridad.
const RINGCENTRAL = ["ringcentral"] as const;
// iFloor Chat (2026-12-26): va la primera, pero solo la ve quien ya tiene el chat (`chat === true`, lo dice la base).
const CHAT = ["chat"] as const;

describe("las dos herramientas nuevas del hub", () => {
  it("existen, con su ruta, y son las únicas nuevas", () => {
    expect(HUB_TOOLS.map((t) => t.key)).toEqual([...CHAT, ...SEGURIDAD, ...FALLAS, ...RINGCENTRAL, ...VIEJAS, ...NUEVAS]);
    expect(HUB_TOOLS.find((t) => t.key === "vista-movil")?.href).toBe("/home/vista-movil");
    expect(HUB_TOOLS.find((t) => t.key === "switch-user")?.href).toBe("/home/switch-user");
  });

  it("sin el dato del chat, el admin ve exactamente las de siempre y ningún rol ve la tarjeta; con él, solo se añade esa", () => {
    const ve = (me: Parameters<(typeof HUB_TOOLS)[number]["visible"]>[0]) => HUB_TOOLS.filter((t) => t.visible(me)).map((t) => t.key);
    // «my-help» no la ve el admin: él tiene «help-requests».
    expect(ve({ role: "admin" })).toEqual([...SEGURIDAD, ...FALLAS, ...RINGCENTRAL, ...VIEJAS.filter((k) => k !== "my-help"), ...NUEVAS]);
    for (const role of ROLE_ORDER) {
      expect([role, ve({ role })]).toEqual([role, ve({ role }).filter((k) => k !== "chat")]);
      expect([role, ve({ role, chat: false })]).toEqual([role, ve({ role })]);
      expect([role, ve({ role, chat: true })]).toEqual([role, [...CHAT, ...ve({ role })]]);
      expect([role, ve({ role, chat: true, suplantando: true })]).toEqual([role, ve({ role, suplantando: true })]);
    }
  });

  it("las ve el admin real, rol por rol", () => {
    for (const key of [...NUEVAS, ...SEGURIDAD, ...FALLAS, ...RINGCENTRAL]) {
      const tool = HUB_TOOLS.find((t) => t.key === key)!;
      for (const role of ROLE_ORDER) {
        expect([key, role, tool.visible({ role })]).toEqual([key, role, role === "admin"]);
      }
    }
  });

  it("y NO las ve un admin que está dentro de la sesión de otra persona", () => {
    for (const key of NUEVAS) {
      const tool = HUB_TOOLS.find((t) => t.key === key)!;
      expect([key, tool.visible({ role: "admin", suplantando: true })]).toEqual([key, false]);
      expect([key, tool.visible({ role: "admin", suplantando: false })]).toEqual([key, true]);
      expect([key, tool.visible({ role: "admin" })]).toEqual([key, true]);
    }
    expect(soloAdminReal({ role: "admin", suplantando: true })).toBe(false);
    expect(soloAdminReal({ role: "manager", suplantando: false })).toBe(false);
  });

  it("las cuatro herramientas de antes ignoran `suplantando`: no cambian", () => {
    for (const key of VIEJAS) {
      const tool = HUB_TOOLS.find((t) => t.key === key)!;
      for (const role of ROLE_ORDER) {
        expect([key, role, tool.visible({ role, suplantando: true })]).toEqual([key, role, tool.visible({ role, suplantando: false })]);
        expect([key, role, tool.visible({ role, suplantando: true })]).toEqual([key, role, tool.visible({ role })]);
      }
    }
  });

  it("no cambian quién llega al lobby: el admin ya llegaba por Usuarios", () => {
    expect(canReachHub({ role: "admin", module_access: ["deliveries"] })).toBe(true);
    for (const role of ROLE_ORDER.filter((r) => r !== "admin" && r !== "driver")) {
      expect([role, canReachHub({ role, module_access: ["deliveries"] })]).toEqual([role, true]);
    }
    expect(canReachHub({ role: "driver", module_access: ["deliveries"] })).toBe(false);
  });
});

describe("el lobby sabe si se está suplantando, una vez y en el servidor", () => {
  const lobby = sinComentarios(leer("src/app/home/page.tsx"));
  const selector = sinComentarios(leer("src/components/HomeSelector.tsx"));

  it("lee la cookie de retorno con el mismo lector que las rutas de impersonación", () => {
    expect(lobby).toContain('import { COOKIE_RETORNO, desempaquetar } from "@/lib/impersonation-cookie";');
    expect(lobby).toContain("const suplantando = desempaquetar((await cookies()).get(COOKIE_RETORNO)?.value ?? null) !== null;");
    expect(lobby).toContain("<HomeSelector me={me} suplantando={suplantando} cuenta={cuenta} soloApps={soloApps}");
    // Y ninguna petición nueva: no se llama a /api/impersonate/state desde el lobby.
    expect(lobby).not.toContain("impersonate/state");
  });

  it("y el selector se lo pasa a cada herramienta", () => {
    expect(selector).toContain("const tools = herramientasDelLanzador(HUB_TOOLS.filter((tool) => tool.visible({ ...me, suplantando })));");
  });
});

// D-306 sacó las DOS de la barra de Entregas. D-333 devuelve UNA, a petición del dueño: «add the switch user also in
// the deliveries app as a duplicate». Estas pruebas decían «la barra se queda sin las dos»; se reescriben en positivo,
// no se borran: ahora fijan para quién está el switch, para quién no, y que la vista móvil sigue fuera.
describe("D-623 (2026-10-21): el switch y la vista móvil salen de la barra y van a la burbuja general, solo para el admin real", () => {
  const barra = sinComentarios(leer("src/components/TopBar.tsx"));
  const burbuja = sinComentarios(leer("src/components/BotonGeneral.tsx"));
  const plana = burbuja.replace(/\s+/g, " ");

  it("la barra de Entregas ya no lleva ni el botón ni el panel ni la vista móvil", () => {
    expect(OPCIONES_DEL_MENU as readonly string[]).not.toContain("vistamovil");
    expect(barra).not.toContain('case "vistamovil":');
    expect(barra).not.toContain("SwitchUserPanel");
    expect(barra).not.toContain("enlaceAVistaMovil");
    expect(barra).not.toContain("puedeSwitch");
    expect(barra).not.toContain("impersonate/state");
  });

  it("la burbuja general las ofrece: «⇄ Cambiar usuario» con el panel, y «📱 Vista móvil» con el enlace de esta pantalla", () => {
    expect(plana).toContain('<SwitchUserPanel users={servidor.users} tiendas={servidor.stores} onClose={() => setCambiando(false)} destino={destinoDeLaApp(pathname)} />');
    expect(plana).toContain('⇄</span> {t("Switch user", "Cambiar usuario")}');
    expect(plana).toContain('href={enlaceAVistaMovil(pathname || "/")}');
    // Dos montajes del MISMO panel desde D-859: el del admin real (entrar) y el de dentro de una suplantación (saltar),
    // que vivía en la franja de arriba.
    expect(burbuja.split("<SwitchUserPanel").length - 1).toBe(2);
    expect(burbuja.split('modo="saltar"').length - 1).toBe(1);
  });

  it("se lo pregunta al servidor UNA vez, a /api/impersonate/candidates, y por defecto no ofrece nada de admin", () => {
    expect(plana).toContain('fetch("/api/impersonate/candidates")');
    expect(burbuja.split("/api/impersonate/candidates").length - 1).toBe(1);
    expect(plana).toContain("const SIN_SERVIDOR: Servidor = { adminReal: false, habilitado: false, users: [], stores: [] };");
    expect(plana).toContain("adminReal: d.adminReal === true,");
    expect(plana).toContain("habilitado: d.habilitado === true,");
  });

  it("SUPLANTANDO no sale como admin real: la ruta contesta sin admin real en cuanto hay cookie de retorno (la burbuja naranja pone las suyas)", () => {
    const ruta = sinComentarios(leer("src/app/api/impersonate/candidates/route.ts")).replace(/\s+/g, " ");
    expect(ruta).toContain("if (guardado) return NextResponse.json(nada);");
    expect(ruta).toContain("if (!esAdmin(perfil?.role)) return NextResponse.json(nada);");
    expect(ruta).toContain("if (!habilitado) return NextResponse.json({ ...nada, adminReal: true });");
    expect(ruta).toContain("candidatosParaSaltar({ id: user.id, rol: perfil?.role }, perfiles ?? [])");
  });

  it("y ninguna otra app las tenía: no hay copia que unificar", () => {
    for (const f of ["src/components/recruiting/TopBar.tsx", "src/components/timetracker/TopBar.tsx"]) {
      const src = sinComentarios(leer(f));
      expect(src, f).not.toContain("SwitchUserPanel");
      expect(src, f).not.toContain("vista-movil");
    }
  });

  it("el aviso de suplantación y «Volver a mi usuario» siguen en la raíz, para todas las apps (en la burbuja desde D-859)", () => {
    expect(leer("src/app/layout.tsx")).toContain("<BotonGeneral />");
    expect(leer("src/lib/suplantacion-en-burbuja.ts")).toContain('export const RUTA_DE_VUELTA = "/api/impersonate/return";');
    expect(leer("src/components/BotonGeneral.tsx")).toContain("<BotonVolverAMiUsuario ");
  });

  it("desde Entregas, la casa lleva al lobby en un clic con la misma regla de siempre", () => {
    // La casa la pone `BarraDeApp` (D-643), con el rol y los módulos que Entregas le pasa.
    expect(barra).toMatch(/<BarraDeApp nombre=[^\n]* deliveriesRole=\{me\.role\} moduleAccess=\{me\.module_access\}>/);
    expect(sinComentarios(leer("src/components/BarraDeApp.tsx"))).toContain("<HubHomeLink deliveriesRole={deliveriesRole} moduleAccess={moduleAccess} />");
    expect(sinComentarios(leer("src/components/HubHomeLink.tsx"))).toMatch(/if \(!canReachHub\([^\n]*\) return null;/);
  });
});

describe("la página de cambiar de usuario", () => {
  const puerta = sinComentarios(leer("src/app/home/switch-user/layout.tsx"));
  const pagina = sinComentarios(leer("src/app/home/switch-user/page.tsx"));
  const panel = sinComentarios(leer("src/components/SwitchUserPanel.tsx"));

  it("la puerta es del servidor: admin por el rol de la sesión, y fuera si se está suplantando", () => {
    expect(puerta).toContain("auth.getUser()");
    expect(puerta).toContain('if (me.role !== "admin") redirect(landingRoute(me));');
    expect(puerta).toContain("const suplantando = desempaquetar((await cookies()).get(COOKIE_RETORNO)?.value ?? null) !== null;");
    expect(puerta).toContain('if (suplantando) redirect("/home");');
    // Las dos comprobaciones van antes de pintar nada.
    expect(puerta.indexOf('redirect("/home")')).toBeLessThan(puerta.indexOf("{children}"));
    // Y monta el proveedor aquí, como Usuarios, no en el lobby.
    expect(puerta).toContain("<DataProvider me={me}>");
    expect(sinComentarios(leer("src/app/home/layout.tsx"))).not.toContain("<DataProvider");
  });

  it("pregunta al servidor si la función está encendida antes de pintar la lista, como hacía la barra", () => {
    expect(pagina).toContain('fetch("/api/impersonate/state?ask=switch")');
    expect(pagina).toContain("{habilitado === true && (");
  });

  it("el panel recibe lo que pinta y ya no lee `useData`", () => {
    expect(panel).not.toContain("useData");
    // Con `modo` desde el encargo siguiente (saltar de usuario): las props de D-306 siguen ahí.
    // D-501 añade `extra` (lo que va arriba de la lista).
    // D-623 añade `destino` (a dónde se cae al entrar: la portada de la app en la que se está).
    expect(panel).toContain('export function SwitchUserPanel({ users, tiendas, onClose, enPagina = false, modo = "entrar", extra, destino = "/" }');
    expect(panel).toContain("agruparPorTienda(users, tiendas, filtro)");
    expect(pagina).toContain("<SwitchUserPanel users={users} tiendas={settings.stores ?? []} enPagina");
  });

  it("y el camino al servidor no cambia: el mismo POST a /api/impersonate con el id", () => {
    // La ruta la elige `modo`; en el modo de siempre sigue siendo /api/impersonate con el id.
    expect(panel).toContain('const ruta = modo === "saltar" ? "/api/impersonate/switch" : "/api/impersonate";');
    expect(panel).toContain("const r = await fetch(ruta, {");
    expect(panel).toContain("body: JSON.stringify({ targetId: id }),");
  });
});

describe("el rol como tipo cerrado (control)", () => {
  it("ROLE_ORDER cubre los siete roles que conoce el tipo", () => {
    const roles: UserRole[] = ["admin", "manager", "accounting", "logistics", "sales", "warehouse", "driver"];
    expect([...ROLE_ORDER].sort()).toEqual([...roles].sort());
  });
});
