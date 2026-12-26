import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MIG_DIR, checksum, cuerpoYRegistro, problemasParaAplicar, shaDeclarado } from "../../../scripts/db/ledger.mjs";
import { NOMBRE_441, P, baseCon441, lee441 } from "./pruebas/base-de-prueba";

// La 441 leída como texto (lo que un cambio futuro no debe romper sin que salte algo), y corrida dos veces.
const SQL = lee441();
/** El cuerpo sin comentarios. */
const LIMPIO = String(cuerpoYRegistro(SQL).cuerpo).replace(/--[^\n]*/g, "");
/** Las sentencias sueltas: sin lo que va dentro de $$ … $$. */
const SENTENCIAS = LIMPIO.replace(/\$\$[\s\S]*?\$\$/g, "$$$$").split(";").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
const NUEVAS = ["chat_ajustes", "chat_conversaciones", "chat_miembros", "chat_mensajes", "chat_mensajes_versiones", "chat_aviso_aceptado", "chat_lecturas_admin", "chat_registro", "chat_puente_omitidos"];
const FUNCIONES = [...LIMPIO.matchAll(/create or replace function public\.(\w+)\s*\([\s\S]*?as \$\$/g)].map((m) => ({ nombre: m[1], cabecera: m[0] }));

describe("441 · se puede aplicar", () => {
  it("los guardas del repo no le encuentran ningún problema, y el checksum declarado es el del cuerpo", () => {
    expect(problemasParaAplicar({ nombre: NOMBRE_441, texto: SQL, registradas: new Map() })).toEqual([]);
    expect(shaDeclarado(SQL, NOMBRE_441)).toBe(checksum(SQL));
  });
  it("no toca roles de conexión ni ajustes de la base, ni la publicación de tiempo real", () => {
    expect(LIMPIO).not.toMatch(/alter\s+(role|user|database|system|default\s+privileges)/i);
    expect(LIMPIO).not.toMatch(/(alter|create|drop)\s+publication/i);
  });
});

describe("441 · no toca lo que ya existe", () => {
  it("solo crea funciones chat_*, y ninguna otra migración las define ya", () => {
    expect(FUNCIONES.length).toBe([...LIMPIO.matchAll(/create\s+(or\s+replace\s+)?function/gi)].length);
    expect(FUNCIONES.filter((f) => !f.nombre.startsWith("chat_"))).toEqual([]);
    const otras = readdirSync(MIG_DIR).filter((f) => f.endsWith(".sql") && Number.parseInt(f, 10) < 441).map((f) => readFileSync(MIG_DIR + "/" + f, "utf8")).join("\n");
    expect(FUNCIONES.filter((f) => new RegExp("function public\\." + f.nombre + "\\s*\\(", "i").test(otras))).toEqual([]);
  });
  it("sin DROP TABLE, DROP FUNCTION ni TRUNCATE; solo borra o cambia filas de sus propias tablas", () => {
    expect(LIMPIO).not.toMatch(/drop\s+(table|function|schema|column|type)|truncate/i);
    for (const m of LIMPIO.matchAll(/(?:delete\s+from|\bupdate|insert\s+into)\s+(public\.\w+)/gi)) expect(NUEVAS.map((t) => "public." + t)).toContain(m[1]);
  });
  it("de una tabla existente solo toca el disparador del puente en chat_messages, y los ALTER TABLE son sobre las suyas", () => {
    expect(SENTENCIAS.filter((s) => /^(drop|create) trigger/i.test(s))).toEqual([
      "drop trigger if exists chat_puente_del_184 on public.chat_messages",
      expect.stringMatching(/^create trigger chat_puente_del_184 after insert on public\.chat_messages for each row/),
    ]);
    const alterados = SENTENCIAS.filter((s) => /^alter/i.test(s));
    expect(alterados.map((s) => /^alter table public\.(\w+) enable row level security$/.exec(s)?.[1])).toEqual(NUEVAS);
    expect([...LIMPIO.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]).sort()).toEqual([...NUEVAS].sort());
  });
});

describe("441 · permisos escritos", () => {
  it("toda función lleva search_path vacío", () => {
    expect(FUNCIONES.length).toBeGreaterThan(25);
    expect(FUNCIONES.filter((f) => !/set search_path = ''/.test(f.cabecera)).map((f) => f.nombre)).toEqual([]);
  });
  it("toda función (y con más motivo las SECURITY DEFINER) tiene su revoke de public y anon", () => {
    const revocadas = new Set(SENTENCIAS.filter((s) => /^revoke all on function .* from public, anon(, authenticated)?$/i.test(s)).flatMap((s) => [...s.matchAll(/public\.(chat_\w+)\(/g)].map((m) => m[1])));
    expect(FUNCIONES.map((f) => f.nombre).filter((n) => !revocadas.has(n))).toEqual([]);
  });
  it("sobre tablas solo concede SELECT a authenticated; sobre funciones, ejecutar a authenticated y una sola a service_role", () => {
    const enTablas = SENTENCIAS.filter((s) => /^grant/i.test(s) && !/on function/i.test(s));
    expect(enTablas.length).toBeGreaterThan(0);
    for (const s of enTablas) expect(s).toMatch(/^grant select( \([^)]*\))? on public\.chat_\w+(, public\.chat_\w+)* to authenticated$/i);
    // Una sola excepción: a quién se avisa (delata quién silenció) lo pregunta el servidor, y nadie más.
    const enFunciones = SENTENCIAS.filter((s) => /^grant/i.test(s) && /on function/i.test(s));
    expect(enFunciones.filter((s) => !/ to authenticated$/i.test(s))).toEqual(["grant execute on function public.chat_a_quien_avisar(uuid) to service_role"]);
    expect(enFunciones.filter((s) => s.includes("chat_a_quien_avisar"))).toHaveLength(1);
    expect(LIMPIO).not.toMatch(/with grant option/i);
  });
  it("toda política es de SELECT, para authenticated, y ninguna lleva «o es admin»", () => {
    const politicas = SENTENCIAS.filter((s) => /^create policy/i.test(s));
    expect(politicas).toHaveLength(6);
    for (const s of politicas) {
      expect(s).toMatch(/ for select to authenticated using /);
      if (!s.includes("on public.chat_ajustes")) expect(s).not.toMatch(/admin/i);
    }
  });
});

describe("441 · correrla otra vez", () => {
  it("con el chat ya en uso: no falla, no duplica, no gasta números, y no cambia ajustes, miembros ni registro", async () => {
    const b = await baseCon441();
    await b.pide(P.admin, "select public.chat_admin_ajustes('{\"activo\":true,\"vista_admin\":true}')");
    for (const u of [P.admin, P.ana]) expect((await b.pide(u, "select public.chat_aceptar_aviso()")).codigo).toBeNull();
    expect((await b.pide(P.admin, "select public.chat_crear_canal('bodega', true)")).codigo).toBeNull();
    // uno que el puente deja fuera: la segunda pasada tampoco lo trae, ni falla por él
    expect((await b.pide(P.ana, "insert into public.chat_messages (from_user, to_user, body) values ($1, $2, 'omitido')", [P.ana, P.beto], ["otp"])).codigo).toBeNull();
    const foto = () => b.uno(["ajustes", "conversaciones", "miembros", "mensajes", "aviso_aceptado", "registro", "puente_omitidos"]
      .map((t) => "(select jsonb_agg(to_jsonb(t) order by t::text) from public.chat_" + t + " t) " + t).join(", ").replace(/^/, "select ") +
      ", (select last_value from public.chat_mensajes_seq_seq) seq, (select count(*) from pg_policies) politicas, (select count(*) from pg_trigger) disparadores, (select count(*) from public.schema_migrations) registradas");
    const antes = await foto();
    await b.db.exec(SQL);
    await b.db.exec(SQL);
    expect(await foto()).toEqual(antes);
    expect(antes.registradas).toBe(1);
    await b.cierra();
  }, 60_000);
});
