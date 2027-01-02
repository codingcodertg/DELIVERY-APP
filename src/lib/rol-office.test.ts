import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  canApprove, canCreate, canEditFields, hasCap, ordersLikeOfficeManager, ROLE_CAPS, ROLE_ORDER, roleLabel, STAGES,
} from "./constants";
import { seesAllHistory } from "./utils";
import { eligeVendedorAlCrear } from "./sales-reps";
import type { UserRole } from "./types";

// `accounting` se ve como «Office» y crea órdenes como el gerente (D-279). La clave no cambia.
// La migración del guard que se lo permite en la base es de otra rama (`guard-office-como-manager`).

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const plano = (s: string) => s.replace(/\s+/g, " ");
const office = (extra: Partial<{ permissions: string[] }> = {}) => ({ role: "accounting" as UserRole, ...extra });

describe("«Office»: la etiqueta de accounting", () => {
  it("se lee Office / Oficina", () => {
    expect(roleLabel("accounting", "en")).toBe("Office");
    expect(roleLabel("accounting", "es")).toBe("Oficina");
  });

  it("manager sigue siendo el gerente de oficina", () => {
    expect(roleLabel("manager", "en")).toBe("Office Manager");
    expect(roleLabel("manager", "es")).toBe("Gerente de Oficina");
  });

  it("la clave interna sigue siendo accounting: tipos, orden, invitación e importación", () => {
    expect(ROLE_ORDER).toContain("accounting");
    expect(leer("src/lib/types.ts")).toMatch(/export type UserRole = [^;]*"accounting"/);
    expect(leer("src/app/api/invite/route.ts")).toMatch(/const ROLES = \[[^\]]*"accounting"/);
    expect(plano(leer("src/components/UsersImportModal.tsx"))).toContain('asst: "accounting", acct: "accounting", accounting: "accounting",');
  });

  // Barrido de textos visibles. Reclutamiento y ERP tienen su propio «Accounting» (un puesto, un
  // módulo), que no es este rol, y se quedan fuera.
  const FUERA = [/\/recruiting\//, /\/erp\//, /recruiting-data-provider/, /outlook\/puestos-indeed\.ts$/, /\.test\.ts$/];
  const literal = /(["'`])((?:(?!\1)[^\\\n]|\\.)*?\b(?:Accounting|Contabilidad)\b(?:(?!\1)[^\\\n]|\\.)*?)\1/g;
  const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  function ficheros(dir: string): string[] {
    const out: string[] = [];
    for (const n of readdirSync(dir)) {
      const p = `${dir}/${n}`;
      if (statSync(p).isDirectory()) out.push(...ficheros(p));
      else if (/\.(ts|tsx)$/.test(p) && !FUERA.some((r) => r.test(p))) out.push(p);
    }
    return out;
  }

  it("el detector caza un texto así (control)", () => {
    expect([...sinComentarios(`t("Role codes ASST→Accounting", "ASST→Contabilidad")`).matchAll(literal)]).toHaveLength(2);
    // Y no caza un comentario ni una clave.
    expect([...sinComentarios(`// Accounting reviews\nconst r = "accounting";`).matchAll(literal)]).toHaveLength(0);
  });

  it("ningún texto visible dice Accounting o Contabilidad", () => {
    const hallados = ficheros("src").flatMap((f) =>
      [...sinComentarios(leer(f)).matchAll(literal)].map((m) => `${f}: ${m[2].slice(0, 60)}`));
    expect(hallados).toEqual([]);
  });
});

describe("Office crea y aprueba, como el gerente sin el panel", () => {
  it("crea y aprueba por rol, sin permisos sueltos", () => {
    expect(canCreate(office())).toBe(true);
    expect(canApprove(office())).toBe(true);
    expect(hasCap(office(), "dashboard")).toBe(false);
  });

  it("sus capacidades son las del gerente menos el panel", () => {
    expect([...ROLE_CAPS.accounting].sort()).toEqual(ROLE_CAPS.manager.filter((c) => c !== "dashboard").sort());
  });

  it("edita en las mismas etapas que el gerente, en todas", () => {
    for (const s of STAGES) expect([s.key, canEditFields("accounting", s.key)]).toEqual([s.key, canEditFields("manager", s.key)]);
    expect(STAGES.every((s) => canEditFields("accounting", s.key))).toBe(true);
  });

  it("los demás roles no ganan nada por esta decisión: logística sigue sin editar una aprobada", () => {
    // Ventas y el borrador cambiaron de signo en D-286, y no por esta decisión: el dueño pidió que
    // un borrador lo pueda retomar cualquiera. Lo que D-277 dio a Office sigue sin tocar al resto.
    expect(canEditFields("sales", "draft")).toBe(true);
    expect(canEditFields("sales", "approved")).toBe(false);
    expect(canEditFields("logistics", "approved")).toBe(false);
  });

  it("ordersLikeOfficeManager: el gerente y office, nadie más", () => {
    expect(ordersLikeOfficeManager("manager")).toBe(true);
    expect(ordersLikeOfficeManager("accounting")).toBe(true);
    for (const r of ["admin", "sales", "warehouse", "driver", "logistics", "", null, undefined]) {
      expect([r, ordersLikeOfficeManager(r)]).toEqual([r, false]);
    }
  });

  it("y VUELVE a la ventana de fechas: ayer, hoy y lo que viene (se revierte D-356)", () => {
    // D-356 le dio el historial entero a los siete roles; el dueño lo cambió el 2026-09-23 y office
    // volvió adentro. Que lo diga esta prueba —la del rol, no solo la de la ventana— es a propósito:
    // aquí es donde alguien viene a leer qué puede Office, y un cambio así no debe enterarse por un
    // fichero de al lado. Si a office hay que devolverle el historial, se le marca la casilla.
    expect(seesAllHistory("accounting")).toBe(false);
    expect(seesAllHistory("accounting", ["history"])).toBe(true);
  });
});

describe("OrderModal: donde decía manager, ahora dice office también", () => {
  const modal = plano(leer("src/components/OrderModal.tsx"));

  it("elige vendedor al crear una orden de cliente", () => {
    // Desde D-439 la regla vive en lib/sales-reps (`pideVendedor`), y la usa también el atajo de office.
    expect(modal).toContain("const needsSalesRep = pideVendedor(me.role, isNew, isStoreToStore(d.order_type, settings.order_type_rules));");
    expect(eligeVendedorAlCrear("accounting")).toBe(true);
    expect(eligeVendedorAlCrear("manager")).toBe(true);
  });

  it("edita los campos de ventas", () => {
    // Desde D-480 lleva además `alcance === "todo"` (ventas en «solo fecha» queda fuera); office sigue dentro.
    expect(modal).toContain('const salesFields = editing && alcance === "todo" && (isNew || me.role === "sales" || me.role === "admin" || ordersLikeOfficeManager(me.role));');
  });

  it("crea la orden ya aprobada, y el botón lo dice", () => {
    // Hasta D-292 esto era una expresión suelta en el modal. Ahora la decide `naceAprobada`, que
    // añade la marca por cuenta —una cuenta de «siempre con aprobación» gana a office y a la
    // tienda—. Lo que esta prueba fija sigue siendo lo mismo: que office entra en esa decisión y
    // que el botón lo dice. La regla en sí se prueba en `cuenta-aprobacion.test.ts`.
    // Desde D-639 los datos se arman en `quienCrea`, y el botón de crear decide con él.
    expect(modal).toContain("const autoApprove = naceAprobada(quienCrea(motivos));");
    const desde = modal.indexOf("const quienCrea = (motivos: MotivoDeAprobacion[]): QuienCrea => ({");
    expect(desde).toBeGreaterThan(-1);
    // El cierre se busca DESPUÉS del inicio: un recorte al revés sale vacío y hace pasar cualquier cosa.
    const decision = modal.slice(desde, modal.indexOf("});", desde));
    expect(decision).toContain("creaComoOficina: ordersLikeOfficeManager(me.role)");
    expect(decision).toContain("tiendaAutoAprueba: storeAutoApprove");
    expect(decision).toContain("cuentaPideAprobacion");
    expect(modal).toContain('t("Create order (approved)", "Crear orden (aprobada)")');
  });

  it("puede registrar una re-entrega, porque la 118 se lo deja", () => {
    expect(modal).toContain('(["admin", "warehouse", "driver"].includes(me.role) || ordersLikeOfficeManager(me.role))');
  });

  it("lo que NO cambia: notas privadas del gerente, y el enlace de seguimiento de D-044", () => {
    expect(modal).toContain('(me.role === "admin" || me.role === "manager" || existing.created_by === me.id)');
    expect(modal).toContain('me.role !== "sales" && me.role !== "warehouse" && me.role !== "accounting" && (');
    expect(modal).toContain('alCopiar={me.role === "accounting" || esDevolucion(existing) || laRecogen ? undefined : () => {');
  });
});
