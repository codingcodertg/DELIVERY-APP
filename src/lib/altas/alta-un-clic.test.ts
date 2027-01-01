import { describe, expect, it, vi } from "vitest";
import { PERFILES, perfilPorClave, perfilSugerido, tiendaCanonica } from "./perfiles-por-rol";
import { hayCambios, planDeAlta, type EstadoActual, type PlanDeAlta } from "./plan-de-alta";
import { provisiona, type BaseDeAlta } from "./provisiona";
import { filaDeAppsPorUsuario } from "./apps-por-usuario";
import { PERFILES_DE_ROL } from "@/lib/security/permisos-grupos";

const TIENDAS = ["RDZ Brownsville", "RDZ Edinburg", "RDZ Pharr", "RDZ Mission"].map((name) => ({ name }));

/** Un vendedor con solo 'deliveries', la tienda del expediente escrita corta y su celular en `phone`. */
function vendedor(): EstadoActual {
  return {
    perfil: { id: "p-nuevo", role: "sales", store: "RDZ Edinburg", visible_stores: ["RDZ Edinburg"], module_access: ["deliveries"], permissions: null,
      recruiting_role: null, timetracker_role: null, erp_role: null, customers_role: null, warehouse_ops_role: null, left_at: null },
    expediente: { id: "f-nuevo", profile_id: "p-nuevo", full_name: "Vendedor Prueba", email: null, phone: "(956) 555-0117", personal_phone: null,
      ringcentral_ext: null, department: "Ventas", job_title: "Sales Representative", store: "Edinburg", directory_group: null, date_left: null },
    clockin: { store_id: "s-edg", active: true }, timetracker: null, chofer: null, correoDeEntrada: "nuevo.demo@users.rdztilegroup.net",
  };
}
const RELEVO = { expedienteId: "f-lucia", nombre: "Lucia Prueba", correo: "puesto2@rdztilegroup.net", ext: "699",
  activos: [{ id: "a-mail", kind: "email" as const, value: "puesto2@rdztilegroup.net", ext: null, status: "pending_backup" }] };

describe("perfiles de puesto", () => {
  it("ningún perfil concede admin ni un *_role de admin", () => {
    for (const p of PERFILES) {
      expect(p.role).not.toBe("admin");
      for (const r of [p.recruiting_role, p.timetracker_role, p.erp_role, p.customers_role, p.warehouse_ops_role]) expect(r ?? "").not.toMatch(/admin|full/);
    }
  });
  it("ventas = lo que tiene la mayoría de vendedores (5 apps + bolsa privada de leads)", () => {
    const v = perfilPorClave("ventas")!;
    expect([...v.module_access].sort()).toEqual(["customers", "deliveries", "estimator", "leads", "promos"]);
    expect(v.permissions).toEqual(["leads_private_pool"]);
  });
  it("sugiere el perfil por puesto", () => {
    expect(perfilSugerido("Sales Representative")).toBe("ventas");
    expect(perfilSugerido("Remote Representative")).toBe("ventas_remoto");
    expect(perfilSugerido("Store Manager")).toBe("gerente_tienda");
    expect(perfilSugerido("Warehouse Supervisor")).toBe("almacen_supervisor");
    expect(perfilSugerido("Warehouse Associate")).toBe("almacen");
    expect(perfilSugerido("Accounts Payables")).toBe("oficina");
    expect(perfilSugerido("Driver")).toBe("chofer");
    expect(perfilSugerido(null, "driver")).toBe("chofer");
  });
  it("la tienda se alinea al nombre de Ajustes", () => {
    expect(tiendaCanonica("Edinburg", TIENDAS)).toBe("RDZ Edinburg");
    expect(tiendaCanonica("rdz pharr", TIENDAS)).toBe("RDZ Pharr");
    expect(tiendaCanonica("Laredo", TIENDAS)).toBeNull();
  });
  it("los perfiles rápidos de Permisos salen del mismo registro", () => {
    expect(PERFILES_DE_ROL.find((p) => p.id === "sales")!.modules).toEqual(perfilPorClave("ventas")!.module_access);
  });
});

describe("planDeAlta", () => {
  const op = { perfil: "ventas" as const, tienda: "RDZ Edinburg", clockinStoreId: "s-edg", timeTracker: false };
  it("un vendedor nuevo: suma las 4 apps y la bolsa de leads, alinea la tienda del expediente", () => {
    const r = planDeAlta(vendedor(), op) as PlanDeAlta;
    expect(r.ok).toBe(true);
    expect([...(r.parches.perfil!.module_access as string[])].sort()).toEqual(["customers", "deliveries", "estimator", "leads", "promos"]);
    expect(r.parches.perfil!.permissions).toEqual(["leads_private_pool"]);
    expect(r.parches.perfil!.role).toBeUndefined();
    expect(r.parches.expediente).toEqual({ store: "RDZ Edinburg" });
    expect(r.parches.clockin).toBeNull();
    expect(r.crearCuenta).toBe(false);
  });
  it("con relevo: correo, ext. 699, activo, teléfono personal y paso manual de respaldo", () => {
    const r = planDeAlta(vendedor(), { ...op, relevo: RELEVO, correoComoEntrada: true }) as PlanDeAlta;
    expect(r.parches.expediente).toMatchObject({ email: "puesto2@rdztilegroup.net", ringcentral_ext: "699", personal_phone: "(956) 555-0117", phone: null });
    expect(r.parches.activos).toEqual([{ id: "a-mail", kind: "email", value: "puesto2@rdztilegroup.net" }]);
    expect(r.parches.correoDeEntrada).toBe("puesto2@rdztilegroup.net");
    const manuales = r.pasos.filter((p) => p.tipo === "manual").map((p) => p.clave);
    expect(manuales).toEqual(expect.arrayContaining(["m365_backup", "rc_rename"]));
  });
  it("es idempotente: aplicado el plan, el segundo no trae cambios", () => {
    const e = vendedor();
    const r1 = planDeAlta(e, op) as PlanDeAlta;
    Object.assign(e.perfil!, r1.parches.perfil);
    Object.assign(e.expediente, r1.parches.expediente);
    const r2 = planDeAlta(e, op) as PlanDeAlta;
    expect(hayCambios(r2)).toBe(false);
  });
  it("aditivo: no quita lo de más salvo que se pida", () => {
    const e = vendedor(); e.perfil!.module_access = ["deliveries", "erp"]; e.perfil!.erp_role = "manager";
    const a = planDeAlta(e, op) as PlanDeAlta;
    expect(a.parches.perfil!.module_access).toContain("erp");
    expect(a.parches.perfil!.erp_role).toBeUndefined();
    const b = planDeAlta(e, { ...op, quitarExtras: true }) as PlanDeAlta;
    expect(b.parches.perfil!.module_access).not.toContain("erp");
    expect(b.parches.perfil!.erp_role).toBeNull();
  });
  it("no toca a un admin ni a alguien de baja", () => {
    const e = vendedor(); e.perfil!.role = "admin";
    expect(planDeAlta(e, op).ok).toBe(false);
    const d = vendedor(); d.expediente.date_left = "2026-11-03";
    expect(planDeAlta(d, op).ok).toBe(false);
  });
  it("sin cuenta: crearla, con fichaje; chofer lleva sus ajustes; Time Tracker opt-in", () => {
    const e = vendedor(); e.perfil = null; e.clockin = null;
    const r = planDeAlta(e, { ...op, perfil: "chofer", timeTracker: true }) as PlanDeAlta;
    expect(r.crearCuenta).toBe(true);
    expect(r.parches.clockin).toEqual({ store_id: "s-edg", active: true });
    expect(r.parches.chofer).toEqual({ base_store: "RDZ Edinburg", routable: true });
    expect(r.parches.timetracker).toEqual({ active: true, worker_type: "inhouse" });
    expect(r.parches.perfil).toMatchObject({ role: "driver", timetracker_role: "employee" });
    expect(r.parches.perfil!.store).toBeUndefined();
  });
});

function baseFalsa(falla: Partial<Record<keyof BaseDeAlta, string>> = {}) {
  const llamadas: string[] = [];
  const f = (k: keyof BaseDeAlta, ret?: unknown) => vi.fn(async (...a: unknown[]) => {
    llamadas.push(k + ":" + JSON.stringify(a));
    if (falla[k]) throw new Error(falla[k]);
    return ret;
  });
  const db = {
    creaCuenta: f("creaCuenta", { id: "p-new", password: "Tmp-123", signInWith: "nuevo.demo" }),
    enlazaExpediente: f("enlazaExpediente"), actualizaPerfil: f("actualizaPerfil"), actualizaExpediente: f("actualizaExpediente"),
    fichaDeFichaje: f("fichaDeFichaje"), fichaDeTimeTracker: f("fichaDeTimeTracker"), ajustesDeChofer: f("ajustesDeChofer"),
    reasignaActivo: f("reasignaActivo"), correoDeEntrada: f("correoDeEntrada"), historial: f("historial"),
  } as unknown as BaseDeAlta;
  return { db, llamadas };
}

describe("provisiona", () => {
  const op = { perfil: "ventas" as const, tienda: "RDZ Edinburg", clockinStoreId: "s-edg", timeTracker: false };
  it("escribe cada pieza, deja los manuales como pendientes y anota el historial", async () => {
    const plan = planDeAlta(vendedor(), { ...op, relevo: RELEVO, correoComoEntrada: true }) as PlanDeAlta;
    const { db, llamadas } = baseFalsa();
    const r = await provisiona(db, plan, { fileId: "f-nuevo", profileId: "p-nuevo", full_name: "Vendedor Prueba" });
    expect(r.ok).toBe(true);
    expect(llamadas.map((l) => l.split(":")[0])).toEqual(["actualizaPerfil", "actualizaExpediente", "reasignaActivo", "correoDeEntrada", "historial"]);
    expect(r.pasos.filter((p) => p.manual).length).toBeGreaterThan(0);
  });
  it("un paso que falla no tumba los demás y sale en la lista", async () => {
    const plan = planDeAlta(vendedor(), { ...op, relevo: RELEVO }) as PlanDeAlta;
    const { db } = baseFalsa({ actualizaExpediente: "boom" });
    const r = await provisiona(db, plan, { fileId: "f-nuevo", profileId: "p-nuevo", full_name: "Vendedor Prueba" });
    expect(r.ok).toBe(false);
    expect(r.pasos.find((p) => p.clave === "expediente")).toMatchObject({ ok: false, error: "boom" });
    expect(r.pasos.find((p) => p.clave === "perfil")?.ok).toBe(true);
  });
  it("crea la cuenta y la enlaza; sin correo ni usuario no crea nada", async () => {
    const e = vendedor(); e.perfil = null;
    const plan = planDeAlta(e, op) as PlanDeAlta;
    const { db, llamadas } = baseFalsa();
    const r = await provisiona(db, plan, { fileId: "f-nuevo", profileId: null, full_name: "Vendedor Prueba", cuenta: { username: "nuevo.demo" } });
    expect(r.profileId).toBe("p-new");
    expect(r.credenciales).toEqual({ signInWith: "nuevo.demo", password: "Tmp-123" });
    expect(llamadas[1]).toContain("enlazaExpediente");
    const vacio = await provisiona(baseFalsa().db, plan, { fileId: "f-nuevo", profileId: null, full_name: "Vendedor Prueba" });
    expect(vacio.ok).toBe(false);
  });
});

describe("usuarios × apps", () => {
  it("marca lo que falta y lo que sobra respecto al perfil; Time Tracker no cuenta", () => {
    const f = filaDeAppsPorUsuario({ id: "x", full_name: "Vendedor", role: "sales", store: "RDZ Edinburg", title: null, module_access: ["deliveries", "timetracker", "erp"],
      permissions: null, recruiting_role: null, timetracker_role: "employee", erp_role: null, customers_role: null, warehouse_ops_role: null }, "Sales Representative", "f");
    expect(f.faltan).toEqual(expect.arrayContaining(["customers", "estimator", "leads", "promos", "perm:leads_private_pool"]));
    expect(f.sobran).toEqual(["erp"]);
    expect(f.apps.timetracker).toBe("employee");
    expect(f.apps.leads).toBeNull();
  });
});
