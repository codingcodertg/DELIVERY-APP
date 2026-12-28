import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type Amr, type BaseDePrueba, CON_CLAVE, type Fila, P, type Respuesta, SIN_AMR, baseCon441, baseCon442y443, baseCon443, lee448, lee450, lista } from "./pruebas/base-de-prueba";

// La matriz de permisos de la 451 (fijar, guardar, buscar con filtros, actividad), en un Postgres de verdad en memoria y encima de
// todo lo anterior: 441, 442, 443, 448 y 450. Lo que aquí no se puede probar: docs/PLAN-451-chat-encontrar.md, «Sin demostrar».
const TIEMPO = 120_000;
vi.setConfig({ testTimeout: TIEMPO });
const SQL = readFileSync(join(process.cwd(), "supabase", "migrations", "451_chat_encontrar.sql"), "utf8").replace(/\r\n/g, "\n");
const NADIE = "00000000-0000-4000-8000-00000000dead";
const ENLACE: Amr = [{ method: "magiclink", timestamp: 1 }];

const pasa = (r: Respuesta): Respuesta => { expect(r.codigo, r.mensaje).toBeNull(); return r; };
const rechaza = (r: Respuesta, codigo: string, motivo: RegExp) => { expect(r.codigo, r.mensaje || "la base lo dejó pasar").toBe(codigo); expect(r.mensaje).toMatch(motivo); };
const FIJAR = "select public.chat_fijar($1, $2) a", GUARDAR = "select public.chat_guardar($1, $2)", HECHO = "select public.chat_guardado_hecho($1, $2)";
const FIJADOS = "select mensaje_id from public.chat_fijados where conversacion_id = $1", GUARDADOS = "select mensaje_id, hecho_en from public.chat_guardados";
const FILTRAR = "select * from public.chat_buscar_con_filtros($1, $2, $3, $4, $5, $6, $7)";
const ACTIVIDAD = "select * from public.chat_actividad($1, $2)";

let b: BaseDePrueba;
interface Lugar { conv: string; m: string; respuesta: string }
/** Cada lugar: un mensaje de una persona y una respuesta de otra en su hilo. */
const L: Record<"general" | "privado" | "publico" | "anuncios" | "dm" | "archivado", Lugar> = {} as never;
const envia = async (uid: string, conv: string, texto: string, hilo: string | null = null, menciona: string[] = [], masiva: string | null = null) =>
  pasa(await b.pide(uid, "select * from public.chat_enviar($1, $2, null, $3, false, $4::uuid[], $5)", [conv, texto, hilo, lista(...menciona), masiva])).filas[0].mensaje_id as string;
const cuenta = async (desde: string, p: unknown[] = []) => (await b.uno("select count(*)::int n from " + desde, p)).n as number;
const saca = async (conv: string, uid: string) => { pasa(await b.pide(P.admin, "select public.chat_miembros_de_canal($1, '{}', $2::uuid[])", [conv, lista(uid)])); };
const borra = async (uid: string, m: string) => { pasa(await b.pide(uid, "select public.chat_borrar($1)", [m])); };
const filtra = async (uid: string, f: { q?: string | null; conv?: string; autor?: string; desde?: string; hasta?: string; antes?: number; limite?: number }, amr: Amr = CON_CLAVE) =>
  pasa(await b.pide(uid, FILTRAR, [f.q ?? null, f.conv ?? null, f.autor ?? null, f.desde ?? null, f.hasta ?? null, f.antes ?? null, f.limite ?? 100], amr)).filas;
const actividad = async (uid: string, antes: string | null = null, limite = 100, amr: Amr = CON_CLAVE) => pasa(await b.pide(uid, ACTIVIDAD, [antes, limite], amr)).filas;
/** Todo ocurre en una transacción, y now() no se mueve: la hora se pone a mano. */
const aLas = (m: string, cuando: string) => b.dueno("update public.chat_mensajes set creado_en = $2 where id = $1", [m, cuando]);

beforeAll(async () => {
  b = await baseCon442y443();
  for (const sql of [lee448(), lee450(), SQL]) await b.db.exec(sql);
  await b.dueno("update public.chat_ajustes set activo = true");
  const crea = async (nombre: string, privado: boolean, ...m: string[]) => pasa(await b.pide(P.admin, "select public.chat_crear_canal($1, $2, null, $3::uuid[]) id", [nombre, privado, lista(...m)])).filas[0].id as string;
  const monta = async (conv: string, quien: string, otra: string): Promise<Lugar> => { const m = await envia(quien, conv, "zanahoria"); return { conv, m, respuesta: await envia(otra, conv, "zanahoria respuesta", m) }; };
  L.general = await monta((await b.uno("select id from public.chat_conversaciones where es_general")).id, P.admin, P.admin2);
  L.privado = await monta(await crea("gerencia", true, P.beto, P.ana), P.beto, P.admin);
  L.publico = await monta(await crea("bodega", false, P.admin2), P.admin, P.admin2);
  L.anuncios = await monta(await crea("anuncios", false, P.admin2, P.ana), P.admin, P.admin2);
  L.archivado = await monta(await crea("viejo", false, P.admin2, P.ana), P.admin, P.admin2);
  L.dm = await monta(pasa(await b.pide(P.caro, "select public.chat_abrir_directo($1::uuid[]) id", [lista(P.beto)])).filas[0].id, P.caro, P.beto);
  pasa(await b.pide(P.admin, "select public.chat_editar_canal($1, '{\"solo_admin_publica\":true}')", [L.anuncios.conv]));
  pasa(await b.pide(P.admin, "select public.chat_editar_canal($1, '{\"archivado\":true}')", [L.archivado.conv]));
  await b.fija();
}, TIEMPO);
afterEach(() => b.deshaz());
afterAll(() => b.cierra());

// =====================================================================================================================
describe("451 · aplicarla", () => {
  it("sin la 443 se para; repetirla no cambia nada y conserva lo fijado y lo guardado", async () => {
    const sin = await baseCon441();
    await expect(sin.db.exec(SQL)).rejects.toThrow(/faltan la 441 y la 443/);
    await sin.cierra();
    pasa(await b.pide(P.ana, FIJAR, [L.privado.m, true])); pasa(await b.pide(P.ana, GUARDAR, [L.privado.m, true]));
    await b.db.exec(SQL);
    expect([await cuenta("public.chat_fijados"), await cuenta("public.chat_guardados")]).toEqual([1, 1]);
    expect(pasa(await b.pide(P.ventas, "select * from public.chat_parte_3()")).filas).toEqual([{ fijar: true, guardar: true, filtros: true, actividad: true, archivos: true }]);
  });
  it("da igual el orden con la 450: también se aplica encima de la 443 sola", async () => {
    const x = await baseCon443();
    await x.db.exec(SQL); await x.db.exec(lee448()); await x.db.exec(lee450());
    expect((await x.uno("select to_regclass('public.chat_fijados') is not null si")).si).toBe(true);
    await x.cierra();
  });
  it("de lo que había no cambia ni una función, ni un permiso, ni una política; y «Para deshacer» la deja como estaba", async () => {
    const x = await baseCon443();
    const foto = async () => (await x.dueno(`
      select 'funcion ' || p.oid::regprocedure || ' ' || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') v from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'storage')
      union all select 'politica ' || schemaname || '.' || tablename || ' ' || policyname || coalesce(qual, '') || coalesce(with_check, '') from pg_policies
      union all select 'permiso ' || table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema in ('public', 'storage', 'realtime')
      union all select 'columna ' || table_name || '.' || column_name || ' ' || data_type from information_schema.columns where table_schema = 'public'
      union all select 'indice ' || indexname from pg_indexes where schemaname = 'public'
      union all select 'disparador ' || tgname from pg_trigger where not tgisinternal
      union all select 'publicacion ' || tablename from pg_publication_tables order by 1`)).map((f) => f.v as string);
    const antes = await foto();
    await x.db.exec(SQL);
    const despues = await foto();
    expect(antes.filter((v) => !despues.includes(v))).toEqual([]);
    expect(despues.length).toBeGreaterThan(antes.length);
    const deshacer = SQL.slice(SQL.indexOf("-- Para deshacer"), SQL.indexOf("-- =====", SQL.indexOf("-- Para deshacer"))).split("\n").slice(1).map((l) => l.replace(/^--\s*/, "")).join("\n");
    await x.db.exec(deshacer);
    expect(await foto()).toEqual(antes);
    await x.cierra();
  });
  it("si algo quedara abierto, la propia migración se para", async () => {
    const con = async (de: string, a: string) => { expect(SQL).toContain(de); await b.db.exec("savepoint s"); const r = await b.db.exec(SQL.replace(de, () => a)).then(() => "pasó", (e) => String(e.message)); await b.db.exec("rollback to savepoint s"); return r; };
    expect(await con("grant select on public.chat_fijados,", "grant select, insert on public.chat_fijados,")).toMatch(/permisos de mas/);
    expect(await con("alter table public.chat_guardados enable", "alter table public.chat_guardados disable")).toMatch(/RLS apagada/);
    expect(await con("notify pgrst", "notify pgrst")).toBe("pasó");
    expect(await con("language sql stable security invoker set search_path = '' as $$\n  select m.id, m.conversacion_id", "language sql stable security definer set search_path = '' as $$\n  select m.id, m.conversacion_id")).toMatch(/no corre con los permisos/);
    expect(await con("  to authenticated;\n\n-- 7", "  to authenticated, anon;\n\n-- 7")).toMatch(/anon puede ejecutar/);
  });
});

// =====================================================================================================================
describe("451 · quién puede qué, y dónde", () => {
  /** Cada acción contesta si de verdad se pudo. Fijar y guardar se comprueban en la tabla, no en lo que contesta la función. */
  const ACCIONES: Record<string, (u: string | null, l: Lugar, a: Amr, r: string) => Promise<boolean>> = {
    fijar: async (u, l, a, r) => { await b.pide(u, FIJAR, [l.m, true], a, r); return (await cuenta("public.chat_fijados where mensaje_id = $1", [l.m])) === 1; },
    soltar: async (u, l, a, r) => { await b.dueno("insert into public.chat_fijados (mensaje_id, conversacion_id) values ($1, $2)", [l.m, l.conv]); await b.pide(u, FIJAR, [l.m, false], a, r); return (await cuenta("public.chat_fijados where mensaje_id = $1", [l.m])) === 0; },
    "ver fijados": async (u, l, a, r) => { await b.dueno("insert into public.chat_fijados (mensaje_id, conversacion_id) values ($1, $2)", [l.m, l.conv]); return (await b.pide(u, FIJADOS, [l.conv], a, r)).filas.length === 1; },
    guardar: async (u, l, a, r) => { await b.pide(u, GUARDAR, [l.m, true], a, r); return (await cuenta("public.chat_guardados where mensaje_id = $1 and user_id = $2", [l.m, u])) === 1; },
    "ver guardados": async (u, l, a, r) => { if (u) await b.dueno("insert into public.chat_guardados (user_id, mensaje_id, conversacion_id) values ($1, $2, $3)", [u, l.m, l.conv]); return (await b.pide(u, GUARDADOS, [], a, r)).filas.length === 1; },
    hecho: async (u, l, a, r) => { if (u) await b.dueno("insert into public.chat_guardados (user_id, mensaje_id, conversacion_id) values ($1, $2, $3)", [u, l.m, l.conv]); await b.pide(u, HECHO, [l.m, true], a, r); return (await cuenta("public.chat_guardados where hecho_en is not null")) === 1; },
    filtrar: async (u, l, a, r) => (await b.pide(u, FILTRAR, ["zanahoria", l.conv, null, null, null, null, 30], a, r)).filas.length === 2,
    actividad: async (u, l, a, r) => { if (u) await b.dueno("insert into public.chat_hilos_seguidos (raiz_id, user_id) values ($1, $2) on conflict (raiz_id, user_id) do update set sigue = true", [l.m, u]); await b.dueno("update public.chat_mensajes set autor_id = null where id = $1", [l.respuesta]);
      return (await b.pide(u, ACTIVIDAD, [null, 100], a, r)).filas.some((f) => f.mensaje_id === l.respuesta); },
  };
  const TODO = Object.keys(ACCIONES), LECTURA = TODO.filter((x) => x !== "fijar" && x !== "soltar");
  const puede = async (u: string | null, l: Lugar, amr: Amr = CON_CLAVE, rol = "authenticated") => {
    const si: string[] = [];
    for (const [n, f] of Object.entries(ACCIONES)) { await b.db.exec("savepoint accion"); if (await f(u, l, amr, rol)) si.push(n); await b.db.exec("rollback to savepoint accion"); }
    return si;
  };
  it("miembro: todo", async () => { for (const [u, l] of [[P.ana, L.general], [P.ana, L.privado], [P.beto, L.dm]] as const) expect(await puede(u, l)).toEqual(TODO); });
  it("no miembro: en un canal público lee y guarda, pero no fija; en un privado y en un directo ajenos, nada", async () => {
    expect(await puede(P.ventas, L.publico)).toEqual(LECTURA);
    for (const l of [L.privado, L.dm]) expect(await puede(P.ventas, l)).toEqual([]);
  });
  it("canal de anuncios: quien no es admin no fija ni suelta; el admin, sí", async () => {
    expect(await puede(P.ana, L.anuncios)).toEqual(LECTURA);
    expect(await puede(P.admin2, L.anuncios)).toEqual(TODO);
    rechaza(await b.pide(P.ana, FIJAR, [L.anuncios.m, true]), "42501", /aqui solo escribe el admin/);
    rechaza(await b.pide(P.ana, FIJAR, [L.anuncios.respuesta, true]), "42501", /aqui solo escribe el admin/);
  });
  it("conversación archivada: se lee y se guarda; no se fija ni se suelta, tampoco el admin", async () => { for (const u of [P.ana, P.admin]) expect(await puede(u, L.archivado)).toEqual(LECTURA); });
  it("ex miembro: al sacarla, nada", async () => { await saca(L.privado.conv, P.ana); expect(await puede(P.ana, L.privado)).toEqual([]); });
  it("un admin en su propio chat: nada de lo ajeno, ni con la vista de administrador encendida", async () => {
    await b.dueno("update public.chat_ajustes set vista_admin = true");
    expect(await puede(P.admin, L.dm)).toEqual([]);
    expect(await puede(P.admin2, L.privado)).toEqual([]);
  });
  it("persona de baja, aunque siga siendo miembro: nada", async () => { await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.ana]); expect(await puede(P.ana, L.privado)).toEqual([]); expect(await puede(P.ana, L.general)).toEqual([]); });
  it("fuera del ensayo: nada; en la lista, todo", async () => {
    await b.dueno("update public.chat_ajustes set activo = false, piloto = $1::uuid[]", [lista(P.ana)]);
    expect(await puede(P.ana, L.privado)).toEqual(TODO);
    for (const u of [P.beto, P.admin]) expect(await puede(u, L.privado)).toEqual([]);
  });
  it.each<[string, Amr]>([["enlace", ENLACE], ["otp", [{ method: "otp" }]], ["sin «amr»", SIN_AMR], ["«amr» vacío", []], ["contraseña y además otp", [{ method: "password" }, { method: "otp" }]]])("dentro de «Cambiar usuario», o sin saberse (%s): nada", async (_n, amr) => {
    expect(await puede(P.ana, L.privado, amr)).toEqual([]);
    expect(await puede(P.admin, L.general, amr)).toEqual([]);
  });
  it("anónimo, y una sesión sin persona: nada", async () => { expect(await puede(null, L.publico, undefined, "anon")).toEqual([]); expect(await puede(null, L.publico)).toEqual([]); });
  it.each(["chat_fijados", "chat_guardados"])("%s: nadie la escribe a mano, ni un admin; el servidor no la lee", async (t) => {
    for (const uid of [P.ana, P.admin]) for (const sql of ["insert into public." + t + " (mensaje_id, conversacion_id) values ('" + L.general.m + "', '" + L.general.conv + "')", "update public." + t + " set mensaje_id = mensaje_id", "delete from public." + t, "truncate public." + t])
      rechaza(await b.pide(uid, sql), "42501", /permission denied/);
    for (const rol of ["service_role", "anon"]) rechaza(await b.pide(null, "select * from public." + t, [], undefined, rol), "42501", /permission denied/);
  });
});

// =====================================================================================================================
describe("451 · fijar", () => {
  it("repetir no falla y no señala a nadie; el cambio señala a los miembros que usan el chat; no deja renglón en el registro", async () => {
    await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.beto]);
    const registro = await cuenta("public.chat_registro");
    const da = async (m: string, si: boolean) => ([...pasa(await b.pide(P.ana, FIJAR, [m, si])).filas[0].a] as string[]).sort();
    expect(await da(L.privado.m, true)).toEqual([P.admin, P.ana].sort());
    expect(await da(L.privado.m, true)).toEqual([]);
    expect(await b.dueno("select conversacion_id, fijado_por from public.chat_fijados")).toEqual([{ conversacion_id: L.privado.conv, fijado_por: P.ana }]);
    expect(await da(L.privado.m, false)).toEqual([P.admin, P.ana].sort());
    expect(await da(L.privado.m, false)).toEqual([]);
    expect(await da(L.privado.respuesta, true), "una respuesta de hilo también").toHaveLength(2);
    expect(await cuenta("public.chat_registro")).toBe(registro);
  });
  it("lo que otra persona fijó lo suelta cualquiera que pueda escribir allí", async () => {
    pasa(await b.pide(P.admin, FIJAR, [L.privado.m, true])); pasa(await b.pide(P.ana, FIJAR, [L.privado.m, false]));
    expect(await cuenta("public.chat_fijados")).toBe(0);
  });
  it("ajeno, inexistente y borrado contestan igual; sin decir qué, no vale", async () => {
    await borra(P.beto, L.privado.m);
    for (const m of [L.dm.m, NADIE, L.privado.m, null]) for (const si of [true, false]) rechaza(await b.pide(P.ana, FIJAR, [m, si]), "42501", /^chat: no eres miembro$/);
    rechaza(await b.pide(P.ana, FIJAR, [L.general.m, null]), "22023", /falta decir/);
  });
  it("cincuenta por conversación: el 51.º no; repetir uno sí; al borrar o soltar uno cabe otro; en otra conversación no cuenta", async () => {
    const ms: string[] = [];
    for (let i = 0; i < 52; i++) ms.push((await b.uno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) values ($1, $2, 'x', 'm') returning id", [L.privado.conv, P.beto])).id);
    for (const m of ms.slice(0, 50)) pasa(await b.pide(P.ana, FIJAR, [m, true]));
    rechaza(await b.pide(P.ana, FIJAR, [ms[50], true]), "22023", /demasiados mensajes fijados/);
    pasa(await b.pide(P.ana, FIJAR, [ms[0], true]));
    pasa(await b.pide(P.ana, FIJAR, [L.general.m, true]));
    await borra(P.beto, ms[0]);
    pasa(await b.pide(P.ana, FIJAR, [ms[50], true]));
    rechaza(await b.pide(P.ana, FIJAR, [ms[51], true]), "22023", /demasiados/);
    pasa(await b.pide(P.ana, FIJAR, [ms[1], false])); pasa(await b.pide(P.ana, FIJAR, [ms[51], true]));
    expect(await cuenta("public.chat_fijados where conversacion_id = $1", [L.privado.conv])).toBe(50);
  });
});

describe("451 · guardar", () => {
  const mios = async (uid: string) => pasa(await b.pide(uid, GUARDADOS)).filas;
  it("es de cada quien: otra persona, un admin con la vista encendida, nadie más lo ve", async () => {
    await b.dueno("update public.chat_ajustes set vista_admin = true");
    pasa(await b.pide(P.ana, GUARDAR, [L.privado.m, true])); pasa(await b.pide(P.ana, GUARDAR, [L.privado.m, true]));
    expect(await mios(P.ana)).toEqual([{ mensaje_id: L.privado.m, hecho_en: null }]);
    for (const u of [P.beto, P.admin]) expect(await mios(u)).toEqual([]);
    rechaza(await b.pide(P.beto, HECHO, [L.privado.m, true]), "42501", /no esta en tus guardados/);
    pasa(await b.pide(P.beto, GUARDAR, [L.privado.m, false]));
    expect(await mios(P.ana), "quitar lo mío no toca lo suyo").toHaveLength(1);
  });
  it("hecho y por hacer; repetir «hecho» conserva la primera fecha", async () => {
    pasa(await b.pide(P.ana, GUARDAR, [L.privado.m, true])); pasa(await b.pide(P.ana, HECHO, [L.privado.m, true]));
    expect((await mios(P.ana))[0].hecho_en).not.toBeNull();
    await b.dueno("update public.chat_guardados set hecho_en = '2026-01-01'");
    pasa(await b.pide(P.ana, HECHO, [L.privado.m, true]));
    expect((await b.uno("select hecho_en = '2026-01-01' igual from public.chat_guardados")).igual).toBe(true);
    pasa(await b.pide(P.ana, HECHO, [L.privado.m, false]));
    expect((await mios(P.ana))[0].hecho_en).toBeNull();
  });
  it("guardar otra vez algo que estaba hecho lo devuelve a «por hacer»: la misma fila, con su fecha de guardado; lo de otra persona no se toca", async () => {
    for (const u of [P.ana, P.beto]) { pasa(await b.pide(u, GUARDAR, [L.privado.m, true])); pasa(await b.pide(u, HECHO, [L.privado.m, true])); }
    await b.dueno("update public.chat_guardados set guardado_en = '2026-01-01'");
    pasa(await b.pide(P.ana, GUARDAR, [L.privado.m, true]));
    expect(await mios(P.ana)).toEqual([{ mensaje_id: L.privado.m, hecho_en: null }]);
    expect((await b.uno("select count(*)::int n, bool_and(guardado_en = '2026-01-01') igual from public.chat_guardados where user_id = $1", [P.ana]))).toEqual({ n: 1, igual: true });
    expect((await mios(P.beto))[0].hecho_en, "lo de la otra persona sigue hecho").not.toBeNull();
  });
  it("lo que no puedo leer, lo borrado y lo inexistente contestan igual al guardar; quitar nunca falla ni dice nada", async () => {
    await borra(P.beto, L.privado.m);
    for (const m of [L.dm.m, NADIE, L.privado.m, null]) { rechaza(await b.pide(P.ana, GUARDAR, [m, true]), "42501", /^chat: ese mensaje no se puede leer$/); pasa(await b.pide(P.ana, GUARDAR, [m, false])); rechaza(await b.pide(P.ana, HECHO, [m, true]), "42501", /no esta en tus guardados/); }
    for (const sql of [GUARDAR, HECHO]) rechaza(await b.pide(P.ana, sql, [L.general.m, null]), "22023", /falta decir/);
  });
  it("guardar algo que luego dejo de poder leer: no lo veo ni lo cambio, lo puedo quitar, y si vuelvo reaparece", async () => {
    pasa(await b.pide(P.ana, GUARDAR, [L.privado.m, true]));
    await saca(L.privado.conv, P.ana);
    expect(await mios(P.ana)).toEqual([]);
    rechaza(await b.pide(P.ana, HECHO, [L.privado.m, true]), "42501", /no esta/);
    await b.dueno("insert into public.chat_miembros (conversacion_id, user_id) values ($1, $2)", [L.privado.conv, P.ana]);
    expect(await mios(P.ana)).toHaveLength(1);
    await saca(L.privado.conv, P.ana);
    pasa(await b.pide(P.ana, GUARDAR, [L.privado.m, false]));
    expect(await cuenta("public.chat_guardados")).toBe(0);
  });
  it("quinientos por persona, contando solo lo que veo", async () => {
    const mete = (conv: string, n: number) => b.dueno("with x as (insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) select $1, $2, 'x', 'm' from generate_series(1, $4::int) returning id) insert into public.chat_guardados (user_id, mensaje_id, conversacion_id) select $3, id, $1 from x", [conv, P.beto, P.ana, n]);
    await mete(L.general.conv, 499);
    await mete(L.dm.conv, 20);   // de una conversación que ya no puede leer
    pasa(await b.pide(P.ana, GUARDAR, [L.general.m, true]));
    rechaza(await b.pide(P.ana, GUARDAR, [L.general.respuesta, true]), "22023", /demasiados mensajes guardados/);
    pasa(await b.pide(P.ana, GUARDAR, [L.general.m, true]));
    pasa(await b.pide(P.beto, GUARDAR, [L.general.respuesta, true]));
  });
});

describe("451 · un mensaje borrado que estaba fijado y guardado", () => {
  it("deja de estarlo en el acto, para todos y solo él; editarlo no lo quita, y si se restaura no vuelve solo", async () => {
    for (const m of [L.privado.m, L.privado.respuesta]) { pasa(await b.pide(P.ana, FIJAR, [m, true])); for (const u of [P.ana, P.beto]) pasa(await b.pide(u, GUARDAR, [m, true])); }
    pasa(await b.pide(P.beto, "select public.chat_editar($1, 'otra cosa')", [L.privado.m]));
    expect([await cuenta("public.chat_fijados"), await cuenta("public.chat_guardados")]).toEqual([2, 4]);
    await borra(P.beto, L.privado.m);
    expect(await b.dueno("select mensaje_id from public.chat_fijados union all select mensaje_id from public.chat_guardados")).toEqual(Array(3).fill({ mensaje_id: L.privado.respuesta }));
    await b.dueno("update public.chat_mensajes set borrado_en = null where id = $1", [L.privado.m]);
    expect(await cuenta("public.chat_fijados")).toBe(1);
  });
});

// =====================================================================================================================
describe("451 · buscar con filtros", () => {
  const ids = (fs: Fila[]) => fs.map((f) => f.mensaje_id);
  it("cada filtro, y todos juntos; p_desde entra y p_hasta no; «meta» y «tipo» vienen", async () => {
    const m = await envia(P.ana, L.general.conv, "calabaza uno"), n = await envia(P.beto, L.general.conv, "calabaza dos"), o = await envia(P.ana, L.privado.conv, "pepino");
    await aLas(m, "2026-03-01T00:00:00Z"); await aLas(n, "2026-03-02T00:00:00Z"); await aLas(o, "2026-03-03T00:00:00Z");
    await b.dueno("update public.chat_mensajes set meta = '{\"f\":1}' where id = $1", [m]);
    const de = async (f: Parameters<typeof filtra>[1]) => ids(await filtra(P.ana, f));
    const suyos = await filtra(P.ana, { autor: P.ana });
    expect([ids(suyos).slice(0, 2), suyos.length, suyos.every((f) => f.autor_id === P.ana)]).toEqual([[o, m], 5, true]);   // y los tres que ya tenía
    expect(await de({ q: "calabaza" })).toEqual([n, m]);
    expect(await de({ q: "calabaza", autor: P.beto })).toEqual([n]);
    expect(await de({ conv: L.privado.conv, autor: P.ana })).toEqual([o]);
    expect(await de({ desde: "2026-03-01T00:00:00Z", hasta: "2026-03-03T00:00:00Z" })).toEqual([n, m]);
    expect(await de({ desde: "2026-03-02T00:00:00Z", hasta: "2026-04-01T00:00:00Z", autor: P.ana, conv: L.privado.conv, q: "pep" })).toEqual([o]);
    const [f] = await filtra(P.ana, { q: "calabaza uno" });
    expect(Object.keys(f)).toEqual(["mensaje_id", "conversacion_id", "seq", "autor_id", "autor_nombre", "cuerpo", "creado_en", "hilo_de", "meta", "tipo"]);
    expect([f.meta, f.tipo]).toEqual([{ f: 1 }, "normal"]);
    await b.dueno("update public.chat_mensajes set tipo = 'bot', autor_id = null, autor_nombre = 'iFloor' where id = $1", [n]);
    expect((await filtra(P.ana, { q: "calabaza dos" })).map((x) => [x.tipo, x.autor_id])).toEqual([["bot", null]]);
  });
  it("sin texto y sin filtros, nada; un texto que no se puede buscar no da nada ni con filtros; paginar no es un filtro", async () => {
    for (const q of [null, "", "   "]) { expect(await filtra(P.ana, { q })).toEqual([]); expect(await filtra(P.ana, { q, antes: 9999 })).toEqual([]); expect((await filtra(P.ana, { q, conv: L.general.conv })).length).toBe(2); }
    for (const q of ["a", "¿?", "👍"]) expect(await filtra(P.ana, { q, conv: L.general.conv }), q).toEqual([]);
  });
  it("por páginas, de 1 a 100, y sin que el filtro se aplique después de cortar", async () => {
    await b.dueno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) select $1, $2, 'x', 'tomate ' || i from generate_series(1, 3) i", [L.general.conv, P.ana]);
    await b.dueno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) select $1, $2, 'x', 'tomate ' || i from generate_series(1, 150) i", [L.general.conv, P.beto]);
    const uno = await filtra(P.ana, { q: "tomate", autor: P.ana, limite: 2 });
    const dos = await filtra(P.ana, { q: "tomate", autor: P.ana, limite: 2, antes: Number(uno[1].seq) });
    expect([...uno, ...dos].map((f) => f.cuerpo)).toEqual(["tomate 3", "tomate 2", "tomate 1"]);
    expect([(await filtra(P.ana, { autor: P.beto, limite: 9999 })).length, (await filtra(P.ana, { autor: P.beto, limite: 0 })).length]).toEqual([100, 1]);
  });
  it("lo mismo, y en el mismo orden, que un select normal de esa persona: cada persona, cada sesión, cada combinación de filtros", async () => {
    await borra(P.beto, L.privado.m);
    await saca(L.privado.conv, P.ana);
    const COMBINA = `select (select coalesce(jsonb_agg(x.mensaje_id order by x.seq desc), '[]') from public.chat_buscar_con_filtros(c.q, c.conv, c.autor, c.desde, c.hasta, null, 100) x) busca,
        (select coalesce(jsonb_agg(i), '[]') from public.chat_candidatos_con_filtros(c.q, c.conv, c.autor, c.desde, c.hasta, null, 100) i) candidatos,
        (select coalesce(jsonb_agg(m.id order by m.seq desc), '[]') from public.chat_mensajes m
          where (c.q is null or to_tsvector('pg_catalog.simple'::regconfig, public.chat_para_buscar(m.cuerpo)) @@ public.chat_consulta(c.q)) and (c.conv is null or m.conversacion_id = c.conv)
            and (c.autor is null or m.autor_id = c.autor) and (c.desde is null or m.creado_en >= c.desde) and (c.hasta is null or m.creado_en < c.hasta)) normal
      from (select q, conv, autor, desde, hasta from unnest(array[null, 'zanahoria', 'viejo']) q cross join unnest($1::uuid[] || null::uuid) conv cross join unnest($2::uuid[] || null::uuid) autor
              cross join (values (null::timestamptz, null::timestamptz), (now() - interval '4 days', now()), (null, now() - interval '1 day')) d(desde, hasta)
             where coalesce(q, conv::text, autor::text, desde::text, hasta::text) is not null) c`;
    const vistos: Record<string, number> = {};
    for (const [quien, uid] of [...Object.entries(P), ["nadie", null] as const]) for (const amr of [CON_CLAVE, ENLACE]) {
      const filas = pasa(await b.pide(uid, COMBINA, [lista(...Object.values(L).map((l) => l.conv)), lista(P.admin, P.beto, P.caro)], amr)).filas;
      expect(filas).toHaveLength(3 * 7 * 4 * 3 - 1);
      for (const f of filas) { expect(f.busca, quien).toEqual(f.normal); expect(f.candidatos, quien).toEqual(f.normal); }
      const n = filas.reduce((s, f) => s + f.normal.length, 0);
      if (amr === ENLACE) expect(n).toBe(0); else vistos[quien] = n;
    }
    expect(Object.keys(vistos).filter((k) => !vistos[k]).sort()).toEqual(["baja", "nadie"]);
  });
  it("ningún texto rompe la consulta", async () => {
    for (const q of ["zanahoria' | 'x", "(zanahoria", "zanahoria:*A", "'; drop table public.chat_mensajes; --", "%", "x".repeat(5000)]) await filtra(P.ana, { q, autor: P.admin });
    expect(await filtra(P.ana, { q: "zanahoria & !respuesta", conv: L.general.conv }), "«!» no es «no»").toHaveLength(1);
  });
  it("los planes: con texto, el índice de texto; por persona, el de su autor; sin filtro que lo tenga, el orden de llegada", async () => {
    await b.dueno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) select $1, case when i % 50 = 0 then $2::uuid else $3::uuid end, 'x', 'relleno ' || md5(i::text) from generate_series(1, 5000) i", [L.general.conv, P.ana, P.caro]);
    await b.db.exec("analyze public.chat_mensajes");
    const cuerpo = (await b.uno("select prosrc from pg_proc where proname = 'chat_candidatos_con_filtros'")).prosrc as string;
    const consulta = cuerpo.slice(cuerpo.indexOf("select m.id"), cuerpo.lastIndexOf(";", cuerpo.lastIndexOf("end")));
    const plan = async (v: Record<string, string>) => JSON.stringify(await b.dueno("explain " + consulta.replace(/\b(v_q|p_\w+)\b/g, (k) => v[k] ?? (k === "v_q" ? "null::tsquery" : k === "p_limite" ? "30" : k === "p_conv" || k === "p_autor" ? "null::uuid" : k === "p_antes" ? "null::bigint" : "null::timestamptz"))));
    expect(await plan({ v_q: "to_tsquery('pg_catalog.simple', '''zanahoria'':*')" })).toContain("chat_mensajes_busca");
    expect(await plan({ p_autor: "'" + P.ana + "'::uuid" })).toContain("chat_mensajes_autor");
    expect(await plan({ p_conv: "'" + L.general.conv + "'::uuid" })).toContain("chat_mensajes_seq");
  });
});

// =====================================================================================================================
describe("451 · actividad", () => {
  const breve = (fs: Fila[]) => fs.map((f) => [f.clase, f.mensaje_id, f.de, f.emoji]);
  const reacciona = (uid: string, m: string, cuando: string) => b.dueno("insert into public.chat_reacciones (mensaje_id, conversacion_id, user_id, emoji, creado_en) select id, conversacion_id, $2, '👍', $3 from public.chat_mensajes where id = $1", [m, uid, cuando]);
  it("menciones, avisos a todo el canal, respuestas en hilos que sigo y reacciones a lo mío; de lo más nuevo a lo más viejo por su hora", async () => {
    const mia = await envia(P.ana, L.privado.conv, "mía"), menc = await envia(P.beto, L.privado.conv, "oye", null, [P.ana]), masiva = await envia(P.admin, L.privado.conv, "todos", null, [], "canal");
    const resp = await envia(P.beto, L.privado.conv, "respondo", mia), ambas = await envia(P.beto, L.privado.conv, "respondo y nombro", mia, [P.ana]);
    await envia(P.beto, L.privado.conv, "un mensaje normal");
    await aLas(mia, "2026-02-01T00:00:00Z"); await aLas(menc, "2026-02-02T00:00:00Z"); await aLas(masiva, "2026-02-03T00:00:00Z"); await aLas(resp, "2026-02-04T00:00:00Z"); await aLas(ambas, "2026-02-05T00:00:00Z");
    await reacciona(P.beto, mia, "2026-02-06T00:00:00Z");   // de lo más nuevo, a lo más viejo que hay: sale primera
    const r = await actividad(P.ana);
    expect(breve(r)).toEqual([["reaccion", mia, P.beto, "👍"], ["mencion", ambas, P.beto, null], ["respuesta", resp, P.beto, null], ["mencion", masiva, P.admin, null], ["mencion", menc, P.beto, null]]);
    expect(Object.keys(r[0])).toEqual(["clase", "mensaje_id", "conversacion_id", "seq", "de", "emoji", "creado_en"]);
    expect(Number(r[0].seq), "seq es el del mensaje").toBeLessThan(Number(r[4].seq));
  });
  it("ni lo mío, ni los bots, ni los avisos del sistema, ni lo borrado, ni un hilo que dejé de seguir", async () => {
    const mia = await envia(P.ana, L.privado.conv, "mía");
    pasa(await b.pide(P.ana, "select public.chat_reaccionar($1, '👍')", [mia])); await envia(P.ana, L.privado.conv, "sigo yo", mia);
    expect(await actividad(P.ana)).toEqual([]);
    const de = [await envia(P.beto, L.privado.conv, "a", null, [P.ana]), await envia(P.beto, L.privado.conv, "b", mia), await envia(P.admin, L.privado.conv, "c", null, [], "canal")];
    expect(await actividad(P.ana)).toHaveLength(3);
    for (const tipo of ["bot", "sistema"]) { await b.dueno("update public.chat_mensajes set tipo = $1 where id = any($2::uuid[])", [tipo, lista(...de)]); expect(await actividad(P.ana), tipo).toEqual([]); }
    await b.dueno("update public.chat_mensajes set tipo = 'normal' where id = any($1::uuid[])", [lista(...de)]);
    pasa(await b.pide(P.ana, "select public.chat_seguir_hilo($1, false)", [mia]));
    expect((await actividad(P.ana)).map((f) => f.clase)).toEqual(["mencion", "mencion"]);
    await borra(P.beto, de[0]); await borra(P.admin, de[2]);
    expect(await actividad(P.ana)).toEqual([]);
    pasa(await b.pide(P.beto, "select public.chat_reaccionar($1, '👍')", [mia]));
    expect(await actividad(P.ana)).toHaveLength(1);
    await borra(P.ana, mia);
    expect(await actividad(P.ana)).toEqual([]);
  });
  it("en un hilo no hay aviso a todo el canal (chat_enviar lo quita, 441): esa respuesta sale una vez, como respuesta", async () => {
    const mia = await envia(P.ana, L.privado.conv, "mía"), r = await envia(P.admin, L.privado.conv, "todos", mia, [], "canal");
    expect(breve(await actividad(P.ana))).toEqual([["respuesta", r, P.admin, null]]);
  });
  it("un aviso a todo un canal público en el que no estoy no me toca, aunque lo pueda leer", async () => {
    const m = await envia(P.admin, L.publico.conv, "todos", null, [], "canal");
    expect(await actividad(P.ana)).toEqual([]);
    expect((await actividad(P.admin2)).map((f) => f.mensaje_id)).toContain(m);
  });
  it("ex miembro: lo de aquella conversación desaparece, también las reacciones a lo que escribió", async () => {
    const mia = await envia(P.ana, L.privado.conv, "mía"); await envia(P.beto, L.privado.conv, "a", mia, [P.ana]); await reacciona(P.beto, mia, "2026-02-06T00:00:00Z");
    expect(await actividad(P.ana)).toHaveLength(2);
    await saca(L.privado.conv, P.ana);
    expect(await actividad(P.ana)).toEqual([]);
  });
  it("por páginas: ni repite ni se salta nada, tampoco lo que pasó a la misma hora", async () => {
    const mia = await envia(P.ana, L.privado.conv, "mía");
    for (let i = 0; i < 9; i++) await aLas(await envia(P.beto, L.privado.conv, "r" + i, mia), "2026-02-0" + (1 + Math.floor(i / 2)) + "T00:00:00Z");
    for (const u of [P.beto, P.admin]) await reacciona(u, mia, "2026-02-03T00:00:00Z");
    const entera = await actividad(P.ana), pag: Fila[] = [];
    for (let antes: string | null = null; ;) {
      const p: Fila[] = pasa(await b.pide(P.ana, "select *, creado_en::text hora from public.chat_actividad($1, 3)", [antes])).filas;
      if (!p.length) break;
      expect(p.length).toBeGreaterThanOrEqual(1);
      pag.push(...p); antes = p.at(-1)!.hora;
    }
    expect(entera).toHaveLength(11);
    expect(breve(pag)).toEqual(breve(entera));
    expect((await actividad(P.ana, null, 0)).length).toBeGreaterThanOrEqual(1);
  });
  it("todo id que da, esa persona lo lee con un select normal; y en la sesión de otra, nada", async () => {
    for (const [conv, m] of [[L.general.conv, L.general.m], [L.privado.conv, L.privado.m]]) { await envia(P.admin, conv, "x", m, [P.ana, P.beto, P.caro]); await envia(P.admin, conv, "todos", null, [], "canal"); }
    await b.dueno("insert into public.chat_hilos_seguidos (raiz_id, user_id) select m.id, p.id from public.chat_mensajes m cross join public.profiles p where m.hilo_de is null on conflict (raiz_id, user_id) do update set sigue = true");
    let total = 0;
    for (const uid of Object.values(P)) {
      const lee = new Set(pasa(await b.pide(uid, "select id from public.chat_mensajes")).filas.map((f) => f.id)), a = await actividad(uid);
      expect(a.filter((f) => !lee.has(f.mensaje_id))).toEqual([]);
      if (uid === P.baja) expect(a).toEqual([]); else total += a.length;
      expect(await actividad(uid, null, 100, ENLACE)).toEqual([]);
    }
    expect(total).toBeGreaterThan(20);
  });
});

describe("451 · los archivos de una conversación, que no piden nada nuevo", () => {
  it("la tabla, su política y su índice son de la 443; el desempate de la página ni repite ni salta los de un mismo mensaje", async () => {
    await b.dueno("insert into public.chat_adjuntos (mensaje_id, conversacion_id, ruta, nombre, tipo, tamano, creado_en, orden) select $1, $2, 'r' || i, 'n' || i, 'text/plain', 1, '2026-02-01', i from generate_series(0, 6) i", [L.privado.m, L.privado.conv]);
    // La condición que arma fuente-supabase.ts (archivosDe), escrita como la escribe PostgREST.
    const PAGINA = "select creado_en::text, mensaje_id, orden from public.chat_adjuntos where conversacion_id = $1 and ($2::timestamptz is null or creado_en < $2 or (creado_en = $2 and mensaje_id > $3::uuid) or (creado_en = $2 and mensaje_id = $3::uuid and orden > $4)) order by creado_en desc, mensaje_id, orden limit 3";
    const vistos: number[] = [];
    for (let c: Fila | undefined; ;) { const p: Fila[] = pasa(await b.pide(P.ana, PAGINA, [L.privado.conv, c?.creado_en ?? null, c?.mensaje_id ?? null, c?.orden ?? null])).filas; if (!p.length) break; vistos.push(...p.map((f) => f.orden)); c = p.at(-1); }
    expect(vistos).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(pasa(await b.pide(P.ventas, PAGINA, [L.privado.conv, null, null, null])).filas).toEqual([]);
    expect(await cuenta("pg_indexes where indexname = 'chat_adjuntos_conv'")).toBe(1);
  });
});
