import { describe, it, expect } from "vitest";
import { accessibleModules, canReachHub, HUB_TOOLS, landingRoute, MODULE_ACCESS, MODULES } from "@/lib/constants";
import { destinoAlEntrar } from "@/lib/auth-redirect";

// D-100 dio la vuelta a la premisa de estas pruebas: Entregas ya no es implícita, se
// otorga como los demás módulos. Lo que antes se afirmaba —"sin module_access aterrizas
// en el tablero"— ahora sería un fallo: la base le devolvería cero filas.
describe("landingRoute", () => {
  // 2026-11-25 (el dueño: «when employees login always que lands en el hub main menu»): el chofer también cae en el hub.
  // Su tile de Entregas lleva a «Mi ruta» (HomeSelector → roleHome). Antes: directo a /my-route.
  it("el chofer también cae en el hub, con Entregas o con otro módulo", () => {
    expect(landingRoute({ role: "driver", module_access: ["deliveries"] })).toBe("/home");
    expect(landingRoute({ role: "driver", module_access: ["deliveries", "recruiting"] })).toBe("/home");
  });

  // Antes: un chofer sin Entregas caía directo en su módulo (/timetracker). Ahora cae en el hub, como todos.
  it("un chofer SIN Entregas también cae en el hub", () => {
    expect(landingRoute({ role: "driver", module_access: ["timetracker"] })).toBe("/home");
  });

  it("con dos o más módulos, al selector", () => {
    expect(landingRoute({ role: "admin", module_access: ["deliveries", "recruiting"] })).toBe("/home");
    expect(landingRoute({ role: "sales", module_access: ["deliveries", "recruiting"] })).toBe("/home");
  });

  // Pedido del dueño (9 nov): por defecto TODOS caen en el hub primero, no en su app.
  // La única excepción sigue siendo el chofer (arriba). El hub nunca es callejón sin
  // salida (D-256), así que hasta quien tiene un solo módulo empieza ahí y elige.
  it("por defecto, todos caen en el hub primero — también con un solo módulo", () => {
    for (const role of ["admin", "manager", "sales", "warehouse", "logistics"] as const) {
      expect(landingRoute({ role, module_access: ["deliveries"] })).toBe("/home");
    }
    expect(landingRoute({ role: "sales", module_access: ["timetracker"] })).toBe("/home");
  });

  it("sin ningún módulo, a la pantalla que lo explica — no a una vacía", () => {
    expect(landingRoute({ role: "sales", module_access: [] })).toBe("/no-access");
    expect(landingRoute({ role: "warehouse", module_access: null })).toBe("/no-access");
    expect(landingRoute({ role: "admin" })).toBe("/no-access");
  });
});

// D-054: the single source both HomeSelector and ModuleSwitcher read from.
describe("accessibleModules", () => {
  it("sin módulos no dibuja NADA — antes dibujaba Entregas (D-100)", () => {
    expect(accessibleModules(null)).toEqual([]);
    expect(accessibleModules(undefined)).toEqual([]);
    expect(accessibleModules([])).toEqual([]);
  });

  it("Entregas solo si se otorgó, y va primera", () => {
    expect(accessibleModules(["deliveries"]).map((m) => m.key)).toEqual(["deliveries"]);
    expect(accessibleModules(["deliveries", "recruiting"]).map((m) => m.key)).toEqual(["deliveries", "recruiting"]);
  });

  it("un módulo sin Entregas se dibuja solo, sin colarla", () => {
    expect(accessibleModules(["recruiting"]).map((m) => m.key)).toEqual(["recruiting"]);
    expect(accessibleModules(["timetracker"]).map((m) => m.key)).toEqual(["timetracker"]);
  });

  it("varios, en el orden en que MODULES los declara", () => {
    expect(accessibleModules(["deliveries", "recruiting", "timetracker"]).map((m) => m.key))
      .toEqual(["deliveries", "recruiting", "timetracker"]);
  });

  it("un valor que no corresponde a ningún módulo se ignora", () => {
    expect(accessibleModules(["not-a-real-module"])).toEqual([]);
    expect(accessibleModules(["not-a-real-module", "deliveries"]).map((m) => m.key)).toEqual(["deliveries"]);
  });
});

// D-056: Users is the first hub tool — granted by ROLE, not module_access.
describe("HUB_TOOLS", () => {
  it("users is visible only to a deliveries admin", () => {
    const users = HUB_TOOLS.find((t) => t.key === "users")!;
    expect(users.visible({ role: "admin" })).toBe(true);
    for (const role of ["manager", "sales", "warehouse", "driver", "logistics", "accounting"] as const) {
      expect(users.visible({ role })).toBe(false);
    }
  });
});

// D-057: the structural defense against the D-052/D-053 class of bug — two
// modules writing to the same profiles column. If this ever fails, someone
// added a module whose role lives on a column another module already owns.
describe("MODULE_ACCESS", () => {
  it("no two modules write their role to the same column", () => {
    // Los que no tienen escalafón propio (erp, clockin desde 084) no cuentan: varios
    // `undefined` no son un choque, y contarlos como tal ocultaba el choque de verdad.
    const columns = MODULE_ACCESS.map((m) => m.roleColumn).filter(Boolean);
    expect(new Set(columns).size).toBe(columns.length);
  });

  it("ningún módulo se concede solo — Entregas tampoco, desde D-100", () => {
    // Si esto vuelve a fallar es que alguien marcó un módulo como alwaysOn, y con eso
    // su casilla se dibuja en gris: el admin deja de poder quitárselo a nadie.
    for (const m of MODULE_ACCESS) expect(m.alwaysOn).toBe(false);
  });

  it("only deliveries carries fine-grained capabilities", () => {
    const deliveries = MODULE_ACCESS.find((m) => m.key === "deliveries")!;
    const recruiting = MODULE_ACCESS.find((m) => m.key === "recruiting")!;
    const timetracker = MODULE_ACCESS.find((m) => m.key === "timetracker")!;
    expect(deliveries.capabilities?.length).toBeGreaterThan(0);
    expect(recruiting.capabilities).toBeUndefined();
    expect(timetracker.capabilities).toBeUndefined();
  });
});

// D-100: la casilla de cada módulo se dibuja desde `module_access`, no desde si hay rol.
// `profiles.role` nunca es nulo, así que leer el rol daba "otorgado" siempre para
// Entregas y su casilla no se podía desmarcar. Los cinco declaran accessColumn para que
// el diálogo tenga de dónde leerlo.
describe("MODULE_ACCESS · de dónde sale el estado de la casilla", () => {
  it("los cinco módulos dicen en qué columna vive su acceso", () => {
    for (const m of MODULE_ACCESS) expect(m.accessColumn).toBe("module_access");
  });
});

// D-111: fichaje deja de ser un módulo. Lo que estas pruebas protegen ahora es que nadie
// se quede fuera por el cambio de nombre — la palabra sigue escrita en filas viejas.
describe("MODULE_ACCESS · fichaje ya no es un módulo aparte", () => {
  it("no queda ni tarjeta ni casilla propia", () => {
    // Comparado como texto a propósito: el tipo ya no admite "clockin", y esta prueba
    // existe para la fila vieja que sigue diciéndolo, no para el tipo.
    expect(MODULE_ACCESS.find((m) => (m.key as string) === "clockin")).toBeUndefined();
    expect(MODULES.find((m) => m.key === "clockin")).toBeUndefined();
  });

  it("quien solo tenía fichaje no acaba en /no-access por el cambio de nombre", () => {
    // Sin traducir la palabra vieja, un cambio de nombre echaría de la app a gente que
    // sí tiene derecho a entrar. Hoy cae en el hub (pedido del dueño), que ya le reconoce
    // el módulo; lo que se protege aquí es que NO sea /no-access.
    expect(landingRoute({ role: "sales", module_access: ["clockin"] })).toBe("/home");
    expect(accessibleModules(["clockin"]).map((m) => m.key)).toEqual(["timetracker"]);
  });

  it("y no la duplica si ya tenía las dos", () => {
    expect(accessibleModules(["clockin", "timetracker"]).map((m) => m.key)).toEqual(["timetracker"]);
    expect(landingRoute({ role: "sales", module_access: ["clockin", "timetracker"] })).toBe("/home");
  });

  it("todo módulo sin escalafón trae su propia nota, no la de otro", () => {
    // El diálogo enseñaba el texto del ERP en cualquier módulo sin rol; en fichaje
    // hablaba de costos y márgenes que ahí no existen.
    for (const m of MODULE_ACCESS) {
      if (!m.roleColumn) expect(m.roleNote, `${m.key} sin nota`).toBeDefined();
    }
  });
});

// La fusión terminó (D-137): el módulo de fichaje ya no tiene NINGUNA pantalla. Estas pruebas
// decían lo contrario —que existía una pestaña que llevaba a él— y se dan la vuelta, porque lo
// que hay que proteger ahora es que nadie vuelva a colgar una barra de aquel módulo.
describe("la fusión terminó: no queda pestaña de fichaje", () => {
  it("ninguna barra apunta ya al módulo", async () => {
    const { TABS, MANAGER_TABS } = await import("@/lib/timetracker/constants");
    for (const [nombre, tabs] of [["TABS", TABS], ["MANAGER_TABS", MANAGER_TABS]] as const) {
      const cuelgan = tabs.filter((t) => t.href.startsWith("/timetracker/clock-in"));
      expect(cuelgan, `${nombre} sigue apuntando a fichaje: ${cuelgan.map((t) => t.href).join(", ")}`).toHaveLength(0);
    }
  });

  it("y lo que hacía tiene su sitio propio", async () => {
    // Si alguien retira una de estas rutas sin poner otra en su lugar, algo que la gente usa
    // todos los días se queda sin puerta — que es exactamente lo que la fusión evitaba.
    //
    // La puerta del HORARIO ya no es una pestaña. Desde 2026-11-24 (owner: «The Schedule tab is retired») el horario
    // es la sección «Schedule» de Registrar tiempo, solo para admins (?vista=horario, SeccionesDeRegistrarTiempo.tsx),
    // así que la pestaña «assignments» se retiró. Esta prueba se cambió por lo que queda en la barra; el horario lo
    // cubre horario-en-registrar.test.ts.
    const { MANAGER_TABS } = await import("@/lib/timetracker/constants");
    const ids = MANAGER_TABS.map((t) => t.id);
    // «live» («Trabajando ahora») ya no es pestaña: vive en Nómina (trabajando-ahora-en-nomina.test.ts). Ni «people»:
    // vive en RR. HH., /recruiting/tt-empleados (tt-en-rrhh.test.ts).
    for (const id of ["payroll", "audit", "team-requests"]) {
      expect(ids, `falta la pestaña ${id}`).toContain(id);
    }
    expect(ids, "«assignments» se retiró de la barra").not.toContain("assignments");
  });

  it("las capturas de escritorio no son pestaña ni vista: se abren con el 🖥 de Nómina → Remoto", async () => {
    // D-194: "team-diary" dejó de ser pestaña y pasó a ser una vista de Auditoría. Desde 2026-11-24 salió
    // también de Nómina: ahora la ventana `CapturasDeSesion` se abre desde cada día o sesión remota. Se mira
    // el FUENTE, igual que la prueba de claves.
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { MANAGER_TABS } = await import("@/lib/timetracker/constants");
    expect(MANAGER_TABS.map((t) => t.id)).not.toContain("team-diary");
    const audit = readFileSync(join(process.cwd(), "src/components/timetracker/AuditTabs.tsx"), "utf8");
    const nomina = readFileSync(join(process.cwd(), "src/components/timetracker/PayrollTabs.tsx"), "utf8");
    const remoto = readFileSync(join(process.cwd(), "src/components/timetracker/ManagerReports.tsx"), "utf8");
    expect(audit, "Auditoría volvió a montar la vista de capturas").not.toContain("<TeamDiary />");
    expect(nomina, "Nómina volvió a montar la vista de capturas").not.toContain("<TeamDiary />");
    expect(remoto, "Remoto ya no abre las capturas desde el día").toContain("<CapturasDeSesion");
  });
});

// D-173: el candado del chofer en el hub. D-051 lo tenía, D-056 lo perdió al reescribir la
// puerta de /home, y nadie lo notó porque ningún chofer tenía dos módulos. Esta prueba está
// para que la próxima reescritura de esa puerta lo note.
describe("canReachHub", () => {
  it("un chofer NUNCA llega al hub, le den lo que le den", () => {
    expect(canReachHub({ role: "driver", module_access: ["deliveries", "timetracker"] })).toBe(false);
    expect(canReachHub({ role: "driver", module_access: ["deliveries", "recruiting", "erp", "timetracker"] })).toBe(false);
  });

  it("con dos módulos, sí", () => {
    expect(canReachHub({ role: "sales", module_access: ["deliveries", "timetracker"] })).toBe(true);
  });

  // D-256 le dio la vuelta a este caso, y no por un descuido: el directorio de la compañía
  // es la primera herramienta del hub visible para TODO EL MUNDO, así que «un solo módulo y
  // sin herramientas» ya no existe para nadie que no sea chofer. Lo que la prueba defiende
  // sigue siendo lo mismo: que el hub no sea un callejón sin salida, y ahora nunca lo es.
  it("con uno solo, ahora sí: le espera el directorio", () => {
    expect(canReachHub({ role: "sales", module_access: ["deliveries"] })).toBe(true);
  });

  it("un admin con un solo módulo sí: tiene Usuarios esperándole (D-056)", () => {
    expect(canReachHub({ role: "admin", module_access: ["deliveries"] })).toBe(true);
  });

  // 2026-11-25: landingRoute manda a todo el que tiene módulos al hub, así que el chofer (que canReachHub niega) también
  // aterriza ahí; canReachHub sigue siendo la pregunta de si el hub le enseña algo a propósito.
  it("es coherente con landingRoute: todo el que tiene módulos aterriza en el hub, con o sin canReachHub", () => {
    for (const me of [
      { role: "driver" as const, module_access: ["deliveries", "erp"] },
      { role: "sales" as const, module_access: ["deliveries"] },
    ]) {
      expect(landingRoute(me)).toBe("/home");
    }
  });
});

// 2026-11-25: después de entrar, todos al hub por defecto; quien llegó a una página concreta vuelve a ella.
describe("al entrar: el hub por defecto, y el next de quien llegó a una página gana", () => {
  it("un chofer con un solo módulo cae en el hub", () => {
    expect(landingRoute({ role: "driver", module_access: ["deliveries"] })).toBe("/home");
  });

  it("el admin cae en el hub, con uno o con varios módulos", () => {
    expect(landingRoute({ role: "admin", module_access: ["timetracker"] })).toBe("/home");
    expect(landingRoute({ role: "admin", module_access: ["deliveries", "timetracker"] })).toBe("/home");
  });

  it("sin ningún módulo no hay nada que enseñar: /no-access", () => {
    expect(landingRoute({ role: "sales", module_access: [] })).toBe("/no-access");
  });

  it("un next interno gana sobre el hub por defecto", () => {
    expect(destinoAlEntrar("/timetracker/payroll")).toBe("/timetracker/payroll");
    expect(destinoAlEntrar("/orders?order=1")).toBe("/orders?order=1");
  });

  it("sin next, o con la raíz pelada, /entrar: el hub, o la app que la persona eligió (entrada-al-app.test.ts)", () => {
    expect(destinoAlEntrar(null)).toBe("/entrar");
    expect(destinoAlEntrar("/")).toBe("/entrar");
  });
});
