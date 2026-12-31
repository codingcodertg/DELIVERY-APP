import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { checksum, problemasParaAplicar, shaDeclarado } from "../../../scripts/db/ledger.mjs";
import { type Amr, type BaseDePrueba, CON_CLAVE, type Fila, P, PAPELES_SIN_ADMIN, type Respuesta, lista } from "./pruebas/base-de-prueba";
import { F, NOMBRE_476, O, baseCon476, baseSin476, lee476 } from "./pruebas/base-de-reportes";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { avisoDelBot } from "./bot";
import { fuenteDeMemoria } from "./fuente-memoria";
import { ORDEN } from "./muestra-de-registros";
import { reportesDeMemoria } from "./reportes-memoria";

// La 476 en un Postgres de verdad, en memoria: quién lee un reporte (solo los miembros del canal), quién puede escribirlo, y que
// guardar es todo o nada. «admin» y «gerente» son miembros del canal; «admin2» es el tercer admin: ve todo lo demás del hub.
const TIEMPO = 120_000;
vi.setConfig({ testTimeout: TIEMPO });
const SQL = lee476();
const ENLACE: Amr = [{ method: "magiclink", timestamp: 1 }];
const pasa = (r: Respuesta): Respuesta => { expect(r.codigo, r.mensaje).toBeNull(); return r; };
const rechaza = (r: Respuesta, codigo: string, motivo: RegExp = /./) => { expect(r.codigo, r.mensaje || "la base lo dejó pasar").toBe(codigo); expect(r.mensaje).toMatch(motivo); };

describe("476 · lo escrito", () => {
  it("los guardas del repo no le encuentran problemas y el checksum declarado es el del cuerpo", () => {
    expect(problemasParaAplicar({ nombre: NOMBRE_476, texto: SQL, registradas: new Map() })).toEqual([]);
    expect(shaDeclarado(SQL, NOMBRE_476)).toBe(checksum(SQL));
  });
  it("no toca roles ni ajustes de la base, y no lleva ids de personas", () => {
    expect(SQL).not.toMatch(/alter (role|database)/i);
    expect(SQL).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i);
  });
  it("si cambió una pieza de la que depende la privacidad, se para; repetirla no hace nada", async () => {
    const b = await baseSin476();
    await b.db.exec("savepoint s");
    await b.db.exec("create or replace function public.chat_admin_abrir(p_conv uuid) returns void language sql as 'select 1'");
    await expect(b.db.exec(SQL)).rejects.toThrow(/chat_admin_abrir.*ya no es la que habia/);
    await b.db.exec("rollback to savepoint s");
    await b.db.exec(SQL);
    await b.db.exec(SQL);
    // El kind nuevo entra y los de antes siguen.
    await b.dueno("insert into recruiting.hr_history (kind) values ('employee_order_report'), ('employee_warning'), ('employee_sales_fault'), ('asset_reassigned')");
    await b.cierra();
  });
});

describe("476 · con el canal puesto", () => {
  let b: BaseDePrueba, canal: string;
  beforeAll(async () => {
    b = await baseCon476();
    canal = (await b.uno("select public.chat_reportes_configura($1, $2::uuid[]) c", [P.admin, lista(P.admin, P.gerente)])).c;
    await b.fija();
  }, TIEMPO);
  afterEach(() => b.deshaz());
  afterAll(() => b.cierra());

  const DATOS = { tipo: "order_not_entered", texto: "no metió la orden a la app", pendiente: false, orden_id: O.una, orden_texto: null, personas: [{ escrito: "ana", id: F.ana }, { escrito: "beto", id: F.beto }] };
  const escribe = async (uid: string, texto = "report DM101, ana, beto, no la metió") => pasa(await b.pide(uid, "select mensaje_id from public.chat_enviar($1, $2)", [canal, texto])).filas[0].mensaje_id as string;
  const propone = (uid: string, m: string, d: object = DATOS, amr: Amr = CON_CLAVE) => b.pide(uid, "select * from public.chat_reporte_proponer($1, $2)", [m, JSON.stringify(d)], amr);
  const ver = async (uid: string, id: string) => pasa(await b.pide(uid, "select * from public.chat_reportes_ver($1::uuid[]) r", [lista(id)])).filas[0]?.r as Fila;
  const guarda = (uid: string, id: string, version = 1, amr: Amr = CON_CLAVE) => b.pide(uid, "select public.chat_reporte_guardar($1, $2) s", [id, version], amr);
  const nueva = async (uid: string = P.admin, d: object = DATOS) => { const m = await escribe(uid); return { m, ...(pasa(await propone(uid, m, d)).filas[0] as { reporte_id: string; tarjeta: string; senal: string[] }) }; };
  const guardado = async (uid: string = P.admin, d: object = DATOS) => { const r = await nueva(uid, d); pasa(await guarda(uid, r.reporte_id)); return r; };
  const filas = () => b.dueno("select * from recruiting.hr_history where kind = 'employee_order_report' order by employee_name");
  const LEE = "select id from recruiting.hr_history where kind = 'employee_order_report'";

  // ---------------------------------------------------------------------------------------------------------------------
  it("el canal nace privado, con esa gente, y configurarlo otra vez no cambia nada", async () => {
    expect(await b.uno("select tipo, privado, nombre from public.chat_conversaciones where id = $1", [canal])).toEqual({ tipo: "canal", privado: true, nombre: "order-reports" });
    expect((await b.uno("select public.chat_reportes_configura($1, $2::uuid[]) c", [P.admin2, lista(P.admin2)])).c).toBe(canal);
    expect(await b.dueno("select user_id from public.chat_miembros where conversacion_id = $1 order by 1", [canal])).toEqual([{ user_id: P.admin }, { user_id: P.gerente }]);
    rechaza(await b.pide(P.admin2, "select public.chat_reportes_configura($1, $2::uuid[])", [P.admin2, lista(P.admin2)]), "42501");
    expect(pasa(await b.pide(null, "select public.chat_reportes_configura($1, $2::uuid[]) c", [P.admin, lista(P.admin)], CON_CLAVE, "service_role")).filas[0].c).toBe(canal);
  });

  it("guardar deja uno por persona, y nada antes: ni avisos, ni campana, ni eventos en la orden", async () => {
    const antes = await b.uno("select (select count(*) from public.notifications) n, (select count(*) from public.order_events) e");
    const r = await nueva();
    expect([...r.senal].sort()).toEqual([P.admin, P.gerente]);
    expect(await filas()).toEqual([]);
    const m = await b.uno("select tipo, autor_id, cuerpo, meta from public.chat_mensajes where id = $1", [r.tarjeta]);
    expect(m).toMatchObject({ tipo: "bot", autor_id: null });
    expect(JSON.stringify(m)).not.toMatch(/Ana|DM101|metió/);
    expect(avisoDelBot(m as never)).toEqual({ aviso: "reporte", reporte: r.reporte_id, v: 1 });
    pasa(await guarda(P.admin, r.reporte_id));
    const f = await filas();
    expect(f.map((x) => [x.employee_id, x.employee_name, x.actor_id, x.reason])).toEqual([[F.ana, "Ana Prueba", P.admin, DATOS.texto], [F.beto, "Beto Prueba", P.admin, DATOS.texto]]);
    expect(f[0].data).toMatchObject({ report_id: r.reporte_id, report_type: "order_not_entered", delivery_id: O.una, order_label: "DM101", order_date: "2026-12-30", order_store: "Casa Norte", pending: false, message_id: r.m, card_id: r.tarjeta });
    expect(await b.uno("select (select count(*) from public.notifications) n, (select count(*) from public.order_events) e")).toEqual(antes);
    expect(await ver(P.gerente, r.tarjeta)).toMatchObject({ estado: "guardado", version: 2, puedo: false, guardado_por_nombre: "Persona admin", personas: [{ nombre: "Ana Prueba", anulado_en: null }, { nombre: "Beto Prueba" }] });
  });

  it("proponer y guardar dos veces no duplica", async () => {
    const r = await nueva();
    const otra = pasa(await propone(P.admin, r.m)).filas[0];
    expect(otra).toMatchObject({ reporte_id: r.reporte_id, tarjeta: r.tarjeta, senal: [] });
    pasa(await guarda(P.admin, r.reporte_id));
    expect(pasa(await guarda(P.admin, r.reporte_id)).filas[0].s).toEqual([]);
    expect(await filas()).toHaveLength(2);
    await expect(b.dueno("insert into recruiting.hr_history (kind, employee_id, data) select kind, employee_id, data from recruiting.hr_history where kind = 'employee_order_report'")).rejects.toThrow(/hr_history_order_report_uno/);
  });

  it("es todo o nada: si una de las personas ya no se puede reportar, no queda ninguna", async () => {
    const r = await nueva();
    await b.dueno("update recruiting.employee_files set date_left = '2026-12-01' where id = $1", [F.beto]);
    rechaza(await guarda(P.admin, r.reporte_id), "42501", /no la puedes reportar/);
    expect(await filas()).toEqual([]);
    expect((await ver(P.admin, r.reporte_id)).estado).toBe("por_confirmar");
  });

  it("no se guarda con algo a medias, ni una versión vieja, ni una cancelada", async () => {
    for (const d of [{ ...DATOS, personas: [] }, { ...DATOS, personas: [{ escrito: "ana", id: null }] }, { ...DATOS, orden_id: null, orden_texto: "ZZ999" }, { ...DATOS, texto: "  " }])
      rechaza(await guarda(P.admin, (await nueva(P.admin, d)).reporte_id), "22023", /le falta algo/);
    const r = await nueva();
    pasa(await b.pide(P.admin, "select public.chat_reporte_editar($1, $2, 1)", [r.reporte_id, JSON.stringify({ ...DATOS, tipo: "other", personas: [{ escrito: "ana", id: F.ana }] })]));
    rechaza(await guarda(P.admin, r.reporte_id, 1), "22023", /cambio/);
    rechaza(await b.pide(P.admin, "select public.chat_reporte_editar($1, $2, 1)", [r.reporte_id, JSON.stringify(DATOS)]), "22023", /cambio/);
    pasa(await b.pide(P.admin, "select public.chat_reporte_cancelar($1)", [r.reporte_id]));
    rechaza(await guarda(P.admin, r.reporte_id, 3), "22023", /cancelo/);
    expect(await filas()).toEqual([]);
  });

  it("lo que no vale se rechaza: tipo inventado, persona repetida o de baja, orden que no está o de práctica, mensaje ajeno o de otro canal", async () => {
    const m = await escribe(P.admin);
    rechaza(await propone(P.admin, m, { ...DATOS, tipo: "inventado" }), "23514");
    rechaza(await propone(P.admin, m, { ...DATOS, personas: [{ escrito: "a", id: F.ana }, { escrito: "b", id: F.ana }] }), "22023", /dos veces/);
    rechaza(await propone(P.admin, m, { ...DATOS, personas: [{ escrito: "ida", id: F.ida }] }), "42501");
    rechaza(await propone(P.admin, m, { ...DATOS, orden_id: F.ana }), "22023", /orden no existe/);
    rechaza(await propone(P.admin, m, { ...DATOS, orden_id: O.practica }), "22023", /orden no existe/);
    rechaza(await propone(P.gerente, m), "22023", /no es un reporte tuyo/);
    const general = (await b.uno("select id from public.chat_conversaciones where es_general")).id;
    const fuera = pasa(await b.pide(P.admin, "select mensaje_id from public.chat_enviar($1, 'report DM101, ana, x')", [general])).filas[0].mensaje_id;
    rechaza(await propone(P.admin, fuera), "22023", /no es un reporte tuyo/);
  });

  // ---------------------------------------------------------------------------------------------------------------------
  // Quién lee
  // ---------------------------------------------------------------------------------------------------------------------
  describe("privado: lo lee quien es miembro, y nadie más", () => {
    it("el tercer admin no lo lee: ni el expediente, ni el canal, ni sus mensajes, ni la búsqueda, ni las funciones", async () => {
      const r = await guardado();
      await b.dueno("insert into recruiting.hr_history (kind, employee_id) values ('employee_warning', $1)", [F.ana]);
      expect(pasa(await b.pide(P.admin, LEE)).filas).toHaveLength(2);
      expect(pasa(await b.pide(P.gerente, LEE)).filas).toHaveLength(2);
      expect(pasa(await b.pide(P.admin2, LEE)).filas).toEqual([]);
      expect(pasa(await b.pide(P.admin2, "select kind from recruiting.hr_history")).filas).toEqual([{ kind: "employee_warning" }]);   // lo demás lo sigue viendo
      expect(pasa(await b.pide(P.admin2, "select id from public.chat_conversaciones where id = $1", [canal])).filas).toEqual([]);
      expect(pasa(await b.pide(P.admin2, "select id from public.chat_mensajes where conversacion_id = $1", [canal])).filas).toEqual([]);
      for (const q of ["select * from public.chat_buscar('report')", "select * from public.chat_buscar_con_filtros('report')", "select * from public.chat_actividad(null, 100)"])
        expect(pasa(await b.pide(P.admin2, q)).filas.filter((x) => x.conversacion_id === canal), q).toEqual([]);
      expect(pasa(await b.pide(P.admin2, "select public.chat_reportes_canal_id() c")).filas[0].c).toBeNull();
      for (const q of ["select * from public.chat_reportes_ver('{" + r.reporte_id + "}')", "select * from public.chat_reportes_lista()", "select * from public.chat_reportes_gente()"])
        rechaza(await b.pide(P.admin2, q), "42501");
      expect((await b.dueno("select user_id from public.chat_a_quien_avisar($1) user_id", [r.m])).map((x) => JSON.stringify(x)).join()).not.toContain(P.admin2);
    });

    it("tampoco por la vista de administrador, que está encendida: ni listarlo, ni abrirlo, ni sus mensajes o archivos", async () => {
      const r = await guardado();
      const adj = (await b.uno("insert into public.chat_adjuntos (mensaje_id, conversacion_id, subido_por, ruta, nombre, tipo, tamano) values ($1, $2, $3, $4, 'foto.jpg', 'image/jpeg', 10) returning id, ruta",
        [r.m, canal, P.admin, canal + "/00000000-0000-4000-8000-0000000abcde.jpg"]));
      const otro = pasa(await b.pide(P.admin, "select public.chat_crear_canal('privado-x', true, null, '{}') id")).filas[0].id as string;
      const lista2 = pasa(await b.pide(P.admin2, "select conversacion_id from public.chat_admin_conversaciones()")).filas.map((x) => x.conversacion_id);
      expect(lista2).toContain(otro);                                                     // la vista funciona…
      expect(lista2).not.toContain(canal);                                                // …y de este no dice nada
      expect(pasa(await b.pide(P.admin, "select conversacion_id from public.chat_admin_conversaciones()")).filas.map((x) => x.conversacion_id)).toContain(canal);
      pasa(await b.pide(P.admin2, "select public.chat_admin_abrir($1)", [otro]));
      rechaza(await b.pide(P.admin2, "select public.chat_admin_abrir($1)", [canal]), "42501", /vista de administrador/);
      rechaza(await b.pide(P.admin2, "select * from public.chat_admin_mensajes($1)", [canal]), "55000");
      rechaza(await b.pide(P.admin2, "select * from public.chat_admin_adjuntos($1)", [canal]), "55000");
      expect((await b.pide(P.admin2, "select * from public.chat_admin_abrir_archivo($1)", [adj.id])).codigo).not.toBeNull();
      expect(pasa(await b.pide(P.admin2, "select public.chat_puede_leer_archivo($1) p", [adj.ruta])).filas[0].p).toBe(false);
      expect(pasa(await b.pide(P.gerente, "select public.chat_puede_leer_archivo($1) p", [adj.ruta])).filas[0].p).toBe(true);
    });

    it("no puede meterse, hacerlo público, cambiarlo ni unirse; un miembro admin sí mete a otro, pero nadie lo hace público", async () => {
      rechaza(await b.pide(P.admin2, "select public.chat_miembros_de_canal($1, $2::uuid[])", [canal, lista(P.admin2)]), "42501");
      for (const c of ['{"privado":false}', '{"nombre":"abierto"}', '{"archivado":true}']) rechaza(await b.pide(P.admin2, "select public.chat_editar_canal($1, $2)", [canal, c]), "42501");
      expect((await b.pide(P.admin2, "select public.chat_unirse($1)", [canal])).codigo).not.toBeNull();
      expect((await b.pide(P.admin2, "insert into public.chat_miembros (conversacion_id, user_id) values ($1, $2)", [canal, P.admin2])).codigo).toBe("42501");
      rechaza(await b.pide(P.admin, "select public.chat_editar_canal($1, '{\"privado\":false}')", [canal]), "22023", /privado siempre/);
      expect(await b.dueno("select 1 from public.chat_miembros where conversacion_id = $1 and user_id = $2", [canal, P.admin2])).toEqual([]);
      pasa(await b.pide(P.admin, "select public.chat_miembros_de_canal($1, $2::uuid[])", [canal, lista(P.admin2)]));
      await guardado();
      expect(pasa(await b.pide(P.admin2, LEE)).filas).toHaveLength(2);
      pasa(await b.pide(P.admin, "select public.chat_miembros_de_canal($1, '{}', $2::uuid[])", [canal, lista(P.admin2)]));
      expect(pasa(await b.pide(P.admin2, LEE)).filas).toEqual([]);                        // y al sacarlo, deja de leerlos
    });

    it("la persona reportada y los demás papeles no ven nada, ni aunque la reportada sea de RR. HH.", async () => {
      const r = await guardado(P.admin, { ...DATOS, personas: [{ escrito: "ana", id: F.ana }, { escrito: "otro admin", id: F.admin2 }] });
      for (const uid of [P.ana, P.admin2, ...PAPELES_SIN_ADMIN.filter(([p]) => p !== "manager").map(([, u]) => u)]) {
        expect(pasa(await b.pide(uid, LEE)).filas).toEqual([]);
        expect(pasa(await b.pide(uid, "select public.chat_reportes_miembro() m")).filas[0].m).toBe(false);
        rechaza(await b.pide(uid, "select * from public.chat_reportes_ver($1::uuid[])", [lista(r.reporte_id)]), "42501");
        for (const t of ["public.chat_reportes", "public.chat_reportes_canal"]) rechaza(await b.pide(uid, "select * from " + t), "42501");
      }
      expect(await b.dueno("select 1 from public.notifications where user_id = $1", [P.ana])).toEqual([]);
    });

    it("un gerente de RR. HH. que no es miembro del canal tampoco", async () => {
      await guardado();
      await b.dueno("delete from public.chat_miembros where conversacion_id = $1 and user_id = $2", [canal, P.gerente]);
      expect(pasa(await b.pide(P.gerente, LEE)).filas).toEqual([]);
      rechaza(await b.pide(P.gerente, "select * from public.chat_reportes_lista()"), "42501");
    });

    it("desde «Cambiar usuario», ni leer ni escribir, aunque la cuenta sea de un miembro", async () => {
      const r = await nueva();
      const m = await escribe(P.admin);
      rechaza(await propone(P.admin, m, DATOS, ENLACE), "42501");
      rechaza(await guarda(P.admin, r.reporte_id, 1, ENLACE), "42501");
      pasa(await guarda(P.admin, r.reporte_id));
      expect(pasa(await b.pide(P.admin, LEE, [], ENLACE)).filas).toEqual([]);
      expect(pasa(await b.pide(P.admin, "select public.chat_reportes_canal_id() c", [], ENLACE)).filas[0].c).toBeNull();
      rechaza(await b.pide(P.admin, "select * from public.chat_reportes_lista()", [], ENLACE), "42501");
    });

    it("anon no ejecuta nada; y quien se da de baja deja de leer", async () => {
      await guardado();
      for (const q of ["chat_reportes_miembro()", "chat_reportes_canal_id()", "chat_reportes_lista()", "chat_reportes_gente()"]) rechaza(await b.pide(null, "select public." + q, [], CON_CLAVE, "anon"), "42501");
      await b.dueno("update public.profiles set left_at = '2026-12-30' where id = $1", [P.gerente]);
      expect(pasa(await b.pide(P.gerente, LEE)).filas).toEqual([]);
    });

    it("nadie escribe, cambia ni borra un reporte a mano: ni un miembro, ni un admin", async () => {
      await guardado();
      const INSERTA = "insert into recruiting.hr_history (kind, employee_id) values ($1, $2)";
      for (const uid of [P.admin, P.admin2, P.gerente]) {
        rechaza(await b.pide(uid, INSERTA, ["employee_order_report", F.ana]), "42501", /row-level security/);
        pasa(await b.pide(uid, INSERTA, ["employee_warning", F.ana]));
        expect(pasa(await b.pide(uid, "update recruiting.hr_history set reason = 'x' where kind = 'employee_order_report' returning id")).filas).toEqual([]);
        expect(pasa(await b.pide(uid, "delete from recruiting.hr_history where kind = 'employee_order_report' returning id")).filas).toEqual([]);
      }
      for (const f of ["chat_reporte_mueve('" + F.ana + "')", "chat_reportes_alcance('" + P.admin + "')", "chat_reporte_datos('{}')", "chat_bot_publica('" + F.ana + "', 'x', '{}')"]) rechaza(await b.pide(P.admin, "select public." + f), "42501");
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------
  it("el gerente solo a los de su tienda; el admin a todos los activos, con cuenta o sin ella", async () => {
    const gente = async (uid: string) => pasa(await b.pide(uid, "select id from public.chat_reportes_gente()")).filas.map((x) => x.id as string).sort();
    expect(await gente(P.admin)).toEqual([F.admin, F.admin2, F.ventas, F.ana, F.beto, F.gerente, F.chofer, F.sola, F.suelta].sort());
    // Casa Éste: él, el chofer (por su base) y la que solo tiene expediente. Beto no: su cuenta dice Casa Sur, aunque su expediente diga otra cosa.
    expect(await gente(P.gerente)).toEqual([F.gerente, F.chofer, F.sola].sort());
    const suyo = { ...DATOS, personas: [{ escrito: "sola", id: F.sola }] };
    const r = await guardado(P.gerente, suyo);
    expect((await ver(P.gerente, r.reporte_id)).personas[0].nombre).toBe("Sola Ejemplo");
    const m = await escribe(P.gerente);
    rechaza(await propone(P.gerente, m), "42501", /no la puedes reportar/);
    rechaza(await b.pide(P.gerente, "select public.chat_reporte_editar($1, $2, 1)", [pasa(await propone(P.gerente, m, suyo)).filas[0].reporte_id, JSON.stringify(DATOS)]), "42501");
    await b.dueno("update public.profiles set store = null where id = $1", [P.gerente]);
    expect(await gente(P.gerente)).toEqual([]);
    rechaza(await propone(P.gerente, await escribe(P.gerente), suyo), "42501", /no puedes reportar/);
  });

  it("un miembro que no es admin ni gerente lee, pero no reporta", async () => {
    pasa(await b.pide(P.admin, "select public.chat_miembros_de_canal($1, $2::uuid[])", [canal, lista(P.oficina)]));
    const r = await guardado();
    expect((await ver(P.oficina, r.reporte_id)).estado).toBe("guardado");
    rechaza(await propone(P.oficina, await escribe(P.oficina), { ...DATOS, personas: [] }), "42501", /no puedes reportar/);
  });

  it("solo lo mueve quien lo escribió o un admin miembro", async () => {
    const r = await nueva(P.admin);
    for (const q of ["select public.chat_reporte_guardar($1, 1)", "select public.chat_reporte_cancelar($1)"]) rechaza(await b.pide(P.gerente, q, [r.reporte_id]), "42501", /no es tuyo/);
    const suyo = await nueva(P.gerente, { ...DATOS, personas: [{ escrito: "sola", id: F.sola }] });
    pasa(await guarda(P.admin, suyo.reporte_id));
    const [f] = await filas();
    expect(f).toMatchObject({ actor_id: P.gerente, actor_name: "Persona gerente", data: { saved_by: P.admin } });
  });

  it("pendiente: se guarda sin orden, sale en la lista, y al ligarla cambia el de todas sus personas", async () => {
    const r = await guardado(P.admin, { ...DATOS, pendiente: true, orden_id: null });
    const pendientes = async () => pasa(await b.pide(P.gerente, "select * from public.chat_reportes_lista(null, null, true)")).filas;
    expect((await pendientes()).map((x) => [x.empleado, x.orden_texto, x.pendiente])).toEqual([["Ana Prueba", null, true], ["Beto Prueba", null, true]]);
    rechaza(await b.pide(P.gerente, "select public.chat_reporte_ligar($1, $2)", [r.reporte_id, O.una]), "42501");
    rechaza(await b.pide(P.admin, "select public.chat_reporte_ligar($1, $2)", [r.reporte_id, O.practica]), "22023");
    pasa(await b.pide(P.admin, "select public.chat_reporte_ligar($1, $2)", [r.reporte_id, O.otra]));
    expect((await filas()).map((x) => [x.data.pending, x.data.delivery_id, x.data.order_label])).toEqual([[false, O.otra, "DM102-a"], [false, O.otra, "DM102-a"]]);
    expect(await pendientes()).toEqual([]);
    expect(pasa(await b.pide(P.admin, "select public.chat_reporte_ligar($1, $2) s", [r.reporte_id, O.otra])).filas[0].s).toEqual([]);
    rechaza(await b.pide(P.admin, "select public.chat_reporte_ligar($1, $2)", [r.reporte_id, O.una]), "22023", /no esta pendiente/);
  });

  it("anular: con motivo, uno solo, y la fila se queda", async () => {
    const r = await guardado(P.admin, { ...DATOS, pendiente: true, orden_id: null });
    const [ana] = await filas();
    const anula = (uid: string, motivo: string | null) => b.pide(uid, "select * from public.chat_reporte_anular($1, $2)", [ana.id, motivo]);
    rechaza(await anula(P.admin, "  "), "22023", /falta el motivo/);
    rechaza(await anula(P.admin, null), "22023", /falta el motivo/);
    rechaza(await anula(P.gerente, "x"), "42501");
    rechaza(await anula(P.admin2, "x"), "42501");
    expect(pasa(await anula(P.admin, "no fue ella")).filas[0]).toMatchObject({ tarjeta: r.tarjeta, conversacion: canal });
    expect(pasa(await anula(P.admin, "otra vez")).filas[0].senal).toEqual([]);
    expect((await filas()).map((x) => [x.employee_name, x.voided_reason])).toEqual([["Ana Prueba", "no fue ella"], ["Beto Prueba", null]]);
    expect((await ver(P.gerente, r.reporte_id)).personas).toMatchObject([{ anulado_motivo: "no fue ella", anulado_por: "Persona admin" }, { anulado_en: null }]);
    expect(pasa(await b.pide(P.admin, "select empleado from public.chat_reportes_lista(null, null, true)")).filas).toEqual([{ empleado: "Beto Prueba" }]);
    expect(pasa(await b.pide(P.admin, "select empleado from public.chat_reportes_lista()")).filas).toHaveLength(2);
    // Una falta de ventas de otra cosa no se anula por aquí.
    const otra = (await b.uno("insert into recruiting.hr_history (kind, employee_id) values ('employee_sales_fault', $1) returning id", [F.ana])).id;
    rechaza(await b.pide(P.admin, "select * from public.chat_reporte_anular($1, 'x')", [otra]), "22023");
  });

  it("lo que contesta la base tiene la misma forma que el demo, en cada paso (las pantallas se probaron con el demo)", async () => {
    const chat = fuenteDeMemoria({ como: "admin", reportes: "1" }), demo = reportesDeMemoria(chat), c = (await demo.canal())!, m = crypto.randomUUID();
    await chat.enviar({ conversacion_id: c, id: m, cuerpo: "report" });
    const [e1, e2] = await demo.gente();
    await demo.hace({ accion: "proponer", mensaje: m, datos: { ...DATOS, tipo: "order_not_entered", pendiente: true, orden_id: null, personas: [{ escrito: "a", id: e1.id }, { escrito: "b", id: e2.id }] } });
    /** Las claves y el tipo de cada valor; lo que de verdad llega al navegador es JSON. */
    const forma = (x: unknown): unknown => { const v = JSON.parse(JSON.stringify(x)) as unknown; return Array.isArray(v) ? v.map(forma) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort().map(([k, y]) => [k, forma(y)])) : v === null ? "null" : typeof v; };
    const r = await nueva(P.admin, { ...DATOS, pendiente: true, orden_id: null });
    const iguales = async (paso: string) => {
      const d = (await demo.ver([m]))[0], s = await ver(P.admin, r.reporte_id);
      expect(forma(s), paso).toEqual(forma(d));
      expect([s.estado, s.version, s.pendiente], paso).toEqual([d.estado, d.version, d.pendiente]);
      // Las del SQL se leen como JSON, igual que las manda PostgREST.
      expect(forma(pasa(await b.pide(P.admin, "select to_jsonb(l) r from public.chat_reportes_lista() l")).filas.map((x) => x.r)), paso + " · lista").toEqual(forma(await demo.lista({})));
      return d;
    };
    expect(forma(pasa(await b.pide(P.admin, "select to_jsonb(g) r from public.chat_reportes_gente() g where g.tienda is not null and g.puesto is null limit 1")).filas[0].r)).toEqual({ id: "string", nombre: "string", puesto: "null", tienda: "string" });
    expect(Object.keys(e1).sort()).toEqual(["id", "nombre", "puesto", "tienda"]);
    let d = await iguales("propuesto");
    await demo.hace({ accion: "guardar", id: d.id, version: d.version }); pasa(await guarda(P.admin, r.reporte_id));
    d = await iguales("guardado");
    await demo.hace({ accion: "ligar", id: d.id, orden: ORDEN.manana }); pasa(await b.pide(P.admin, "select public.chat_reporte_ligar($1, $2)", [r.reporte_id, O.otra]));
    d = await iguales("ligado");
    await demo.hace({ accion: "anular", historial: d.personas[0].historial!, motivo: "x" }); pasa(await b.pide(P.admin, "select * from public.chat_reporte_anular($1, 'x')", [(await ver(P.admin, r.reporte_id)).personas[0].historial]));
    await iguales("anulado");
  });

  it("la fila del expediente trae lo que lee el historial de RR. HH.", async () => {
    await guardado();
    const [f] = (await b.dueno("select to_jsonb(h) r from recruiting.hr_history h where kind = 'employee_order_report' order by employee_name")).map((x) => x.r as Fila);
    const lee = readFileSync(join(process.cwd(), "src/components/recruiting/HistorialDeRrhh.tsx"), "utf8").replace(/\r/g, "").match(/function QueDeReporte[\s\S]*?\n}\n/)![0];
    const claves = [...new Set([...lee.matchAll(/txt\("(\w+)"\)|\bd\.(\w+)/g)].map((x) => x[1] ?? x[2]))].sort();
    expect(claves).toEqual(["card_id", "conversation_id", "delivery_id", "order_label", "photos", "report_type"]);
    for (const k of claves) expect(Object.keys(f.data), k).toContain(k);
    expect(f).toMatchObject({ kind: "employee_order_report", reason: DATOS.texto, actor_name: "Persona admin", data: { report_type: "order_not_entered", order_label: "DM101", delivery_id: O.una, photos: [] } });
  });

  it("cada argumento que manda la web existe en su función de la base", async () => {
    let n = 0;
    for (const a of ["src/lib/chat/reportes-fuente.ts", "src/app/api/chat/reporte/route.ts"])
      for (const [, f, args] of readFileSync(join(process.cwd(), a), "utf8").matchAll(/\.rpc\("(chat_reporte\w*)"(?:, \{([^)]*?)\})?\)/g)) {
        n++;
        const manda = [...(args ?? "").matchAll(/(p_\w+):/g)].map((x) => x[1]);
        const { nombres, faltan } = await b.uno("select p.proargnames[1:p.pronargs] nombres, p.pronargs - p.pronargdefaults faltan from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1", [f]);
        expect(manda.filter((x) => !((nombres ?? []) as string[]).includes(x)), f).toEqual([]);
        expect(manda.length, f).toBeGreaterThanOrEqual(Number(faltan));
      }
    expect(n).toBe(11);
  });

  it("si iFloor llegó a su tope de mensajes, lo dice y no deja un reporte a medias", async () => {
    for (let i = 0; i < 10; i++) await nueva();
    rechaza(await propone(P.admin, await escribe(P.admin)), "54000");
    expect((await b.uno("select count(*)::int n from public.chat_reportes")).n).toBe(10);
  });
});
