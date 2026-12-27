import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { checksum, cuerpoYRegistro, problemasParaAplicar, shaDeclarado } from "../../../scripts/db/ledger.mjs";
import { type Amr, type BaseDePrueba, CON_CLAVE, type Fila, NOMBRE_448, P, type Respuesta, SIN_AMR, baseCon442y443, baseDeHoy, lee441, lee448, lista } from "./pruebas/base-de-prueba";

// La 448 sobre la base como está hoy (441, 442 y 443): qué cambia, qué no, y que quitar el aviso no abre ninguna otra puerta.
const SQL = lee448();
const LIMPIO = String(cuerpoYRegistro(SQL).cuerpo).replace(/--[^\n]*/g, "");
const TIEMPO = 60_000;
const ENLACE: Amr = [{ method: "magiclink", timestamp: 1 }];
const ENVIAR = "select * from public.chat_enviar($1, $2)";
const ACCESO = "select * from public.chat_mi_acceso()";
const pasa = (r: Respuesta) => { expect(r.codigo, r.mensaje).toBeNull(); return r; };
const niega = (r: Respuesta, motivo: RegExp) => { expect(r.codigo, r.mensaje || "la base lo dejó pasar").toBe("42501"); expect(r.mensaje).toMatch(motivo); };
const foto = async (b: BaseDePrueba) => (await b.dueno(`
  select 'politica' que, schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') valor from pg_policies
  union all select 'permiso', table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema = 'public'
  union all select 'cuerpo', p.oid::regprocedure::text || ' ' || md5(p.prosrc) from pg_proc p where p.pronamespace = 'public'::regnamespace
  union all select 'forma', concat_ws(' ', p.oid::regprocedure, pg_get_function_result(p.oid), p.proowner::regrole, p.prosecdef, p.provolatile, p.prolang, p.proconfig::text, p.proacl::text) from pg_proc p where p.pronamespace = 'public'::regnamespace
  union all select 'disparador', tgrelid::regclass || ' ' || tgname from pg_trigger where not tgisinternal
  union all select 'columna', table_name || '.' || column_name || ' ' || data_type from information_schema.columns where table_schema = 'public'
  order by 1, 2`)).map((x: Fila) => x.que + ": " + x.valor);

describe("448 · lo escrito", () => {
  it("los guardas del repo no le encuentran ningún problema, y el checksum declarado es el del cuerpo", () => {
    expect(problemasParaAplicar({ nombre: NOMBRE_448, texto: SQL, registradas: new Map() })).toEqual([]);
    expect(shaDeclarado(SQL, NOMBRE_448)).toBe(checksum(SQL));
  });
  it("no acepta el aviso por nadie ni toca tablas, políticas, permisos o roles", () => {
    expect(LIMPIO).not.toMatch(/chat_aceptar_aviso|chat_aviso_aceptado|insert\s|update\s|delete\s|drop\s|alter\s|grant\s|revoke\s|policy/i);
  });
  it("chat_mi_acceso es la de la 441 letra por letra, salvo esa columna", () => {
    const de = (t: string) => /create or replace function public\.chat_mi_acceso\(\)[\s\S]*?\$\$;/.exec(t)![0];
    expect(de(SQL)).toBe(de(lee441()).replace(" and exists (select 1 from public.chat_aviso_aceptado x where x.user_id = (select auth.uid()))", ""));
  });
  it("sin la 441 se para sola", async () => {
    const b = await baseDeHoy();
    await expect(b.db.exec(SQL)).rejects.toThrow(/falta la 441/);
    await b.cierra();
  }, TIEMPO);
});

describe("448 · correrla", () => {
  it("solo cambia el cuerpo de dos funciones, conserva las filas que había, y repetirla no cambia nada", async () => {
    const b = await baseCon442y443();
    await b.dueno("insert into public.chat_aviso_aceptado (user_id) values ($1)", [P.ana]);
    const filas = () => b.dueno("select * from public.chat_aviso_aceptado");
    const antes = await foto(b), aceptaron = await filas();
    await b.db.exec(SQL);
    const despues = await foto(b);
    const sinHuella = (l: string[]) => l.map((x) => x.replace(/ \w{32}$/, ""));
    expect(sinHuella(antes.filter((x) => !despues.includes(x)))).toEqual(["cuerpo: chat_exige_aviso(uuid)", "cuerpo: chat_mi_acceso()"]);
    expect(sinHuella(despues.filter((x) => !antes.includes(x)))).toEqual(["cuerpo: chat_exige_aviso(uuid)", "cuerpo: chat_mi_acceso()"]);
    expect(await filas()).toEqual(aceptaron);
    await b.db.exec(SQL);
    expect(await foto(b)).toEqual(despues);
    await b.cierra();
  }, TIEMPO);
});

describe("448 · quién puede escribir", () => {
  let b: BaseDePrueba, general: string;
  beforeAll(async () => {
    b = await baseCon442y443();
    general = (await b.uno("select id from public.chat_conversaciones where es_general")).id;
    await b.dueno("update public.chat_ajustes set activo = true");
    await b.fija();
  }, TIEMPO);
  afterEach(() => b.deshaz());
  afterAll(() => b.cierra());

  it("antes: sin fila se rechaza. Después: la misma persona escribe, y sigue sin fila", async () => {
    niega(await b.pide(P.ana, ENVIAR, [general, "hola"]), /falta aceptar el aviso/);
    expect(pasa(await b.pide(P.ana, ACCESO)).filas[0]).toMatchObject({ puedo: true, aviso_aceptado: false });
    await b.db.exec(SQL);
    expect(pasa(await b.pide(P.ana, ACCESO)).filas[0]).toMatchObject({ puedo: true, aviso_aceptado: true });
    pasa(await b.pide(P.ana, ENVIAR, [general, "hola"]));
    pasa(await b.pide(P.ana, "select public.chat_abrir_directo($1::uuid[])", [lista(P.beto)]));
    expect((await b.uno("select count(*)::int n from public.chat_aviso_aceptado")).n).toBe(0);
  });
  it("de baja, en «Cambiar usuario», con un token sin marca o sin acceso: sigue sin poder, por su motivo", async () => {
    await b.db.exec(SQL);
    pasa(await b.pide(P.ana, ENVIAR, [general, "con todo en regla sí"]));
    for (const amr of [ENLACE, SIN_AMR]) {
      niega(await b.pide(P.ana, ENVIAR, [general, "x"], amr), /sesion de otra persona/);
      expect(pasa(await b.pide(P.ana, ACCESO, [], amr)).filas[0]).toMatchObject({ puedo: false, aviso_aceptado: false });
    }
    await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.ana]);
    niega(await b.pide(P.ana, ENVIAR, [general, "x"]), /no disponible para esta cuenta/);
    await b.dueno("update public.chat_ajustes set activo = false, piloto = $1::uuid[]", [lista(P.caro)]);
    niega(await b.pide(P.beto, ENVIAR, [general, "x"]), /no disponible para esta cuenta/);
    pasa(await b.pide(P.caro, ENVIAR, [general, "en la lista del ensayo sí"]));
  });
  it("quien no es miembro, en un archivado o en un canal de anuncios: tampoco", async () => {
    await b.db.exec(SQL);
    pasa(await b.pide(P.ana, ENVIAR, [general, "con todo en regla sí"]));
    await b.dueno("update public.chat_conversaciones set solo_admin_publica = true where id = $1", [general]);
    niega(await b.pide(P.ana, ENVIAR, [general, "x"]), /aqui solo escribe el admin/);
    await b.dueno("update public.chat_conversaciones set archivado_en = now() where id = $1", [general]);
    expect(await b.pide(P.ana, ENVIAR, [general, "x"])).toMatchObject({ codigo: "22023", mensaje: expect.stringContaining("archivada") });
    await b.dueno("delete from public.chat_miembros where user_id = $1", [P.ana]);
    niega(await b.pide(P.ana, ENVIAR, [general, "x"]), /no eres miembro/);
  });
  it("el navegador no puede llamar a chat_exige_aviso, y anónimo a ninguna de las dos", async () => {
    await b.db.exec(SQL);
    niega(await b.pide(P.ana, "select public.chat_exige_aviso($1)", [P.ana]), /permission denied/);
    niega(await b.pide(null, ACCESO, [], CON_CLAVE, "anon"), /permission denied/);
  });
});
