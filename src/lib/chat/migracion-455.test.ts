import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { checksum, cuerpoYRegistro, problemasParaAplicar, shaDeclarado } from "../../../scripts/db/ledger.mjs";
import { type Amr, type BaseDePrueba, CON_CLAVE, type Fila, P, PAPELES_SIN_ADMIN, type Respuesta, lista } from "./pruebas/base-de-prueba";
import { NOMBRE_455, baseCon455, baseSin455, lee455, leeReprogramar, leeSello } from "./pruebas/base-de-ordenes";
import { avisoDelBot } from "./bot";
import { leeRegistros } from "./registros";

// La 455 en un Postgres de verdad, en memoria: quién puede, qué se publica, cuándo, y que nada se repite.
const SQL = lee455();
const LIMPIO = String(cuerpoYRegistro(SQL).cuerpo).replace(/--[^\n]*/g, "");
const TIEMPO = 90_000;
const ENLACE: Amr = [{ method: "magiclink", timestamp: 1 }];
const HUB = "select public.chat_admin_hub() as h";
const pasa = (r: Respuesta) => { expect(r.codigo, r.mensaje).toBeNull(); return r; };
const INTERNAS = ["chat_hub_tiendas()", "chat_hub_es_remoto(null)", "chat_hub_gente()", "chat_hub_cambios()", "chat_hub_sincroniza(null)", "chat_bot_publica(null, 'x', '{}')",
  "chat_bot_avisos('anulada', now())", "chat_bot_resumenes('manana', now())", "chat_bot_corre(now())", "chat_bot_apunta_dias(now())", "chat_bot_es_cierto(null, null)"];

describe("455 · lo escrito", () => {
  it("los guardas del repo no le encuentran ningún problema, y el checksum declarado es el del cuerpo", () => {
    expect(problemasParaAplicar({ nombre: NOMBRE_455, texto: SQL, registradas: new Map() })).toEqual([]);
    expect(shaDeclarado(SQL, NOMBRE_455)).toBe(checksum(SQL));
  });
  it("no pone disparadores, ni toca órdenes, roles o políticas, ni vuelve a crear una función que ya existía", async () => {
    expect(LIMPIO).not.toMatch(/create (or replace )?trigger|create policy|alter role|alter database|(update|insert into|delete from|alter table) (public\.(deliveries|order_events|settings|profiles)|recruiting)/i);
    const b = await baseSin455();
    const antes = (await b.dueno("select proname from pg_proc where pronamespace = 'public'::regnamespace")).map((x) => x.proname);
    const suyas = [...LIMPIO.matchAll(/create or replace function public\.(\w+)/g)].map((x) => x[1]);
    expect(suyas).toHaveLength(15);
    expect(suyas.filter((x) => antes.includes(x))).toEqual([]);
    await b.cierra();
  }, TIEMPO);
  it("reprogramar_orden de la prueba es la que hay en producción, y si esa o una del chat cambia, la migración se para", async () => {
    const cuerpo = /as \$function\$([\s\S]*)\$function\$;/.exec(leeReprogramar())![1];
    expect(createHash("md5").update(cuerpo).digest("hex")).toBe("877c4c5e07f615141dafe910bc9dea12");
    expect(createHash("md5").update(/as \$\$([\s\S]*?)\$\$;/.exec(leeSello())![1]).digest("hex")).toBe("99fab9d2daf3fabc5889c625975174b7");
    const b = await baseSin455();
    await b.db.exec("savepoint s");
    await b.db.exec("alter table public.order_events disable trigger order_events_sello_del_servidor");
    await expect(b.db.exec(SQL)).rejects.toThrow(/no lleva su sello/);
    await b.db.exec("rollback to savepoint s");
    await b.db.exec(leeReprogramar().replace("'Reprogramada de '", "'Movida de '"));
    await expect(b.db.exec(SQL)).rejects.toThrow(/reprogramar_orden.*ya no es la que habia/);
    await b.db.exec("rollback to savepoint s");
    await b.db.exec("create or replace function public.chat_puede_usar(p_uid uuid) returns boolean language sql as 'select true'");
    await expect(b.db.exec(SQL)).rejects.toThrow(/chat_puede_usar.*ya no es la que habia/);
    await b.cierra();
  }, TIEMPO);
});

describe("455 · correrla y usarla", () => {
  let b: BaseDePrueba;
  beforeAll(async () => { b = await baseCon455(); }, TIEMPO);
  afterEach(() => b.deshaz());
  afterAll(() => b.cierra());

  const hub = async (quien = P.admin) => pasa(await b.pide(quien, HUB)).filas[0].h as Fila;
  const crea = async () => pasa(await b.pide(P.admin, "select public.chat_admin_hub_canales($1)", [(await hub()).huella]));
  const enciende = async (desde: string, ...claves: string[]) => {
    pasa(await b.pide(P.admin, "select public.chat_admin_bots($1)", [JSON.stringify(Object.fromEntries(claves.map((c) => [c, true])))]));
    await b.dueno("update public.chat_bots set encendido_en = $1 where activo", [desde]);
  };
  const corre = async (cuando: string) => b.dueno("select * from public.chat_bot_corre($1)", [cuando]);
  const orden = async (x: Fila = {}) => (await b.uno("insert into public.deliveries (stage, store, pickup_name, delivery_name, delivery_date, assigned_driver, is_training) values ($1,$2,$3,$4,$5,$6,$7) returning id",
    [x.stage ?? "approved", x.store ?? "Casa Norte", x.pickup ?? "Casa Norte", x.destino ?? "Obra", x.dia ?? null, x.chofer ?? "Uno", x.practica ?? false])).id as string;
  const evento = (o: string, kind: string, cuando: string, note: string | null = null, por: string = P.chofer) => b.dueno("insert into public.order_events (delivery_id, kind, created_at, note, created_by) values ($1,$2,$3,$4,$5)", [o, kind, cuando, note, por]);
  /** Una orden que el chofer ya lleva en el camión. */
  const enCamion = async (x: Fila = {}) => { const o = await orden({ stage: "picked_up", ...x }); await evento(o, "picked_up", x.recogida ?? martes("08:30")); return o; };
  const canal = async (clave: string) => (await b.uno("select conversacion_id c from public.chat_canales_hub where clave = $1", [clave])).c as string;
  const mensajes = () => b.dueno("select m.*, h.clave from public.chat_mensajes m join public.chat_canales_hub h using (conversacion_id) where m.tipo = 'bot' order by m.seq");
  const gente = async (clave: string) => (await b.dueno("select user_id from public.chat_miembros where conversacion_id = $1 order by 1", [await canal(clave)])).map((x) => x.user_id);
  const de = (h: Fila, clave: string) => (h.canales as Fila[]).find((c) => c.clave === clave)!;
  /** Martes 2026-12-29, hora de Texas (UTC-6). */
  const martes = (h: string) => `2026-12-29T${h}:00-06:00`;
  const LUNES = "2026-12-28T07:00:00-06:00";

  it("al aplicarla no hay canales, ni gente, ni mensajes, y todo está apagado; correrla otra vez no cambia nada", async () => {
    const cuenta = () => b.uno(`select (select count(*) from public.chat_conversaciones where tipo = 'canal')::int canales, (select count(*) from public.chat_miembros)::int miembros,
      (select count(*) from public.chat_mensajes where tipo = 'bot')::int bots, (select count(*) from public.chat_bots where activo)::int activos, (select count(*) from public.chat_bots)::int todos`);
    const antes = await cuenta();
    expect(antes).toMatchObject({ canales: 1, bots: 0, activos: 0, todos: 6 });
    expect(await corre(martes("09:00"))).toEqual([]);
    await b.db.exec(SQL);
    expect(await cuenta()).toEqual(antes);
  });

  it("solo un admin desde su propia sesión ve o cambia algo; el navegador no llega ni a las internas ni a las tablas", async () => {
    for (const [papel, uid] of [...PAPELES_SIN_ADMIN, ["cambiar usuario", P.admin], ["baja", P.baja], ["anónimo", null]] as [string, string | null][]) {
      const amr = papel === "cambiar usuario" ? ENLACE : CON_CLAVE, rol = uid ? "authenticated" : "anon";
      for (const f of ["chat_admin_hub()", "chat_admin_hub_canales('x')", "chat_admin_bots('{\"anulada\": true}')"])
        expect((await b.pide(uid, "select public." + f, [], amr, rol)).codigo, papel + " " + f).toBe("42501");
    }
    for (const rol of ["authenticated", "anon"]) {
      for (const f of [...INTERNAS, "chat_bot_trabajo()"]) expect((await b.pide(P.admin, "select public." + f, [], CON_CLAVE, rol)).codigo, f).toBe("42501");
      for (const t of ["chat_canales_hub", "chat_hub_puestos", "chat_bots", "chat_bot_hechos", "chat_bot_dias"]) expect((await b.pide(P.admin, "select * from public." + t, [], CON_CLAVE, rol)).codigo, t).toBe("42501");
    }
    pasa(await b.pide(null, "select * from public.chat_bot_trabajo()", [], CON_CLAVE, "service_role"));
    for (const f of INTERNAS) expect((await b.pide(null, "select public." + f, [], CON_CLAVE, "service_role")).codigo, f).toBe("42501");
  });

  it("antes de crear nada, el admin ve quién entra, quién queda sin tienda y qué tienda no tiene gente", async () => {
    const h = await hub();
    expect((h.canales as Fila[]).map((c) => [c.clave, c.nombre, c.conversacion_id])).toEqual([["avisos", "avisos-entregas", null], ["tienda:GR", "casa-norte-sur", null], ["tienda:Casa Éste", "casa-éste", null]]);
    expect(de(h, "avisos").entran.sort()).toEqual([P.admin, P.admin2, P.gerente, P.oficina].sort());
    expect(de(h, "tienda:GR").entran.sort()).toEqual([P.admin, P.admin2, P.ventas, P.ana, P.beto, P.oficina].sort());
    expect(de(h, "tienda:Casa Éste").entran.sort()).toEqual([P.admin, P.admin2, P.gerente, P.bodega, P.chofer].sort());
    expect([h.sin_tienda, h.remotos]).toEqual([[P.caro], []]);
    expect(h.tiendas_sin_gente).toEqual(["Bodega Vacía"]);
    expect(await b.dueno("select 1 from public.chat_canales_hub")).toEqual([]);
  });

  it("remoto en RR. HH.: a ningún canal de tienda, aunque tenga tienda, y no sale como pendiente; sí a los avisos por su papel", async () => {
    for (const uid of [P.caro, P.ana, P.admin2]) await b.dueno("insert into recruiting.employee_files (profile_id, directory_group) values ($1, 'remote')", [uid]);
    await b.dueno("insert into recruiting.employee_files (profile_id, directory_group) values ($1, 'sin_tienda')", [P.beto]);   // otro grupo: manda su tienda
    const h = await hub();
    expect(h.remotos.sort()).toEqual([P.caro, P.ana].sort());
    expect(h.sin_tienda).toEqual([]);
    expect(de(h, "tienda:GR").entran.sort()).toEqual([P.admin, P.admin2, P.ventas, P.beto, P.oficina].sort());
    await crea();
    expect(await gente("tienda:GR")).toEqual([P.admin, P.admin2, P.ventas, P.beto, P.oficina].sort());
    // Pasar a remoto después lo saca de su tienda.
    await b.dueno("update recruiting.employee_files set directory_group = 'remote' where profile_id = $1", [P.beto]);
    await crea();
    expect(await gente("tienda:GR")).not.toContain(P.beto);
  });

  it("un admin remoto entra en todos los canales y sale entre los que entran, no en «Remoto»; si deja de ser admin, le toca la regla", async () => {
    await b.dueno("insert into recruiting.employee_files (profile_id, directory_group) values ($1, 'remote')", [P.admin2]);
    const h = await hub();
    expect([h.remotos, h.sin_tienda]).toEqual([[], [P.caro]]);
    for (const c of h.canales as Fila[]) expect(c.entran, c.clave).toContain(P.admin2);
    await crea();
    for (const c of ["avisos", "tienda:GR", "tienda:Casa Éste"]) expect(await gente(c), c).toContain(P.admin2);
    await b.dueno("update public.profiles set role = 'sales' where id = $1", [P.admin2]);
    const luego = await hub();
    expect(luego.remotos).toEqual([P.admin2]);
    for (const c of luego.canales as Fila[]) expect(c.salen, c.clave).toContain(P.admin2);
    await crea();
    for (const c of ["avisos", "tienda:GR", "tienda:Casa Éste"]) expect(await gente(c), c).not.toContain(P.admin2);
  });

  it("quien no tiene tienda queda fuera hasta que el admin lo pone a mano; entonces deja de salir como pendiente y no se le quita", async () => {
    await crea();
    expect((await hub()).sin_tienda).toEqual([P.caro]);
    await b.dueno("update public.chat_ajustes set activo = true");
    pasa(await b.pide(P.admin, "select public.chat_miembros_de_canal($1, $2)", [await canal("tienda:GR"), lista(P.caro)]));
    expect((await hub()).sin_tienda).toEqual([]);
    await crea();
    expect(await gente("tienda:GR")).toContain(P.caro);
  });

  it("crear hace justo lo que se vio: canales privados y callados. Si la lista cambió entretanto, no hace nada", async () => {
    const vista = (await hub()).huella;
    await b.dueno("update public.profiles set store = 'Casa Éste' where id = $1", [P.caro]);
    expect((await b.pide(P.admin, "select public.chat_admin_hub_canales($1)", [vista])).mensaje).toMatch(/la lista cambio/);
    expect(await b.dueno("select 1 from public.chat_canales_hub")).toEqual([]);
    await crea();
    expect(await gente("tienda:Casa Éste")).toEqual([P.admin, P.admin2, P.gerente, P.bodega, P.chofer, P.caro].sort());
    const c = await b.dueno("select nombre, privado, solo_admin_publica from public.chat_conversaciones join public.chat_canales_hub on conversacion_id = id order by nombre collate \"C\"");
    expect(c).toEqual([{ nombre: "avisos-entregas", privado: true, solo_admin_publica: true }, { nombre: "casa-norte-sur", privado: true, solo_admin_publica: false }, { nombre: "casa-éste", privado: true, solo_admin_publica: false }]);
    expect(await b.dueno("select 1 from public.chat_mensajes m join public.chat_canales_hub h using (conversacion_id)")).toEqual([]);
    const h = await hub();
    expect((h.canales as Fila[]).every((x) => !x.entran.length && !x.salen.length)).toBe(true);
    await crea();
    expect(await b.dueno("select 1 from public.chat_canales_hub")).toHaveLength(3);
  });

  it("cambio de tienda, baja, admin que deja de serlo, salida propia y puesto a mano", async () => {
    await crea();
    const norte = await canal("tienda:GR"), este = await canal("tienda:Casa Éste");
    await b.dueno("update public.chat_ajustes set activo = true");
    pasa(await b.pide(P.beto, "select public.chat_salir($1)", [norte]));                                                   // se sale
    pasa(await b.pide(P.admin, "select public.chat_miembros_de_canal($1, $2)", [este, lista(P.caro, P.ana)]));             // a mano
    await b.dueno("update public.profiles set store = 'Casa Éste' where id = $1", [P.ana]);                                // ana se cambia
    await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.ventas]);
    await b.dueno("update public.profiles set role = 'sales' where id = $1", [P.admin2]);
    const h = await hub();
    expect(de(h, "tienda:GR").salen.sort()).toEqual([P.admin2, P.ventas, P.ana].sort());
    await crea();
    expect(await gente("tienda:GR")).toEqual([P.admin, P.oficina].sort());
    expect(await gente("tienda:Casa Éste")).toEqual([P.admin, P.gerente, P.bodega, P.chofer, P.caro, P.ana].sort());
    // ana estaba a mano en Éste: si se va de la tienda, el hub no la saca de ahí. beto sigue fuera.
    await b.dueno("update public.profiles set store = 'Casa Norte' where id = $1", [P.ana]);
    await crea();
    expect(await gente("tienda:Casa Éste")).toContain(P.ana);
    expect(await gente("tienda:GR")).toEqual([P.admin, P.oficina, P.ana].sort());
    // Una tienda que desaparece de Ajustes no vacía su canal.
    await b.dueno("update public.settings set stores = '[]'");
    await b.dueno("select public.chat_hub_sincroniza(null)");
    expect(await gente("tienda:GR")).toEqual([P.admin, P.oficina, P.ana].sort());
  });

  it("«gente» al día sola: apagada no mueve a nadie; encendida sí, y sin cambios no escribe", async () => {
    await crea();
    await b.dueno("update public.profiles set store = 'Casa Éste' where id = $1", [P.ventas]);
    await corre(martes("09:00"));
    expect(await gente("tienda:GR")).toContain(P.ventas);
    await enciende(LUNES, "gente");
    await corre(martes("09:00"));
    expect(await gente("tienda:GR")).not.toContain(P.ventas);
    expect(await gente("tienda:Casa Éste")).toContain(P.ventas);
    const n = await b.uno("select count(*)::int n from public.chat_registro");
    await corre(martes("09:05"));
    expect(await b.uno("select count(*)::int n from public.chat_registro")).toEqual(n);
  });

  it("no se enciende un aviso sin su canal, ni una clave que no existe", async () => {
    for (const k of ['{"anulada": true}', '{"otra": true}', '{"anulada": "si"}', "[]"]) expect((await b.pide(P.admin, "select public.chat_admin_bots($1)", [k])).codigo, k).toBe("22023");
  });

  it("rechazada y anulada: un mensaje neutro con la ficha por id, una sola vez, y nadie a quien avisar por teléfono", async () => {
    await crea(); await enciende(LUNES, "rechazada", "anulada");
    await b.dueno("update public.chat_ajustes set piloto = $1", [lista(P.admin)]);
    const r = await enCamion(), a = await orden({ stage: "canceled" });
    await evento(r, "customer_rejected", martes("10:01"), "motivo secreto"); await evento(a, "canceled", martes("10:02"), "otro motivo");
    const salio = await corre(martes("10:05"));
    expect(salio).toHaveLength(2);
    expect(salio.map((x) => x.senal)).toEqual([[P.admin], [P.admin]]);   // apagado para todos: la señal, solo a quien está en el ensayo
    const ms = await mensajes();
    expect(ms.map((m) => [m.clave, m.autor_id, m.autor_nombre, m.menciones, m.mencion_masiva, m.meta])).toEqual([
      ["avisos", null, "iFloor", [], null, { bot: { aviso: "rechazada", n: 1 }, registros: [{ t: "orden", id: r }] }],
      ["avisos", null, "iFloor", [], null, { bot: { aviso: "anulada", n: 1 }, registros: [{ t: "orden", id: a }] }]]);
    expect(JSON.stringify(ms)).not.toMatch(/motivo|Casa|Obra/);
    for (const m of ms) { expect(avisoDelBot(m as never)).not.toBeNull(); expect(leeRegistros(m.meta)).toHaveLength(1); }
    expect(await corre(martes("10:10"))).toEqual([]);
    // Un admin lo borra: no vuelve a salir.
    await b.dueno("update public.chat_mensajes set borrado_en = now() where tipo = 'bot'");
    expect(await corre(martes("10:15"))).toEqual([]);
  });

  it("nadie fuera del ensayo lo lee; dentro, solo los miembros", async () => {
    await crea(); await enciende(LUNES, "anulada");
    await evento(await orden({ stage: "canceled" }), "canceled", martes("10:00"));
    await corre(martes("10:05"));
    const ve = async (uid: string) => pasa(await b.pide(uid, "select id from public.chat_mensajes where tipo = 'bot'")).filas.length;
    expect([await ve(P.gerente), await ve(P.admin)]).toEqual([0, 0]);
    expect(pasa(await b.pide(P.gerente, "select * from public.chat_resumen()")).filas).toEqual([]);
    await b.dueno("update public.chat_ajustes set piloto = $1", [lista(P.gerente, P.ventas)]);
    expect([await ve(P.gerente), await ve(P.admin), await ve(P.ventas), await ve(P.oficina)]).toEqual([1, 0, 0, 0]);
  });

  it("no cuenta: órdenes de práctica, anuladas ya recuperadas, ni lo de antes de encenderlo", async () => {
    await crea(); await enciende(martes("09:00"), "rechazada", "anulada");
    await evento(await orden({ stage: "canceled", practica: true }), "canceled", martes("10:00"));
    await evento(await orden({ stage: "approved" }), "canceled", martes("10:00"));
    await evento(await enCamion(), "customer_rejected", martes("08:50"));
    expect(await corre(martes("10:05"))).toEqual([]);
  });

  it("no salió en su día: lo escribe la función de verdad, en los dos idiomas; se juntan, con cinco fichas y cuántas son", async () => {
    await crea(); await enciende("2020-01-01T00:00:00Z", "no_salio");
    const hoy = (await b.uno("select (now() at time zone 'America/Chicago')::date::text d")).d as string;
    const dia = (n: number) => new Date(Date.parse(hoy) + n * 86400_000).toISOString().slice(0, 10);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await orden({ dia: i % 2 ? hoy : dia(-2) }));
    const conTiempo = await orden({ dia: dia(3) }), sinFecha = await orden();
    let i = 0;
    await b.db.exec("grant update on public.deliveries to authenticated");
    for (const o of [...ids, conTiempo, sinFecha]) pasa(await b.pide(P.admin, "select public.reprogramar_orden($1, $2, 'motivo secreto', $3)", [o, dia(5), i++ % 2 ? "en" : "es"]));
    // Lo que escribió la función se lleva a un martes a las 10:00: las que no salieron, con ese día; la que iba con tiempo, con otro posterior.
    await b.dueno("update public.order_events set created_at = $1, note = regexp_replace(note, '(de|from) [0-9-]{10}', '\\1 ' || case when delivery_id = $2 then '2026-12-31' else '2026-12-29' end) where kind = 'note'", [martes("10:00"), conTiempo]);
    // Lo que el servidor habría visto esos días, y la fecha nueva, también en ese calendario.
    await b.dueno("insert into public.chat_bot_dias select id, case when id = $1 then date '2026-12-31' else date '2026-12-29' end, $2 from public.deliveries", [conTiempo, LUNES]);
    await b.dueno("update public.deliveries set delivery_date = '2027-01-04'");
    expect(await corre(martes("10:10"))).toEqual([]);   // espera a que terminen
    expect(await corre(martes("10:15"))).toHaveLength(1);
    const [m] = await mensajes();
    expect(m.meta.bot).toEqual({ aviso: "no_salio", n: 7 });
    expect(m.meta.registros).toHaveLength(5);
    expect(m.meta.registros.every((x: Fila) => ids.includes(x.id))).toBe(true);
    expect(JSON.stringify(m)).not.toContain("secreto");
    expect(await corre(martes("10:20"))).toEqual([]);
    expect((await b.uno("select count(*)::int n from public.chat_bot_hechos")).n).toBe(7);
  });

  it("de 8 a 18, de lunes a sábado, hora de Texas: lo de la noche y el domingo sale al abrir; también al cambiar la hora", async () => {
    await crea(); await enciende("2026-01-01T00:00:00Z", "anulada");
    const o = await orden({ stage: "canceled" });
    await evento(o, "canceled", "2026-12-26T18:30:00-06:00");              // sábado, ya cerrado
    for (const t of ["2026-12-26T18:35:00-06:00", "2026-12-27T10:00:00-06:00", "2026-12-28T07:59:00-06:00"]) expect(await corre(t), t).toEqual([]);
    expect(await corre("2026-12-28T08:00:00-06:00")).toHaveLength(1);
    // 8 de marzo de 2026: Texas pasa de UTC-6 a UTC-5. Las 13:00 UTC eran las 7 el sábado y son las 8 el lunes.
    const sale = async (cuando: string) => { await b.dueno("delete from public.chat_bot_hechos"); await b.dueno("update public.order_events set created_at = $1::timestamptz - interval '1 hour'", [cuando]); return (await corre(cuando)).length; };
    expect([await sale("2026-03-07T13:00:00Z"), await sale("2026-03-07T14:00:00Z"), await sale("2026-03-09T13:00:00Z")]).toEqual([0, 1, 1]);
    // 1 de noviembre de 2026: vuelve a UTC-6. Las 23:30 UTC son las 18:30 antes y las 17:30 después.
    expect([await sale("2026-10-31T23:30:00Z"), await sale("2026-11-02T23:30:00Z")]).toEqual([0, 1]);
  });

  it("resumen de la mañana: los números de cada tienda, una vez al día, sin ningún dato", async () => {
    await crea(); await enciende(LUNES, "manana");
    const hoy = "2026-12-29";
    await orden({ dia: hoy, stage: "ready" }); await orden({ dia: hoy, stage: "approved", chofer: "" }); await orden({ dia: hoy, stage: "picked_up", store: "Casa Sur" });
    await orden({ dia: hoy, stage: "ready", store: "", pickup: "Casa Norte", destino: "Casa Éste" });   // sin tienda: donde se recoge
    await orden({ dia: "2026-12-24", stage: "ready" }); await orden({ dia: "2026-12-01", stage: "ready" });   // atrasada, y olvidada hace un mes
    await orden({ dia: hoy, stage: "canceled" }); await orden({ dia: hoy, stage: "draft" }); await orden({ dia: hoy, practica: true });
    expect(await corre(martes("07:55"))).toEqual([]);
    expect(await corre(martes("08:00"))).toHaveLength(2);
    const ms = await mensajes();
    expect(ms.map((m) => [m.clave, m.meta])).toEqual([
      ["tienda:GR", { bot: { aviso: "manana", cuentas: { hoy: 4, listas: 3, sin_preparar: 1, sin_chofer: 1, llegan: 0, atrasadas: 1 } } }],
      ["tienda:Casa Éste", { bot: { aviso: "manana", cuentas: { hoy: 0, listas: 0, sin_preparar: 0, sin_chofer: 0, llegan: 1, atrasadas: 0 } } }]]);
    for (const m of ms) expect(avisoDelBot(m as never)).not.toBeNull();
    expect(await corre(martes("08:05"))).toEqual([]);
    expect(await corre("2026-12-30T08:00:00-06:00")).toHaveLength(1);   // al día siguiente, otra vez (la de Éste, en cero, no publica)
  });

  it("resumen del cierre: lo de hoy y lo del siguiente día de trabajo (el sábado, el lunes)", async () => {
    await crea(); await enciende(LUNES, "cierre");
    const e = await orden({ dia: "2026-12-29", stage: "delivered" }), r = await orden({ dia: "2026-12-29", stage: "ready" }), c = await orden({ dia: "2026-12-30", stage: "approved" });
    await evento(e, "delivered", martes("11:00")); await evento(r, "picked_up", martes("11:30")); await evento(r, "customer_rejected", martes("12:00"));
    await b.dueno("insert into public.chat_bot_dias values ($1, '2026-12-29', $2)", [c, LUNES]);
    await evento(c, "note", martes("13:00"), "Reprogramada de 2026-12-29 a 2026-12-30: x", P.gerente); await evento(c, "note", martes("13:30"), "Rescheduled from 2026-12-29 to 2026-12-30: x", P.gerente);
    // Falsas: no cuentan en el resumen.
    await evento(e, "customer_rejected", martes("14:00"), "x", P.beto); await evento(r, "note", martes("14:00"), "Reprogramada de 2026-12-28 a 2026-12-29: x", P.beto);
    await evento(await orden({ stage: "delivered" }), "delivered", "2026-12-28T23:30:00-06:00");   // ayer por la noche
    expect(await corre(martes("17:55"))).toEqual([]);
    expect(await corre(martes("18:00"))).toHaveLength(1);
    expect((await mensajes())[0].meta.bot).toEqual({ aviso: "cierre", cuentas: { entregadas: 1, rechazadas: 1, cambiaron: 1, quedan: 1, siguiente: 1, siguiente_sin_preparar: 1 } });
    await orden({ dia: "2027-01-04", stage: "approved" });
    expect(await corre("2027-01-02T18:00:00-06:00")).toHaveLength(1);
    expect((await mensajes())[1].meta.bot).toMatchObject({ lunes: true, cuentas: { siguiente: 1 } });
    expect(await corre("2027-01-03T18:00:00-06:00")).toEqual([]);
  });

  it("encenderlo después de la hora no suelta el resumen de hoy", async () => {
    await crea(); await enciende(martes("08:30"), "manana");
    await orden({ dia: "2026-12-29" }); await orden({ dia: "2026-12-30" });
    expect(await corre(martes("08:35"))).toEqual([]);
    expect(await corre("2026-12-30T08:00:00-06:00")).toHaveLength(1);
  });

  it("si un aviso falla, los demás salen y queda su código; las órdenes no tienen ningún disparador que pueda frenarlas", async () => {
    await crea(); await enciende(LUNES, "anulada", "manana");
    await orden({ dia: "2026-12-29" });
    await b.db.exec("create or replace function public.chat_bot_avisos(p_clave text, p_ahora timestamptz) returns setof uuid language plpgsql as 'begin raise division_by_zero; end'");
    const o = await orden({ stage: "canceled" });
    await evento(o, "canceled", martes("08:00"));
    expect(await corre(martes("08:05"))).toHaveLength(1);
    expect(await b.uno("select error from public.chat_bots where clave = 'anulada'")).toEqual({ error: "22012" });
    await b.dueno("update public.deliveries set stage = 'approved' where id = $1", [o]);
    expect((await b.dueno("select tgname from pg_trigger where not tgisinternal and tgrelid in ('public.deliveries'::regclass, 'public.order_events'::regclass)"))).toEqual([{ tgname: "order_events_sello_del_servidor" }]);   // el que ya había
  });

  /** Como desde el navegador: con su sesión y el sello puesto. Después se lleva al martes de la prueba. */
  const desdeElNavegador = async (uid: string, o: string, kind: string, note: string | null, cuando: string) => {
    const r = await b.pide(uid, "insert into public.order_events (delivery_id, kind, note, created_by, created_at) values ($1,$2,$3,$4,'2020-01-01') returning id", [o, kind, note, uid]);
    if (!r.codigo) await b.dueno("update public.order_events set created_at = $2 where id = $1", [r.filas[0].id, cuando]);
    return r;
  };

  it("rechazada falsa: solo cuenta la del chofer que lleva la orden en el camión", async () => {
    await crea(); await enciende(LUNES, "rechazada");
    const cargada = await enCamion(), enTienda = await orden({ stage: "ready" }), devuelta = await enCamion();
    for (const uid of [P.ventas, P.beto, P.gerente, P.bodega]) pasa(await desdeElNavegador(uid, cargada, "customer_rejected", "mentira", martes("10:00")));
    pasa(await desdeElNavegador(P.chofer, enTienda, "customer_rejected", "nunca salió", martes("10:00")));
    await evento(devuelta, "ready", martes("09:00")); await evento(devuelta, "customer_rejected", martes("10:00"));   // ya no estaba en el camión
    // Otro chofer, que ni la recogió ni la tiene asignada.
    await b.dueno("update public.profiles set role = 'driver' where id = $1", [P.caro]);
    pasa(await desdeElNavegador(P.caro, cargada, "customer_rejected", "x", martes("10:00")));
    // Nadie firma por otro.
    expect((await b.pide(P.beto, "insert into public.order_events (delivery_id, kind, created_by) values ($1, 'customer_rejected', $2) returning created_by", [cargada, P.chofer])).filas).toEqual([{ created_by: P.beto }]);
    expect(await corre(martes("10:05"))).toEqual([]);
    // La de verdad sí, y la del asignado aunque la cargara otro.
    pasa(await desdeElNavegador(P.chofer, cargada, "customer_rejected", "no la quiso", martes("10:06")));
    const suya = await orden({ stage: "picked_up", chofer: "Persona chofer" });
    await evento(suya, "picked_up", martes("09:00"), null, P.bodega); await evento(suya, "customer_rejected", martes("10:06"));
    expect(await corre(martes("10:10"))).toHaveLength(1);
    expect((await mensajes())[0].meta.registros.map((x: Fila) => x.id).sort()).toEqual([cargada, suya].sort());
  });

  it("una rechazada que ya volvió a salir o se entregó no se anuncia", async () => {
    await crea(); await enciende(LUNES, "rechazada");
    const otraVez = await enCamion(), entregada = await enCamion();
    for (const o of [otraVez, entregada]) await evento(o, "customer_rejected", martes("09:00"));
    await evento(otraVez, "picked_up", martes("09:30")); await b.dueno("update public.deliveries set stage = 'delivered' where id = $1", [entregada]);
    expect(await corre(martes("10:05"))).toEqual([]);
  });

  it("nota falsa: sin que el servidor la viera para ese día, sin que la fecha cambie o de quien no puede, no se publica", async () => {
    await crea(); await enciende(LUNES, "no_salio");
    const quieta = await orden({ dia: "2026-12-29" }), futura = await orden({ dia: "2026-12-31" }), movida = await orden({ dia: "2026-12-29" }), anulada = await orden({ dia: "2026-12-29" });
    await corre(martes("08:05"));   // el servidor apunta para qué día está cada una
    expect(await b.dueno("select dia::text, count(*)::int n from public.chat_bot_dias group by 1 order by 1")).toEqual([{ dia: "2026-12-29", n: 3 }, { dia: "2026-12-31", n: 1 }]);
    await b.dueno("update public.deliveries set delivery_date = '2027-01-04' where id = any($1)", [lista(movida, anulada)]);
    await b.dueno("update public.deliveries set stage = 'canceled' where id = $1", [anulada]);
    const nota = (d: string) => `Reprogramada de ${d} a 2027-01-04: x`;
    pasa(await desdeElNavegador(P.gerente, quieta, "note", nota("2026-12-29"), martes("09:00")));     // no se movió
    pasa(await desdeElNavegador(P.gerente, futura, "note", nota("2026-12-28"), martes("09:00")));     // nunca estuvo para ese día
    pasa(await desdeElNavegador(P.gerente, anulada, "note", nota("2026-12-29"), martes("09:00")));
    pasa(await desdeElNavegador(P.gerente, movida, "note", nota("2026-99-99"), martes("09:00")));     // ni fecha es, y no tumba la consulta
    for (const uid of [P.chofer, P.beto]) pasa(await desdeElNavegador(uid, movida, "note", nota("2026-12-29"), martes("09:00")));   // no pueden reprogramarla
    pasa(await desdeElNavegador(P.gerente, movida, "note", nota("2026-12-29"), martes("08:00")));     // antes de que el servidor la viera
    expect(await corre(martes("09:30"))).toEqual([]);
    expect(await b.uno("select error from public.chat_bots where clave = 'no_salio'")).toEqual({ error: null });
    // Se adelantó días antes: la nota que llega después ya no puede decir que estaba para el 29.
    const adelantada = await orden({ dia: "2026-12-29" });
    await corre(martes("09:31")); await b.dueno("update public.deliveries set delivery_date = '2027-01-04' where id = $1", [adelantada]); await corre(martes("09:32"));
    pasa(await desdeElNavegador(P.gerente, adelantada, "note", nota("2026-12-29"), martes("09:33")));
    // Con todo en regla: el gerente, o el vendedor de la orden.
    await b.dueno("update public.deliveries set created_by = $1 where id = $2", [P.beto, movida]);
    expect(await corre(martes("09:50"))).toHaveLength(1);
    expect((await mensajes()).map((m) => m.meta)).toEqual([{ bot: { aviso: "no_salio", n: 1 }, registros: [{ t: "orden", id: movida }] }]);
  });

  it("repetidos: una vez por orden, aviso y día, aunque se escriba muchas veces; otro día sí", async () => {
    await crea(); await enciende(LUNES, "rechazada", "anulada");
    const o = await enCamion(), a = await orden({ stage: "canceled" });
    for (const m of ["10:00", "10:01", "10:02"]) pasa(await desdeElNavegador(P.chofer, o, "customer_rejected", "x", martes(m)));
    pasa(await desdeElNavegador(P.gerente, a, "canceled", null, martes("10:00")));
    expect((await b.pide(P.gerente, "insert into public.order_events (delivery_id, kind, created_by) values ($1, 'canceled', $2)", [a, P.gerente])).codigo).toBe("23514");   // lo para el sello
    expect((await b.pide(P.gerente, "insert into public.order_events (delivery_id, kind, created_by) values ($1, 'canceled', $2)", [o, P.gerente])).codigo).toBe("23514");
    expect(await corre(martes("10:05"))).toHaveLength(2);
    expect((await mensajes()).map((m) => m.meta.bot.n)).toEqual([1, 1]);
    for (const m of ["10:10", "11:00"]) pasa(await desdeElNavegador(P.chofer, o, "customer_rejected", "x", martes(m)));
    expect(await corre(martes("11:05"))).toEqual([]);
    pasa(await desdeElNavegador(P.chofer, o, "customer_rejected", "x", "2026-12-30T10:00:00-06:00"));
    expect(await corre("2026-12-30T10:05:00-06:00")).toHaveLength(1);
  });

  it("los días apuntados: sin cambios no escribe, y lo viejo se quita solo cuando ya nadie toca la orden", async () => {
    await crea(); await enciende("2026-12-01T07:00:00-06:00", "no_salio");
    const o = await orden({ dia: "2026-12-10" }), sigue = await orden({ dia: "2026-12-10" });
    await corre("2026-12-10T09:00:00-06:00");
    await b.dueno("update public.deliveries set delivery_date = '2027-03-01' where id = $1", [o]);
    await evento(o, "note", "2026-12-16T09:00:00-06:00", "algo");
    const quedan = async (cuando: string) => { await corre(cuando); return (await b.dueno("select delivery_id || ' ' || dia x from public.chat_bot_dias")).map((x) => x.x).sort(); };
    const todo = [o + " 2026-12-10", o + " 2027-03-01", sigue + " 2026-12-10"].sort();
    expect(await quedan("2026-12-18T09:00:00-06:00")).toEqual(todo);
    expect(await quedan("2026-12-18T10:00:00-06:00")).toEqual(todo);
    expect(await quedan("2026-12-24T09:00:00-06:00")).toEqual(todo.filter((x) => x !== o + " 2026-12-10"));
    await b.dueno("update public.deliveries set stage = 'delivered'");
    expect(await quedan("2026-12-24T10:00:00-06:00")).toEqual([]);
  });

  it("tope: diez por minuto en un canal; lo que no cupo no se da por hecho y sale después", async () => {
    await crea(); await enciende(LUNES, "anulada");
    const c = await canal("avisos");
    for (let i = 0; i < 10; i++) expect((await b.uno("select public.chat_bot_publica($1, 'x', '{}') id", [c])).id).not.toBeNull();
    expect((await b.uno("select public.chat_bot_publica($1, 'x', '{}') id", [c])).id).toBeNull();
    await evento(await orden({ stage: "canceled" }), "canceled", martes("10:00"));
    expect(await corre(martes("10:05"))).toEqual([]);
    await b.dueno("update public.chat_mensajes set creado_en = now() - interval '2 minutes' where tipo = 'bot'");
    expect(await corre(martes("10:10"))).toHaveLength(1);
    await b.dueno("update public.chat_conversaciones set archivado_en = now() where id = $1", [c]);
    expect((await b.uno("select public.chat_bot_publica($1, 'x', '{}') id", [c])).id).toBeNull();
  });

  it("nadie se hace pasar por iFloor: lo que manda una persona es suyo aunque copie el nombre y la marca", async () => {
    await crea();
    await b.dueno("update public.chat_ajustes set activo = true");
    await b.dueno("update public.profiles set full_name = 'iFloor' where id = $1", [P.ana]);
    const c = await canal("tienda:GR");
    pasa(await b.pide(P.ana, "select * from public.chat_enviar(p_conv => $1, p_cuerpo => 'soy yo', p_meta => $2)", [c, JSON.stringify({ tipo: "bot", bot: { aviso: "anulada", n: 1 } })]));
    const m = await b.uno("select * from public.chat_mensajes where cuerpo = 'soy yo'");
    expect([m.tipo, m.autor_id, avisoDelBot(m as never)]).toEqual(["normal", P.ana, null]);
    expect((await b.pide(P.ana, "insert into public.chat_mensajes (conversacion_id, autor_nombre, cuerpo, tipo) values ($1, 'iFloor', 'x', 'bot')", [c])).codigo).toBe("42501");
    // En avisos-entregas un gerente no abre mensajes; responde en el hilo.
    await enciende(LUNES, "anulada");
    await evento(await orden({ stage: "canceled" }), "canceled", martes("10:00"));
    const [x] = await corre(martes("10:05"));
    expect((await b.pide(P.gerente, "select * from public.chat_enviar($1, 'hola')", [x.conversacion_id])).codigo).toBe("42501");
    pasa(await b.pide(P.gerente, "select * from public.chat_enviar(p_conv => $1, p_cuerpo => 'lo veo', p_hilo_de => $2)", [x.conversacion_id, x.mensaje_id]));
  });
});
