import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { checksum, cuerpoYRegistro, problemasParaAplicar, shaDeclarado } from "../../../scripts/db/ledger.mjs";
import { type Amr, type BaseDePrueba, CON_CLAVE, NOMBRE_442, P, type Respuesta, SIN_AMR, baseCon441, baseCon442, lee441, lee442 } from "./pruebas/base-de-prueba";
import { traduceError } from "./servidor/errores";

// La 442: el chat de siempre (184) cerrado en sesiones ajenas, y la guarda que impide encender el nuevo sin ese cierre.
// Contra un Postgres de verdad en memoria. Todos los rechazos de permisos son 42501: el motivo se separa por el mensaje.

const TIEMPO = 60_000;
const SQL = lee442();
const LIMPIO = String(cuerpoYRegistro(SQL).cuerpo).replace(/--[^\n]*/g, "");
const AJENAS: [string, Amr][] = [
  ["[{method: magiclink}]", [{ method: "magiclink", timestamp: 1 }]], ["[{method: otp}]", [{ method: "otp", timestamp: 1 }]],
  ['["magiclink"]', ["magiclink"]], ['["otp"]', ["otp"]], ["contraseña y además otp", [{ method: "password" }, { method: "otp" }]],
  ["sin «amr»", SIN_AMR], ["«amr» vacío", []], ["«amr» nulo", null], ["«amr» que es un texto", "password"], ["«amr» que es un objeto", { method: "password" }],
  ["[{}]", [{}]], ["[null]", [null]], ["[{method: null}]", [{ method: null }]], ['[""]', [""]], ['[{method: ""}]', [{ method: "" }]],
  ["contraseña y una entrada sin método", [{ method: "password" }, {}]],
];
const PROPIAS: [string, Amr][] = [
  ["contraseña", CON_CLAVE], ["contraseña y segundo factor", [{ method: "password" }, { method: "totp" }]], ["formato corto", ["password"]], ["recovery", [{ method: "recovery" }]],
];
const POLITICAS = ["chat 442: escribe solo sesion propia", "chat 442: lee solo sesion propia", "chat 442: marca leido solo sesion propia"];

// Como escribe la ruta: tres columnas, y pide de vuelta el id y la hora.
const ESCRIBE = "insert into public.chat_messages (from_user, to_user, body) values ($1, $2, $3) returning id, created_at";
const LEE = "select body, from_user, to_user, read_at is not null leido from public.chat_messages order by body";
const MARCA_LEIDO = "update public.chat_messages set read_at = now() where read_at is null returning body";
const AJUSTAR = "select public.chat_admin_ajustes($1::jsonb)";
const MARCA = "select public.chat_cierre_del_chat_viejo() m";
const pasa = (r: Respuesta): Respuesta => { expect(r.codigo, r.mensaje).toBeNull(); return r; };
const niega = (r: Respuesta, motivo: RegExp) => { expect(r.codigo, r.mensaje || "la base lo dejó pasar").toBe("42501"); expect(r.mensaje).toMatch(motivo); };
const POR_POLITICA = /row-level security/, POR_PERMISO = /permission denied/;

/** Políticas, permisos y funciones: para comparar dos bases, o la misma antes y después. */
const forma = (b: BaseDePrueba) => b.dueno(`
  select 'politica' que, schemaname || '.' || tablename || ' ' || policyname || ' ' || permissive || ' ' || cmd || ' ' || roles::text || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') valor from pg_policies
  union all select 'permiso', table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema in ('public', 'realtime')
  union all select 'columna', table_name || '.' || column_name || ' ' || grantee || ' ' || privilege_type from information_schema.column_privileges where table_schema = 'public'
  union all select 'funcion', p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'auth', 'realtime')
  union all select 'disparador', tgrelid::regclass || ' ' || tgname from pg_trigger where not tgisinternal
  union all select 'publicacion', schemaname || '.' || tablename from pg_publication_tables
  union all select 'registro', name || ' ' || checksum from public.schema_migrations
  order by 1, 2`);

describe("442 · el fichero", () => {
  it("los guardas del repo no le encuentran ningún problema, y el checksum declarado es el del cuerpo", () => {
    expect(problemasParaAplicar({ nombre: NOMBRE_442, texto: SQL, registradas: new Map() })).toEqual([]);
    expect(shaDeclarado(SQL, NOMBRE_442)).toBe(checksum(SQL));
  });
  it("no toca roles, ajustes de la base, publicaciones ni datos, y solo define tres funciones y un disparador", () => {
    expect(LIMPIO).not.toMatch(/alter\s+(role|user|database|system|table|publication|default)|(create|drop)\s+(publication|table)|truncate|delete\s+from/i);
    expect([...LIMPIO.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)/gi)].map((m) => m[1])).toEqual(["notifications_guarda_chat", "chat_cierre_del_chat_viejo", "chat_admin_ajustes"]);
    // Un solo disparador, el que guarda el texto de los avisos del chat, y con WHEN: no corre para los demás avisos.
    expect([...LIMPIO.matchAll(/create\s+trigger\s+(\w+)[^;]*;/gi)].map((m) => m[0].replace(/\s+/g, " "))).toEqual([
      "create trigger notifications_guarda_chat before update on public.notifications for each row when (old.kind = 'chat' or new.kind = 'chat') execute function public.notifications_guarda_chat();"]);
  });
  it("chat_admin_ajustes, quitando la guarda, es letra por letra la de la 441", () => {
    const funcion = (sql: string) => /create or replace function public\.chat_admin_ajustes\(p_cambios jsonb\)[\s\S]*?\nend \$\$;\n/.exec(sql)![0];
    const nueva = funcion(SQL), guarda = / {2}-- \[442 guarda\][\s\S]*?-- \[442 fin de la guarda\]\n/;
    expect(nueva).toMatch(guarda);
    expect(nueva.replace(guarda, "")).toBe(funcion(lee441()));
    // Antes de leer con candado, de escribir y de apuntar.
    expect(nueva.search(guarda)).toBeLessThan(nueva.indexOf("select * into v_antes"));
  });
});

// =====================================================================================================================
describe("442 · quien está en su cuenta: igual que con la 441 sola", () => {
  let antes: BaseDePrueba, b: BaseDePrueba;
  beforeAll(async () => { antes = await baseCon441(); b = await baseCon442(); }, TIEMPO);
  afterEach(async () => { await antes.deshaz(); await b.deshaz(); });
  afterAll(async () => { await antes.cierra(); await b.cierra(); });
  /** Lo mismo en las dos bases, sin lo que cambia en cada una (ids y horas). */
  const enLasDos = async (hace: (x: BaseDePrueba) => Promise<unknown>) => { const r = await hace(b); expect(r).toEqual(await hace(antes)); return r; };

  it.each(Object.entries(P))("%s lee las mismas filas y marca leídas las mismas", async (_quien, uid) => {
    await enLasDos(async (x) => [await x.pide(uid, LEE), await x.pide(uid, MARCA_LEIDO), await x.pide(uid, LEE)]);
  });
  it("y no es que las dos no enseñen nada: ana lee 4, beto 3, caro ninguna", async () => {
    for (const [uid, n] of [[P.ana, 4], [P.beto, 3], [P.caro, 0]] as const) expect(pasa(await b.pide(uid, LEE)).filas).toHaveLength(n);
  });
  it.each(Object.entries(P).filter(([k]) => k !== "baja"))("%s escribe, la otra persona lo lee y lo marca, y el puente lo copia", async (_quien, uid) => {
    const otra = uid === P.caro ? P.beto : P.caro;
    const r = await enLasDos(async (x) => {
      const w = pasa(await x.pide(uid, ESCRIBE, [uid, otra, "hola"]));
      expect(w.filas[0]).toEqual({ id: expect.any(String), created_at: expect.any(Date) });
      return [
        await x.pide(otra, LEE), await x.pide(otra, MARCA_LEIDO), await x.pide(uid, LEE),
        await x.dueno("select autor_id, cuerpo from public.chat_mensajes where id = $1", [w.filas[0].id]),
      ];
    });
    expect((r as unknown[])[3]).toEqual([{ autor_id: uid, cuerpo: "hola" }]);
  });
  it.each(PROPIAS)("sesión propia (%s): lee, escribe y marca leído", async (_n, amr) => {
    expect(pasa(await b.pide(P.ana, LEE, [], amr)).filas).toHaveLength(4);
    expect(pasa(await b.pide(P.ana, MARCA_LEIDO, [], amr)).filas).toEqual([{ body: "viejo 3" }]);
    pasa(await b.pide(P.ana, ESCRIBE, [P.ana, P.beto, "hola"], amr));
  });
  it("lo que ya no se podía, sigue sin poderse y con el mismo código", async () => {
    await enLasDos(async (x) => {
      const r = [
        await x.pide(P.caro, ESCRIBE, [P.ana, P.caro, "como otra"]), await x.pide(P.ana, "update public.chat_messages set body = 'x'"),
        await x.pide(P.ana, "delete from public.chat_messages"), await x.pide(null, LEE, [], undefined, "anon"),
        await x.pide(P.ana, ESCRIBE, [P.ana, P.ana, "a mí"]), await x.pide(P.ana, ESCRIBE, [P.ana, P.beto, " "]),
      ].map((y) => y.codigo);
      expect(r).toEqual(["42501", "42501", "42501", "42501", "23514", "23514"]);
      return r;
    });
  });
  it("service_role lee, escribe con todas las columnas, cambia y borra", async () => {
    await enLasDos(async (x) => {
      const pide = (sql: string, p: unknown[] = []) => x.pide(null, sql, p, undefined, "service_role");
      const r = [
        await pide(LEE), await pide("insert into public.chat_messages (id, from_user, to_user, body, created_at, read_at) values (gen_random_uuid(), $1, $2, 'servidor', '2026-01-01', '2026-01-02') returning body", [P.ana, P.beto]),
        await pide("update public.chat_messages set body = body || '!' returning body"), await pide("delete from public.chat_messages returning body"),
      ];
      expect(r.map((y) => [y.codigo, y.filas.length])).toEqual([[null, 4], [null, 1], [null, 5], [null, 5]]);
      return r.map((y) => y.filas.length);
    });
  });
});

// =====================================================================================================================
describe("442 · lo que se cierra", () => {
  let b: BaseDePrueba;
  beforeAll(async () => { b = await baseCon442(); }, TIEMPO);
  afterEach(() => b.deshaz());
  afterAll(() => b.cierra());
  const todo = () => b.dueno("select * from public.chat_messages order by id");

  it.each(AJENAS)("sesión ajena (%s): no lee ni marca leído, sin error; escribir, 42501", async (_n, amr) => {
    const habia = await todo();
    for (const uid of [P.ana, P.beto, P.admin]) {
      expect(pasa(await b.pide(uid, LEE, [], amr)).filas).toEqual([]);
      expect(pasa(await b.pide(uid, "select count(*)::int n from public.chat_messages", [], amr)).filas).toEqual([{ n: 0 }]);
      expect(pasa(await b.pide(uid, MARCA_LEIDO, [], amr)).filas).toEqual([]);
      niega(await b.pide(uid, ESCRIBE, [uid, P.caro, "como otra persona"], amr), POR_POLITICA);
      // sin pedir nada de vuelta: que el rechazo sea de escribir, no de leer lo escrito
      niega(await b.pide(uid, "insert into public.chat_messages (from_user, to_user, body) values ($1, $2, 'x')", [uid, P.caro], amr), POR_POLITICA);
    }
    // sin «returning» ni filtro el update no necesita leer: tampoco toca nada
    pasa(await b.pide(P.ana, "update public.chat_messages set read_at = now()", [], amr));
    expect(await todo()).toEqual(habia);
  });
  it("cuenta de baja con la sesión viva: no escribe; lo suyo lo sigue leyendo", async () => {
    niega(await b.pide(P.baja, ESCRIBE, [P.baja, P.ana, "sigo aquí"]), POR_POLITICA);
    expect(pasa(await b.pide(P.baja, LEE)).filas).toHaveLength(1);
    await b.dueno("update public.profiles set left_at = (now() at time zone 'America/Chicago')::date where id = $1", [P.ana]);
    niega(await b.pide(P.ana, ESCRIBE, [P.ana, P.beto, "y yo"]), POR_POLITICA);
    // Una fecha de baja FUTURA sigue siendo una cuenta activa hasta ese día (la regla del hub, D-707): escribe como hoy.
    await b.dueno("update public.profiles set left_at = current_date + 30 where id = $1", [P.beto]);
    pasa(await b.pide(P.beto, ESCRIBE, [P.beto, P.caro, "me voy el mes que viene"]));
    // El día de la baja ya no (en hora de la tienda).
    await b.dueno("update public.profiles set left_at = (now() at time zone 'America/Chicago')::date where id = $1", [P.beto]);
    niega(await b.pide(P.beto, ESCRIBE, [P.beto, P.caro, "hoy es mi último día"]), POR_POLITICA);
  });
  it.each([["id", "gen_random_uuid()"], ["created_at", "now()"], ["read_at", "now()"], ["read_at", "null"]])("nombrar %s (%s) al escribir: 42501, por permiso", async (col, valor) => {
    niega(await b.pide(P.ana, "insert into public.chat_messages (from_user, to_user, body, " + col + ") values ($1, $2, 'x', " + valor + ")", [P.ana, P.beto]), POR_PERMISO);
  });
  it("nadie escribe como otra persona, ni un admin", async () => {
    niega(await b.pide(P.caro, ESCRIBE, [P.ana, P.caro, "x"]), POR_POLITICA);
    niega(await b.pide(P.admin, ESCRIBE, [P.ana, P.beto, "x"]), POR_POLITICA);
  });
});

// =====================================================================================================================
describe("442 · la marca y la guarda", () => {
  let b: BaseDePrueba;
  beforeAll(async () => { b = await baseCon442(); }, TIEMPO);
  afterEach(() => b.deshaz());
  afterAll(() => b.cierra());
  const marca = async (uid = P.ana, amr: Amr = CON_CLAVE) => pasa(await b.pide(uid, MARCA, [], amr)).filas[0].m;
  const estado = () => b.uno("select (select to_jsonb(a) from public.chat_ajustes a) ajustes, (select count(*)::int from public.chat_registro) registro, (select count(*)::int from public.chat_mensajes) mensajes");
  const ROTURAS: [string, string][] = [
    ...POLITICAS.map((p): [string, string] => ["sin la política «" + p + "»", 'drop policy "' + p + '" on public.chat_messages']),
    ["con el insert de tabla devuelto", "grant insert on public.chat_messages to authenticated"],
    ["con el insert de tabla devuelto a todos", "grant insert on public.chat_messages to public"],
    ["con el insert de created_at devuelto", "grant insert (created_at) on public.chat_messages to authenticated"],
    ["con la RLS apagada", "alter table public.chat_messages disable row level security"],
    ["sin la política de lectura de los avisos del chat", 'drop policy "chat 442: avisos del chat solo sesion propia" on public.notifications'],
    ["sin la política de marcado de los avisos del chat", 'drop policy "chat 442: avisos del chat se marcan solo en sesion propia" on public.notifications'],
    ["con la política de los avisos del chat dejando pasar", 'alter policy "chat 442: avisos del chat solo sesion propia" on public.notifications using (true)'],
    ["con la política de los avisos del chat sin mirar la sesión", "alter policy \"chat 442: avisos del chat solo sesion propia\" on public.notifications using (kind is distinct from 'chat')"],
    ["con la RLS de la campana apagada", "alter table public.notifications disable row level security"],
    ["sin la política que impide escribir avisos del chat", 'drop policy "chat 442: nadie escribe avisos del chat desde el navegador" on public.notifications'],
    ["con la política de escribir avisos del chat dejando pasar", 'alter policy "chat 442: nadie escribe avisos del chat desde el navegador" on public.notifications with check (true)'],
    ["con la política de escribir avisos del chat dejando pasar a algunos", "alter policy \"chat 442: nadie escribe avisos del chat desde el navegador\" on public.notifications with check (kind is distinct from 'chat' or (select public.is_admin()))"],
    ["sin el disparador que guarda el texto de los avisos del chat", "drop trigger notifications_guarda_chat on public.notifications"],
    ["con ese disparador apagado", "alter table public.notifications disable trigger notifications_guarda_chat"],
    ["con una política del mismo nombre que deja pasar", 'alter policy "' + POLITICAS[1] + '" on public.chat_messages using (true)'],
    ["con una política del mismo nombre que no es restrictiva", 'drop policy "' + POLITICAS[1] + '" on public.chat_messages; create policy "' + POLITICAS[1] + '" on public.chat_messages for select to authenticated using (public.chat_sesion_propia())'],
  ];

  it("con todo en su sitio dice que sí a cualquiera con sesión; anónimo no la puede llamar", async () => {
    for (const uid of [P.ana, P.admin]) expect(await marca(uid)).toBe(true);
    expect(await marca(P.ana, ["otp"])).toBe(true); // habla de la base, no de la sesión
    niega(await b.pide(null, MARCA, [], undefined, "anon"), POR_PERMISO);
  });
  it.each(ROTURAS)("%s: la marca dice que no, y encender se rechaza sin dejar nada escrito", async (_n, rompe) => {
    await b.db.exec(rompe);
    expect(await marca()).toBe(false);
    const habia = await estado();
    for (const v of [true, "true", "t", "yes", "on", "1", 1]) {
      const r = await b.pide(P.admin, AJUSTAR, [JSON.stringify({ borrados_dias: 7, activo: v })]);
      expect([r.codigo, r.mensaje], String(v)).toEqual(["0A000", expect.stringMatching(/^chat: no se puede encender para todos/)]);
      expect(traduceError({ code: r.codigo, message: r.mensaje }).codigo).toBe("no-valido");
    }
    expect(await estado()).toEqual(habia);
    // lo demás pasa siempre
    for (const c of [{ activo: false }, { piloto: [P.admin] }, { vista_admin: true }, { vista_admin: false }, { borrados_dias: 7 }, {}]) pasa(await b.pide(P.admin, AJUSTAR, [JSON.stringify(c)]));
    expect((await estado()).registro).toBe(habia.registro + 6);
  });
  it("si se rompe con el chat ya encendido, se puede apagar y cambiar lo demás", async () => {
    pasa(await b.pide(P.admin, AJUSTAR, ['{"activo":true}']));
    await b.db.exec(ROTURAS[0][1]);
    pasa(await b.pide(P.admin, AJUSTAR, ['{"vista_admin":true}']));
    pasa(await b.pide(P.admin, AJUSTAR, ['{"activo":false}']));
    expect((await b.uno("select activo from public.chat_ajustes")).activo).toBe(false);
  });
  it("con el cierre puesto, encender pasa y hace lo mismo que en la 441: ajustes, registro y lo leído en el de siempre", async () => {
    const a = await baseCon441();
    const hace = async (x: BaseDePrueba) => {
      await x.dueno("update public.chat_messages set read_at = now() where body = 'viejo 3'");
      const r = [await x.pide(P.admin, AJUSTAR, ['{"activo":true,"borrados_dias":7,"mencion_masiva_roles":["admin"]}'])];
      for (const c of ['{"activo":false}', '{"activo":null}', '{"activo":"quizas"}', '{"borrados_dias":-1}', "{}"]) r.push(await x.pide(P.admin, AJUSTAR, [c]));
      return [
        r.map((y) => y.codigo), await x.dueno("select activo, piloto, vista_admin, mencion_masiva_roles, borrados_dias, actualizado_por from public.chat_ajustes"),
        await x.dueno("select actor_id, accion, detalle from public.chat_registro order by id"), await x.dueno("select user_id, leido_hasta from public.chat_miembros where leido_hasta > 0 order by 1, 2"),
      ];
    };
    const r = await hace(b);
    expect(r).toEqual(await hace(a));
    expect(r[0]).toEqual([null, null, "23502", "22P02", "23514", null]);
    await a.cierra();
  }, TIEMPO);
  it("quién puede llamarla no cambia, y se mira antes que la guarda", async () => {
    await b.db.exec(ROTURAS[0][1]);
    niega(await b.pide(P.gerente, AJUSTAR, ['{"activo":true}']), /solo el admin/);
    niega(await b.pide(P.admin, AJUSTAR, ['{"activo":true}'], ["magiclink"]), /desde su propia cuenta/);
    niega(await b.pide(null, AJUSTAR, ['{"activo":true}'], undefined, "anon"), POR_PERMISO);
  });
});

// =====================================================================================================================
describe("442 · la campana: los avisos del chat de siempre llevan el texto", () => {
  // Lo que deja /api/chat/send (kind «chat»: quién escribe y un recorte) y dos avisos de otras cosas, para ana y para beto.
  const SIEMBRA = `insert into public.notifications (user_id, kind, message) values
    ('${P.ana}', 'chat', '💬 Beto Prueba: nos vemos a las cinco'), ('${P.ana}', 'chat', '💬 Caro Prueba: ya llegó'),
    ('${P.ana}', 'route_published', 'Tu ruta de mañana está publicada'), ('${P.ana}', 'ayuda_respuesta', 'Respondieron tu solicitud'),
    ('${P.beto}', 'chat', '💬 Ana Prueba: gracias'), ('${P.beto}', 'route_published', 'Tu ruta de mañana está publicada')`;
  const LEE_AVISOS = "select kind, message, read from public.notifications order by kind, message";
  const ESCRIBE_AVISO = "insert into public.notifications (user_id, kind, message) values ($1, $2, $3)";
  const MARCA_AVISOS = "update public.notifications set read = true where user_id = $1 and read = false returning kind";
  let con441: BaseDePrueba, con442: BaseDePrueba;
  beforeAll(async () => {
    con441 = await baseCon441(); con442 = await baseCon442();
    for (const b of [con441, con442]) { await b.db.exec(SIEMBRA); await b.fija(); }
  }, TIEMPO);
  afterEach(async () => { await con441.deshaz(); await con442.deshaz(); });
  afterAll(async () => { await con441.cierra(); await con442.cierra(); });
  const todas = (b: BaseDePrueba) => b.dueno("select user_id, kind, message, read from public.notifications order by user_id, kind, message");

  it.each([...PROPIAS])("sesión propia (%s): la campana entera, igual que con la 441 sola, y la marca entera", async (_n, amr) => {
    for (const uid of [P.ana, P.beto, P.caro]) {
      const antes = pasa(await con441.pide(uid, LEE_AVISOS, [], amr)).filas, ahora = pasa(await con442.pide(uid, LEE_AVISOS, [], amr)).filas;
      expect(ahora).toEqual(antes);
    }
    expect(pasa(await con442.pide(P.ana, LEE_AVISOS, [], amr)).filas.map((f) => f.kind)).toEqual(["ayuda_respuesta", "chat", "chat", "route_published"]);
    expect(pasa(await con442.pide(P.ana, MARCA_AVISOS, [P.ana], amr)).filas).toHaveLength(4);
    expect((await todas(con442)).filter((f) => f.user_id === P.ana && !f.read)).toHaveLength(0);
  });
  it.each(AJENAS)("sesión ajena (%s): ve y marca sus otros avisos, ninguno del chat, y sin error", async (_n, amr) => {
    // Con la 441 sola, ahí dentro se leía el recorte del mensaje: es lo que se cierra.
    expect(pasa(await con441.pide(P.ana, LEE_AVISOS, [], amr)).filas.filter((f) => f.kind === "chat")).toHaveLength(2);
    const ve = pasa(await con442.pide(P.ana, LEE_AVISOS, [], amr)).filas;
    expect(ve.map((f) => f.kind)).toEqual(["ayuda_respuesta", "route_published"]);
    expect(JSON.stringify(ve)).not.toMatch(/💬|cinco|llegó/);
    // ni contando, ni filtrando por el texto
    expect(pasa(await con442.pide(P.ana, "select count(*)::int n from public.notifications where kind = 'chat'", [], amr)).filas[0].n).toBe(0);
    expect(pasa(await con442.pide(P.ana, "select count(*)::int n from public.notifications where message like '%cinco%'", [], amr)).filas[0].n).toBe(0);
    // «marcar todo leído» toca solo los otros; los del chat se quedan como estaban
    expect(pasa(await con442.pide(P.ana, MARCA_AVISOS, [P.ana], amr)).filas.map((f) => f.kind).sort()).toEqual(["ayuda_respuesta", "route_published"]);
    expect(pasa(await con442.pide(P.ana, "update public.notifications set read = true where kind = 'chat' returning id", [], amr)).filas).toHaveLength(0);
    expect(pasa(await con442.pide(P.ana, "update public.notifications set read = true", [], amr)).filas).toHaveLength(0);
    expect((await todas(con442)).filter((f) => f.kind === "chat" && f.read)).toHaveLength(0);
    // y no puede disfrazar otro aviso de aviso del chat, ni fabricar uno
    pasa(await con442.pide(P.ana, "update public.notifications set kind = 'chat', message = '💬 Jefe: falso' where kind = 'route_published'", [], amr));
    expect((await todas(con442)).filter((f) => f.kind === "chat" || /falso/.test(f.message))).toEqual((await todas(con441)).filter((f) => f.kind === "chat"));
    niega(await con442.pide(P.ana, ESCRIBE_AVISO, [P.ana, "chat", "💬 Jefe: falso"], amr), POR_POLITICA);
    // los demás avisos se escriben como siempre, también ahí dentro (el hub los escribe con la sesión de quien hace el paso)
    pasa(await con442.pide(P.ana, ESCRIBE_AVISO, [P.ana, "route_published", "otro"], amr));
  });
  it("nadie escribe un aviso del chat desde un navegador; los demás avisos, quien podía y a quien podía", async () => {
    for (const [quien, uid] of Object.entries(P)) {
      for (const para of [uid, P.beto === uid ? P.ana : P.beto]) {
        niega(await con442.pide(uid, ESCRIBE_AVISO, [para, "chat", "💬 Jefe: falso"]), POR_POLITICA);
        const antes = await con441.pide(uid, ESCRIBE_AVISO, [para, "ayuda_respuesta", "hola"]), ahora = await con442.pide(uid, ESCRIBE_AVISO, [para, "ayuda_respuesta", "hola"]);
        expect(ahora.codigo, quien).toBe(antes.codigo);
      }
    }
    // no es que la 441 sola ya lo impidiera: es lo que se cierra
    pasa(await con441.pide(P.admin, ESCRIBE_AVISO, [P.ana, "chat", "💬 Jefe: falso"]));
    pasa(await con441.pide(P.ana, ESCRIBE_AVISO, [P.ana, "chat", "💬 Jefe: falso"]));
    niega(await con441.pide(P.ana, ESCRIBE_AVISO, [P.beto, "ayuda_respuesta", "hola"]), POR_POLITICA);
    expect((await todas(con442)).filter((f) => /falso/.test(f.message))).toHaveLength(0);
  });
  it("en sesión propia: marcar leído un aviso del chat sí; cambiarle el texto o convertir otro en uno, no se guarda", async () => {
    const antes = await todas(con442);
    pasa(await con442.pide(P.ana, "update public.notifications set message = 'cambiado', message_es = 'cambiado', kind = 'route_published' where kind = 'chat'"));
    pasa(await con442.pide(P.ana, "update public.notifications set kind = 'chat', message = '💬 Jefe: falso' where kind = 'route_published'"));
    expect(await todas(con442)).toEqual(antes);
    // marcar leído, en la misma orden que intenta cambiar el texto: se guarda lo leído y nada más
    expect(pasa(await con442.pide(P.ana, "update public.notifications set read = true, message = 'cambiado' where kind = 'chat' returning message, read")).filas).toEqual([
      { message: "💬 Beto Prueba: nos vemos a las cinco", read: true }, { message: "💬 Caro Prueba: ya llegó", read: true }].sort((a, b) => a.message.localeCompare(b.message)));
    // un aviso que no es del chat se cambia como hoy (lo deja «notif update own»): la 442 no lo toca
    for (const b of [con441, con442]) expect(pasa(await b.pide(P.ana, "update public.notifications set message = 'editado' where kind = 'ayuda_respuesta' returning message")).filas).toEqual([{ message: "editado" }]);
    // el servidor sí cambia lo que quiera de un aviso del chat (p. ej. la marca de enviado al teléfono usa otra columna)
    expect(pasa(await con442.pide(null, "update public.notifications set message = 'del servidor' where kind = 'chat' and user_id = $1 returning message", [P.beto], undefined, "service_role")).filas).toEqual([{ message: "del servidor" }]);
  });
  it("nadie lee la campana de otra persona, antes ni después", async () => {
    for (const b of [con441, con442]) expect(pasa(await b.pide(P.caro, LEE_AVISOS)).filas).toHaveLength(0);
    expect(pasa(await con442.pide(P.beto, LEE_AVISOS)).filas.map((f) => f.kind)).toEqual(["chat", "route_published"]);
  });
  it("el servidor sigue leyendo y escribiendo todo, y borrar desde el navegador sigue sin poderse", async () => {
    expect(pasa(await con442.pide(null, "select count(*)::int n from public.notifications", [], undefined, "service_role")).filas[0].n).toBe(6);
    pasa(await con442.pide(null, "insert into public.notifications (user_id, kind, message) values ($1, 'chat', '💬 x: y')", [P.caro], undefined, "service_role"));
    for (const b of [con441, con442]) expect(pasa(await b.pide(P.ana, "delete from public.notifications returning id")).filas).toHaveLength(0);
  });
  it("aplicarla no borra ni cambia ningún aviso", async () => {
    const antes = await todas(con441);
    await con441.db.exec(SQL);
    expect(await todas(con441)).toEqual(antes);
    expect(antes).toHaveLength(6);
  });
  it("la política mira la sesión una vez por consulta, no por fila (forma «(select …)»)", () => {
    const politicas = LIMPIO.split(/create policy/).slice(1).map((x) => x.slice(0, x.indexOf(";"))).filter((x) => x.includes("on public.notifications"));
    expect(politicas).toHaveLength(3);
    // la de escribir no mira la sesión: nadie escribe avisos del chat desde un navegador
    expect(politicas.filter((p) => /for insert/.test(p)).map((p) => p.replace(/\s+/g, " ").trim())).toEqual([
      `"chat 442: nadie escribe avisos del chat desde el navegador" on public.notifications as restrictive for insert to authenticated with check (kind is distinct from 'chat')`]);
    for (const p of politicas.filter((p) => !/for insert/.test(p))) {
      expect(p).toMatch(/as restrictive/);
      expect(p.replace(/\(select public\.chat_sesion_propia\(\)\)/g, "")).not.toMatch(/chat_sesion_propia/);
      expect(p).toMatch(/kind is distinct from 'chat' or \(select public\.chat_sesion_propia\(\)\)/);
    }
  });
  it("si la campana tuviera una política de borrado, la 442 no se deja aplicar", async () => {
    const b = await baseCon441();
    await b.db.exec('create policy "borra lo suyo" on public.notifications for delete to authenticated using (user_id = (select auth.uid()))');
    await expect(b.db.exec(SQL)).rejects.toThrow(/politica de borrado en notifications/);
    await b.cierra();
  }, TIEMPO);
});

describe("442 · correrla otra vez, y deshacerla", () => {
  it("dos veces más, con el chat en uso: deja lo mismo y no toca ajustes, mensajes ni registro", async () => {
    const b = await baseCon442();
    pasa(await b.pide(P.admin, AJUSTAR, ['{"activo":true}']));
    pasa(await b.pide(P.ana, ESCRIBE, [P.ana, P.beto, "hola"]));
    const foto = async () => [await forma(b), await b.dueno("select * from public.chat_messages order by id"), await b.dueno("select * from public.chat_ajustes"), await b.dueno("select * from public.chat_registro")];
    const antes = await foto();
    await b.db.exec(SQL); await b.db.exec(SQL);
    expect(await foto()).toEqual(antes);
    await b.cierra();
  }, TIEMPO);
  it("si falta una política de la 184, no se deja aplicar", async () => {
    const b = await baseCon441();
    await b.db.exec('drop policy "chat select own" on public.chat_messages');
    await expect(b.db.exec(SQL)).rejects.toThrow(/quedan 2 de las 3 politicas de la 184/);
    await b.cierra();
  }, TIEMPO);
  it("el SQL de deshacer del plan la deja como la 441, y se puede volver a aplicar", async () => {
    const plan = readFileSync("docs/PLAN-chat-rls.md", "utf8").replace(/\r\n/g, "\n");
    const deshacer = /### Cómo se deshace la 442\n\n```sql\n([\s\S]*?)```/.exec(plan)![1];
    const b = await baseCon441();
    const con441 = await forma(b);
    await b.db.exec(SQL);
    const con442 = await forma(b);
    expect(con442).not.toEqual(con441);
    await b.db.exec(deshacer);
    expect(await forma(b)).toEqual(con441);
    await b.db.exec(SQL);
    expect(await forma(b)).toEqual(con442);
    await b.cierra();
  }, TIEMPO);
});
