import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { canReachHub } from "./constants";
import { OPCIONES_DEL_MENU, opcionesDelMenuDeCuenta } from "./account-menu";

/**
 * La barra de Entregas sin selector de módulos, sin etiqueta de rol y con el menú en el nombre (D-274).
 *
 * Dos clases de prueba:
 *   1. Qué opciones tiene el menú, con la misma entrada que le da la barra (rol real, y rol y módulos
 *      efectivos) y pasando por `canReachHub` de verdad.
 *   2. La barra, la casa, la Cuenta y Ajustes, leyendo el código que ejecuta.
 */

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const sinComentarios = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .split("\n").map((l) => (/^\s*\/\//.test(l) ? "" : l.replace(/\s\/\/.*$/, ""))).join("\n");

describe("el menú del nombre, con la entrada de la barra", () => {
  const soloEntregas = ["deliveries"];

  it("las entradas significan lo que dicen (control): el chofer no llega al hub, un vendedor sí", () => {
    expect(canReachHub({ role: "driver", module_access: soloEntregas })).toBe(false);
    expect(canReachHub({ role: "sales", module_access: soloEntregas })).toBe(true);
  });

  // Desde D-490 todos llevan además «Personalizar» (idioma y tema, en el hub), justo antes de Salir.
  // D-623 (2026-10-21): «Modo enseñanza» solo para el admin real (el dueño: «Teaching Mode solo para administradores»).
  it("un vendedor: personalizar y salir, nada más (sin modo enseñanza desde D-623)", () => {
    expect(opcionesDelMenuDeCuenta({ realRole: "sales", me: { role: "sales", module_access: soloEntregas } }))
      .toEqual(["personalizar", "salir"]);
  });

  // Nota D-545: el chofer y el admin llevan además, la primera, «inspeccion»: la pestaña «✅ Inspección pre-viaje» se
  // mudó de la fila a este menú («pretrip inspection goes into the dropdown del name donde esta teaching mode»). El
  // vendedor de arriba no la ve (D-521), y su lista no cambia.
  it("el chofer, que no ve la casa, tiene aquí Mi perfil y Tutoriales", () => {
    expect(opcionesDelMenuDeCuenta({ realRole: "driver", me: { role: "driver", module_access: soloEntregas } }))
      .toEqual(["inspeccion", "metas", "derby", "perfil", "tutoriales", "personalizar", "salir"]);
  });

  it("el admin: ver como, vista móvil y ajustes, y salir el último", () => {
    // Sin «vistamovil» desde D-306: se fue al hub con «Cambiar de usuario».
    expect(opcionesDelMenuDeCuenta({ realRole: "admin", me: { role: "admin", module_access: soloEntregas } }))
      .toEqual(["inspeccion", "metas", "derby", "ensenanza", "vercomo", "ajustes", "personalizar", "salir"]);
  });

  it("el admin viendo como vendedor: conserva «ver como» para volver, y pierde Ajustes como un vendedor", () => {
    expect(opcionesDelMenuDeCuenta({ realRole: "admin", me: { role: "sales", module_access: soloEntregas } }))
      .toEqual(["ensenanza", "vercomo", "personalizar", "salir"]);
  });

  it("el admin viendo como chofer ve lo que ve el chofer, más «ver como»", () => {
    expect(opcionesDelMenuDeCuenta({ realRole: "admin", me: { role: "driver", module_access: soloEntregas } }))
      .toEqual(["inspeccion", "metas", "derby", "ensenanza", "vercomo", "perfil", "tutoriales", "personalizar", "salir"]);
  });

  it("la vista móvil ya no está en este menú para nadie: es una herramienta del hub (D-306)", () => {
    for (const rol of ["admin", "manager", "sales", "logistics", "accounting", "warehouse", "driver"] as const) {
      const opciones: string[] = opcionesDelMenuDeCuenta({ realRole: rol, me: { role: rol, module_access: soloEntregas } });
      expect(opciones, rol).not.toContain("vistamovil");
    }
    expect(OPCIONES_DEL_MENU as readonly string[]).not.toContain("vistamovil");
  });
});

describe("la barra de Entregas", () => {
  const barra = sinComentarios(leer("src/components/TopBar.tsx"));

  // Time Tracker lo dejó también en D-490 («quiero que sea igual que el Delivery app»): la casa sola.
  it("ninguna barra monta el selector de módulos (RR. HH. lo dejó en D-720, y el componente se fue con él)", () => {
    expect(barra).not.toContain("ModuleSwitcher");
    expect(sinComentarios(leer("src/components/timetracker/TopBar.tsx"))).not.toContain("ModuleSwitcher");
    expect(sinComentarios(leer("src/components/recruiting/TopBar.tsx"))).not.toContain("<ModuleSwitcher");
    expect(existsSync(join(process.cwd(), "src/components/ModuleSwitcher.tsx"))).toBe(false);
  });

  it("la casa va justo después del nombre de la app, con el rol y los módulos efectivos", () => {
    // La pone `BarraDeApp` (D-643), la barra de todas las apps; Entregas le pasa el rol y los módulos EFECTIVOS.
    expect(sinComentarios(leer("src/components/BarraDeApp.tsx"))).toMatch(/<h1>\{nombre\}<\/h1>\n\s*<HubHomeLink deliveriesRole=\{deliveriesRole\} moduleAccess=\{moduleAccess\} \/>/);
    expect(barra).toContain('<BarraDeApp nombre={settings.app_name || "RTG·HUB"} deliveriesRole={me.role} moduleAccess={me.module_access}>');
  });

  it("la casa se esconde con la condición que tenía el selector (canReachHub), una sola vez", () => {
    const m = sinComentarios(leer("src/components/HubHomeLink.tsx")).match(/if \(!canReachHub\([^\n]*\) return null;/g) ?? [];
    expect(m).toHaveLength(1);
  });

  it("sin etiqueta de rol y sin enlace a la Cuenta", () => {
    expect(barra).not.toContain('className="sema"');
    expect(barra).not.toContain('href="/account"');
  });

  it("el menú sale de `opcionesDelMenuDeCuenta` con lo que tiene la barra, y pinta cada opción", () => {
    expect(barra).toContain("opcionesDelMenuDeCuenta({ realRole, me })");
    // `enMarco` se fue con la vista móvil (D-306): la barra ya no mira si está en un iframe.
    expect(barra).not.toContain("estaEnUnMarco(");
    for (const o of OPCIONES_DEL_MENU) expect(barra, o).toContain(`case "${o}":`);
  });

  // Desde D-490 el formulario es `OpcionSalir`, del menú compartido con Time Tracker y RR. HH.
  it("Salir es un solo formulario, dentro del menú", () => {
    expect(barra.match(/<form action="\/auth\/signout"/g) ?? []).toHaveLength(0);
    const salir = barra.slice(barra.indexOf('case "salir":'));
    expect(salir.indexOf("<OpcionSalir key={o} />")).toBeGreaterThan(0);
    expect(salir.indexOf("<OpcionSalir key={o} />")).toBeLessThan(200);
    const menu = sinComentarios(leer("src/components/MenuDeCuenta.tsx"));
    expect(menu.match(/<form action="\/auth\/signout" method="post"[^>]*>/g) ?? []).toHaveLength(1);
    const opcionSalir = menu.slice(menu.indexOf("export function OpcionSalir("));
    expect(opcionSalir).toContain('<form action="/auth/signout" method="post">');
  });

  it("Mi perfil, Tutoriales y Ajustes llevan a sus rutas", () => {
    const tramo = (o: string) => barra.slice(barra.indexOf(`case "${o}":`), barra.indexOf(`case "${o}":`) + 250);
    expect(tramo("perfil")).toContain('href="/home/profile"');
    expect(tramo("tutoriales")).toContain('href="/home/tutorials"');
    expect(tramo("ajustes")).toContain('href="/settings"');
  });

  it("modo enseñanza lo enciende y lo apaga; «ver como» cambia la vista", () => {
    const entre = (a: string, b: string) => barra.slice(barra.indexOf(a), barra.indexOf(b));
    expect(entre('case "ensenanza":', 'case "vercomo":')).toContain("onClick={() => { setTeaching(!teaching); cierraMenu(); }}");
    expect(entre('case "vercomo":', 'case "ajustes":')).toContain("onChange={(e) => { cambiaVista(e.target.value); cierraMenu(); }}");
    expect(barra).toMatch(/const cambiaVista = \(valor: string\) => \{\n\s*const next = valor === "admin" \? null : \(valor as UserRole\);\n\s*setViewAs\(next\);/);
  });

  it("el aviso de «ver como» solo existe mientras dura, y solo para el admin real", () => {
    // Nota D-545: la píldora lleva además `entregas-tras-pestanas`, para que en el teléfono baje detrás de las
    // pestañas en vez de apretar la fila del nombre, la campana y la burbuja. Antes: className="role-switch" a secas.
    expect(barra).toMatch(/\{realRole === "admin" && viewAs && \(\n\s*<label\n\s*className="role-switch entregas-tras-pestanas"/);
    // Es el único sitio de la barra con esa píldora.
    expect(barra.split('className="role-switch').length - 1).toBe(1);
  });

  it("reiniciar la práctica vive en el aviso del modo enseñanza, con confirmación", () => {
    const aviso = barra.slice(barra.indexOf("{teaching && ("), barra.indexOf("<BarraDeApp "));
    expect(aviso).toContain("onClick={reiniciaPractica}");
    expect(barra).toMatch(/const reiniciaPractica = async \(\) => \{\n\s*if \(confirm\([\s\S]{0,300}?\)\) \{\n\s*await clearTrainingData\(\);/);
  });
});

describe("la Cuenta de Entregas redirige a Mi perfil", () => {
  it("la página es solo la redirección", () => {
    const cuenta = sinComentarios(leer("src/app/(app)/account/page.tsx"));
    expect(cuenta).toContain('redirect("/home/profile")');
    expect(cuenta).not.toContain("useData");
  });

  it("nadie en la app enlaza ya a `/account`", () => {
    const tsx: string[] = [];
    const recorre = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) recorre(p);
        else if (f.endsWith(".tsx")) tsx.push(p.split("\\").join("/"));
      }
    };
    recorre("src");
    const detector = /href=(\{\s*)?["']\/account["']/;
    expect(detector.test('<Link href="/account">')).toBe(true); // control
    expect(detector.test('<Link href="/timetracker/account">')).toBe(false); // control: la de Time Tracker sigue
    expect(tsx.length).toBeGreaterThanOrEqual(200);
    expect(tsx.filter((p) => detector.test(sinComentarios(readFileSync(p, "utf8"))))).toEqual([]);
  });

  it("la vuelta de Ajustes lleva a la pantalla del rol", () => {
    const ajustes = sinComentarios(leer("src/app/(app)/settings/page.tsx"));
    expect(ajustes.split("href={roleHome(me.role)}").length - 1).toBe(2);
  });
});
