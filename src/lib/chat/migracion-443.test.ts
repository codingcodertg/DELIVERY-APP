import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MIG_DIR, checksum, cuerpoYRegistro, problemasParaAplicar, shaDeclarado } from "../../../scripts/db/ledger.mjs";
import { ALMACEN_DEL_CHAT, TAMANO_MAXIMO_DE_ARCHIVO, TIPOS_DE_ARCHIVO } from "./contrato";
import { type BaseDePrueba, type Fila, NOMBRE_443, P, baseCon441, baseCon442, baseCon442y443, baseCon443, baseDeHoy, lee441, lee443 } from "./pruebas/base-de-prueba";

// La 443 leída como texto, corrida dos veces, y comparada con lo que había: qué cambia de la 441 y qué no.
const SQL = lee443();
const limpia = (sql: string) => String(cuerpoYRegistro(sql).cuerpo).replace(/--[^\n]*/g, "");
const LIMPIO = limpia(SQL);
const SENTENCIAS = LIMPIO.replace(/\$\$[\s\S]*?\$\$/g, "$$$$").split(";").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
const NUEVAS = ["chat_reacciones", "chat_adjuntos", "chat_hilos_seguidos", "chat_archivos_subidos"];
const funcionesDe = (limpio: string) => [...limpio.matchAll(/create or replace function public\.(\w+)\s*\([\s\S]*?as \$\$[\s\S]*?\$\$;/g)].map((m) => ({ nombre: m[1], texto: m[0], cabecera: m[0].split("as $$")[0] }));
const FUNCIONES = funcionesDe(LIMPIO);
const DE_LA_441 = funcionesDe(limpia(lee441()));
const una = (de: typeof FUNCIONES, nombre: string) => { const f = de.filter((x) => x.nombre === nombre); expect(f).toHaveLength(1); return f[0]; };
const TIEMPO = 60_000;

describe("443 · se puede aplicar", () => {
  it("los guardas del repo no le encuentran ningún problema, y el checksum declarado es el del cuerpo", () => {
    expect(problemasParaAplicar({ nombre: NOMBRE_443, texto: SQL, registradas: new Map() })).toEqual([]);
    expect(shaDeclarado(SQL, NOMBRE_443)).toBe(checksum(SQL));
  });
  it("no toca roles de conexión, ajustes de la base ni la publicación de tiempo real", () => {
    expect(SQL).not.toMatch(/alter\s+(role|user|database|system)/i);
    expect(LIMPIO).not.toMatch(/alter\s+default\s+privileges|(alter|create|drop)\s+publication/i);
  });
  it("sin la 441 se para sola y no deja nada", async () => {
    const b = await baseDeHoy();
    await expect(b.db.exec(SQL)).rejects.toThrow(/falta la 441/);
    await b.deshaz();
    expect((await b.uno("select to_regclass('public.chat_reacciones') t")).t).toBeNull();
    await b.cierra();
  }, TIEMPO);
  it("si el servidor no pudiera leer quién leyó cada hilo, no se aplica y lo dice", async () => {
    const b = await baseCon441();
    await b.db.exec("alter default privileges in schema public revoke all on tables from service_role");
    await expect(b.db.exec(SQL.replace("grant select on public.chat_hilos_seguidos to service_role;", ""))).rejects.toThrow(/service_role\) no puede leer chat_hilos_seguidos/);
    await b.cierra();
  }, TIEMPO);
  it("si otra aplicación tuviera una política del almacén que no dice de qué cubo habla, no se aplica", async () => {
    const b = await baseCon441();
    await b.db.exec("create policy abierta on storage.objects for select to authenticated using (true)");
    await expect(b.db.exec(SQL)).rejects.toThrow(/sin cubo.*abierta/);
    await b.cierra();
  }, TIEMPO);
});

describe("443 · el navegador no toca el almacén", () => {
  const POLITICAS = "select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' order by 1";
  it("no crea ni quita ninguna política de storage.objects: las de los demás siguen como estaban", async () => {
    const b = await baseCon441();
    const antes = await b.dueno(POLITICAS);
    await b.db.exec(SQL);
    expect(await b.dueno(POLITICAS)).toEqual(antes);
    expect(antes).toEqual([{ policyname: "otro cubo: cada quien lo suyo" }]);
    expect(SQL.replace(/--[^\n]*/g, "")).not.toMatch(/(create|drop|alter)\s+policy[^;]*storage\.objects|alter\s+table\s+storage\./i);
    await b.cierra();
  }, TIEMPO);
  it("si existieran las dos políticas de una versión anterior, se para y las nombra (se quitan a mano)", async () => {
    const b = await baseCon441();
    await b.db.exec(`create policy "chat files: leer lo que puedo leer ahora" on storage.objects for select to authenticated using (bucket_id = 'chat-files')`);
    await expect(b.db.exec(SQL)).rejects.toThrow(/politicas que lo nombran: chat files: leer/);
    await b.cierra();
  }, TIEMPO);
  it("si queda alguna que nombre el cubo, no se aplica", async () => {
    const b = await baseCon441();
    await b.db.exec("create policy colada on storage.objects for select to authenticated using (bucket_id in ('otro-cubo', 'chat-files'))");
    await expect(b.db.exec(SQL)).rejects.toThrow(/politicas que lo nombran: colada/);
    await b.cierra();
  }, TIEMPO);
  it("no toma sobre storage.objects ningún candado que pare lecturas ni escrituras", async () => {
    const b = await baseCon441();
    await b.db.exec(SQL); // la transacción sigue abierta: sus candados están puestos
    const modos = async (t: string) => (await b.dueno("select distinct mode from pg_locks where relation = $1::regclass", [t])).map((f) => f.mode);
    expect(await modos("public.chat_mensajes")).toContain("ShareRowExclusiveLock");
    expect((await modos("storage.objects")).filter((m) => m !== "AccessShareLock")).toEqual([]);
    await b.cierra();
  }, TIEMPO);
});

describe("443 · encima de la 442, como quedará la base real", () => {
  const MARCA = "select public.chat_cierre_del_chat_viejo() m";
  const AJUSTES = "select pg_get_functiondef('public.chat_admin_ajustes(jsonb)'::regprocedure) d";
  const enciende = (b: BaseDePrueba) => b.pide(P.admin, "select public.chat_admin_ajustes('{\"activo\":true}')");
  it("el cierre del chat de siempre sigue puesto, y encender para todos sigue exigiéndolo", async () => {
    const antes = await baseCon442(), b = await baseCon442y443();
    expect((await b.uno(MARCA)).m).toBe(true);
    expect(await b.uno(AJUSTES)).toEqual(await antes.uno(AJUSTES));
    await antes.cierra();
    expect((await enciende(b)).codigo).toBeNull();
    await b.deshaz();
    await b.db.exec('drop policy "chat 442: lee solo sesion propia" on public.chat_messages');
    expect((await b.uno(MARCA)).m).toBe(false);
    expect(await enciende(b)).toMatchObject({ codigo: "0A000", mensaje: expect.stringContaining("442") });
    expect((await b.uno("select activo from public.chat_ajustes")).activo).toBe(false);
    await b.cierra();
  }, TIEMPO);
});

describe("443 · lo escrito", () => {
  it("solo crea funciones chat_*; de las que ya existían, exactamente dos", () => {
    expect(FUNCIONES.length).toBe([...LIMPIO.matchAll(/create\s+(or\s+replace\s+)?function/gi)].length);
    expect(FUNCIONES.filter((f) => !f.nombre.startsWith("chat_"))).toEqual([]);
    const antes = readdirSync(MIG_DIR).filter((f) => f.endsWith(".sql") && Number.parseInt(f, 10) < 443).map((f) => readFileSync(MIG_DIR + "/" + f, "utf8")).join("\n");
    expect(FUNCIONES.map((f) => f.nombre).filter((n) => new RegExp("function public\\." + n + "\\s*\\(", "i").test(antes)).sort()).toEqual(["chat_a_quien_avisar", "chat_adjuntar_interno"]);
  });
  it("chat_a_quien_avisar es la de la 441 letra por letra, salvo la rama de los hilos", () => {
    const antes = "select 1 from public.chat_mensajes h where (h.id = m.hilo_de or h.hilo_de = m.hilo_de) and h.autor_id = mm.user_id";
    const ahora = "select 1 from public.chat_hilos_seguidos s where s.raiz_id = m.hilo_de and s.user_id = mm.user_id and s.sigue";
    const nueva = una(FUNCIONES, "chat_a_quien_avisar").texto;
    expect(nueva.split(ahora)).toHaveLength(2);
    expect(nueva.replace(ahora, () => antes)).toBe(una(DE_LA_441, "chat_a_quien_avisar").texto);
  });
  it("chat_adjuntar_interno conserva su cabecera", () => {
    expect(una(FUNCIONES, "chat_adjuntar_interno").cabecera).toBe(una(DE_LA_441, "chat_adjuntar_interno").cabecera);
  });
  it("toda función lleva search_path vacío y su revoke de public y anon", () => {
    expect(FUNCIONES.length).toBeGreaterThan(15);
    expect(FUNCIONES.filter((f) => !/set search_path = ''/.test(f.cabecera)).map((f) => f.nombre)).toEqual([]);
    const revocadas = new Set(SENTENCIAS.filter((s) => /^revoke all on function .* from public, anon(, authenticated)?$/i.test(s)).flatMap((s) => [...s.matchAll(/public\.(chat_\w+)\(/g)].map((m) => m[1])));
    expect(FUNCIONES.map((f) => f.nombre).filter((n) => !revocadas.has(n))).toEqual([]);
  });
  it("concede SELECT en dos tablas y ejecutar a authenticated; al servidor, lo suyo y nada más; a anónimo, nada", () => {
    const g = SENTENCIAS.filter((s) => /^grant/i.test(s));
    expect(g.filter((s) => !/on function/i.test(s))).toEqual(["grant select on public.chat_reacciones, public.chat_adjuntos to authenticated", "grant select on public.chat_hilos_seguidos to service_role", "grant select on public.chat_archivos_subidos to service_role"]);
    expect(g.filter((s) => /on function/i.test(s) && !/ to authenticated$/i.test(s))).toEqual(["grant execute on function public.chat_huella_de_objeto(text) to service_role", "grant execute on function public.chat_archivo_revisado(text, boolean, text, bigint, text, text) to service_role", "grant execute on function public.chat_a_quien_avisar(uuid) to service_role"]);
    expect(LIMPIO).not.toMatch(/with grant option|to anon\b/i);
  });
  it("no borra ni reescribe nada: ni columnas nuevas en chat_mensajes, ni DROP de tablas o funciones", () => {
    expect(LIMPIO).not.toMatch(/drop\s+(table|function|schema|column|type|index)|truncate|add\s+column/i);
    expect(SENTENCIAS.filter((s) => /^alter/i.test(s)).map((s) => /^alter table public\.(\w+) enable row level security$/.exec(s)?.[1])).toEqual(NUEVAS);
  });
  it("dos políticas, de lectura y en tablas del chat: ninguna sobre el almacén", () => {
    const p = SENTENCIAS.filter((s) => /^create policy/i.test(s));
    expect(p.map((s) => / on ([\w.]+) for (\w+) to authenticated /.exec(s)!.slice(1).join(" "))).toEqual(["public.chat_reacciones select", "public.chat_adjuntos select"]);
  });
});

describe("443 · correrla y volver a correrla", () => {
  const foto = (b: BaseDePrueba) => b.dueno(`
    select 'politica' que, schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') valor from pg_policies
    union all select 'permiso', table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema in ('public', 'realtime', 'storage')
    union all select 'funcion', p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'auth', 'realtime', 'storage')
    union all select 'ejecuta', p.oid::regprocedure::text || ' ' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'storage')
    union all select 'disparador', tgrelid::regclass || ' ' || tgname from pg_trigger where not tgisinternal
    union all select 'publicacion', schemaname || '.' || tablename from pg_publication_tables
    union all select 'cubo', to_jsonb(b)::text from storage.buckets b
    union all select 'tabla', table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') from information_schema.columns where table_schema in ('public', 'storage')
    order by 1, 2`);
  const enTexto = (f: Fila[]) => f.map((x) => x.que + ": " + x.valor);

  it("de lo que había solo cambia el cuerpo de dos funciones: ni un permiso, ni una política, ni una columna", async () => {
    const b = await baseCon441();
    const antes = enTexto(await foto(b));
    await b.db.exec(SQL);
    const despues = enTexto(await foto(b));
    expect(antes.filter((x) => !despues.includes(x)).map((x) => x.replace(/ \w{32}$/, "")).sort()).toEqual(["funcion: chat_a_quien_avisar(uuid)", "funcion: chat_adjuntar_interno(uuid,uuid,uuid,jsonb)"]);
    expect(despues.filter((x) => x.startsWith("disparador") && !antes.includes(x))).toEqual(["disparador: chat_mensajes chat_al_borrar_mensaje", "disparador: chat_mensajes chat_hilo_se_sigue_al_editar", "disparador: chat_mensajes chat_hilo_se_sigue_solo"]);
    await b.cierra();
  }, TIEMPO);

  it("los hilos que ya había quedan seguidos por quien toca, sin nada pendiente de leer; y la segunda y tercera vez no cambian nada", async () => {
    const b = await baseCon441();
    await b.dueno("update public.chat_ajustes set activo = true");
    for (const u of [P.ana, P.beto, P.caro]) expect((await b.pide(u, "select public.chat_aceptar_aviso()")).codigo).toBeNull();
    const general = (await b.uno("select id from public.chat_conversaciones where es_general")).id;
    const raiz = (await b.pide(P.ana, "select * from public.chat_enviar($1, 'abre')", [general])).filas[0].mensaje_id;
    const r = await b.pide(P.beto, "select * from public.chat_enviar($1, 'responde', null, $2, false, array[$3::uuid])", [general, raiz, P.caro]);
    expect(r.codigo).toBeNull();
    await b.db.exec(SQL);
    const seguidos = await b.dueno("select user_id, sigue, leido_hasta = $1::bigint al_dia from public.chat_hilos_seguidos order by user_id", [r.filas[0].mensaje_seq]);
    expect(seguidos).toEqual([P.ana, P.beto, P.caro].map((user_id) => ({ user_id, sigue: true, al_dia: true })));

    expect((await b.pide(P.caro, "select public.chat_seguir_hilo($1, false)", [raiz])).codigo).toBeNull();
    expect((await b.pide(P.caro, "select public.chat_reaccionar($1, '👍')", [raiz])).codigo).toBeNull();
    const todo = async () => [enTexto(await foto(b)), await b.dueno("select * from public.chat_hilos_seguidos order by 1, 2"), await b.dueno("select * from public.chat_reacciones"), await b.dueno("select name from public.schema_migrations order by 1")];
    const antes = await todo();
    await b.db.exec(SQL);
    await b.db.exec(SQL);
    expect(await todo()).toEqual(antes);
    await b.cierra();
  }, TIEMPO);

  it("el cubo tiene el nombre, el tope y la lista del contrato, y chat_parte_2 dice que está todo", async () => {
    const b = await baseCon443();
    expect(await b.uno("select public, file_size_limit::int tope, allowed_mime_types tipos from storage.buckets where id = $1", [ALMACEN_DEL_CHAT])).toEqual({ public: false, tope: TAMANO_MAXIMO_DE_ARCHIVO, tipos: [...TIPOS_DE_ARCHIVO] });
    expect((await b.pide(P.ventas, "select * from public.chat_parte_2()")).filas).toEqual([{ hilos: true, reacciones: true, archivos: true, buscar: true }]);
    await b.cierra();
  }, TIEMPO);
});
