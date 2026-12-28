import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { checksum, problemasParaAplicar, shaDeclarado } from "../../../scripts/db/ledger.mjs";
import type { AvisosDeConversacion, MisAvisos, NivelDeAvisos, TipoDeConversacion } from "./contrato";
import { AVISOS_DE_FABRICA, hilosDe, nivelDe } from "./niveles";
import { type Amr, type BaseDePrueba, NOMBRE_450, P, type Respuesta, SIN_AMR, baseCon441, baseCon442y443, lee450, lee448, lista } from "./pruebas/base-de-prueba";

// La 450 en un Postgres de verdad en memoria: al aplicarla no cambia a quién se avisa (salvo el caso que declara), después cada
// opción se respeta en todas sus combinaciones, y lo de cada quien es solo suyo.
vi.setConfig({ testTimeout: 120_000 });
const SQL = lee450();
const PREFIERE = "select public.chat_mis_preferencias($1, $2::jsonb)";
const PONER = "select public.chat_poner_mis_avisos($1::jsonb)";
const LEER = "select * from public.chat_mis_avisos()";
const pasa = (r: Respuesta) => { expect(r.codigo, r.mensaje).toBeNull(); return r; };

let b: BaseDePrueba;
type Clase = "normal" | "mencion" | "todos" | "hilo que sigo" | "hilo que no sigo" | "hilo que sigo, también al canal" | "hilo que no sigo, también al canal" | "mención en un hilo que no sigo";
interface Lugar { conv: string; tipo: TipoDeConversacion; mensajes: [Clase, string][] }
const LUGARES: Lugar[] = [];
const avisada = async (m: string) => {
  const a = pasa(await b.pide(null, "select public.chat_a_quien_avisar($1) a", [m], undefined, "service_role")).filas[0].a as string[];
  expect(new Set(a).size, "nadie sale dos veces").toBe(a.length);
  return a.includes(P.ana);
};
/** Ana es quien recibe; escribe Beto. */
const monta = async (tipo: TipoDeConversacion, conv: string) => {
  const envia = async (hilo: string | null, menciona: string[] = [], tambien = false) =>
    pasa(await b.pide(P.beto, "select * from public.chat_enviar($1, 'x', null, $2, $3, $4::uuid[])", [conv, hilo, tambien, lista(...menciona)])).filas[0].mensaje_id as string;
  const sigo = await envia(null), noSigo = await envia(null), otro = await envia(null);
  pasa(await b.pide(P.ana, "select public.chat_seguir_hilo($1, true)", [sigo]));
  const todos = await envia(null);
  await b.dueno("update public.chat_mensajes set mencion_masiva = 'canal' where id = $1", [todos]);
  LUGARES.push({ conv, tipo, mensajes: [
    ["normal", await envia(null)], ["mencion", await envia(null, [P.ana])], ["todos", todos], ["hilo que sigo", await envia(sigo)], ["hilo que no sigo", await envia(noSigo)],
    ["hilo que sigo, también al canal", await envia(sigo, [], true)], ["hilo que no sigo, también al canal", await envia(noSigo, [], true)], ["mención en un hilo que no sigo", await envia(otro, [P.ana])],
  ] });
  await b.dueno("update public.chat_hilos_seguidos set sigue = false where raiz_id = $1 and user_id = $2", [otro, P.ana]);
};
const AVISOS: AvisosDeConversacion[] = ["predeterminado", "todo", "menciones", "nada"];
const ponFila = (conv: string, avisos: string, silenciado: boolean) => b.dueno("update public.chat_miembros set avisos = $3, silenciado = $4 where conversacion_id = $1 and user_id = $2", [conv, P.ana, avisos, silenciado]);

beforeAll(async () => {
  b = await baseCon442y443();
  await b.db.exec(lee448());
  await b.dueno("update public.chat_ajustes set activo = true");
  const canal = pasa(await b.pide(P.admin, "select public.chat_crear_canal('obra', true, null, $1::uuid[]) id", [lista(P.ana, P.beto)])).filas[0].id;
  await monta("canal", canal);
  await monta("directo", pasa(await b.pide(P.beto, "select public.chat_abrir_directo($1::uuid[]) id", [lista(P.ana)])).filas[0].id);
  await monta("grupo", pasa(await b.pide(P.beto, "select public.chat_abrir_directo($1::uuid[]) id", [lista(P.ana, P.caro)])).filas[0].id);
  await b.fija();
}, 120_000);
afterEach(() => b.deshaz());
afterAll(() => b.cierra());

describe("450 · lo escrito", () => {
  it("los guardas del repo no le encuentran ningún problema, y el checksum declarado es el del cuerpo", () => {
    expect(problemasParaAplicar({ nombre: NOMBRE_450, texto: SQL, registradas: new Map() })).toEqual([]);
    expect(shaDeclarado(SQL, NOMBRE_450)).toBe(checksum(SQL));
    expect(SQL.replace(/--[^\n]*/g, "")).not.toMatch(/alter\s+(role|database)/i);
  });
  it("sin la 443 se para; y también si otra migración cambió una de las funciones que recrea", async () => {
    const sin = await baseCon441();
    await expect(sin.db.exec(SQL)).rejects.toThrow(/faltan la 441 y la 443/);
    await sin.cierra();
    await b.dueno(`create or replace function public.chat_a_quien_avisar(p_mensaje uuid) returns uuid[] language sql stable security definer set search_path = '' as $$ select '{}'::uuid[] $$`);
    await expect(b.db.exec(SQL)).rejects.toThrow(/ya no es la que se copio/);
  });
  it("repetirla no cambia nada y conserva lo elegido", async () => {
    await b.db.exec(SQL);
    pasa(await b.pide(P.ana, PONER, ['{"canales":"todo","hilos":false}']));
    await b.db.exec(SQL);
    expect(pasa(await b.pide(P.ana, LEER)).filas).toEqual([{ canales: "todo", hilos: false, hilos_en: {} }]);
  });
});

describe("450 · a quién se avisa", () => {
  it("al aplicarla, sin que nadie elija nada, solo cambia la respuesta «también al canal» de un hilo que no sigo", async () => {
    const foto = async () => {
      const out: string[] = [];
      for (const l of LUGARES) for (const avisos of AVISOS) for (const silenciado of [false, true]) {
        await ponFila(l.conv, avisos, silenciado);
        for (const [clase, m] of l.mensajes) if (await avisada(m)) out.push([l.tipo, avisos, silenciado, clase].join(" · "));
      }
      return out;
    };
    const antes = await foto();
    await b.db.exec(SQL);
    const despues = await foto();
    expect(antes.length).toBeGreaterThan(20);
    expect(antes.filter((x) => !despues.includes(x))).toEqual([]);
    expect(despues.filter((x) => !antes.includes(x)).sort()).toEqual([
      "canal · todo", "directo · predeterminado", "directo · todo", "grupo · predeterminado", "grupo · todo",
    ].map((x) => x + " · false · hilo que no sigo, también al canal"));
  });

  it("cada combinación de opciones avisa de lo que dice la pantalla, y de nada más", async () => {
    await b.db.exec(SQL);
    let casos = 0;
    for (const canales of [null, "todo", "menciones", "nada"] as (NivelDeAvisos | null)[]) for (const hilos of [true, false]) {
      await b.dueno("delete from public.chat_avisos_de_persona");
      if (canales) pasa(await b.pide(P.ana, PONER, [JSON.stringify({ canales, hilos })])); else if (!hilos) continue;
      for (const l of LUGARES) for (const avisos of AVISOS) for (const silenciado of [false, true]) for (const propio of [null, true, false]) {
        pasa(await b.pide(P.ana, PREFIERE, [l.conv, JSON.stringify({ avisos, silenciado, avisos_hilos: propio })]));
        const mios: MisAvisos = { canales: canales ?? AVISOS_DE_FABRICA.canales, hilos: canales ? hilos : AVISOS_DE_FABRICA.hilos, hilos_en: propio === null ? {} : { [l.conv]: propio } };
        const f = { conversacion_id: l.conv, tipo: l.tipo, avisos, silenciado }, nivel = nivelDe(f, mios);
        for (const [clase, m] of l.mensajes) {
          const toca = clase === "mencion" || clase === "todos" || clase === "mención en un hilo que no sigo"
            || (nivel === "todo" && (clase === "normal" || clase.endsWith("también al canal")))
            || (hilosDe(f, mios) && clase.startsWith("hilo que sigo"));
          expect(await avisada(m), JSON.stringify({ canales, hilos, tipo: l.tipo, avisos, silenciado, propio, clase })).toBe(!silenciado && nivel !== "nada" && toca);
          casos++;
        }
      }
    }
    expect(casos).toBeGreaterThan(4000);
  });

  it("los avisos no cambian lo que falta por leer, y lo mío no cambia lo de otra persona", async () => {
    await b.db.exec(SQL);
    const cuenta = async (uid: string) => pasa(await b.pide(uid, "select conversacion_id, sin_leer, menciones from public.chat_resumen() order by 1")).filas;
    const antes = await cuenta(P.ana);
    expect(antes.some((f) => f.sin_leer > 0)).toBe(true);
    pasa(await b.pide(P.ana, PONER, ['{"canales":"nada","hilos":false}']));
    for (const l of LUGARES) pasa(await b.pide(P.ana, PREFIERE, [l.conv, '{"avisos":"nada","avisos_hilos":false}']));
    expect(await cuenta(P.ana)).toEqual(antes);
    expect(pasa(await b.pide(P.beto, LEER)).filas).toEqual([{ canales: "menciones", hilos: true, hilos_en: {} }]);
    expect((await b.dueno("select 1 from public.chat_miembros where user_id <> $1 and (avisos <> 'predeterminado' or avisos_hilos is not null)", [P.ana])).length).toBe(0);
  });
});

describe("450 · quién puede", () => {
  const ENLACE: Amr = [{ method: "magiclink", timestamp: 1 }];
  it.each([["ventas", P.ventas], ["chofer", P.chofer], ["bodega", P.bodega], ["gerente", P.gerente], ["oficina", P.oficina], ["admin", P.admin]])("%s lee y cambia lo suyo, y la tabla no la ve ni la toca", async (_n, uid) => {
    await b.db.exec(SQL);
    pasa(await b.pide(uid, PONER, ['{"canales":"todo"}']));
    pasa(await b.pide(uid, PONER, ['{"hilos":false,"user_id":"' + P.beto + '"}']));
    expect(pasa(await b.pide(uid, LEER)).filas).toEqual([{ canales: "todo", hilos: false, hilos_en: {} }]);
    expect(await b.dueno("select user_id from public.chat_avisos_de_persona")).toEqual([{ user_id: uid }]);
    for (const q of ["select * from public.chat_avisos_de_persona", "insert into public.chat_avisos_de_persona (user_id) values ('" + P.beto + "')", "update public.chat_avisos_de_persona set canales = 'nada'",
      "delete from public.chat_avisos_de_persona", "select avisos_hilos from public.chat_miembros", "select public.chat_a_quien_avisar('" + LUGARES[0].mensajes[0][1] + "')"])
      expect((await b.pide(uid, q)).codigo, q).toBe("42501");
  });
  it("dentro de «Cambiar usuario», de baja, sin el chat o sin sesión: ni lee ni cambia", async () => {
    await b.db.exec(SQL);
    for (const amr of [ENLACE, SIN_AMR]) {
      expect((await b.pide(P.ana, LEER, [], amr)).filas).toEqual([]);
      expect((await b.pide(P.ana, PONER, ['{"canales":"nada"}'], amr)).codigo).toBe("42501");
    }
    expect((await b.pide(P.baja, LEER)).filas).toEqual([]);
    expect((await b.pide(P.baja, PONER, ["{}"])).codigo).toBe("42501");
    for (const q of [LEER, "select public.chat_poner_mis_avisos('{}')"]) expect((await b.pide(null, q, [], undefined, "anon")).codigo).toBe("42501");
    await b.dueno("update public.chat_ajustes set activo = false, piloto = '{}'");
    expect((await b.pide(P.ana, LEER)).filas).toEqual([]);
    expect(await b.dueno("select 1 from public.chat_avisos_de_persona")).toEqual([]);
  });
  it("un valor inventado no entra; en una conversación ajena no se escribe nada; y al borrar la cuenta se va su fila", async () => {
    await b.db.exec(SQL);
    expect((await b.pide(P.ana, PONER, ['{"canales":"a veces"}'])).codigo).toBe("23514");
    expect((await b.pide(P.ana, PONER, ['{"hilos":"quizá"}'])).codigo).toBe("22P02");
    expect(await b.dueno("select 1 from public.chat_avisos_de_persona")).toEqual([]);
    pasa(await b.pide(P.ventas, PREFIERE, [LUGARES[0].conv, '{"avisos_hilos":false}']));
    expect(await b.dueno("select 1 from public.chat_miembros where avisos_hilos is not null")).toEqual([]);
    pasa(await b.pide(P.ventas, PONER, ['{"hilos":false}']));
    await b.dueno("delete from public.profiles where id = $1", [P.ventas]);
    expect(await b.dueno("select 1 from public.chat_avisos_de_persona")).toEqual([]);
  });
});
