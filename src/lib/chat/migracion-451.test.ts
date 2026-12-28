import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MIG_DIR, checksum, cuerpoYRegistro, problemasParaAplicar, shaDeclarado } from "../../../scripts/db/ledger.mjs";

// La 451 leída como TEXTO. Lo que hace, en un Postgres de verdad en memoria: rls-451.test.ts.
const NOMBRE = "451_chat_encontrar.sql";
const SQL = readFileSync(MIG_DIR + "/" + NOMBRE, "utf8").replace(/\r\n/g, "\n");
const LIMPIO = String(cuerpoYRegistro(SQL).cuerpo).replace(/--[^\n]*/g, "");
const SENTENCIAS = LIMPIO.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "$$$$").split(";").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
const FUNCIONES = [...LIMPIO.matchAll(/create or replace function public\.(\w+)\s*\([\s\S]*?as \$\$/g)].map((m) => ({ nombre: m[1], cabecera: m[0] }));
const TABLAS = ["chat_fijados", "chat_guardados"];

describe("451 · lo escrito", () => {
  it("los guardas del repo no le encuentran ningún problema, y el checksum declarado es el del cuerpo", () => {
    expect(problemasParaAplicar({ nombre: NOMBRE, texto: SQL, registradas: new Map() })).toEqual([]);
    expect(shaDeclarado(SQL, NOMBRE)).toBe(checksum(SQL));
  });
  it("no toca roles de conexión, ajustes de la base ni la publicación de tiempo real", () => {
    expect(SQL).not.toMatch(/alter\s+(role|user|database|system)/i);
    expect(LIMPIO).not.toMatch(/alter\s+default\s+privileges|(alter|create|drop)\s+publication/i);
    expect(SENTENCIAS).toContain("set local lock_timeout = '5s'");
  });
  it("no vuelve a crear ninguna función, tabla, política, índice ni disparador de una migración anterior", () => {
    const antes = readdirSync(MIG_DIR).filter((f) => f.endsWith(".sql") && Number.parseInt(f, 10) < 451).map((f) => readFileSync(MIG_DIR + "/" + f, "utf8")).join("\n");
    expect(antes).toMatch(/function public\.chat_buscar\s*\(/);   // que se esté mirando lo que se cree
    expect(FUNCIONES).toHaveLength([...LIMPIO.matchAll(/create\s+(or\s+replace\s+)?function/gi)].length);
    expect(FUNCIONES.map((f) => f.nombre).sort()).toEqual(["chat_actividad", "chat_al_borrar_quita_marcas", "chat_buscar_con_filtros", "chat_candidatos_con_filtros", "chat_fijar", "chat_guardado_hecho", "chat_guardar", "chat_parte_3"]);
    const demas = [...LIMPIO.matchAll(/create (?:table|index|policy|trigger) (?:if not exists )?(?:public\.)?(\w+)/g)].map((m) => m[1]);
    expect(demas.sort()).toEqual(["chat_al_borrar_quita_marcas", "chat_fijados", "chat_fijados_conv", "chat_fijados_lee", "chat_guardados", "chat_guardados_lee", "chat_guardados_mensaje", "chat_mensajes_masivas"]);
    for (const n of [...FUNCIONES.map((f) => f.nombre), ...demas]) expect(new RegExp("\\b" + n + "\\b").test(antes), n).toBe(false);
  });
  it("todo aditivo: solo quita, para poder repetirse, su disparador y sus dos políticas", () => {
    expect(SENTENCIAS.filter((s) => /^drop/i.test(s)).sort()).toEqual([
      "drop policy if exists chat_fijados_lee on public.chat_fijados", "drop policy if exists chat_guardados_lee on public.chat_guardados",
      "drop trigger if exists chat_al_borrar_quita_marcas on public.chat_mensajes",
    ]);
    expect(SENTENCIAS.filter((s) => /^alter/i.test(s))).toEqual(TABLAS.map((t) => "alter table public." + t + " enable row level security"));
    expect(SENTENCIAS.filter((s) => /^(insert|update|delete|truncate)/i.test(s))).toEqual([]);
  });
  it("el navegador solo lee las dos tablas; el servidor, ni eso; y nada es de anónimo", () => {
    const g = SENTENCIAS.filter((s) => /^grant/i.test(s));
    expect(g.filter((s) => !/on function/i.test(s))).toEqual(["grant select on public.chat_fijados, public.chat_guardados to authenticated"]);
    expect(g.filter((s) => /on function/i.test(s) && !/ to authenticated$/i.test(s))).toEqual([]);
    expect(SENTENCIAS).toContain("revoke all on public.chat_fijados, public.chat_guardados from public, anon, authenticated, service_role");
    expect(LIMPIO).not.toMatch(/with grant option|to anon\b/i);
    expect(SENTENCIAS.filter((s) => /^create policy/i.test(s)).map((s) => / for (\w+) to (\w+) /.exec(s)!.slice(1))).toEqual([["select", "authenticated"], ["select", "authenticated"]]);
  });
  it("toda función lleva search_path vacío y su revoke; la búsqueda no se salta la política", () => {
    expect(FUNCIONES.filter((f) => !/set search_path = ''/.test(f.cabecera)).map((f) => f.nombre)).toEqual([]);
    const revocadas = new Set(SENTENCIAS.filter((s) => /^revoke all on function .* from public, anon(, authenticated)?$/i.test(s)).flatMap((s) => [...s.matchAll(/public\.(chat_\w+)\(/g)].map((m) => m[1])));
    expect(FUNCIONES.map((f) => f.nombre).filter((n) => !revocadas.has(n))).toEqual([]);
    expect(FUNCIONES.filter((f) => /security invoker/.test(f.cabecera)).map((f) => f.nombre).sort()).toEqual(["chat_buscar_con_filtros", "chat_parte_3"]);
  });
  it("«Para deshacer» nombra todo lo que crea, y su fila del registro", () => {
    const deshacer = SQL.slice(SQL.indexOf("-- Para deshacer"), SQL.indexOf("set local"));
    for (const n of [...FUNCIONES.map((f) => f.nombre), ...TABLAS, "chat_mensajes_masivas", NOMBRE]) expect(deshacer, n).toContain(n);
  });
});
