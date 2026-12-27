import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ensaya } from "../../../scripts/chat/ensayo-441.mjs";
import { type Amr, type BaseDePrueba, CON_CLAVE, type Fila, P, PAPELES_SIN_ADMIN, type Respuesta, SIN_AMR, baseCon441, baseDeHoy, lee441, lee448, lista } from "./pruebas/base-de-prueba";

// La matriz de permisos de iFloor Chat (migración 441), corrida contra un Postgres de verdad en memoria.
// El ensayo con personas será con dos admins: lo que le pasa a quien NO es admin se demuestra aquí.
// Cada prueba parte del mismo punto y se deshace al terminar. Un rechazo se comprueba por su código (42501 = sin
// permiso, 22023 = no válido) y, cuando importa, por su motivo: «dio algún error» no demuestra nada.
// Si un ataque nuevo encuentra algo, su prueba se deja fallando y marcada «AGUJERO:» hasta que se cierre en el SQL.

const TIEMPO = 60_000;
const ENTRAR_COMO: [string, Amr][] = [
  ["[{method: magiclink}]", [{ method: "magiclink", timestamp: 1 }]],
  ["[{method: otp}]", [{ method: "otp", timestamp: 1 }]],
  ['["magiclink"]', ["magiclink"]],
  ['["otp"]', ["otp"]],
  ["contraseña y además otp", [{ method: "password" }, { method: "otp" }]],
];
const ENLACE = ENTRAR_COMO[0][1];
const NADIE = "00000000-0000-4000-8000-00000000dead";

const TABLAS = ["chat_ajustes", "chat_conversaciones", "chat_miembros", "chat_mensajes", "chat_mensajes_versiones", "chat_aviso_aceptado",
  "chat_lecturas_admin", "chat_registro", "chat_puente_omitidos"];
/** Lo que el navegador puede llegar a leer de cada tabla; las que no están, ni eso. */
const LEGIBLES: Record<string, string> = { chat_ajustes: "*", chat_conversaciones: "*", chat_miembros: "conversacion_id, user_id, rol, unido_en", chat_mensajes: "*", chat_aviso_aceptado: "*" };

const niega = (r: Respuesta, motivo?: RegExp) => { expect(r.codigo, r.mensaje || "la base lo dejó pasar").toBe("42501"); if (motivo) expect(r.mensaje).toMatch(motivo); };
const noValido = (r: Respuesta, motivo?: RegExp) => { expect(r.codigo, r.mensaje || "la base lo dejó pasar").toBe("22023"); if (motivo) expect(r.mensaje).toMatch(motivo); };
const pasa = (r: Respuesta): Respuesta => { expect(r.codigo, r.mensaje).toBeNull(); return r; };
const senalados = (r: Respuesta): string[] => pasa(r).filas[0].senal;

/** A quién hay que avisar al teléfono por un envío. Como la ruta: lo pregunta el servidor, y solo si hubo señal (un reintento no la trae). */
const AVISAR = "select public.chat_a_quien_avisar($1) a";
const avisados = async (b: BaseDePrueba, r: Respuesta): Promise<string[]> =>
  senalados(r).length === 0 ? [] : pasa(await b.pide(null, AVISAR, [r.filas[0].mensaje_id], undefined, "service_role")).filas[0].a;

const ENVIAR = "select * from public.chat_enviar($1, $2)";
const ENVIAR_CON_MENCIONES = "select * from public.chat_enviar($1, $2, null, null, false, $3::uuid[])";
const AJUSTAR = "select public.chat_admin_ajustes($1::jsonb)";
const DIRECTO = "select public.chat_abrir_directo($1::uuid[]) as id";
const CREAR = "select public.chat_crear_canal($1, $2, null, $3::uuid[]) as id";
const EDITAR_CANAL = "select public.chat_editar_canal($1, $2::jsonb)";
const MIEMBROS = "select public.chat_miembros_de_canal($1, $2::uuid[], $3::uuid[])";
const ABRIR = "select public.chat_admin_abrir($1)";
const VISTA = "select * from public.chat_admin_mensajes($1)";
const ACCESO = "select * from public.chat_mi_acceso()";
const DEL_184 = "insert into public.chat_messages (from_user, to_user, body) values ($1, $2, $3)";

/** La 441 con la 448 encima, que es como queda la base: nadie tiene que aceptar nada para escribir. */
const baseSinAviso = async (): Promise<BaseDePrueba> => { const b = await baseCon441(); await b.db.exec(lee448()); await b.fija(); return b; };

const cuenta = async (b: BaseDePrueba, desde: string, p: unknown[] = []) => (await b.uno("select count(*)::int n from " + desde, p)).n as number;
const claveDe = (...ids: string[]) => [...ids].sort().join(":");
const convDe = async (b: BaseDePrueba, ...ids: string[]) => (await b.uno("select id from public.chat_conversaciones where clave = $1", [claveDe(...ids)]))?.id as string;
const generalDe = async (b: BaseDePrueba) => (await b.uno("select id from public.chat_conversaciones where es_general")).id as string;

// =====================================================================================================================
describe("lo de hoy no cambia al aplicar la 441", () => {
  const foto = (b: BaseDePrueba) => b.dueno(`
    select 'politica' que, schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') valor from pg_policies
    union all select 'permiso', table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema in ('public', 'realtime')
    union all select 'columna', table_name || '.' || column_name || ' ' || grantee || ' ' || privilege_type from information_schema.column_privileges where table_schema = 'public' and grantee in ('anon', 'authenticated')
    union all select 'funcion', p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'auth', 'realtime')
    union all select 'disparador', tgrelid::regclass || ' ' || tgname from pg_trigger where not tgisinternal
    union all select 'publicacion', schemaname || '.' || tablename from pg_publication_tables
    union all select 'rls', c.oid::regclass || ' ' || c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'realtime') and c.relkind = 'r'
    union all select 'tabla', table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') from information_schema.columns where table_schema = 'public'
    order by 1, 2`);
  const enTexto = (f: Fila[]) => f.map((x) => x.que + ": " + x.valor);

  it("no quita ni cambia ninguna política, permiso, función, tabla ni publicación; de lo existente solo añade el puente y la política del tema privado", async () => {
    const b = await baseDeHoy();
    const antes = enTexto(await foto(b));
    await b.db.exec(lee441());
    const despues = enTexto(await foto(b));
    expect(antes.filter((x) => !despues.includes(x))).toEqual([]);
    const nuevo = despues.filter((x) => !antes.includes(x) && !/^\w+: (public\.)?chat_(?!messages)/.test(x));
    expect(nuevo).toHaveLength(2);
    expect(nuevo[0]).toMatch(/^disparador: (public\.)?chat_messages chat_puente_del_184$/);
    expect(nuevo[1]).toMatch(/^politica: realtime\.messages chat: cada quien escucha su tema SELECT/);
    await b.cierra();
  }, TIEMPO);
});

// =====================================================================================================================
describe("recién aplicada, con los interruptores como nacen", () => {
  let b: BaseDePrueba;
  beforeAll(async () => { b = await baseSinAviso(); }, TIEMPO);
  afterEach(() => b.deshaz());
  afterAll(() => b.cierra());

  it("nace apagada, con la lista del ensayo vacía y la vista de administrador cerrada", async () => {
    expect(await b.uno("select activo, piloto, vista_admin from public.chat_ajustes")).toEqual({ activo: false, piloto: [], vista_admin: false });
  });

  it.each(Object.entries(P))("%s: no ve ninguna conversación, miembro ni mensaje, y su resumen está vacío", async (_quien, uid) => {
    for (const t of ["chat_conversaciones", "chat_mensajes", "chat_miembros"])
      expect(pasa(await b.pide(uid, "select " + LEGIBLES[t] + " from public." + t)).filas).toEqual([]);
    expect(pasa(await b.pide(uid, "select * from public.chat_resumen()")).filas).toEqual([]);
  });

  it.each(Object.entries(P))("%s: no puede aceptar el aviso, enviar ni abrir un directo", async (_quien, uid) => {
    const general = await generalDe(b);
    niega(await b.pide(uid, "select public.chat_aceptar_aviso()"), /no disponible para esta cuenta/);
    niega(await b.pide(uid, ENVIAR, [general, "hola"]), /no disponible para esta cuenta/);
    niega(await b.pide(uid, DIRECTO, [lista(uid === P.ana ? P.beto : P.ana)]), /no disponible para esta cuenta/);
  });

  it("chat_mi_acceso dice que nadie puede; al admin solo le dice que es admin; y dentro de «Cambiar usuario», que no a todo", async () => {
    const no = { puedo: false, aviso_aceptado: true, para_todos: false, soy_admin: false, vista_admin: false };
    for (const uid of [P.ventas, P.chofer, P.bodega, P.gerente, P.oficina, P.baja]) expect(pasa(await b.pide(uid, ACCESO)).filas).toEqual([no]);
    expect(pasa(await b.pide(P.admin, ACCESO)).filas).toEqual([{ ...no, soy_admin: true }]);
    expect(pasa(await b.pide(P.admin, ACCESO, [], ENLACE)).filas).toEqual([{ ...no, aviso_aceptado: false }]);
  });

  it("la vista de administrador está cerrada para el admin, también si enciende su interruptor sin estar en el ensayo", async () => {
    const dm = await convDe(b, P.ana, P.beto);
    for (const sql of [VISTA, ABRIR]) niega(await b.pide(P.admin, sql, [dm]), /no esta encendida/);
    niega(await b.pide(P.admin, "select * from public.chat_admin_conversaciones()"), /no esta encendida/);
    pasa(await b.pide(P.admin, AJUSTAR, ['{"vista_admin":true}']));
    for (const sql of [VISTA, ABRIR]) niega(await b.pide(P.admin, sql, [dm]), /no esta encendida/);
    niega(await b.pide(P.admin, "select * from public.chat_admin_conversaciones()"), /no esta encendida/);
    expect((await b.pide(P.admin, ACCESO)).filas[0].vista_admin).toBe(false);
    expect(await cuenta(b, "public.chat_lecturas_admin")).toBe(0);
  });

  it("el chat de hoy se lee, se escribe y se marca leído igual", async () => {
    expect(pasa(await b.pide(P.ana, "select id from public.chat_messages")).filas).toHaveLength(4);
    expect(pasa(await b.pide(P.beto, "select id from public.chat_messages")).filas).toHaveLength(3);
    expect(pasa(await b.pide(P.caro, "select id from public.chat_messages")).filas).toHaveLength(0);
    pasa(await b.pide(P.ana, DEL_184, [P.ana, P.caro, "desde la burbuja de siempre"]));
    expect(pasa(await b.pide(P.caro, "update public.chat_messages set read_at = now() returning id")).filas).toHaveLength(1);
    niega(await b.pide(P.caro, DEL_184, [P.ana, P.caro, "como otra"]));
    niega(await b.pide(P.caro, "update public.chat_messages set body = 'x'"));
  });

  it("solo un admin, en su propia sesión, lee y cambia los ajustes", async () => {
    expect(pasa(await b.pide(P.admin, "select * from public.chat_ajustes")).filas).toHaveLength(1);
    expect(pasa(await b.pide(P.admin, "select * from public.chat_ajustes", [], ENLACE)).filas).toEqual([]);
    niega(await b.pide(P.admin, AJUSTAR, ['{"activo":true}'], ENLACE), /desde su propia cuenta/);
    pasa(await b.pide(P.admin, AJUSTAR, [JSON.stringify({ piloto: [P.admin, P.admin2] })]));
  });

  describe("la copia del chat de siempre y el puente", () => {
    it("copia todos los mensajes, una vez, con su id, su autor, su texto y su hora", async () => {
      const malos = "public.chat_messages o left join public.chat_mensajes m on m.id = o.id and m.autor_id = o.from_user and m.cuerpo = o.body and m.creado_en = o.created_at where m.id is null";
      expect(await cuenta(b, "public.chat_mensajes")).toBe(4);
      expect(await cuenta(b, malos)).toBe(0);
    });
    it("respeta lo leído: beto quedó en el segundo mensaje, y ana (que no leyó el tercero) en cero", async () => {
      const dm = await convDe(b, P.ana, P.beto);
      const { s } = await b.uno("select seq s from public.chat_mensajes where cuerpo = 'viejo 2'");
      const leido = async (u: string) => (await b.uno("select leido_hasta l from public.chat_miembros where conversacion_id = $1 and user_id = $2", [dm, u])).l;
      expect(await leido(P.beto)).toBe(s);
      expect(Number(await leido(P.ana))).toBe(0);
    });
    it("repetir la copia no trae nada ni gasta números; al encender se pone al día lo leído allí, y nunca retrocede", async () => {
      expect((await b.uno("select public.chat_copiar_del_184() n")).n).toBe(0);
      await b.dueno("update public.chat_messages set read_at = now() where body = 'viejo 3'");
      pasa(await b.pide(P.admin, AJUSTAR, ['{"activo":true}']));
      const dm = await convDe(b, P.ana, P.beto);
      const f = await b.uno("select (select leido_hasta from public.chat_miembros where conversacion_id = $1 and user_id = $2) l, (select seq from public.chat_mensajes where cuerpo = 'viejo 3') s", [dm, P.ana]);
      expect(f.l).toBe(f.s);
      await b.dueno("update public.chat_messages set read_at = null");
      await b.dueno("select public.chat_copiar_del_184()");
      expect((await b.uno("select leido_hasta l from public.chat_miembros where conversacion_id = $1 and user_id = $2", [dm, P.ana])).l).toBe(f.s);
    });
    it("el puente pasa una vez cada mensaje nuevo, abre el directo si no existía, y la copia sigue cuadrando", async () => {
      pasa(await b.pide(P.ana, DEL_184, [P.ana, P.caro, "desde la burbuja de siempre"]));
      const dm = await convDe(b, P.ana, P.caro);
      expect(await b.dueno("select autor_id, conversacion_id from public.chat_mensajes where cuerpo = 'desde la burbuja de siempre'")).toEqual([{ autor_id: P.ana, conversacion_id: dm }]);
      expect(await cuenta(b, "public.chat_miembros where conversacion_id = $1", [dm])).toBe(2);
      expect((await b.uno("select public.chat_copiar_del_184() n")).n).toBe(0);
      expect(await cuenta(b, "public.chat_mensajes where meta ->> 'origen' = '184'")).toBe(await cuenta(b, "public.chat_messages"));
    });
    it("si el puente falla, el chat de siempre guarda igual", async () => {
      await b.dueno("alter table public.chat_mensajes add constraint rompe check (cuerpo <> 'rompe el puente')");
      pasa(await b.pide(P.ana, DEL_184, [P.ana, P.beto, "rompe el puente"]));
      expect(await cuenta(b, "public.chat_messages where body = 'rompe el puente'")).toBe(1);
    });
  });

  describe("el ensayo por personas", () => {
    const ensayo = async (...ids: string[]) => { pasa(await b.pide(P.admin, AJUSTAR, [JSON.stringify({ piloto: ids })])); };
    it("dos admins: ven el canal general y nada ajeno; nadie más ve nada", async () => {
      await ensayo(P.admin, P.admin2);
      expect(pasa(await b.pide(P.admin, "select es_general from public.chat_conversaciones")).filas).toEqual([{ es_general: true }]);
      for (const [, uid] of PAPELES_SIN_ADMIN) {
        expect(pasa(await b.pide(uid, "select * from public.chat_conversaciones")).filas).toEqual([]);
        expect((await b.pide(uid, ACCESO)).filas[0].puedo).toBe(false);
      }
    });
    it("ser admin no basta: un admin fuera de la lista no ve nada", async () => {
      await ensayo(P.admin);
      expect(pasa(await b.pide(P.admin2, "select * from public.chat_conversaciones")).filas).toEqual([]);
      expect((await b.pide(P.admin2, ACCESO)).filas[0].puedo).toBe(false);
    });
    it("no se abre un directo con alguien de fuera; entre los de la lista sí", async () => {
      await ensayo(P.admin, P.admin2);
      noValido(await b.pide(P.admin, DIRECTO, [lista(P.ventas)]), /todavia no usa el chat/);
      pasa(await b.pide(P.admin, DIRECTO, [lista(P.admin2)]));
    });
    it("quien entra en la lista ve el general y sus directos copiados; quien sale deja de leer y de escribir en el acto", async () => {
      await ensayo(P.admin, P.ana, P.beto);
      expect(pasa(await b.pide(P.ana, "select tipo from public.chat_conversaciones order by tipo")).filas.map((f) => f.tipo)).toEqual(["canal", "directo", "directo"]);
      await ensayo(P.admin, P.beto);
      expect(pasa(await b.pide(P.ana, "select * from public.chat_mensajes")).filas).toEqual([]);
      expect(pasa(await b.pide(P.ana, "select * from public.chat_resumen()")).filas).toEqual([]);
      niega(await b.pide(P.ana, ENVIAR, [await generalDe(b), "sigo"]), /no disponible para esta cuenta/);
    });
    it("la señal de un envío al general va solo a la gente del ensayo", async () => {
      await ensayo(P.admin, P.admin2);
      const r = await b.pide(P.admin, ENVIAR_CON_MENCIONES, [await generalDe(b), "hola", lista(P.ventas, P.admin2)]);
      expect(senalados(r).sort()).toEqual([P.admin, P.admin2]);
      expect(await avisados(b, r)).toEqual([P.admin2]);
    });
    it("no se envía a un directo copiado cuya otra persona está de baja", async () => {
      await ensayo(P.ana, P.baja);
      noValido(await b.pide(P.ana, ENVIAR, [await convDe(b, P.ana, P.baja), "hola?"]), /ya no esta/);
    });
    it("una lista con huecos no abre el chat a nadie", async () => {
      pasa(await b.pide(P.admin, AJUSTAR, ['{"piloto":[null]}']));
      expect(pasa(await b.pide(P.ventas, "select * from public.chat_conversaciones")).filas).toEqual([]);
      expect((await b.pide(P.ventas, ACCESO)).filas[0].puedo).toBe(false);
    });
  });
});

// =====================================================================================================================
describe("encendido para todos", () => {
  let b: BaseDePrueba;
  /** privado: admin, admin2 y ana. publico: solo admin. anuncios: admin y los cinco papeles. dm: admin↔admin2. dmCaro: caro↔beto. */
  let general: string, privado: string, publico: string, anuncios: string, dm: string, dmCaro: string;
  let secreto: string, secretoSeq: number, mensajeDm: string, raizAnuncio: string;
  const TODOS = Object.entries(P).filter(([k]) => k !== "baja").map(([, v]) => v);

  beforeAll(async () => {
    b = await baseSinAviso();
    const id = async (uid: string, sql: string, p: unknown[]) => pasa(await b.pide(uid, sql, p)).filas[0];
    pasa(await b.pide(P.admin, AJUSTAR, ['{"activo":true}']));
    // Solo caro aceptó en su día: los demás escriben sin fila, y hay una fila ajena que intentar leer.
    pasa(await b.pide(P.caro, "select public.chat_aceptar_aviso()"));
    general = await generalDe(b);
    privado = (await id(P.admin, CREAR, ["gerencia", true, lista(P.admin2, P.ana)])).id;
    publico = (await id(P.admin, CREAR, ["bodega", false, "{}"])).id;
    anuncios = (await id(P.admin, CREAR, ["anuncios", false, lista(...PAPELES_SIN_ADMIN.map(([, u]) => u))])).id;
    pasa(await b.pide(P.admin, EDITAR_CANAL, [anuncios, '{"solo_admin_publica":true}']));
    dm = (await id(P.admin, DIRECTO, [lista(P.admin2)])).id;
    dmCaro = (await id(P.caro, DIRECTO, [lista(P.beto)])).id;
    const s = await id(P.ana, ENVIAR, [privado, "secreto de gerencia"]);
    secreto = s.mensaje_id; secretoSeq = Number(s.mensaje_seq);
    mensajeDm = (await id(P.admin, ENVIAR, [dm, "entre dos"])).mensaje_id;
    raizAnuncio = (await id(P.admin, ENVIAR, [anuncios, "aviso oficial"])).mensaje_id;
    await id(P.caro, ENVIAR, [dmCaro, "hola beto"]);
    // Que haya algo que robar también en las tablas internas.
    pasa(await b.pide(P.ana, "select public.chat_editar($1, 'secreto corregido')", [secreto]));
    await b.dueno("insert into public.chat_lecturas_admin (admin_id, conversacion_id) values ($1, $2)", [P.admin, dm]);
    await b.dueno("insert into public.chat_puente_omitidos (id, motivo) values (gen_random_uuid(), 'prueba')");
    await b.fija();
  }, TIEMPO);
  afterEach(() => b.deshaz());
  afterAll(() => b.cierra());

  const enciendeVista = async () => { pasa(await b.pide(P.admin, AJUSTAR, ['{"vista_admin":true}'])); };
  const seLee = async (uid: string, conv: string, amr: Amr = CON_CLAVE) => pasa(await b.pide(uid, "select id from public.chat_mensajes where conversacion_id = $1", [conv], amr)).filas.length;

  describe.each(PAPELES_SIN_ADMIN)("papel «%s», que no es admin", (_papel, yo) => {
    it("no crea canales, públicos ni privados", async () => {
      niega(await b.pide(yo, CREAR, ["mio", false, "{}"]), /solo el admin/);
      niega(await b.pide(yo, CREAR, ["mio", true, "{}"]), /solo el admin/);
    });
    it("no edita canales ni cambia miembros, tampoco donde es miembro", async () => {
      for (const c of [general, privado, publico, anuncios]) {
        niega(await b.pide(yo, EDITAR_CANAL, [c, '{"solo_admin_publica":false}']), /solo el admin/);
        niega(await b.pide(yo, MIEMBROS, [c, lista(yo), "{}"]), /solo el admin/);
      }
    });
    it("no lee ni cambia los ajustes", async () => {
      expect(pasa(await b.pide(yo, "select * from public.chat_ajustes")).filas).toEqual([]);
      niega(await b.pide(yo, AJUSTAR, ['{"vista_admin":true}']), /solo el admin/);
      niega(await b.pide(yo, AJUSTAR, ["{}"]), /solo el admin/);
    });
    it("no entra a la vista de administrador, ni encendida", async () => {
      await enciendeVista();
      niega(await b.pide(yo, "select * from public.chat_admin_conversaciones()"), /solo el admin/);
      for (const sql of [VISTA, ABRIR]) niega(await b.pide(yo, sql, [dm]), /solo el admin/);
      expect((await b.pide(yo, ACCESO)).filas[0]).toMatchObject({ puedo: true, soy_admin: false, vista_admin: false });
    });
    it("no lee un privado ni un directo ajeno por ninguna tabla, ni sabiendo los ids", async () => {
      for (const c of [privado, dm]) {
        expect(pasa(await b.pide(yo, "select * from public.chat_conversaciones where id = $1", [c])).filas).toEqual([]);
        expect(pasa(await b.pide(yo, "select user_id from public.chat_miembros where conversacion_id = $1", [c])).filas).toEqual([]);
        expect(await seLee(yo, c)).toBe(0);
      }
      for (const m of [secreto, mensajeDm]) expect(pasa(await b.pide(yo, "select * from public.chat_mensajes where id = $1", [m])).filas).toEqual([]);
      expect(pasa(await b.pide(yo, "select * from public.chat_mensajes where cuerpo ilike '%secreto%' or cuerpo ilike '%entre dos%'")).filas).toEqual([]);
      expect(pasa(await b.pide(yo, "select conversacion_id c from public.chat_resumen()")).filas.map((f) => f.c)).not.toEqual(expect.arrayContaining([privado]));
      expect(pasa(await b.pide(yo, "select conversacion_id c from public.chat_resumen()")).filas.map((f) => f.c)).not.toContain(dm);
    });
    it("de las tablas internas no lee nada, y de los avisos aceptados solo el suyo", async () => {
      for (const t of TABLAS.filter((x) => !LEGIBLES[x])) niega(await b.pide(yo, "select * from public." + t), /permission denied/);
      expect(pasa(await b.pide(yo, "select user_id from public.chat_aviso_aceptado")).filas).toEqual([]);
      pasa(await b.pide(yo, "select public.chat_aceptar_aviso()"));
      expect(pasa(await b.pide(yo, "select user_id from public.chat_aviso_aceptado")).filas).toEqual([{ user_id: yo }]);
    });
    it("no edita ni borra mensajes de otro, sea o no miembro", async () => {
      for (const m of [secreto, mensajeDm, raizAnuncio]) niega(await b.pide(yo, "select public.chat_editar($1, 'cambiado')", [m]), /solo el autor/);
      niega(await b.pide(yo, "select public.chat_borrar($1)", [raizAnuncio]), /no puedes borrar/);
      for (const m of [secreto, mensajeDm]) expect(pasa(await b.pide(yo, "select public.chat_borrar($1) x", [m])).filas).toEqual([{ x: [] }]);
      expect(await cuenta(b, "public.chat_mensajes where borrado_en is not null or cuerpo = 'cambiado'")).toBe(0);
    });
    it("no escribe en un canal de anuncios; sí responde en hilo, pero sin colarse con «también al canal»", async () => {
      niega(await b.pide(yo, ENVIAR, [anuncios, "yo también"]), /aqui solo escribe el admin/);
      pasa(await b.pide(yo, "select * from public.chat_enviar($1, 'respondo', null, $2)", [anuncios, raizAnuncio]));
      niega(await b.pide(yo, "select * from public.chat_enviar($1, 'me cuelo', null, $2, true)", [anuncios, raizAnuncio]), /aqui solo escribe el admin/);
    });
    it("no escribe ni entra en un privado ajeno; en un público escribe solo después de unirse", async () => {
      niega(await b.pide(yo, ENVIAR, [privado, "me cuelo"]), /no eres miembro/);
      niega(await b.pide(yo, ENVIAR, [dm, "me cuelo"]), /no eres miembro/);
      niega(await b.pide(yo, "select public.chat_unirse($1)", [privado]), /canal publico/);
      niega(await b.pide(yo, "select public.chat_unirse($1)", [dm]), /canal publico/);
      niega(await b.pide(yo, ENVIAR, [publico, "hola"]), /no eres miembro/);
      pasa(await b.pide(yo, "select public.chat_unirse($1)", [publico]));
      pasa(await b.pide(yo, ENVIAR, [publico, "hola"]));
    });
    it("sin haber aceptado ningún aviso publica: envía, edita, abre directos y entra en canales, y no queda como si lo hubiera aceptado", async () => {
      const mio = pasa(await b.pide(yo, ENVIAR, [general, "antes"])).filas[0].mensaje_id;
      pasa(await b.pide(yo, "select public.chat_editar($1, 'texto nuevo')", [mio]));
      pasa(await b.pide(yo, DIRECTO, [lista(P.beto)]));
      pasa(await b.pide(yo, "select public.chat_unirse($1)", [publico]));
      expect(await cuenta(b, "public.chat_aviso_aceptado where user_id = $1", [yo])).toBe(0);
    });
    it("no avisa a todo el canal general", async () => {
      niega(await b.pide(yo, "select * from public.chat_enviar($1, 'todos', null, null, false, '{}', 'canal')", [general]), yo === P.gerente ? /solo el admin avisa/ : /no puedes avisar/);
    });
    it("sí usa lo suyo: lee y escribe en el general, abre un directo, edita y borra su mensaje", async () => {
      const m = pasa(await b.pide(yo, ENVIAR, [general, "buenos días"])).filas[0].mensaje_id;
      expect(await seLee(yo, general)).toBe(1);
      pasa(await b.pide(yo, "select public.chat_editar($1, 'buenas tardes')", [m]));
      pasa(await b.pide(yo, "select public.chat_borrar($1)", [m]));
      expect(await seLee(yo, general)).toBe(0);
      pasa(await b.pide(yo, DIRECTO, [lista(P.beto)]));
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("quien deja de estar", () => {
    it("ex miembro: al quitarla del privado deja de leer, de ver que existe, de escribir, de editar y de borrar lo suyo allí", async () => {
      expect(await seLee(P.ana, privado)).toBe(1);
      pasa(await b.pide(P.admin, MIEMBROS, [privado, "{}", lista(P.ana)]));
      expect(await seLee(P.ana, privado)).toBe(0);
      expect(pasa(await b.pide(P.ana, "select * from public.chat_conversaciones where id = $1", [privado])).filas).toEqual([]);
      niega(await b.pide(P.ana, ENVIAR, [privado, "sigo"]), /no eres miembro/);
      niega(await b.pide(P.ana, "select public.chat_editar($1, 'cambio')", [secreto]), /no eres miembro/);
      pasa(await b.pide(P.ana, "select public.chat_borrar($1)", [secreto]));
      expect(await cuenta(b, "public.chat_mensajes where borrado_en is not null")).toBe(0);
      expect(senalados(await b.pide(P.admin, ENVIAR, [privado, "ya sin ana"]))).not.toContain(P.ana);
    });
    it("un canal que pasa de público a privado: quien no era miembro deja de leerlo en el acto y ya no puede entrar", async () => {
      pasa(await b.pide(P.admin, ENVIAR, [publico, "a la vista"]));
      expect(await seLee(P.ventas, publico)).toBe(1);
      pasa(await b.pide(P.admin, EDITAR_CANAL, [publico, '{"privado":true}']));
      expect(await seLee(P.ventas, publico)).toBe(0);
      niega(await b.pide(P.ventas, "select public.chat_unirse($1)", [publico]), /canal publico/);
    });
    it("persona de baja: no lee, no escribe, no cambia nada, y no sale en «senal» ni en «avisar»", async () => {
      const grupo = pasa(await b.pide(P.caro, DIRECTO, [lista(P.beto, P.chofer, P.ventas)])).filas[0].id;
      await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.chofer]);
      for (const t of ["chat_conversaciones", "chat_miembros", "chat_mensajes", "chat_ajustes"]) expect(pasa(await b.pide(P.chofer, "select " + LEGIBLES[t] + " from public." + t)).filas).toEqual([]);
      niega(await b.pide(P.chofer, ENVIAR, [grupo, "sigo"]), /no disponible para esta cuenta/);
      niega(await b.pide(P.chofer, "select public.chat_marcar_leido($1, 1)", [grupo]), /no disponible para esta cuenta/);
      const r = await b.pide(P.caro, ENVIAR_CON_MENCIONES, [grupo, "hola grupo", lista(P.chofer)]);
      expect(senalados(r).sort()).toEqual([P.caro, P.beto, P.ventas].sort());
      expect((await avisados(b, r)).sort()).toEqual([P.beto, P.ventas].sort());
    });
    it("a un directo cuya otra persona se dio de baja no se envía, ni se abre uno nuevo con ella", async () => {
      await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.beto]);
      noValido(await b.pide(P.caro, ENVIAR, [dmCaro, "sigues?"]), /ya no esta/);
      noValido(await b.pide(P.caro, DIRECTO, [lista(P.beto)]), /ya no esta/);
    });
    it("quien deja de ser admin pierde al momento la vista, los ajustes, los canales y el escribir (o editar) en anuncios", async () => {
      await enciendeVista();
      await b.dueno("update public.profiles set role = 'sales' where id = $1", [P.admin]);
      for (const sql of [VISTA, ABRIR]) niega(await b.pide(P.admin, sql, [dmCaro]), /solo el admin/);
      niega(await b.pide(P.admin, AJUSTAR, ["{}"]), /solo el admin/);
      niega(await b.pide(P.admin, CREAR, ["otro", false, "{}"]), /solo el admin/);
      niega(await b.pide(P.admin, MIEMBROS, [privado, lista(P.beto), "{}"]), /solo el admin/);
      niega(await b.pide(P.admin, ENVIAR, [anuncios, "otra cosa"]), /aqui solo escribe el admin/);
      niega(await b.pide(P.admin, "select public.chat_editar($1, 'aviso cambiado')", [raizAnuncio]), /aqui solo escribe el admin/);
    });
    it("un admin dado de baja: ni vista de administrador ni ajustes", async () => {
      await enciendeVista();
      await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.admin2]);
      niega(await b.pide(P.admin2, "select * from public.chat_admin_conversaciones()"), /solo el admin/);
      niega(await b.pide(P.admin2, AJUSTAR, ['{"activo":false}']), /solo el admin/);
    });
    it("persona nueva en la empresa: se une al general (lo hace la pantalla al abrir el chat) y escribe, sin aceptar nada", async () => {
      await b.dueno("insert into public.profiles (id, full_name, role) values ($1, 'Persona Nueva', 'warehouse')", [NADIE]);
      niega(await b.pide(NADIE, ENVIAR, [general, "hola"]), /no eres miembro/);
      pasa(await b.pide(NADIE, "select public.chat_unirse($1)", [general]));
      pasa(await b.pide(NADIE, ENVIAR, [general, "hola"]));
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe.each(ENTRAR_COMO)("dentro de «Cambiar usuario», con amr %s", (_nombre, amr) => {
    it.each([["quien no es admin", P.caro], ["un admin", P.admin]])("%s no lee nada: tablas, resumen ni acceso", async (_q, uid) => {
      for (const t of ["chat_conversaciones", "chat_miembros", "chat_mensajes", "chat_ajustes"]) expect(pasa(await b.pide(uid, "select " + LEGIBLES[t] + " from public." + t, [], amr)).filas).toEqual([]);
      expect(pasa(await b.pide(uid, "select * from public.chat_resumen()", [], amr)).filas).toEqual([]);
      expect(pasa(await b.pide(uid, ACCESO, [], amr)).filas[0]).toMatchObject({ puedo: false, soy_admin: false, vista_admin: false });
    });
    it.each([["quien no es admin", P.caro], ["un admin", P.admin]])("%s no escribe, no marca leído, no cambia preferencias ni usa ninguna función", async (_q, uid) => {
      const propia = uid === P.caro ? dmCaro : dm, cerrado = /sesion de otra persona/;
      niega(await b.pide(uid, "select public.chat_aceptar_aviso()", [], amr), cerrado);
      niega(await b.pide(uid, ENVIAR, [propia, "como otra persona"], amr), cerrado);
      niega(await b.pide(uid, "select public.chat_editar($1, 'x')", [mensajeDm], amr), cerrado);
      niega(await b.pide(uid, "select public.chat_borrar($1)", [mensajeDm], amr), cerrado);
      niega(await b.pide(uid, "select public.chat_marcar_leido($1, 999)", [propia], amr), cerrado);
      niega(await b.pide(uid, "select public.chat_marcar_no_leido($1, 1)", [propia], amr), cerrado);
      niega(await b.pide(uid, "select public.chat_mis_preferencias($1, '{\"silenciado\":true}')", [propia], amr), cerrado);
      niega(await b.pide(uid, DIRECTO, [lista(P.ventas)], amr), cerrado);
      niega(await b.pide(uid, "select public.chat_unirse($1)", [publico], amr), cerrado);
      niega(await b.pide(uid, "select public.chat_salir($1)", [publico], amr), cerrado);
      niega(await b.pide(uid, CREAR, ["otro", false, "{}"], amr), cerrado);
      niega(await b.pide(uid, EDITAR_CANAL, [publico, "{}"], amr), cerrado);
      niega(await b.pide(uid, MIEMBROS, [publico, "{}", "{}"], amr), cerrado);
    });
    it("un admin no toca los ajustes ni entra a la vista de administrador, aunque esté encendida", async () => {
      await enciendeVista();
      niega(await b.pide(P.admin, AJUSTAR, ['{"activo":false}'], amr), /desde su propia cuenta/);
      for (const sql of [VISTA, ABRIR]) niega(await b.pide(P.admin, sql, [dmCaro], amr), /desde su propia cuenta/);
      niega(await b.pide(P.admin, "select * from public.chat_admin_conversaciones()", [], amr), /desde su propia cuenta/);
    });
  });

  it.each([
    ["contraseña", [{ method: "password" }]], ["contraseña con su hora", [{ method: "password", timestamp: 1 }]], ["contraseña y segundo factor", [{ method: "password" }, { method: "totp" }]],
    ["contraseña en formato corto", ["password"]], ["«olvidé mi contraseña»", [{ method: "recovery" }]],
  ])("sesión propia (%s): el chat está abierto", async (_n, amr) => {
    expect(await seLee(P.caro, dmCaro, amr)).toBe(1);
    pasa(await b.pide(P.caro, ENVIAR, [dmCaro, "soy yo"], amr));
  });
  describe.each<[string, Amr]>([["sin «amr»", SIN_AMR], ["«amr» vacío", []], ["«amr» nulo", null], ["«amr» que es un texto", "password"], ["«amr» que es un objeto", { method: "password" }],
    ["[{}]", [{}]], ["[null]", [null]], ["[{method: null}]", [{ method: null }]], ['[""]', [""]], ['[{method: ""}]', [{ method: "" }]], ["contraseña y una entrada sin método", [{ method: "password" }, {}]]])(
    "un token que no dice cómo se abrió la sesión (%s) se trata como ajeno", (_n, amr) => {
      it("no lee nada, ni escucha su tema", async () => {
        for (const t of ["chat_conversaciones", "chat_miembros", "chat_mensajes", "chat_aviso_aceptado"]) expect(pasa(await b.pide(P.caro, "select " + LEGIBLES[t] + " from public." + t, [], amr)).filas).toEqual([]);
        expect(pasa(await b.pide(P.caro, "select * from public.chat_resumen()", [], amr)).filas).toEqual([]);
        await b.dueno("insert into realtime.messages (topic, extension, payload) values ($1, 'broadcast', '{}')", ["chat:u:" + P.caro]);
        expect(pasa(await b.pide(P.caro, "select 1 from realtime.messages", [], amr, "authenticated", "chat:u:" + P.caro)).filas).toEqual([]);
      });
      it("no escribe ni marca leído", async () => {
        niega(await b.pide(P.caro, ENVIAR, [dmCaro, "x"], amr), /sesion de otra persona/);
        niega(await b.pide(P.caro, "select public.chat_marcar_leido($1, 1)", [dmCaro], amr), /sesion de otra persona/);
      });
      it("un admin no lee ni cambia los ajustes, ni entra a la vista de administrador", async () => {
        await enciendeVista();
        expect(pasa(await b.pide(P.admin, "select * from public.chat_ajustes", [], amr)).filas).toEqual([]);
        niega(await b.pide(P.admin, AJUSTAR, ['{"activo":false}'], amr), /desde su propia cuenta/);
        for (const sql of [VISTA, ABRIR]) niega(await b.pide(P.admin, sql, [dmCaro], amr), /desde su propia cuenta/);
        niega(await b.pide(P.admin, "select * from public.chat_admin_conversaciones()", [], amr), /desde su propia cuenta/);
      });
    });

  // -------------------------------------------------------------------------------------------------------------------
  describe("anónimo y escritura directa", () => {
    it("anónimo: no lee ninguna tabla ni ejecuta ninguna función del chat", async () => {
      for (const t of TABLAS) niega(await b.pide(null, "select * from public." + t, [], undefined, "anon"), /permission denied/);
      expect(await b.dueno("select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'chat\\_%' and has_function_privilege('anon', p.oid, 'execute')")).toEqual([]);
    });
    it("un rol authenticated sin persona dentro tampoco lee nada", async () => {
      for (const [t, c] of Object.entries(LEGIBLES)) expect(pasa(await b.pide(null, "select " + c + " from public." + t)).filas).toEqual([]);
    });
    it.each(TABLAS)("%s: nadie inserta, cambia ni borra filas directamente, ni un admin", async (t) => {
      const col = (await b.uno("select column_name c from information_schema.columns where table_schema = 'public' and table_name = $1 and is_identity = 'NO' order by ordinal_position limit 1", [t])).c;
      for (const uid of [P.ana, P.admin]) {
        niega(await b.pide(uid, "insert into public." + t + " default values"), /permission denied/);
        niega(await b.pide(uid, "update public." + t + " set " + col + " = " + col), /permission denied/);
        niega(await b.pide(uid, "delete from public." + t), /permission denied/);
        niega(await b.pide(uid, "truncate public." + t + " cascade"), /permission denied/);
      }
    });
    it("nadie se mete a sí mismo en un privado escribiendo en chat_miembros", async () => {
      niega(await b.pide(P.beto, "insert into public.chat_miembros (conversacion_id, user_id) values ($1, $2)", [privado, P.beto]), /permission denied/);
    });
    it("la lista exacta de funciones que el navegador puede ejecutar es esta", async () => {
      const f = await b.dueno("select p.proname n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'chat\\_%' and has_function_privilege('authenticated', p.oid, 'execute') order by 1");
      expect(f.map((x) => x.n)).toEqual(["chat_abrir_directo", "chat_aceptar_aviso", "chat_admin_abrir", "chat_admin_ajustes", "chat_admin_conversaciones", "chat_admin_mensajes", "chat_admin_real",
        "chat_borrar", "chat_crear_canal", "chat_editar", "chat_editar_canal", "chat_enviar", "chat_es_miembro", "chat_legibles", "chat_marcar_leido", "chat_marcar_no_leido",
        "chat_mi_acceso", "chat_miembros_de_canal", "chat_mis_preferencias", "chat_resumen", "chat_salir", "chat_sesion_propia", "chat_unirse"]);
    });
    it("las internas, llamadas desde el navegador, dan permiso denegado", async () => {
      niega(await b.pide(P.ana, "select public.chat_copiar_del_184()"), /permission denied/);
      niega(await b.pide(P.ana, "select public.chat_puede_usar($1)", [P.beto]), /permission denied/);
      niega(await b.pide(P.ana, "select public.chat_adjuntar_interno($1, $1, $1, '[]'::jsonb)", [P.ana]), /permission denied/);
      niega(await b.pide(P.ana, "select public.chat_apunta($1, null, 'x')", [P.ana]), /permission denied/);
      niega(await b.pide(P.ana, "select public.chat_exige_escritor()"), /permission denied/);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("conversaciones", () => {
    it("un canal público lo lee cualquiera; un miembro ve quién está en lo que puede leer", async () => {
      pasa(await b.pide(P.admin, ENVIAR, [publico, "hola"]));
      expect(await seLee(P.beto, publico)).toBe(1);
      expect(pasa(await b.pide(P.ana, "select user_id from public.chat_miembros where conversacion_id = $1", [privado])).filas).toHaveLength(3);
    });
    it("el mismo directo, abierto desde los dos lados, es la misma conversación, y un tercero no lo lee", async () => {
      expect(pasa(await b.pide(P.beto, DIRECTO, [lista(P.caro)])).filas[0].id).toBe(dmCaro);
      expect(await seLee(P.ana, dmCaro)).toBe(0);
    });
    it("el admin, en su chat normal, no ve directos ajenos ni en la tabla ni en su resumen", async () => {
      expect(await seLee(P.admin, dmCaro)).toBe(0);
      expect(pasa(await b.pide(P.admin, "select conversacion_id c from public.chat_resumen()")).filas.map((f) => f.c)).not.toContain(dmCaro);
    });
    it("un directo es de 2 a 9 personas; uno de seis se abre", async () => {
      pasa(await b.pide(P.caro, DIRECTO, [lista(P.ana, P.beto, P.chofer, P.admin, P.admin2)]));
      noValido(await b.pide(P.caro, DIRECTO, ["{}"]), /de 2 a 9/);
      noValido(await b.pide(P.caro, DIRECTO, [lista(P.caro)]), /de 2 a 9/);
      noValido(await b.pide(P.caro, DIRECTO, [lista(...TODOS)]), /de 2 a 9/);
      noValido(await b.pide(P.caro, DIRECTO, [lista(NADIE)]), /no existe/);
    });
    it("nombre de canal no válido o repetido: rechazado", async () => {
      expect((await b.pide(P.admin, CREAR, ["Mal Nombre", false, "{}"])).codigo).toBe("23514");
      expect((await b.pide(P.admin, CREAR, ["otro\n", false, "{}"])).codigo).toBe("23514");
      expect((await b.pide(P.admin, CREAR, ["bodega", false, "{}"])).codigo).toBe("23505");
    });
    it("el general no se archiva, no se hace privado, y de él no se sale; de un directo tampoco", async () => {
      noValido(await b.pide(P.admin, EDITAR_CANAL, [general, '{"privado":true}']), /canal general/);
      noValido(await b.pide(P.admin, EDITAR_CANAL, [general, '{"archivado":true}']), /canal general/);
      noValido(await b.pide(P.ana, "select public.chat_salir($1)", [general]), /no se sale/);
      noValido(await b.pide(P.caro, "select public.chat_salir($1)", [dmCaro]), /no se sale/);
      pasa(await b.pide(P.admin, MIEMBROS, [general, "{}", lista(P.ana)]));
      expect(await cuenta(b, "public.chat_miembros where conversacion_id = $1 and user_id = $2", [general, P.ana])).toBe(1);
    });
    it("las funciones de canales no sirven para tocar un directo", async () => {
      noValido(await b.pide(P.admin, EDITAR_CANAL, [dmCaro, '{"privado":false}']), /no encontrado/);
      noValido(await b.pide(P.admin, MIEMBROS, [dmCaro, lista(P.admin), "{}"]), /no encontrado/);
    });
    it("archivado: ya no se escribe, se edita ni se borra", async () => {
      pasa(await b.pide(P.admin, EDITAR_CANAL, [privado, '{"archivado":true}']));
      noValido(await b.pide(P.ana, ENVIAR, [privado, "x"]), /archivada/);
      noValido(await b.pide(P.ana, "select public.chat_editar($1, 'x')", [secreto]), /archivada/);
      noValido(await b.pide(P.ana, "select public.chat_borrar($1)", [secreto]), /archivada/);
    });
    it("un admin que no es miembro de un privado no lo toca con la vista apagada; con ella encendida sí, y queda apuntado", async () => {
      const c = pasa(await b.pide(P.admin, CREAR, ["direccion", true, "{}"])).filas[0].id;
      niega(await b.pide(P.admin2, MIEMBROS, [c, lista(P.admin2), "{}"]), /no esta encendida/);
      niega(await b.pide(P.admin2, EDITAR_CANAL, [c, '{"privado":false}']), /no esta encendida/);
      await enciendeVista();
      pasa(await b.pide(P.admin2, MIEMBROS, [c, lista(P.admin2), "{}"]));
      expect(await cuenta(b, "public.chat_lecturas_admin where admin_id = $1 and conversacion_id = $2", [P.admin2, c])).toBe(1);
      expect(await b.uno("select actor_id, detalle -> 'admin_no_miembro' ajeno, detalle -> 'puestos' puestos from public.chat_registro where conversacion_id = $1 order by id desc limit 1", [c]))
        .toEqual({ actor_id: P.admin2, ajeno: true, puestos: [P.admin2] });
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("quién recibe la señal y a quién se avisa al teléfono", () => {
    it("directo: la señal a los dos, el aviso solo al otro", async () => {
      const r = await b.pide(P.caro, ENVIAR, [dmCaro, "hola"]);
      expect(senalados(r).sort()).toEqual([P.beto, P.caro].sort());
      expect(await avisados(b, r)).toEqual([P.beto]);
    });
    it("canal sin mención: señal a los miembros, aviso a nadie", async () => {
      const r = await b.pide(P.ana, ENVIAR, [privado, "sin nombres"]);
      expect(senalados(r).sort()).toEqual([P.admin, P.admin2, P.ana].sort());
      expect(await avisados(b, r)).toEqual([]);
    });
    it("mención: avisa a quien es miembro; a quien no lo es, ni aviso, ni señal, ni se guarda; y nunca al autor", async () => {
      const r = await b.pide(P.ana, ENVIAR_CON_MENCIONES, [privado, "miren", lista(P.admin, P.beto, P.ana)]);
      expect(await avisados(b, r)).toEqual([P.admin]);
      expect(senalados(r)).not.toContain(P.beto);
      expect((await b.uno("select menciones m from public.chat_mensajes where id = $1", [r.filas[0].mensaje_id])).m).toEqual([P.admin]);
    });
    it("al editar tampoco se guardan menciones de gente de fuera", async () => {
      pasa(await b.pide(P.ana, "select public.chat_editar($1, 'mira', $2::uuid[])", [secreto, lista(P.beto, P.admin2)]));
      expect((await b.uno("select menciones m from public.chat_mensajes where id = $1", [secreto])).m).toEqual([P.admin2]);
    });
    it("conversación silenciada: la mención no suena, la señal sí llega", async () => {
      pasa(await b.pide(P.admin, "select public.chat_mis_preferencias($1, '{\"silenciado\":true}')", [privado]));
      const r = await b.pide(P.ana, ENVIAR_CON_MENCIONES, [privado, "mira", lista(P.admin)]);
      expect(await avisados(b, r)).toEqual([]);
      expect(senalados(r)).toContain(P.admin);
    });
    it("un admin que no es miembro no aparece nunca, ni mencionado, ni con la vista encendida", async () => {
      await enciendeVista();
      const r = await b.pide(P.caro, ENVIAR_CON_MENCIONES, [dmCaro, "privado", lista(P.admin, P.admin2)]);
      expect([...senalados(r), ...(await avisados(b, r))]).not.toEqual(expect.arrayContaining([P.admin]));
      expect([...senalados(r), ...(await avisados(b, r))]).not.toEqual(expect.arrayContaining([P.admin2]));
    });
    it("avisar a todo el canal: el gerente puede fuera del general, y avisa a todos menos a sí mismo", async () => {
      pasa(await b.pide(P.admin, MIEMBROS, [publico, lista(P.gerente, P.ventas), "{}"]));
      const r = await b.pide(P.gerente, "select * from public.chat_enviar($1, 'todos', null, null, false, '{}', 'canal')", [publico]);
      expect((await avisados(b, r)).sort()).toEqual([P.admin, P.ventas].sort());
      niega(await b.pide(P.ventas, "select * from public.chat_enviar($1, 'todos', null, null, false, '{}', 'canal')", [publico]), /no puedes avisar/);
    });
    it("reintentar el mismo envío no duplica ni vuelve a avisar", async () => {
      const conId = "select * from public.chat_enviar($1, 'una vez', $2)";
      const uno = await b.pide(P.caro, conId, [dmCaro, NADIE]), dos = await b.pide(P.caro, conId, [dmCaro, NADIE]);
      expect(pasa(dos).filas[0].mensaje_seq).toBe(pasa(uno).filas[0].mensaje_seq);
      expect([...senalados(dos), ...(await avisados(b, dos))]).toEqual([]);
      expect(await cuenta(b, "public.chat_mensajes where cuerpo = 'una vez'")).toBe(1);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("tiempo real: un tema privado por persona", () => {
    const escucha = async (uid: string, tema: string, amr: Amr = CON_CLAVE, extension = "broadcast") => {
      await b.dueno("insert into realtime.messages (topic, extension, payload) values ($1, $2, '{}')", [tema, extension]);
      return pasa(await b.pide(uid, "select 1 from realtime.messages where topic = $1", [tema], amr, "authenticated", tema)).filas.length;
    };
    it("cada quien abre el suyo y nadie el de otro, tampoco un admin", async () => {
      expect(await escucha(P.ana, "chat:u:" + P.ana)).toBe(1);
      expect(await escucha(P.ana, "chat:u:" + P.beto)).toBe(0);
      expect(await escucha(P.admin, "chat:u:" + P.beto)).toBe(0);
    });
    it("ni comodines, ni otros temas, ni presencia", async () => {
      for (const t of ["chat:u:", "chat:u:%", "chat:" + privado, "chat:u:" + P.ana + ":x"]) expect(await escucha(P.ana, t)).toBe(0);
      expect(await escucha(P.beto, "chat:u:" + P.beto, CON_CLAVE, "presence")).toBe(0);
    });
    it.each(ENTRAR_COMO)("dentro de «Cambiar usuario» (%s) no se abre ni el propio", async (_n, amr) => {
      expect(await escucha(P.ana, "chat:u:" + P.ana, amr)).toBe(0);
    });
    it("el navegador no puede emitir, ni al suyo ni al de otro", async () => {
      for (const u of [P.ana, P.beto]) niega(await b.pide(P.ana, "insert into realtime.messages (topic, extension, payload) values ($1, 'broadcast', '{}')", ["chat:u:" + u], CON_CLAVE, "authenticated", "chat:u:" + u), /row-level security/);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("la vista de administrador", () => {
    it("quien no es admin no la enciende; un admin sí, y entonces se la ofrece solo a los admins", async () => {
      niega(await b.pide(P.ana, AJUSTAR, ['{"vista_admin":true}']), /solo el admin/);
      niega(await b.pide(P.admin, VISTA, [dmCaro]), /no esta encendida/);
      await enciendeVista();
      expect((await b.pide(P.admin, ACCESO)).filas[0].vista_admin).toBe(true);
      expect((await b.pide(P.gerente, ACCESO)).filas[0].vista_admin).toBe(false);
    });
    it("lee un directo ajeno sin marcarlo leído, sin hacerse miembro, y deja una fila de rastro por día", async () => {
      await enciendeVista();
      const antes = await b.dueno("select user_id, leido_hasta from public.chat_miembros order by 1, 2");
      for (let i = 0; i < 2; i++) { // abrir dos veces el mismo día: una sola fila
        pasa(await b.pide(P.admin, ABRIR, [dmCaro]));
        expect(pasa(await b.pide(P.admin, VISTA, [dmCaro])).filas).toHaveLength(1);
      }
      expect(await b.dueno("select user_id, leido_hasta from public.chat_miembros order by 1, 2")).toEqual(antes);
      expect(await b.dueno("select admin_id from public.chat_lecturas_admin where conversacion_id = $1", [dmCaro])).toEqual([{ admin_id: P.admin }]);
      await b.dueno("update public.chat_lecturas_admin set dia = dia - 1 where conversacion_id = $1", [dmCaro]);
      expect((await b.pide(P.admin, VISTA, [dmCaro])).codigo, "el rastro de ayer no vale hoy").toBe("55000");
      pasa(await b.pide(P.admin, ABRIR, [dmCaro]));
      pasa(await b.pide(P.admin, VISTA, [dmCaro]));
      expect(await cuenta(b, "public.chat_lecturas_admin where conversacion_id = $1", [dmCaro])).toBe(2);
    });
    it("sin abrir antes no contesta, y no deja rastro; lo que abrió otro admin, u otra conversación, no vale", async () => {
      await enciendeVista();
      const cerrada = { codigo: "55000", filas: [], mensaje: "chat: abre primero la conversacion" };
      expect(await b.pide(P.admin, VISTA, [dmCaro])).toEqual(cerrada);
      expect(await cuenta(b, "public.chat_lecturas_admin where conversacion_id = $1", [dmCaro])).toBe(0);
      pasa(await b.pide(P.admin2, ABRIR, [dmCaro]));
      pasa(await b.pide(P.admin, ABRIR, [privado]));
      expect(await b.pide(P.admin, VISTA, [dmCaro])).toEqual(cerrada);
    });
    it("abrir una conversación que no existe falla y no deja rastro", async () => {
      await enciendeVista();
      const antes = await cuenta(b, "public.chat_lecturas_admin");
      noValido(await b.pide(P.admin, ABRIR, [NADIE]), /no encontrada/);
      expect(await cuenta(b, "public.chat_lecturas_admin")).toBe(antes);
    });
    it("enseña lo antiguo (copiado del chat de siempre) y lo borrado, con cuántas versiones tuvo", async () => {
      await enciendeVista();
      const vieja = await convDe(b, P.ana, P.beto);
      pasa(await b.pide(P.admin, ABRIR, [vieja]));
      expect(pasa(await b.pide(P.admin, VISTA, [vieja])).filas).toHaveLength(3);
      pasa(await b.pide(P.ana, "select public.chat_borrar($1)", [secreto]));
      pasa(await b.pide(P.admin2, ABRIR, [privado]));
      const f = pasa(await b.pide(P.admin2, VISTA, [privado])).filas;
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({ cuerpo: "secreto corregido", versiones: 1 });
      expect(f[0].borrado_en).not.toBeNull();
    });
    it("si el chat no está encendido para ese admin, la vista tampoco", async () => {
      pasa(await b.pide(P.admin, AJUSTAR, [JSON.stringify({ activo: false, piloto: [P.admin], vista_admin: true })]));
      pasa(await b.pide(P.admin, ABRIR, [dmCaro]));
      pasa(await b.pide(P.admin, VISTA, [dmCaro]));
      for (const sql of [VISTA, ABRIR]) niega(await b.pide(P.admin2, sql, [dmCaro]), /no esta encendida/);
    });
    it("cada cambio de los ajustes queda en el registro, con quién lo hizo", async () => {
      await enciendeVista();
      expect(await b.uno("select actor_id, accion, detalle #> '{antes,vista_admin}' antes, detalle #> '{despues,vista_admin}' despues from public.chat_registro order by id desc limit 1"))
        .toEqual({ actor_id: P.admin, accion: "ajustes", antes: false, despues: true });
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("mensajes y lo personal de cada quien", () => {
    const sinLeer = async (uid: string) => pasa(await b.pide(uid, "select sin_leer s from public.chat_resumen() where conversacion_id = $1", [dmCaro])).filas[0].s;
    it("no leídos: 1 para quien recibe, 0 para quien escribe; marcar leído y no leído mueven solo lo propio", async () => {
      const { seq } = await b.uno("select seq from public.chat_mensajes where conversacion_id = $1", [dmCaro]);
      expect([await sinLeer(P.beto), await sinLeer(P.caro)]).toEqual([1, 0]);
      pasa(await b.pide(P.beto, "select public.chat_marcar_leido($1, $2)", [dmCaro, seq]));
      expect(await sinLeer(P.beto)).toBe(0);
      pasa(await b.pide(P.beto, "select public.chat_marcar_no_leido($1, $2)", [dmCaro, seq]));
      expect(await sinLeer(P.beto)).toBe(1);
      expect(Number((await b.uno("select leido_hasta l from public.chat_miembros where conversacion_id = $1 and user_id = $2", [dmCaro, P.caro])).l)).toBe(0);
    });
    it("marcar leído o cambiar preferencias en una conversación ajena no escribe nada; y no se marca más allá del último mensaje", async () => {
      const antes = await b.dueno("select * from public.chat_miembros order by conversacion_id, user_id");
      pasa(await b.pide(P.ventas, "select public.chat_marcar_leido($1, $2)", [privado, secretoSeq]));
      pasa(await b.pide(P.ventas, "select public.chat_marcar_no_leido($1, 1)", [privado]));
      pasa(await b.pide(P.ventas, "select public.chat_mis_preferencias($1, '{\"silenciado\":true}')", [privado]));
      expect(await b.dueno("select * from public.chat_miembros order by conversacion_id, user_id")).toEqual(antes);
      pasa(await b.pide(P.ana, "select public.chat_marcar_leido($1, 999999)", [privado]));
      expect(Number((await b.uno("select leido_hasta l from public.chat_miembros where conversacion_id = $1 and user_id = $2", [privado, P.ana])).l)).toBe(secretoSeq);
    });
    it("hasta dónde leyó otro, y qué silenció, destacó u ocultó: ni pidiéndolo, ni filtrando, ni ordenando", async () => {
      for (const uid of [P.ana, P.admin]) for (const col of ["leido_hasta", "avisos", "silenciado", "destacado", "seccion", "oculto", "agregado_por"]) {
        niega(await b.pide(uid, "select " + col + " from public.chat_miembros"), /permission denied/);
        niega(await b.pide(uid, "select user_id from public.chat_miembros where " + col + " is not null"), /permission denied/);
        niega(await b.pide(uid, "select user_id from public.chat_miembros order by " + col), /permission denied/);
      }
      niega(await b.pide(P.ana, "select * from public.chat_miembros"), /permission denied/);
    });
    it("el autor edita y la versión anterior se guarda; borrado, deja de leerse para todos", async () => {
      expect(await b.dueno("select cuerpo from public.chat_mensajes_versiones where mensaje_id = $1", [secreto])).toEqual([{ cuerpo: "secreto de gerencia" }]);
      pasa(await b.pide(P.ana, "select public.chat_borrar($1)", [secreto]));
      for (const uid of [P.ana, P.admin]) expect(await seLee(uid, privado)).toBe(0);
      niega(await b.pide(P.ana, "select public.chat_editar($1, 'vuelve')", [secreto]), /solo el autor/);
    });
    it("un admin borra lo ajeno solo donde es miembro", async () => {
      const ajeno = (await b.uno("select id from public.chat_mensajes where conversacion_id = $1", [dmCaro])).id;
      expect(pasa(await b.pide(P.admin, "select public.chat_borrar($1) x", [ajeno])).filas).toEqual([{ x: [] }]);
      expect(await seLee(P.caro, dmCaro)).toBe(1);
      pasa(await b.pide(P.admin2, "select public.chat_borrar($1)", [secreto]));
      expect(await seLee(P.ana, privado)).toBe(0);
    });
    it("vacío, demasiado largo, con archivos, o con un hilo de otra conversación: rechazado por su motivo", async () => {
      noValido(await b.pide(P.caro, ENVIAR, [dmCaro, "  "]), /vacio o demasiado largo/);
      noValido(await b.pide(P.caro, ENVIAR, [dmCaro, "x".repeat(10001)]), /vacio o demasiado largo/);
      noValido(await b.pide(P.caro, "select * from public.chat_enviar($1, 'x', null, $2)", [dmCaro, secreto]), /el hilo no es/);
      const conArchivo = await b.pide(P.caro, "select * from public.chat_enviar($1, '', null, null, false, '{}', null, '{}', '[{\"ruta\":\"x.jpg\"}]')", [dmCaro]);
      expect(conArchivo).toMatchObject({ codigo: "0A000", mensaje: expect.stringMatching(/archivos llegan/) });
    });
    it("tope: 60 mensajes por minuto y persona", async () => {
      await b.dueno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) select $1, $2, 'x', 'x' from generate_series(1, 60)", [dmCaro, P.caro]);
      expect(await b.pide(P.caro, ENVIAR, [dmCaro, "uno más"])).toMatchObject({ codigo: "54000" });
    });
    it("«meta»: no admite la marca de la copia, ni datos grandes, ni algo que no sea un objeto", async () => {
      const conMeta = "select * from public.chat_enviar($1, 'x', null, null, false, '{}', null, $2::jsonb)";
      const m = pasa(await b.pide(P.caro, conMeta, [dmCaro, '{"origen":"184","citas":[]}'])).filas[0].mensaje_id;
      expect((await b.uno("select meta from public.chat_mensajes where id = $1", [m])).meta).toEqual({ citas: [] });
      noValido(await b.pide(P.caro, conMeta, [dmCaro, JSON.stringify({ relleno: "y".repeat(5000) })]), /no validos/);
      noValido(await b.pide(P.caro, conMeta, [dmCaro, "[1]"]), /no validos/);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("un privado o un directo ajeno no se abre por ser admin", () => {
    const dentro = (conv: string, uid: string) => cuenta(b, "public.chat_miembros where conversacion_id = $1 and user_id = $2", [conv, uid]);
    it("ni cuando dentro no queda ningún admin: hace falta la vista encendida, en su propia sesión, y queda apuntado", async () => {
      const c = pasa(await b.pide(P.admin2, CREAR, ["huerfano", true, "{}"])).filas[0].id;
      await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.admin2]);
      niega(await b.pide(P.admin, MIEMBROS, [c, lista(P.admin), "{}"]), /no esta encendida/);
      await enciendeVista();
      niega(await b.pide(P.admin, MIEMBROS, [c, lista(P.admin), "{}"], ENLACE), /sesion de otra persona/);
      expect(await dentro(c, P.admin)).toBe(0);
      pasa(await b.pide(P.admin, MIEMBROS, [c, lista(P.admin), "{}"]));
      expect(await cuenta(b, "public.chat_lecturas_admin where conversacion_id = $1 and admin_id = $2", [c, P.admin])).toBe(1);
    });
    it("tampoco saca a nadie de un privado del que no es miembro; el admin que sí lo es lo edita", async () => {
      const c = pasa(await b.pide(P.admin, CREAR, ["direccion", true, lista(P.beto)])).filas[0].id;
      niega(await b.pide(P.admin2, MIEMBROS, [c, "{}", lista(P.beto)]), /no esta encendida/);
      expect(await dentro(c, P.beto)).toBe(1);
      pasa(await b.pide(P.admin, EDITAR_CANAL, [c, '{"tema":"cosas de dirección"}']));
    });
    it("a un directo no se une, no se añade y no lo hace público, ni con la vista encendida", async () => {
      await enciendeVista();
      niega(await b.pide(P.admin, "select public.chat_unirse($1)", [dmCaro]), /canal publico/);
      noValido(await b.pide(P.admin, MIEMBROS, [dmCaro, lista(P.admin), "{}"]), /no encontrado/);
      noValido(await b.pide(P.admin, EDITAR_CANAL, [dmCaro, '{"privado":false}']), /no encontrado/);
      expect(await dentro(dmCaro, P.admin)).toBe(0);
    });
  });

  describe("canal de anuncios y archivado: editar y borrar lo de antes", () => {
    it("anuncios: quien ya no puede publicar no edita lo que publicó, pero sí lo borra; el admin edita lo suyo", async () => {
      pasa(await b.pide(P.admin, EDITAR_CANAL, [privado, '{"solo_admin_publica":true}']));
      niega(await b.pide(P.ana, "select public.chat_editar($1, 'lo cambio ahora')", [secreto]), /aqui solo escribe el admin/);
      expect((await b.uno("select cuerpo from public.chat_mensajes where id = $1", [secreto])).cuerpo).toBe("secreto corregido");
      pasa(await b.pide(P.ana, "select public.chat_borrar($1)", [secreto]));
      expect((await b.uno("select borrado_en from public.chat_mensajes where id = $1", [secreto])).borrado_en).not.toBeNull();
      pasa(await b.pide(P.admin, "select public.chat_editar($1, 'aviso corregido')", [raizAnuncio]));
    });
    it("archivado: nadie se une ni borra, tampoco el admin; marcar leído sigue; desarchivado, el autor ya puede borrar", async () => {
      pasa(await b.pide(P.admin, MIEMBROS, [publico, lista(P.ana), "{}"]));
      const m = pasa(await b.pide(P.ana, ENVIAR, [publico, "antes de archivar"])).filas[0].mensaje_id;
      pasa(await b.pide(P.admin, EDITAR_CANAL, [publico, '{"archivado":true}']));
      niega(await b.pide(P.beto, "select public.chat_unirse($1)", [publico]), /canal publico abierto/);
      for (const uid of [P.ana, P.admin]) noValido(await b.pide(uid, "select public.chat_borrar($1)", [m]), /archivada/);
      expect(await b.uno("select cuerpo, borrado_en from public.chat_mensajes where id = $1", [m])).toEqual({ cuerpo: "antes de archivar", borrado_en: null });
      pasa(await b.pide(P.ana, "select public.chat_marcar_leido($1, 999999)", [publico]));
      pasa(await b.pide(P.admin, EDITAR_CANAL, [publico, '{"archivado":false}']));
      pasa(await b.pide(P.ana, "select public.chat_borrar($1)", [m]));
      expect(await cuenta(b, "public.chat_mensajes where id = $1 and borrado_en is not null", [m])).toBe(1);
      const d = (await b.dueno("select detalle from public.chat_registro where conversacion_id = $1 and accion = 'editar_canal' order by id", [publico])).map((f) => f.detalle);
      expect(d.map((x) => [x.antes.archivado, x.cambios.archivado])).toEqual([[false, true], [true, false]]);
    });
    it("registro: queda quién metió a quién en la lista del ensayo; no se lee ni se escribe desde el navegador", async () => {
      pasa(await b.pide(P.admin, AJUSTAR, [JSON.stringify({ piloto: [P.admin2] })]));
      expect(await b.uno("select actor_id, detalle #> '{despues,piloto}' piloto from public.chat_registro order by id desc limit 1")).toEqual({ actor_id: P.admin, piloto: [P.admin2] });
      niega(await b.pide(P.admin, "select * from public.chat_registro"), /permission denied/);
      niega(await b.pide(P.admin, "insert into public.chat_registro (accion) values ('falso')"), /permission denied/);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  // La tabla de puertas del plan (docs/PLAN-chat-rls.md), leída del propio documento: por cada celda que dice «sí» se
  // quita ESA condición y nada más, y la función tiene que rechazar (o no hacer ni enseñar nada). Antes se comprueba
  // que con todo en regla la misma llamada sí hace algo: si no, el rechazo no demostraría nada.
  describe("la tabla de puertas del plan, celda por celda", () => {
    const yo: Record<string, string> = {}; // quién llama a cada función; si no está, ana
    for (const f of ["chat_crear_canal", "chat_editar_canal", "chat_miembros_de_canal", "chat_admin_conversaciones", "chat_admin_abrir", "chat_admin_mensajes", "chat_admin_ajustes", "chat_admin_real"]) yo[f] = P.admin;
    const LLAMADAS: Record<string, () => [string, unknown[]]> = {
      chat_enviar: () => [ENVIAR, [privado, "hola"]],
      chat_editar: () => ["select public.chat_editar($1, 'texto nuevo')", [secreto]],
      chat_borrar: () => ["select public.chat_borrar($1)", [secreto]],
      chat_abrir_directo: () => [DIRECTO, [lista(P.caro)]],
      chat_crear_canal: () => [CREAR, ["nuevo", true, "{}"]],
      chat_editar_canal: () => [EDITAR_CANAL, [privado, '{"tema":"otro"}']],
      chat_miembros_de_canal: () => [MIEMBROS, [privado, lista(P.beto), "{}"]],
      chat_unirse: () => ["select public.chat_unirse($1)", [publico]],
      chat_salir: () => ["select public.chat_salir($1)", [privado]],
      chat_aceptar_aviso: () => ["select public.chat_aceptar_aviso()", []],
      chat_marcar_leido: () => ["select public.chat_marcar_leido($1, $2)", [privado, secretoSeq]],
      chat_marcar_no_leido: () => ["select public.chat_marcar_no_leido($1, $2)", [privado, secretoSeq]],
      chat_mis_preferencias: () => ["select public.chat_mis_preferencias($1, '{\"destacado\":true}')", [privado]],
      chat_resumen: () => ["select conversacion_id from public.chat_resumen()", []],
      chat_legibles: () => ["select x from public.chat_legibles() x where x = $1", [privado]],
      chat_admin_conversaciones: () => ["select conversacion_id from public.chat_admin_conversaciones()", []],
      chat_admin_abrir: () => [ABRIR, [dmCaro]],
      chat_admin_mensajes: () => [VISTA, [dmCaro]],
      chat_admin_ajustes: () => [AJUSTAR, ['{"borrados_dias":5}']],
      chat_admin_real: () => ["select public.chat_admin_real()", []],
      chat_puente_del_184: () => [DEL_184, [P.ana, P.beto, "por el puente"]],
    };
    const PUERTAS = ["sesión propia", "cuenta activa", "ensayo o encendido", "aviso aceptado", "miembro", "no archivada", "canal de anuncios", "vista de administrador"];
    const MOTIVO = [/sesion de otra persona|desde su propia cuenta/, /no disponible para esta cuenta|solo el admin/, /no disponible para esta cuenta|no esta encendida/, /falta aceptar el aviso/,
      /no eres miembro/, /archivada|canal publico abierto/, /aqui solo escribe el admin/, /no esta encendida/];

    const celdas = readFileSync(join(process.cwd(), "docs", "PLAN-chat-rls.md"), "utf8").split(/\r?\n/)
      .filter((l) => /^\| `chat_/.test(l) && l.split("|").length === 13) // la tabla de puertas: 11 columnas
      .flatMap((l) => {
        const c = l.split("|").map((x) => x.trim());
        return PUERTAS.flatMap((puerta, i) => c[3 + i].startsWith("sí") ? [{ f: /`(chat_\w+)`/.exec(c[1])![1], i, puerta }] : []);
      });

    const huella = async () => (await b.uno("select md5(concat((select string_agg(t::text, '|' order by t.id) from public.chat_mensajes t), (select string_agg(t::text, '|' order by t.id) from public.chat_conversaciones t), " +
      "(select string_agg(t::text, '|' order by t.conversacion_id, t.user_id) from public.chat_miembros t), (select string_agg(t::text, '|' order by t.user_id) from public.chat_aviso_aceptado t), (select t::text from public.chat_ajustes t), (select string_agg(t::text, '|' order by t::text) from public.chat_lecturas_admin t))) h")).h;
    const llama = async (f: string, amr: Amr) => {
      const antes = await huella(), [sql, p] = LLAMADAS[f]();
      const r = await b.pide(yo[f] ?? P.ana, sql, p, amr);
      const contesta = r.filas.some((fila) => Object.values(fila).some((v) => v !== null && v !== "" && v !== false && !(Array.isArray(v) && v.length === 0)));
      return { r, hizoAlgo: contesta || (await huella()) !== antes };
    };

    it("la tabla está entera: cada función tiene su llamada y salen todas las celdas", () => {
      expect(celdas.filter((c) => !LLAMADAS[c.f])).toEqual([]);
      expect(new Set(celdas.map((c) => c.f)).size).toBe(Object.keys(LLAMADAS).length);
      expect(celdas.length).toBeGreaterThan(70);
    });
    it.each(celdas)("$f · $puerta", async ({ f, i }) => {
      const quien = yo[f] ?? P.ana, soloVista = i === 7 && !f.startsWith("chat_admin_");
      const sacala = () => b.dueno("delete from public.chat_miembros where conversacion_id = $1 and user_id = $2", [privado, quien]);
      if (f.startsWith("chat_admin_") || soloVista) await enciendeVista();
      if (f === "chat_marcar_no_leido") await b.dueno("update public.chat_miembros set leido_hasta = $1", [secretoSeq]);
      if (f === "chat_aceptar_aviso") await b.dueno("delete from public.chat_aviso_aceptado where user_id = $1", [quien]);
      if (soloVista) await sacala();
      if (f === "chat_admin_mensajes") pasa(await b.pide(quien, ABRIR, [dmCaro]));
      await b.db.exec("savepoint en_regla");
      const bien = await llama(f, CON_CLAVE);
      pasa(bien.r);
      expect(bien.hizoAlgo, "con todo en regla no hizo nada: la prueba no demostraría nada").toBe(true);
      await b.db.exec("rollback to savepoint en_regla");

      if (i === 1) await b.dueno("update public.profiles set left_at = current_date where id = $1", [quien]);
      if (i === 2) await b.dueno("update public.chat_ajustes set activo = false, piloto = $1::uuid[]", [lista(P.caro)]);
      if (i === 4) await sacala();
      if (i === 5) await b.dueno("update public.chat_conversaciones set archivado_en = now()");
      if (i === 6) await b.dueno("update public.chat_conversaciones set solo_admin_publica = true");
      if (i === 7) await b.dueno("update public.chat_ajustes set vista_admin = false");
      const mal = await llama(f, i === 0 ? ENLACE : CON_CLAVE);
      if (mal.r.codigo) expect(mal.r.mensaje).toMatch(MOTIVO[i]);
      expect(mal.hizoAlgo).toBe(false);
    });
  });

  // ===================================================================================================================
  describe("ataques", () => {
    it("jsonb con claves de más o con forma de lista no toca nada que no deba", async () => {
      pasa(await b.pide(P.ana, "select public.chat_mis_preferencias($1, $2::jsonb)", [privado, JSON.stringify({ rol: "gestor", user_id: P.beto, leido_hasta: 0, seccion: "x".repeat(500) })]));
      const f = await b.uno("select rol, seccion from public.chat_miembros where conversacion_id = $1 and user_id = $2", [privado, P.ana]);
      expect(f.rol).toBe("miembro");
      expect(f.seccion).toHaveLength(60);
      expect((await b.pide(P.ana, "select public.chat_mis_preferencias($1, '[\"silenciado\"]')", [privado])).codigo).toBe("23502");
      expect((await b.pide(P.ana, "select public.chat_mis_preferencias($1, '{\"avisos\":\"inventado\"}')", [privado])).codigo).toBe("23514");
      pasa(await b.pide(P.admin, EDITAR_CANAL, [publico, '{"es_general":true,"tipo":"directo","clave":"x"}']));
      expect(await b.uno("select tipo, es_general, clave from public.chat_conversaciones where id = $1", [publico])).toEqual({ tipo: "canal", es_general: false, clave: null });
    });
    it("tablas temporales con el mismo nombre no engañan a las funciones", async () => {
      const r = await b.como(P.ventas, CON_CLAVE, async () => {
        await b.db.exec("create temp table chat_miembros (conversacion_id uuid, user_id uuid); create temp table profiles (id uuid, role text, left_at date)");
        await b.dueno("insert into pg_temp.chat_miembros values ($1, $2)", [privado, P.ventas]);
        await b.dueno("insert into pg_temp.profiles values ($1, 'admin', null)", [P.ventas]);
        return b.uno("select public.chat_es_miembro($1) m, public.chat_admin_real() a", [privado]);
      });
      expect(r).toEqual({ m: false, a: false });
    });
    it("un filtro que revienta no enseña en el error el texto de un mensaje ajeno", async () => {
      const r = await b.pide(P.ventas, "select id from public.chat_mensajes where cuerpo::int = 1");
      expect(r.mensaje).not.toMatch(/secreto|entre dos/);
    });
    it("un id de mensaje ajeno reutilizado al enviar no lo pisa ni devuelve nada suyo", async () => {
      const r = await b.pide(P.ventas, "select * from public.chat_enviar($1, 'piso', $2)", [general, secreto]);
      expect(r).toMatchObject({ codigo: "23505", filas: [] });
      expect((await b.uno("select cuerpo from public.chat_mensajes where id = $1", [secreto])).cuerpo).toBe("secreto corregido");
    });
    it("unirse, enviar y borrar contestan lo mismo si la conversación (o el mensaje) es ajena que si no existe", async () => {
      const igual = async (sql: string, real: string) => {
        const [x, y] = [await b.pide(P.ventas, sql, [real]), await b.pide(P.ventas, sql, [NADIE])];
        expect(x).toEqual(y);
      };
      await igual("select public.chat_unirse($1)", privado);
      await igual("select * from public.chat_enviar($1, 'x')", privado);
      await igual("select public.chat_borrar($1)", secreto);
      await igual("select public.chat_editar($1, 'x')", secreto);
      await igual("select public.chat_marcar_leido($1, 1)", privado);
    });

    describe("el puente del chat de siempre no es una puerta trasera", () => {
      const pasaronAlNuevo = (texto: string) => cuenta(b, "public.chat_mensajes where cuerpo = $1", [texto]);
      it("lo escrito dentro de «Cambiar usuario» se guarda en el de siempre, y no entra en el nuevo ni al repetir la copia", async () => {
        pasa(await b.pide(P.ana, DEL_184, [P.ana, P.beto, "no soy ana"], ENLACE));
        await b.dueno("select public.chat_copiar_del_184()");
        expect([await cuenta(b, "public.chat_messages where body = 'no soy ana'"), await pasaronAlNuevo("no soy ana")]).toEqual([1, 0]);
      });
      it("lo que escribe una cuenta de baja, tampoco", async () => {
        pasa(await b.pide(P.baja, DEL_184, [P.baja, P.beto, "ya no estoy"]));
        await b.dueno("select public.chat_copiar_del_184()");
        expect(await pasaronAlNuevo("ya no estoy")).toBe(0);
      });
      it("la hora la pone la base, no quien escribe, ni en el pasado ni en el futuro", async () => {
        for (const h of ["2020-01-01", "2099-01-01"]) pasa(await b.pide(P.ana, "insert into public.chat_messages (from_user, to_user, body, created_at) values ($1, $2, 'con otra hora', $3)", [P.ana, P.beto, h]));
        expect(await b.dueno("select creado_en = now() bien from public.chat_mensajes where cuerpo = 'con otra hora'")).toEqual([{ bien: true }, { bien: true }]);
      });
      it("lo que no pasa queda anotado con su motivo, la suma cuadra, y volver a encender no lo trae", async () => {
        await b.dueno("delete from public.chat_puente_omitidos");
        pasa(await b.pide(P.ana, DEL_184, [P.ana, P.beto, "omitido"], ENLACE));
        pasa(await b.pide(P.baja, DEL_184, [P.baja, P.ana, "omitido"]));
        expect(await b.dueno("select motivo from public.chat_puente_omitidos order by 1")).toEqual([{ motivo: "cuenta dada de baja" }, { motivo: "sesion de otra persona" }]);
        pasa(await b.pide(P.admin, AJUSTAR, ['{"activo":true}']));
        expect(await pasaronAlNuevo("omitido")).toBe(0);
        expect(await cuenta(b, "public.chat_messages")).toBe((await cuenta(b, "public.chat_mensajes where meta ->> 'origen' = '184'")) + 2);
        for (const uid of [P.ana, P.admin]) niega(await b.pide(uid, "select * from public.chat_puente_omitidos"), /permission denied/);
      });
      it("lo omitido tampoco crea un directo vacío entre esas dos personas al repetir la copia", async () => {
        pasa(await b.pide(P.ventas, DEL_184, [P.ventas, P.oficina, "no soy yo"], ENLACE));
        await b.dueno("select public.chat_copiar_del_184()");
        expect(await convDe(b, P.ventas, P.oficina)).toBeUndefined();
      });
      it("reutilizar en el de siempre el id de un mensaje del nuevo no adelanta lo leído de otra persona en otra conversación", async () => {
        const m = pasa(await b.pide(P.ana, ENVIAR, [general, "algo que beto no ha leído"])).filas[0].mensaje_id;
        pasa(await b.pide(P.ana, "insert into public.chat_messages (id, from_user, to_user, body, read_at) values ($1, $2, $3, 'x', now())", [m, P.ana, P.beto]));
        await b.dueno("select public.chat_copiar_del_184()");
        expect(Number((await b.uno("select leido_hasta l from public.chat_miembros where conversacion_id = $1 and user_id = $2", [general, P.beto])).l)).toBe(0);
      });
    });

    it("quien envía no se entera de que la otra persona silenció la conversación", async () => {
      // chat_enviar la puede llamar cualquiera desde el navegador: no puede contestar distinto. Y la lista de avisados, que sí
      // lo delata, solo la pide el servidor.
      const normal = await b.pide(P.caro, ENVIAR, [dmCaro, "uno"]);
      pasa(await b.pide(P.beto, "select public.chat_mis_preferencias($1, '{\"silenciado\":true}')", [dmCaro]));
      const silenciada = await b.pide(P.caro, ENVIAR, [dmCaro, "dos"]);
      expect(Object.keys(pasa(silenciada).filas[0]).sort()).toEqual(["enviado_en", "mensaje_id", "mensaje_seq", "senal"]);
      expect(senalados(silenciada)).toEqual(senalados(normal));
      const m = silenciada.filas[0].mensaje_id;
      for (const uid of [P.caro, P.beto, P.admin]) niega(await b.pide(uid, AVISAR, [m]), /permission denied/);
      niega(await b.pide(null, AVISAR, [m], undefined, "anon"), /permission denied/);
      expect([await avisados(b, normal), await avisados(b, silenciada)]).toEqual([[], []]); // el servidor ya respeta el silencio
    });
    it("un admin no puede leer un mensaje ajeno sin dejar rastro provocando un error que lo enseñe", async () => {
      // La API deja pedir columnas convertidas (cuerpo::int): el error trae el texto y deshace lo que escribió esa llamada.
      // Por eso el rastro se deja en una llamada anterior, que no devuelve nada.
      await enciendeVista();
      const truco = "select cuerpo::int from public.chat_admin_mensajes($1)";
      const rastro = () => cuenta(b, "public.chat_lecturas_admin where conversacion_id = $1 and admin_id = $2", [dmCaro, P.admin]);
      const antes = await b.pide(P.admin, truco, [dmCaro]);
      expect(antes.codigo).toBe("55000");
      expect(antes.mensaje).not.toContain("hola beto");
      pasa(await b.pide(P.admin, ABRIR, [dmCaro]));
      expect(await b.pide(P.admin, truco, [dmCaro])).toMatchObject({ codigo: "22P02", mensaje: expect.stringContaining("hola beto") });
      expect(await rastro()).toBe(1);
    });
    it("dentro de «Cambiar usuario» tampoco se sabe si la persona aceptó el aviso, ni si es miembro de algo", async () => {
      const filas = pasa(await b.pide(P.caro, "select * from public.chat_aviso_aceptado", [], ENLACE)).filas.length;
      const acceso = pasa(await b.pide(P.caro, ACCESO, [], ENLACE)).filas[0].aviso_aceptado;
      const miembro = pasa(await b.pide(P.caro, "select public.chat_es_miembro($1) m", [dmCaro], ENLACE)).filas[0].m;
      expect({ filas, acceso, miembro }).toEqual({ filas: 0, acceso: false, miembro: false });
    });
    it("las secuencias de las tablas del chat no dan permiso a anon ni a authenticated", async () => {
      const f = await b.dueno("select c.relname s, r.rol from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join (values ('anon'), ('authenticated')) r(rol) " +
        "where n.nspname = 'public' and c.relkind = 'S' and c.relname like 'chat\\_%' and has_sequence_privilege(r.rol, c.oid, 'usage, select, update') order by 1, 2");
      expect(f).toEqual([]);
    });
    it("chat_salir contesta lo mismo ante un directo ajeno que ante uno que no existe", async () => {
      expect(await b.pide(P.ventas, "select public.chat_salir($1)", [dm])).toEqual(await b.pide(P.ventas, "select public.chat_salir($1)", [NADIE]));
    });
  });
});

// =====================================================================================================================
describe("el ensayo contra la base real (scripts/chat/ensayo-441.mjs), corrido aquí contra la de mentira", () => {
  it("todos sus casos salen OK y después del ROLLBACK no queda nada", async () => {
    const b = await baseDeHoy();
    await b.db.exec("commit");
    const casos: { id: string; estado: boolean | null; detalle: string }[] = [];
    await ensaya({ q: (sql: string, p: unknown[] = []) => b.dueno(sql, p), exec: (sql: string) => b.db.exec(sql) }, lee441(),
      (id: string, _texto: string, estado: boolean | null, detalle = "") => { casos.push({ id, estado, detalle }); });
    expect(casos.filter((c) => c.estado !== true)).toEqual([]);
    expect(casos.length).toBeGreaterThan(20);
    expect((await b.uno("select to_regclass('public.chat_mensajes') t")).t).toBeNull();
    await b.cierra();
  }, TIEMPO);
});
