import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ensaya } from "../../../scripts/chat/ensayo-443.mjs";
import { COLUMNAS_DE_ADJUNTO, COLUMNAS_DE_REACCION, REACCIONES_RAPIDAS, TIPOS_DE_ARCHIVO } from "./contrato";
import { extensionDe } from "./archivos";
import { GRUPOS_DE_EMOJI } from "./reacciones";
import { type Amr, type BaseDePrueba, CON_CLAVE, type Fila, P, PAPELES_SIN_ADMIN, type Respuesta, SIN_AMR, baseCon441, baseCon442, baseCon443, baseDeHoy, lee443, lista } from "./pruebas/base-de-prueba";

// La matriz de permisos de la parte 2 (migración 443): reacciones, archivos, hilos y búsqueda, en un Postgres de verdad en
// memoria. El navegador no toca el almacén: se prueba lo que la base le contesta al servidor, y que por su cuenta no puede nada
// (docs/PLAN-chat-parte-2-rls.md; lo que no se puede probar aquí, en §6).
// La matriz de la 441 con la 443 puesta corre en pruebas/matriz-441-con-443.test.ts.

const TIEMPO = 60_000;
vi.setConfig({ testTimeout: TIEMPO }); // con toda la suite a la vez, la base en memoria va mucho más lenta
const NADIE = "00000000-0000-4000-8000-00000000dead";
/** Sesiones que no son de la propia persona, o que no dicen cómo se abrieron: las mismas que en rls.test.ts. */
const CERRADAS: [string, Amr][] = [
  ["[{method: magiclink}]", [{ method: "magiclink", timestamp: 1 }]], ["[{method: otp}]", [{ method: "otp", timestamp: 1 }]], ['["magiclink"]', ["magiclink"]], ['["otp"]', ["otp"]],
  ["contraseña y además otp", [{ method: "password" }, { method: "otp" }]],
  ["sin «amr»", SIN_AMR], ["«amr» vacío", []], ["«amr» nulo", null], ["un texto", "password"], ["un objeto", { method: "password" }], ["[{}]", [{}]], ["[null]", [null]],
  ["[{method: null}]", [{ method: null }]], ['[""]', [""]], ['[{method: ""}]', [{ method: "" }]], ["contraseña y una entrada sin método", [{ method: "password" }, {}]],
];
const ENLACE = CERRADAS[0][1];

const pasa = (r: Respuesta): Respuesta => { expect(r.codigo, r.mensaje).toBeNull(); return r; };
const rechaza = (r: Respuesta, codigo: string, motivo: RegExp) => { expect(r.codigo, r.mensaje || "la base lo dejó pasar").toBe(codigo); expect(r.mensaje).toMatch(motivo); };

const REACCIONAR = "select public.chat_reaccionar($1, $2) a";
const BUSCAR = "select * from public.chat_buscar($1)";
const RESPONDER = "select * from public.chat_enviar($1, $2, null, $3, false, $4::uuid[])";
const CON_ARCHIVOS = "select * from public.chat_enviar($1, '', null, $3, false, '{}', null, '{}', $2::jsonb)";
const CANDIDATOS = "select public.chat_candidatos($1, null, null, 100) id";
const HILOS_DE = "select * from public.chat_hilos_de($1, 0, 999999)";
const MIS_HILOS = "select * from public.chat_mis_hilos()";
const SEGUIR = "select public.chat_seguir_hilo($1, $2)";
const MARCAR = "select public.chat_marcar_hilo_leido($1, $2)";
/** Una fila si puede, ninguna si no: lo que el servidor pregunta con la sesión de la persona antes de tocar el almacén. */
const LEER_OBJETO = "select 1 si from (select public.chat_puede_leer_archivo($1) puede) x where puede";
const PEDIR = "select public.chat_archivo_nuevo($1, $2, $3) ruta";
const REVISADO = "select public.chat_archivo_revisado($1, $2, $3, $4, $5, $6) bien";
const ABRIR = "select public.chat_admin_abrir($1)";
const ABRIR_ARCHIVO = "select public.chat_admin_abrir_archivo($1) ruta";
const ADMIN_ADJUNTOS = "select * from public.chat_admin_adjuntos($1)";

let b: BaseDePrueba;
interface Lugar { conv: string; raiz: string; raizSeq: number; ultimoSeq: number; ruta: string; adjunto: string }
/** Cada lugar tiene lo mismo: un mensaje «zanahoria» con un archivo, una reacción, y un hilo con una respuesta. */
const L: Record<"general" | "privado" | "publico" | "anuncios" | "dm" | "archivado", Lugar> = {} as never;

const ajusta = async (cambios: object) => { pasa(await b.pide(P.admin, "select public.chat_admin_ajustes($1::jsonb)", [JSON.stringify(cambios)])); };
const cuenta = async (desde: string, p: unknown[] = []) => (await b.uno("select count(*)::int n from " + desde, p)).n as number;
/** Un objeto en el almacén, puesto por el dueño de la base: como si el servicio lo hubiera guardado. */
const objeto = async (ruta: string, size: unknown = 1000, version = "v1") => {
  await b.dueno("insert into storage.objects (bucket_id, name, version, metadata) values ('chat-files', $1, $2, $3::jsonb)", [ruta, version, JSON.stringify({ size, eTag: "e-" + version, mimetype: "text/html" })]);
};
const servidor = (sql: string, p: unknown[] = []) => b.pide(null, sql, p, undefined, "service_role");
const huella = async (ruta: string) => pasa(await servidor("select public.chat_huella_de_objeto($1) h", [ruta])).filas[0].h as string | null;
const estado = async (ruta: string) => (await b.uno("select estado from public.chat_archivos_subidos where ruta = $1", [ruta])).estado as string;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "text/plain": "txt", "video/mp4": "mp4" };
/** Un archivo de esa persona, sin pasar por las puertas de pedir sitio (así se prueba cada puerta por separado). Lo revisa el servidor. */
const guarda = async (conv: string, de: string, { tipo = "image/jpeg", tamano = 1000, hasta = "revisado" }: { tipo?: string; tamano?: number; hasta?: "pendiente" | "revisado" | "rechazado" } = {}) => {
  const ruta = conv + "/" + randomUUID() + "." + EXT[tipo];
  await b.dueno("insert into public.chat_archivos_subidos (ruta, conversacion_id, subido_por, tipo, tamano) values ($1, $2, $3, $4, 1)", [ruta, conv, de, tipo]);
  await objeto(ruta, tamano);
  if (hasta !== "pendiente") expect(pasa(await servidor(REVISADO, [ruta, hasta === "revisado", tipo, tamano, "prueba", await huella(ruta)])).filas[0].bien).toBe(hasta === "revisado");
  return ruta;
};
const adj = (...rutas: string[]) => JSON.stringify(rutas.map((ruta) => ({ ruta, nombre: "foto.jpg", tipo: "image/jpeg", tamano: 1 })));
const envia = async (uid: string, conv: string, texto: string, raiz: string | null = null, menciona: string[] = []) => pasa(await b.pide(uid, RESPONDER, [conv, texto, raiz, lista(...menciona)])).filas[0] as Fila;
/** Algo que se prueba y se deshace, pase lo que pase. */
const deprueba = async <T>(fn: () => Promise<T>): Promise<T> => {
  await b.db.exec("savepoint deprueba");
  try { return await fn(); } finally { await b.db.exec("rollback to savepoint deprueba; release savepoint deprueba"); }
};

const prepara = async () => {
  await ajusta({ activo: true });
  for (const [k, uid] of Object.entries(P)) if (k !== "baja") pasa(await b.pide(uid, "select public.chat_aceptar_aviso()"));
  const crea = async (nombre: string, privado: boolean, ...m: string[]) => pasa(await b.pide(P.admin, "select public.chat_crear_canal($1, $2, null, $3::uuid[]) id", [nombre, privado, lista(...m)])).filas[0].id as string;
  const monta = async (conv: string, quien: string, otra: string): Promise<Lugar> => {
    const ruta = await guarda(conv, quien);
    const m = pasa(await b.pide(quien, "select * from public.chat_enviar($1, 'zanahoria', null, null, false, '{}', null, '{}', $2::jsonb)", [conv, adj(ruta)])).filas[0];
    pasa(await b.pide(otra, REACCIONAR, [m.mensaje_id, "👍"]));
    const r = await envia(otra, conv, "respuesta", m.mensaje_id);
    return { conv, raiz: m.mensaje_id, raizSeq: Number(m.mensaje_seq), ultimoSeq: Number(r.mensaje_seq), ruta, adjunto: (await b.uno("select id from public.chat_adjuntos where ruta = $1", [ruta])).id };
  };
  L.general = await monta((await b.uno("select id from public.chat_conversaciones where es_general")).id, P.admin, P.admin2);
  L.privado = await monta(await crea("gerencia", true, P.admin2, P.ana), P.admin2, P.admin);
  L.publico = await monta(await crea("bodega", false, P.admin2), P.admin, P.admin2);
  L.anuncios = await monta(await crea("anuncios", false, P.admin2, P.ana, ...PAPELES_SIN_ADMIN.map(([, u]) => u)), P.admin, P.admin2);
  L.archivado = await monta(await crea("viejo", false, P.admin2, P.ana), P.admin, P.admin2);
  L.dm = await monta(pasa(await b.pide(P.caro, "select public.chat_abrir_directo($1::uuid[]) id", [lista(P.beto)])).filas[0].id, P.caro, P.beto);
  pasa(await b.pide(P.admin, "select public.chat_editar_canal($1, '{\"solo_admin_publica\":true}')", [L.anuncios.conv]));
  pasa(await b.pide(P.admin, "select public.chat_editar_canal($1, '{\"archivado\":true}')", [L.archivado.conv]));
  await b.fija();
};
beforeAll(async () => { b = await baseCon443(); await prepara(); }, TIEMPO);
afterEach(() => b.deshaz());
afterAll(() => b.cierra());

// =====================================================================================================================
/** Todo lo que se puede hacer en un lugar. Cada una contesta si de verdad se pudo (hizo algo o enseñó algo). */
const ACCIONES: Record<string, (uid: string | null, l: Lugar, amr: Amr, rol: string) => Promise<boolean>> = {
  "leer reacciones": async (u, l, a, r) => (await b.pide(u, "select 1 from public.chat_reacciones where mensaje_id = $1", [l.raiz], a, r)).filas.length > 0,
  "leer adjunto": async (u, l, a, r) => (await b.pide(u, "select ruta from public.chat_adjuntos where mensaje_id = $1", [l.raiz], a, r)).filas.length > 0,
  "leer objeto": async (u, l, a, r) => (await b.pide(u, LEER_OBJETO, [l.ruta], a, r)).filas.length > 0,
  buscar: async (u, l, a, r) => (await b.pide(u, BUSCAR, ["zanahoria"], a, r)).filas.some((f) => f.mensaje_id === l.raiz),
  "ver hilos": async (u, l, a, r) => (await b.pide(u, HILOS_DE, [l.conv], a, r)).filas.length > 0,
  seguir: async (u, l, a, r) => {
    if (u) await b.dueno("delete from public.chat_hilos_seguidos where raiz_id = $1 and user_id = $2", [l.raiz, u]);
    const x = await b.pide(u, SEGUIR, [l.raiz, true], a, r);
    return !x.codigo && (await cuenta("public.chat_hilos_seguidos where raiz_id = $1 and user_id = $2 and sigue", [l.raiz, u])) === 1;
  },
  "mis hilos": async (u, l, a, r) => {
    if (u) await b.dueno("insert into public.chat_hilos_seguidos (raiz_id, user_id) values ($1, $2) on conflict do nothing", [l.raiz, u]);
    return (await b.pide(u, MIS_HILOS, [], a, r)).filas.some((f) => f.raiz_id === l.raiz);
  },
  "marcar hilo": async (u, l, a, r) => {
    if (u) await b.dueno("insert into public.chat_hilos_seguidos (raiz_id, user_id) values ($1, $2) on conflict (raiz_id, user_id) do update set leido_hasta = 0", [l.raiz, u]);
    await b.pide(u, MARCAR, [l.raiz, l.ultimoSeq], a, r);
    return (await cuenta("public.chat_hilos_seguidos where raiz_id = $1 and user_id = $2 and leido_hasta > 0", [l.raiz, u])) > 0;
  },
  reaccionar: async (u, l, a, r) => !(await b.pide(u, REACCIONAR, [l.raiz, "🙏"], a, r)).codigo && (await cuenta("public.chat_reacciones where emoji = '🙏'")) === 1,
  subir: async (u, l, a, r) => !(await b.pide(u, PEDIR, [l.conv, "application/pdf", 5], a, r)).codigo && (await cuenta("public.chat_archivos_subidos where conversacion_id = $1 and subido_por = $2 and estado = 'pendiente'", [l.conv, u])) === 1,
  "responder con archivo": async (u, l, a, r) => {
    const x = await guarda(l.conv, u ?? P.ana);
    return !(await b.pide(u, CON_ARCHIVOS, [l.conv, adj(x), l.raiz], a, r)).codigo && (await cuenta("public.chat_adjuntos where ruta = $1", [x])) === 1;
  },
  "enviar con archivo": async (u, l, a, r) => {
    const x = await guarda(l.conv, u ?? P.ana);
    return !(await b.pide(u, CON_ARCHIVOS, [l.conv, adj(x), null], a, r)).codigo && (await cuenta("public.chat_adjuntos where ruta = $1", [x])) === 1;
  },
};
const LECTURA = ["leer reacciones", "leer adjunto", "leer objeto", "buscar", "ver hilos", "seguir", "mis hilos", "marcar hilo"];
const TODO = Object.keys(ACCIONES);
const puede = async (uid: string | null, l: Lugar, amr: Amr = CON_CLAVE, rol = "authenticated") => {
  const si: string[] = [];
  for (const [nombre, hace] of Object.entries(ACCIONES)) if (await deprueba(() => hace(uid, l, amr, rol))) si.push(nombre);
  return si;
};

describe("quién puede qué, y dónde", () => {
  it("miembro: todo, en el general, en un privado, en un público y en su directo", async () => {
    expect(await puede(P.ana, L.general)).toEqual(TODO);
    expect(await puede(P.ana, L.privado)).toEqual(TODO);
    expect(await puede(P.admin2, L.publico)).toEqual(TODO);
    expect(await puede(P.beto, L.dm)).toEqual(TODO);
  });
  it.each(PAPELES_SIN_ADMIN)("papel «%s»: en un público del que no es miembro, solo lee; en un privado y un directo ajenos, nada", async (_papel, yo) => {
    expect(await puede(yo, L.general)).toEqual(TODO);
    expect(await puede(yo, L.publico)).toEqual(LECTURA);
    expect(await puede(yo, L.privado)).toEqual([]);
    expect(await puede(yo, L.dm)).toEqual([]);
  });
  it("canal de anuncios: quien no es admin reacciona y responde con archivos, pero no publica; el admin, todo", async () => {
    expect(await puede(P.ventas, L.anuncios)).toEqual(TODO.filter((x) => x !== "enviar con archivo"));
    expect(await puede(P.admin2, L.anuncios)).toEqual(TODO);
  });
  it("conversación archivada: se lee, y no se reacciona, no se sube y no se envía, tampoco el admin", async () => {
    for (const u of [P.ana, P.admin]) expect(await puede(u, L.archivado)).toEqual(LECTURA);
  });
  it("sin aceptar el aviso: lee y lleva lo suyo; no reacciona, no sube, no envía", async () => {
    await b.dueno("delete from public.chat_aviso_aceptado where user_id = $1", [P.ana]);
    expect(await puede(P.ana, L.privado)).toEqual(LECTURA);
  });
  it("un admin, en su chat normal, no hace nada en un directo ajeno, ni con la vista de administrador encendida", async () => {
    expect(await puede(P.admin, L.dm)).toEqual([]);
    await ajusta({ vista_admin: true });
    expect(await puede(P.admin, L.dm)).toEqual([]);
  });
  it("cuenta de baja: nada, aunque siga siendo miembro", async () => {
    await b.dueno("update public.profiles set left_at = current_date where id = any($1::uuid[])", [lista(P.ana, P.admin2)]);
    for (const u of [P.ana, P.admin2]) expect(await puede(u, L.privado)).toEqual([]);
  });
  it("ensayo: quien está en la lista, todo; quien no, nada, tampoco un admin; con el chat apagado, nadie", async () => {
    await ajusta({ activo: false, piloto: [P.ana] });
    expect(await puede(P.ana, L.privado)).toEqual(TODO);
    for (const u of [P.admin, P.admin2]) expect(await puede(u, L.privado)).toEqual([]);
    await ajusta({ piloto: [] });
    expect(await puede(P.ana, L.privado)).toEqual([]);
  });
  it("ex miembro: al sacarla del privado pierde todo en el acto, también los archivos que ella subió", async () => {
    const mio = await guarda(L.privado.conv, P.ana), suelto = await guarda(L.privado.conv, P.ana);
    pasa(await b.pide(P.ana, CON_ARCHIVOS, [L.privado.conv, adj(mio), null]));
    for (const r of [mio, suelto]) expect(pasa(await b.pide(P.ana, LEER_OBJETO, [r])).filas).toHaveLength(1);
    pasa(await b.pide(P.admin, "select public.chat_miembros_de_canal($1, '{}', $2::uuid[])", [L.privado.conv, lista(P.ana)]));
    expect(await puede(P.ana, L.privado)).toEqual([]);
    for (const r of [mio, suelto]) expect(pasa(await b.pide(P.ana, LEER_OBJETO, [r])).filas).toEqual([]);
  });
  it.each(CERRADAS)("sesión que no es propia o no lo dice (%s): nada, ni quien no es admin ni un admin", async (_n, amr) => {
    expect(await puede(P.ana, L.privado, amr)).toEqual([]);
    expect(await puede(P.admin, L.general, amr)).toEqual([]);
  });
  it.each<[string, Amr]>([["contraseña", ["password"]], ["contraseña y segundo factor", [{ method: "password" }, { method: "totp" }]], ["«olvidé mi contraseña»", [{ method: "recovery" }]]])("sesión propia (%s): todo", async (_n, amr) => {
    expect(await puede(P.ana, L.privado, amr)).toEqual(TODO);
  });
  it("anónimo, y un authenticated sin persona dentro: nada", async () => {
    expect(await puede(null, L.publico, undefined, "anon")).toEqual([]);
    expect(await puede(null, L.publico)).toEqual([]);
  });
});

// =====================================================================================================================
// La tabla de puertas de docs/PLAN-chat-parte-2-rls.md, leída del documento: por cada celda que dice «sí» se quita ESA
// condición y nada más. Antes se comprueba que con todo en regla sí se puede: si no, el rechazo no demostraría nada.
describe("la tabla de puertas del plan, celda por celda", () => {
  const candidata: (typeof ACCIONES)[string] = async (u, l, a, r) => (await b.pide(u, CANDIDATOS, ["zanahoria"], a, r)).filas.some((f) => f.id === l.raiz);
  const con = (a: string) => ({ uid: P.ana, corre: (amr: Amr) => (a === "candidatos" ? candidata : ACCIONES[a])(P.ana, L.privado, amr, "authenticated") });
  const admin = (corre: (amr: Amr) => Promise<boolean>) => ({ uid: P.admin, corre, vista: true });
  const FILAS: Record<string, { uid: string; corre: (amr: Amr) => Promise<boolean>; vista?: boolean }> = {
    "chat_reaccionar": con("reaccionar"),
    "chat_archivo_nuevo": con("subir"),
    "chat_adjuntar_interno (enviar con archivos)": con("enviar con archivo"),
    "chat_reacciones (leer)": con("leer reacciones"),
    "chat_adjuntos (leer)": con("leer adjunto"),
    "chat_puede_leer_archivo": con("leer objeto"),
    "chat_buscar": con("buscar"),
    "chat_candidatos (los ids, para chat_buscar)": con("candidatos"),
    "chat_hilos_de": con("ver hilos"),
    "chat_mis_hilos": con("mis hilos"),
    "chat_marcar_hilo_leido": con("marcar hilo"),
    "chat_seguir_hilo": con("seguir"),
    "chat_admin_adjuntos": admin(async (amr) => (await b.pide(P.admin, ADMIN_ADJUNTOS, [L.dm.conv], amr)).filas.length > 0),
    "chat_admin_abrir_archivo": admin(async (amr) => (await b.pide(P.admin, ABRIR_ARCHIVO, [L.dm.adjunto], amr)).filas.length > 0),
    "chat_puede_leer_archivo (admin, archivo ajeno)": admin(async (amr) => (await b.pide(P.admin, LEER_OBJETO, [L.dm.ruta], amr)).filas.length > 0),
  };
  const PUERTAS = ["sesión propia", "cuenta activa", "ensayo o encendido", "aviso aceptado", "miembro", "no archivada", "canal de anuncios", "vista de administrador"];
  const filas = readFileSync(join(process.cwd(), "docs", "PLAN-chat-parte-2-rls.md"), "utf8").split(/\r?\n/)
    .filter((l) => /^\| `chat_/.test(l) && l.split("|").length === 13).map((l) => l.split("|").map((x) => x.trim().replaceAll("`", "")));
  const celdas = filas.flatMap((c) => PUERTAS.flatMap((puerta, i) => (c[3 + i].startsWith("sí") ? [{ f: c[1], i, puerta }] : [])));

  it("la tabla está entera", () => {
    expect(filas.map((c) => c[1])).toEqual(Object.keys(FILAS));
    expect(celdas.length).toBeGreaterThan(55);
  });
  it.each(celdas)("$f · $puerta", async ({ f, i }) => {
    const { uid, corre, vista } = FILAS[f];
    if (vista) { await ajusta({ vista_admin: true }); pasa(await b.pide(uid, ABRIR, [L.dm.conv])); pasa(await b.pide(uid, ABRIR_ARCHIVO, [L.dm.adjunto])); }
    expect(await deprueba(() => corre(CON_CLAVE)), "con todo en regla no se pudo: la prueba no demostraría nada").toBe(true);
    if (i === 1) await b.dueno("update public.profiles set left_at = current_date where id = $1", [uid]);
    if (i === 2) await b.dueno("update public.chat_ajustes set activo = false, piloto = $1::uuid[]", [lista(P.caro)]);
    if (i === 3) await b.dueno("delete from public.chat_aviso_aceptado where user_id = $1", [uid]);
    if (i === 4) await b.dueno("delete from public.chat_miembros where conversacion_id = $1 and user_id = $2", [L.privado.conv, uid]);
    if (i === 5) await b.dueno("update public.chat_conversaciones set archivado_en = now()");
    if (i === 6) await b.dueno("update public.chat_conversaciones set solo_admin_publica = true");
    if (i === 7) await b.dueno("update public.chat_ajustes set vista_admin = false");
    expect(await corre(i === 0 ? ENLACE : CON_CLAVE)).toBe(false);
  });
});

// =====================================================================================================================
describe("lo que cambia de la parte 1, y lo que no se puede tocar a mano", () => {
  const INTERNAS = ["chat_adjuntar_interno", "chat_a_quien_avisar", "chat_datos_de_hilo", "chat_al_borrar_mensaje", "chat_hilo_se_sigue_solo", "chat_tipos_de_archivo", "chat_extension_de", "chat_conv_de_ruta", "chat_un_emoji", "chat_huella_de_objeto", "chat_archivo_revisado"];
  it("el navegador puede ejecutar, además de las de la 441, exactamente estas", async () => {
    const lee = (x: BaseDePrueba) => x.dueno("select p.proname n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'chat\\_%' and has_function_privilege('authenticated', p.oid, 'execute') order by 1");
    const vieja = await baseCon441();
    const antes = (await lee(vieja)).map((f) => f.n), ahora = (await lee(b)).map((f) => f.n);
    await vieja.cierra();
    expect(antes.filter((n) => !ahora.includes(n))).toEqual([]);
    expect(ahora.filter((n) => !antes.includes(n))).toEqual(["chat_admin_abrir_archivo", "chat_admin_adjuntos", "chat_archivo_nuevo", "chat_buscar", "chat_candidatos", "chat_consulta", "chat_hilos_de", "chat_marcar_hilo_leido",
      "chat_mis_hilos", "chat_para_buscar", "chat_parte_2", "chat_puede_leer_archivo", "chat_reaccionar", "chat_seguir_hilo"]);
  }, TIEMPO);
  it("anónimo no ejecuta ninguna, y las internas no son del navegador", async () => {
    expect(await b.dueno("select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'chat\\_%' and has_function_privilege('anon', p.oid, 'execute')")).toEqual([]);
    expect(await cuenta("pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1::text[]) and not has_function_privilege('authenticated', p.oid, 'execute')", [lista(...INTERNAS)])).toBe(INTERNAS.length);
    rechaza(await b.pide(P.admin, "select public.chat_adjuntar_interno($1, $2, $3, '[]')", [L.dm.raiz, L.dm.conv, P.admin]), "42501", /permission denied/);
  });
  it.each(["chat_reacciones", "chat_adjuntos", "chat_hilos_seguidos", "chat_archivos_subidos"])("%s: nadie inserta, cambia ni borra directamente, ni un admin", async (t) => {
    const col = ({ chat_adjuntos: "mensaje_id", chat_archivos_subidos: "subido_por" } as Record<string, string>)[t] ?? "user_id";
    for (const uid of [P.ana, P.admin]) for (const sql of ["insert into public." + t + " default values", "update public." + t + " set " + col + " = " + col, "delete from public." + t, "truncate public." + t])
      rechaza(await b.pide(uid, sql), "42501", /permission denied/);
  });
  it("quién subió qué: el navegador no lo ve; el servidor lo lee y no lo escribe a mano", async () => {
    for (const uid of [P.ana, P.admin]) rechaza(await b.pide(uid, "select * from public.chat_archivos_subidos"), "42501", /permission denied/);
    expect(pasa(await servidor("select subido_por, conversacion_id, tipo, tamano, estado from public.chat_archivos_subidos where ruta = $1", [L.dm.ruta])).filas).toEqual([{ subido_por: P.caro, conversacion_id: L.dm.conv, tipo: "image/jpeg", tamano: 1000, estado: "revisado" }]);
    for (const sql of ["update public.chat_archivos_subidos set estado = 'pendiente'", "delete from public.chat_archivos_subidos", "insert into public.chat_archivos_subidos default values"]) rechaza(await servidor(sql), "42501", /permission denied/);
  });
  it("quién sigue un hilo y hasta dónde leyó no se puede ni preguntar", async () => {
    for (const uid of [P.ana, P.admin]) rechaza(await b.pide(uid, "select * from public.chat_hilos_seguidos"), "42501", /permission denied/);
    expect(pasa(await b.pide(null, "select user_id, leido_hasta from public.chat_hilos_seguidos where raiz_id = $1", [L.privado.raiz], undefined, "service_role")).filas.length, "el servidor sí, para no avisar de lo ya leído").toBe(2);
  });
  it("lo de la parte 1 que rechazaba un envío sigue rechazándolo; con un archivo que no existe, ahora por su motivo", async () => {
    const ENVIAR = "select * from public.chat_enviar($1, $2)";
    for (const t of ["  ", "x".repeat(10001)]) rechaza(await b.pide(P.caro, ENVIAR, [L.dm.conv, t]), "22023", /vacio o demasiado largo/);
    rechaza(await b.pide(P.caro, RESPONDER, [L.dm.conv, "x", L.privado.raiz, "{}"]), "22023", /el hilo no es/);
    rechaza(await b.pide(P.caro, CON_ARCHIVOS, [L.dm.conv, '[{"ruta":"x.jpg"}]', null]), "42501", /no es de esta conversacion/);
  });
});

// =====================================================================================================================
describe("reacciones", () => {
  const de = (m: string) => b.dueno("select user_id, emoji from public.chat_reacciones where mensaje_id = $1 order by emoji, user_id", [m]);
  it("un toque pone, otro quita, y solo lo mío; contesta a quién mandar la señal: los miembros que usan el chat", async () => {
    const r = pasa(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, "👍"]));
    expect([...r.filas[0].a].sort()).toEqual([P.admin, P.admin2, P.ana].sort());
    expect(await de(L.privado.raiz)).toEqual([P.admin, P.ana].sort().map((user_id) => ({ user_id, emoji: "👍" })));
    pasa(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, "👍"]));
    expect(await de(L.privado.raiz)).toEqual([{ user_id: P.admin, emoji: "👍" }]);
    await b.dueno("update public.profiles set left_at = current_date where id = $1", [P.admin2]);
    expect(pasa(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, "✅"])).filas[0].a).not.toContain(P.admin2);
  });
  it("20 emoji distintos como mucho; sumarse a uno que ya está, y quitar, siempre se puede", async () => {
    const emoji = (i: number) => String.fromCodePoint(0x1f600 + i);
    for (let i = 0; i < 19; i++) pasa(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, emoji(i)])); // con el 👍 de antes, 20
    rechaza(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, emoji(30)]), "22023", /demasiadas/);
    pasa(await b.pide(P.admin2, REACCIONAR, [L.privado.raiz, emoji(3)]));
    pasa(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, emoji(0)]));
    pasa(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, emoji(30)]));
  });
  it("un emoji y solo uno, de hasta 32 caracteres; los compuestos caben, y todos los que ofrece la pantalla también", async () => {
    for (const e of ["", "  ", null, "👍".repeat(33), "hola", "👍 👍", "👍👍", "❤️🔥", "👍a", "<b>", "👍\n👍", "&", "1", "#", "ñ", "日", "🇲", "🇲🇽🇺🇸", "\u{200d}", "👍\u{200d}", "\u{1f3fd}", "\u{fe0f}", "\u{24bd}\u{200d}\u{24be}", "🅰\u{200d}🅱", "👍\u{e0061}\u{e0062}\u{e007f}"]) rechaza(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, e]), "22023", /no es valida/);
    for (const e of ["❤️", "👩🏽‍💻", "1️⃣", "👨‍👩‍👧‍👦", "❤️‍🔥", "🇲🇽", "©️", "🆗", "🅰️", "Ⓜ️", "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}", ...REACCIONES_RAPIDAS.filter((x) => x !== "❤️"), ...GRUPOS_DE_EMOJI.flatMap((g) => g.emoji.map(([x]) => x))]) await deprueba(async () => pasa(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, e])));
  });
  it("borrado el mensaje, sus reacciones dejan de leerse y no se puede reaccionar", async () => {
    pasa(await b.pide(P.admin2, "select public.chat_borrar($1)", [L.privado.raiz]));
    expect(pasa(await b.pide(P.admin, "select * from public.chat_reacciones where mensaje_id = $1", [L.privado.raiz])).filas).toEqual([]);
    rechaza(await b.pide(P.ana, REACCIONAR, [L.privado.raiz, "👍"]), "42501", /no eres miembro/);
  });
  it("un mensaje ajeno contesta lo mismo que uno que no existe", async () => {
    expect(await b.pide(P.ventas, REACCIONAR, [L.privado.raiz, "👍"])).toEqual(await b.pide(P.ventas, REACCIONAR, [NADIE, "👍"]));
  });
});

// =====================================================================================================================
describe("archivos", () => {
  const conv = () => L.privado.conv;
  const manda = (rutas: string, uid = P.ana, c = conv()) => b.pide(uid, CON_ARCHIVOS, [c, rutas, null]);
  const lee = async (uid: string, ruta: string, amr: Amr = CON_CLAVE) => pasa(await b.pide(uid, LEER_OBJETO, [ruta], amr)).filas.length === 1;

  it("el tipo y el tamaño que se guardan son los que comprobó el servidor, no los que diga el navegador; el nombre se limpia", async () => {
    const ruta = await guarda(conv(), P.ana, { tipo: "text/plain", tamano: 2048 });
    const nombre = "../a\\b/fac" + String.fromCodePoint(0x202e) + "tura" + String.fromCodePoint(10) + ".txt";
    const m = pasa(await manda(JSON.stringify([{ ruta, nombre, tipo: "image/png", tamano: 5, ancho: 640, alto: "x; drop" }]))).filas[0].mensaje_id;
    expect(await b.uno("select mensaje_id, subido_por, nombre, tipo, tamano::int, ancho, alto from public.chat_adjuntos where ruta = $1", [ruta]))
      .toEqual({ mensaje_id: m, subido_por: P.ana, nombre: "..abfactura.txt", tipo: "text/plain", tamano: 2048, ancho: 640, alto: null });
  });
  it("sin nombre se llama «archivo», y uno larguísimo se corta a 200", async () => {
    const [x, y] = [await guarda(conv(), P.ana), await guarda(conv(), P.ana)];
    pasa(await manda(JSON.stringify([{ ruta: x }, { ruta: y, nombre: "n".repeat(500) }])));
    expect((await b.dueno("select char_length(nombre) n from public.chat_adjuntos where ruta = any($1::text[]) order by 1", ["{" + x + "," + y + "}"])).map((f) => f.n)).toEqual([7, 200]);
  });

  it("salen en el orden en que se eligieron, y el navegador puede pedir todas las columnas del contrato", async () => {
    const rutas = [await guarda(conv(), P.ana), await guarda(conv(), P.ana), await guarda(conv(), P.ana)].sort().reverse();
    const m = pasa(await manda(adj(...rutas))).filas[0].mensaje_id;
    const f = pasa(await b.pide(P.admin, "select " + COLUMNAS_DE_ADJUNTO + " from public.chat_adjuntos where mensaje_id = $1 order by orden", [m])).filas;
    expect(f.map((x) => [x.ruta, x.orden])).toEqual(rutas.map((r, i) => [r, i]));
    expect(pasa(await b.pide(P.admin, "select " + COLUMNAS_DE_REACCION + " from public.chat_reacciones where mensaje_id = $1", [L.privado.raiz])).filas).toHaveLength(1);
  });

  describe("lo que no se puede adjuntar, y entonces el mensaje tampoco queda", () => {
    const CASOS: [string, () => Promise<string>, string, RegExp][] = [
      ["revisado, pero de otra persona", () => guarda(conv(), P.admin), "42501", /no esta subido por ti/],
      ["sin sitio pedido, aunque el objeto esté", async () => { const r = conv() + "/" + randomUUID() + ".jpg"; await objeto(r); return r; }, "42501", /no esta subido por ti/],
      ["sin revisar", () => guarda(conv(), P.ana, { hasta: "pendiente" }), "42501", /no esta subido por ti/],
      ["rechazado", () => guarda(conv(), P.ana, { hasta: "rechazado" }), "42501", /no esta subido por ti/],
      ...(["pendiente", "rechazado"] as const).map((hasta): [string, () => Promise<string>, string, RegExp] => [hasta + " y sin objeto en el almacén", async () => {
        const r = await guarda(conv(), P.ana, { hasta }); await b.dueno("delete from storage.objects where name = $1", [r]); return r;
      }, "42501", /no esta subido por ti/]),
      ["de otra conversación, aunque sea mío y sea miembro", () => guarda(L.general.conv, P.ana), "42501", /no es de esta conversacion/],
      ["con «..» en la ruta", async () => conv() + "/../" + L.dm.ruta, "42501", /no es de esta conversacion/],
      ["con otra versión del objeto", async () => { const r = await guarda(conv(), P.ana); await b.dueno("update storage.objects set version = 'v2' where name = $1", [r]); return r; }, "42501", /no esta subido por ti/],
      ["con otro eTag", async () => { const r = await guarda(conv(), P.ana); await b.dueno("update storage.objects set metadata = metadata || '{\"eTag\":\"otro\"}' where name = $1", [r]); return r; }, "42501", /no esta subido por ti/],
      ["con otro objeto igual en la misma ruta (otro id)", async () => { const r = await guarda(conv(), P.ana); await b.dueno("delete from storage.objects where name = $1", [r]); await objeto(r); return r; }, "42501", /no esta subido por ti/],
      ["con el objeto ya borrado", async () => { const r = await guarda(conv(), P.ana); await b.dueno("delete from storage.objects where name = $1", [r]); return r; }, "42501", /no esta subido por ti/],
      ["con un tamaño guardado que no es el del objeto", async () => { const r = await guarda(conv(), P.ana); await b.dueno("update public.chat_archivos_subidos set tamano = 999 where ruta = $1", [r]); return r; }, "42501", /no esta subido por ti/],
    ];
    it.each(CASOS)("%s", async (_n, ruta, codigo, motivo) => {
      const r = await ruta(), antes = await cuenta("public.chat_mensajes");
      rechaza(await manda(adj(r)), codigo, motivo); // el navegador dice «image/jpeg» de 1 byte: miente
      const bueno = await guarda(conv(), P.ana);
      rechaza(await manda(adj(bueno, r)), codigo, motivo);
      expect([await cuenta("public.chat_mensajes"), await cuenta("public.chat_adjuntos where ruta = $1", [bueno])]).toEqual([antes, 0]);
    });
    it("el de 25 MB justos sí", async () => { pasa(await manda(adj(await guarda(conv(), P.ana, { tipo: "video/mp4", tamano: 26214400 })))); });
    it("ya usado: ni en otro mensaje, ni dos veces en el mismo, ni si aquel mensaje se borró", async () => {
      const ruta = await guarda(conv(), P.ana);
      rechaza(await manda(adj(ruta, ruta)), "22023", /ya va en un mensaje/);
      const m = pasa(await manda(adj(ruta))).filas[0].mensaje_id;
      rechaza(await manda(adj(ruta)), "22023", /ya va en un mensaje/);
      pasa(await b.pide(P.ana, "select public.chat_borrar($1)", [m]));
      rechaza(await manda(adj(ruta)), "22023", /ya va en un mensaje/);
    });
    it("diez sí, once no; y lo que no es una lista de archivos, tampoco", async () => {
      const rutas: string[] = [];
      for (let i = 0; i < 11; i++) rutas.push(await guarda(conv(), P.ana));
      rechaza(await manda(adj(...rutas)), "22023", /maximo 10/);
      pasa(await manda(adj(...rutas.slice(0, 10))));
      for (const x of ["[1]", "[null]", '["x"]', "[{}]", "[[]]"]) rechaza(await manda(x), "42501", /no es de esta conversacion/);
      for (const x of ["{}", '"x"', "7"]) expect((await manda(x)).codigo).toBe("22023");
    });
    it("reintentar el mismo envío no falla ni duplica los archivos", async () => {
      const ruta = await guarda(conv(), P.ana), id = randomUUID(), sql = "select * from public.chat_enviar($1, '', $2, null, false, '{}', null, '{}', $3::jsonb)";
      for (let i = 0; i < 2; i++) pasa(await b.pide(P.ana, sql, [conv(), id, adj(ruta)]));
      expect(await cuenta("public.chat_adjuntos where mensaje_id = $1", [id])).toBe(1);
    });
  });

  describe("pedir sitio para subir", () => {
    const pide = (p: unknown[], uid = P.ana, amr: Amr = CON_CLAVE) => b.pide(uid, PEDIR, p, amr);
    it("devuelve <conversación>/<uuid>.<ext>, con la extensión que dice src/lib/chat/archivos.ts para cada tipo, y queda pendiente", async () => {
      for (const tipo of TIPOS_DE_ARCHIVO) {
        const ruta = pasa(await pide([conv(), tipo, 26214400])).filas[0].ruta as string;
        expect(ruta).toMatch(new RegExp("^" + conv() + "/[0-9a-f-]{36}\\." + extensionDe(tipo) + "$"));
        expect(await b.uno("select conversacion_id, subido_por, tipo, tamano, estado, huella from public.chat_archivos_subidos where ruta = $1", [ruta])).toEqual({ conversacion_id: conv(), subido_por: P.ana, tipo, tamano: 26214400, estado: "pendiente", huella: null });
        expect((await b.uno("select public.chat_conv_de_ruta($1) c", [ruta])).c).toBe(conv());
      }
      expect(pasa(await pide([conv(), " Text/Plain; charset=UTF-8", 1])).filas[0].ruta).toMatch(/\.txt$/);
    });
    it("ni otro tipo, ni otro tamaño, ni donde no soy miembro; y entonces no queda nada apuntado", async () => {
      const antes = await cuenta("public.chat_archivos_subidos");
      for (const tipo of ["image/heic", "image/heif", "image/svg+xml", "text/html", "application/octet-stream", "", null]) rechaza(await pide([conv(), tipo, 10]), "22023", /tipo de archivo/);
      for (const n of [0, -1, 26214401, null]) rechaza(await pide([conv(), "image/png", n]), "22023", /25 MB/);
      for (const c of [L.dm.conv, L.publico.conv, NADIE, null]) rechaza(await pide([c, "image/png", 10]), "42501", /no eres miembro/);
      expect(await cuenta("public.chat_archivos_subidos")).toBe(antes);
    });
    it("40 en diez minutos por persona, cuente como cuente cada uno; el 41 no, y a los diez minutos otra vez", async () => {
      for (let i = 0; i < 40; i++) pasa(await pide([i % 2 ? conv() : L.general.conv, "image/png", 10]));
      await b.dueno("update public.chat_archivos_subidos set estado = 'rechazado' where subido_por = $1 and ruta like '%7%.png'", [P.ana]);
      rechaza(await pide([conv(), "image/png", 10]), "54000", /demasiados archivos seguidos/);
      pasa(await pide([conv(), "image/png", 10], P.admin));
      await b.dueno("update public.chat_archivos_subidos set creado_en = now() - interval '10 minutes' where subido_por = $1", [P.ana]);
      pasa(await pide([conv(), "image/png", 10]));
    });
  });

  describe("la revisión del servidor", () => {
    const revisa = (ruta: string, h: string | null, { bien = true as boolean | null, tipo = "image/jpeg" as string | null, tamano = 1000 as number | null, motivo = null as string | null } = {}) => servidor(REVISADO, [ruta, bien, tipo, tamano, motivo, h]);
    const nuevo = () => guarda(conv(), P.ana, { hasta: "pendiente" });
    it("no es para el navegador, ni la huella tampoco; un admin tampoco", async () => {
      const ruta = await nuevo(), h = await huella(ruta);
      for (const u of [P.ana, P.admin]) {
        rechaza(await b.pide(u, REVISADO, [ruta, true, "image/jpeg", 1000, null, h]), "42501", /permission denied/);
        rechaza(await b.pide(u, "select public.chat_huella_de_objeto($1)", [ruta]), "42501", /permission denied/);
      }
      expect(await estado(ruta)).toBe("pendiente");
    });
    it("bien: guarda el tipo y el tamaño de verdad, y qué objeto se miró", async () => {
      const ruta = await nuevo(), h = await huella(ruta);
      expect(JSON.parse(h!).slice(1)).toEqual(["v1", "e-v1", "1000"]);
      expect(pasa(await revisa(ruta, h, { tipo: "image/png" })).filas).toEqual([{ bien: true }]);
      expect(await b.uno("select tipo, tamano, estado, motivo, huella, revisado_en is not null r from public.chat_archivos_subidos where ruta = $1", [ruta])).toEqual({ tipo: "image/png", tamano: 1000, estado: "revisado", motivo: null, huella: h, r: true });
    });
    it("lo que el servidor diga tiene que seguir siendo válido; si no, error y sigue pendiente", async () => {
      const ruta = await nuevo(), h = await huella(ruta);
      for (const tipo of ["image/heic", "text/html", null]) rechaza(await revisa(ruta, h, { tipo }), "22023", /tipo de archivo/);
      for (const tamano of [0, 26214401, null]) rechaza(await revisa(ruta, h, { tamano }), "22023", /25 MB/);
      rechaza(await revisa(ruta, h, { bien: null }), "22023", /falta decir/);
      rechaza(await revisa(conv() + "/x.jpg", h), "55000", /no esta pendiente/);
      expect(await estado(ruta)).toBe("pendiente");
    });
    it.each<[string, (ruta: string) => Promise<unknown>]>([
      ["otra versión", (r) => b.dueno("update storage.objects set version = 'v2' where name = $1", [r])],
      ["otro objeto en la misma ruta", async (r) => { await b.dueno("delete from storage.objects where name = $1", [r]); await objeto(r); }],
      ["el objeto desapareció", (r) => b.dueno("delete from storage.objects where name = $1", [r])],
    ])("si cambia mientras se revisa (%s): contesta que no y queda rechazado", async (_n, cambiaElObjeto) => {
      const ruta = await nuevo(), h = await huella(ruta);
      await cambiaElObjeto(ruta);
      expect(pasa(await revisa(ruta, h)).filas).toEqual([{ bien: false }]);
      expect(await b.uno("select estado, motivo, huella from public.chat_archivos_subidos where ruta = $1", [ruta])).toEqual({ estado: "rechazado", motivo: "el objeto cambio durante la revision", huella: null });
    });
    it("sin huella, sin objeto o con un tamaño que no es el del objeto: tampoco", async () => {
      const [x, y, z] = [await nuevo(), await nuevo(), await nuevo()];
      await b.dueno("delete from storage.objects where name = $1", [y]);
      expect([(await revisa(x, null)).filas, (await revisa(y, null)).filas, (await revisa(z, await huella(z), { tamano: 999 })).filas]).toEqual([[{ bien: false }], [{ bien: false }], [{ bien: false }]]);
    });
    it("rechazar no pide huella, guarda el motivo, y es para siempre: ni con otro objeto subido a la misma ruta se revive, se adjunta o se lee", async () => {
      const ruta = await nuevo();
      expect(pasa(await revisa(ruta, null, { bien: false, tipo: null, tamano: null, motivo: "no es una foto" })).filas).toEqual([{ bien: false }]);
      expect((await b.uno("select motivo from public.chat_archivos_subidos where ruta = $1", [ruta])).motivo).toBe("no es una foto");
      await b.dueno("delete from storage.objects where name = $1", [ruta]);
      await objeto(ruta, 1000, "v2");
      for (const bien of [true, false]) rechaza(await revisa(ruta, await huella(ruta), { bien }), "55000", /no esta pendiente/);
      expect(await estado(ruta)).toBe("rechazado");
      rechaza(await manda(adj(ruta)), "42501", /no esta subido por ti/);
      expect(await lee(P.ana, ruta)).toBe(false);
    });
    it("lo revisado no se revisa otra vez", async () => {
      const ruta = await guarda(conv(), P.ana);
      for (const bien of [true, false]) rechaza(await revisa(ruta, await huella(ruta), { bien }), "55000", /no esta pendiente/);
      expect(await estado(ruta)).toBe("revisado");
    });
    it("si el almacén no tuviera versión, eTag o tamaño, la huella no falla y sigue atada al id", async () => {
      await b.db.exec("alter table storage.objects drop column version; update storage.objects set metadata = null");
      const ruta = conv() + "/" + randomUUID() + ".jpg";
      await b.dueno("insert into public.chat_archivos_subidos (ruta, conversacion_id, subido_por, tipo) values ($1, $2, $3, 'image/jpeg')", [ruta, conv(), P.ana]);
      await b.dueno("insert into storage.objects (bucket_id, name) values ('chat-files', $1)", [ruta]);
      const id = (await b.uno("select id from storage.objects where name = $1", [ruta])).id;
      expect(JSON.parse((await huella(ruta))!)).toEqual([id, null, null, null]);
      expect(pasa(await revisa(ruta, await huella(ruta))).filas).toEqual([{ bien: true }]);
      await deprueba(async () => { await b.dueno("update storage.objects set id = gen_random_uuid() where name = $1", [ruta]); rechaza(await manda(adj(ruta)), "42501", /no esta subido por ti/); });
      pasa(await manda(adj(ruta)));
    });
    it("un objeto de otro cubo con el mismo nombre no cuenta", async () => {
      const ruta = conv() + "/" + randomUUID() + ".jpg";
      await b.dueno("insert into storage.objects (bucket_id, name) values ('otro-cubo', $1)", [ruta]);
      expect(await huella(ruta)).toBeNull();
    });
  });

  it("el navegador no toca el almacén: ni leer, ni subir, ni cambiar, ni borrar en el cubo del chat; y el otro cubo, como antes", async () => {
    const suelto = await guarda(conv(), P.ana);
    for (const uid of [P.ana, P.admin2, P.admin]) {
      expect(pasa(await b.pide(uid, "select 1 from storage.objects where bucket_id = 'chat-files'")).filas).toEqual([]);
      for (const n of [suelto + "x", conv() + "/" + randomUUID() + ".jpg", L.general.conv + "/" + randomUUID() + ".jpg"])
        rechaza(await b.pide(uid, "insert into storage.objects (bucket_id, name, owner_id) values ('chat-files', $1, $2)", [n, uid]), "42501", /row-level security/);
      for (const sql of ["update storage.objects set version = 'x' where bucket_id = 'chat-files' returning 1", "delete from storage.objects where bucket_id = 'chat-files' returning 1"]) expect(pasa(await b.pide(uid, sql)).filas).toEqual([]);
    }
    expect(await cuenta("storage.objects where bucket_id = 'chat-files' and version = 'v1'")).toBe(Object.keys(L).length + 1);
    await b.dueno("insert into storage.objects (bucket_id, name, owner_id) values ('otro-cubo', 'a', $1), ('otro-cubo', 'b', $2)", [P.ana, P.beto]);
    expect(pasa(await b.pide(P.ana, "select name from storage.objects")).filas).toEqual([{ name: "a" }]);
  });

  describe("leer: se comprueba en cada lectura", () => {
    it("sin enviar: solo quien lo subió, y solo si está revisado", async () => {
      for (const hasta of ["pendiente", "rechazado"] as const) expect(await lee(P.ana, await guarda(conv(), P.ana, { hasta }))).toBe(false);
      const ruta = await guarda(conv(), P.ana);
      expect([await lee(P.ana, ruta), await lee(P.admin, ruta), await lee(P.beto, ruta)]).toEqual([true, false, false]);
      pasa(await manda(adj(ruta)));
      expect([await lee(P.ana, ruta), await lee(P.admin, ruta), await lee(P.beto, ruta)]).toEqual([true, true, false]);
    });
    it("borrado el mensaje, nadie lo lee, tampoco quien lo subió; si se restaurara, vuelve", async () => {
      const { ruta, raiz } = L.privado;
      expect([await lee(P.admin2, ruta), await lee(P.ana, ruta)]).toEqual([true, true]);
      pasa(await b.pide(P.admin2, "select public.chat_borrar($1)", [raiz]));
      expect([await lee(P.admin2, ruta), await lee(P.ana, ruta)]).toEqual([false, false]);
      expect(pasa(await b.pide(P.admin2, "select * from public.chat_adjuntos where mensaje_id = $1", [raiz])).filas).toEqual([]);
      await b.dueno("update public.chat_mensajes set borrado_en = null where id = $1", [raiz]);
      expect([await lee(P.admin2, ruta), await lee(P.ana, ruta)]).toEqual([true, true]);
    });
    it("un canal público que pasa a privado: quien no era miembro deja de leer sus archivos", async () => {
      expect(await lee(P.ventas, L.publico.ruta)).toBe(true);
      pasa(await b.pide(P.admin, "select public.chat_editar_canal($1, '{\"privado\":true}')", [L.publico.conv]));
      expect(await lee(P.ventas, L.publico.ruta)).toBe(false);
    });
    it("preguntar a mano por una ruta ajena, inexistente o rara contesta que no, sin fallar", async () => {
      for (const r of [L.dm.ruta, L.dm.conv + "/" + randomUUID() + ".jpg", "x", "", null]) expect(pasa(await b.pide(P.ventas, "select public.chat_puede_leer_archivo($1) x", [r])).filas).toEqual([{ x: false }]);
    });
  });

  describe("la vista de administrador", () => {
    const abre = async (uid = P.admin) => { await ajusta({ vista_admin: true }); pasa(await b.pide(uid, ABRIR, [L.dm.conv])); };
    const rastros = () => cuenta("public.chat_registro where accion = 'abrir_archivo'");
    it("sin el rastro de hoy de la conversación, ni la lista ni un archivo; el de ayer no vale", async () => {
      await ajusta({ vista_admin: true });
      const cerrado = async () => { rechaza(await b.pide(P.admin, ADMIN_ADJUNTOS, [L.dm.conv]), "55000", /abre primero/); rechaza(await b.pide(P.admin, ABRIR_ARCHIVO, [L.dm.adjunto]), "55000", /abre primero/); };
      await cerrado();
      await abre();
      await b.dueno("update public.chat_lecturas_admin set dia = dia - 1");
      await cerrado();
      rechaza(await b.pide(P.admin, ABRIR_ARCHIVO, [NADIE]), "55000", /abre primero/);
      expect(await rastros()).toBe(0);
    });
    it("quien no es admin: no, ni encendida", async () => {
      await abre();
      for (const [, u] of PAPELES_SIN_ADMIN) { rechaza(await b.pide(u, ADMIN_ADJUNTOS, [L.dm.conv]), "42501", /solo el admin/); rechaza(await b.pide(u, ABRIR_ARCHIVO, [L.dm.adjunto]), "42501", /solo el admin/); }
    });
    it("lista los archivos, también los de mensajes borrados, y ver la lista no deja leer ninguno", async () => {
      pasa(await b.pide(P.caro, "select public.chat_borrar($1)", [L.dm.raiz]));
      await abre();
      const f = pasa(await b.pide(P.admin, ADMIN_ADJUNTOS, [L.dm.conv])).filas;
      expect(f).toMatchObject([{ id: L.dm.adjunto, ruta: L.dm.ruta, subido_por: P.caro, tipo: "image/jpeg" }]);
      expect(f[0].borrado_en).not.toBeNull();
      expect(Object.keys(f[0])).toEqual(["id", "mensaje_id", "conversacion_id", "subido_por", "ruta", "nombre", "tipo", "tamano", "ancho", "alto", "creado_en", "orden", "borrado_en"]);
      expect(await lee(P.admin, L.dm.ruta)).toBe(false);
      expect(pasa(await b.pide(P.admin, ABRIR_ARCHIVO, [L.dm.adjunto])).filas).toEqual([{ ruta: L.dm.ruta }]);
      expect(await lee(P.admin, L.dm.ruta), "el de un mensaje borrado, con su rastro").toBe(true);
    });
    it("abrir uno apunta quién y cuál; vale para ese archivo, ese admin y 5 minutos, y no dentro de «Cambiar usuario»", async () => {
      const otro = await guarda(L.dm.conv, P.beto);
      pasa(await b.pide(P.beto, CON_ARCHIVOS, [L.dm.conv, adj(otro), null]));
      await abre();
      pasa(await b.pide(P.admin, ABRIR_ARCHIVO, [L.dm.adjunto]));
      expect(await b.uno("select actor_id, conversacion_id, detalle ->> 'adjunto' adjunto, cuando = now() ahora from public.chat_registro where accion = 'abrir_archivo'"))
        .toEqual({ actor_id: P.admin, conversacion_id: L.dm.conv, adjunto: L.dm.adjunto, ahora: true });
      expect([await lee(P.admin, L.dm.ruta), await lee(P.admin, otro), await lee(P.admin2, L.dm.ruta), await lee(P.ventas, L.dm.ruta), await lee(P.admin, L.dm.ruta, ENLACE)]).toEqual([true, false, false, false, false]);
      await b.dueno("update public.chat_registro set cuando = now() - interval '4 minutes 59 seconds' where accion = 'abrir_archivo'");
      expect(await lee(P.admin, L.dm.ruta)).toBe(true);
      await b.dueno("update public.chat_registro set cuando = now() - interval '5 minutes' where accion = 'abrir_archivo'");
      expect(await lee(P.admin, L.dm.ruta)).toBe(false);
    });
    it("el rastro no basta si después se apaga la vista o deja de ser admin", async () => {
      await abre();
      pasa(await b.pide(P.admin, ABRIR_ARCHIVO, [L.dm.adjunto]));
      await deprueba(async () => { await ajusta({ vista_admin: false }); expect(await lee(P.admin, L.dm.ruta)).toBe(false); });
      await b.dueno("update public.profiles set role = 'sales' where id = $1", [P.admin]);
      expect(await lee(P.admin, L.dm.ruta)).toBe(false);
    });
    it("provocar un error al abrirlo enseña la ruta pero deshace el rastro, y sin rastro la ruta no abre nada", async () => {
      await abre();
      const r = await b.pide(P.admin, "select public.chat_admin_abrir_archivo($1)::int", [L.dm.adjunto]);
      expect(r).toMatchObject({ codigo: "22P02", mensaje: expect.stringContaining(L.dm.ruta) });
      expect([await rastros(), await lee(P.admin, L.dm.ruta)]).toEqual([0, false]);
    });
    it("nadie se inventa el rastro", async () => {
      rechaza(await b.pide(P.admin, "insert into public.chat_registro (actor_id, accion) values ($1, 'abrir_archivo')", [P.admin]), "42501", /permission denied/);
      rechaza(await b.pide(P.admin, "select public.chat_apunta($1, $2, 'abrir_archivo')", [P.admin, L.dm.conv]), "42501", /permission denied/);
    });
  });
});

// =====================================================================================================================
describe("hilos", () => {
  const hilo = async (uid: string, l: Lugar) => pasa(await b.pide(uid, HILOS_DE, [l.conv])).filas.find((f) => f.raiz_id === l.raiz);
  const mio = async (uid: string, l: Lugar) => pasa(await b.pide(uid, MIS_HILOS)).filas.find((f) => f.raiz_id === l.raiz);
  const avisa = async (m: string) => (pasa(await b.pide(null, "select public.chat_a_quien_avisar($1) a", [m], undefined, "service_role")).filas[0].a as string[]).sort();
  const borra = async (uid: string, m: string) => pasa(await b.pide(uid, "select public.chat_borrar($1)", [m]));

  it("cuenta respuestas sin borrar, la última, y hasta tres personas, la más reciente primero; sin una columna de texto", async () => {
    const l = L.general;
    for (const u of [P.ana, P.beto, P.caro, P.ana]) await envia(u, l.conv, "otra", l.raiz);
    const u = await envia(P.ventas, l.conv, "la última", l.raiz);
    expect(await hilo(P.ana, l)).toMatchObject({ conversacion_id: l.conv, raiz_borrada: false, respuestas: 6, autores: [P.ventas, P.ana, P.caro] });
    await borra(P.ventas, u.mensaje_id);
    const h = (await hilo(P.ana, l))!;
    expect(h).toMatchObject({ respuestas: 5, autores: [P.ana, P.caro, P.beto] });
    expect(Number(h.ultimo_seq)).toBeLessThan(Number(u.mensaje_seq));
    expect(Object.keys(h)).toEqual(["raiz_id", "conversacion_id", "raiz_seq", "raiz_creado_en", "raiz_borrada", "respuestas", "ultimo_seq", "ultima_en", "autores"]);
    expect(Object.keys((await mio(P.ana, l))!)).toEqual([...Object.keys(h), "sigo", "leido_hasta", "nuevas"]);
  });
  it("raíz borrada: el hilo sigue y lo dice; sin respuestas vivas, ya no hay hilo", async () => {
    const l = L.privado;
    await borra(P.admin2, l.raiz);
    expect(await hilo(P.ana, l)).toMatchObject({ raiz_borrada: true, respuestas: 1 });
    expect(await mio(P.admin2, l)).toMatchObject({ raiz_borrada: true, nuevas: 1 });
    pasa(await b.pide(P.ana, SEGUIR, [l.raiz, true]));
    await borra(P.admin, (await b.uno("select id from public.chat_mensajes where hilo_de = $1", [l.raiz])).id);
    expect([await hilo(P.ana, l), await mio(P.admin2, l)]).toEqual([undefined, undefined]);
    rechaza(await b.pide(P.ana, SEGUIR, [l.raiz, false]), "42501", /no se puede leer/);
  });
  it("el tramo es por el seq de la raíz, con los dos extremos", async () => {
    const { conv, raizSeq: s } = L.privado, en = async (x: number, y: number) => pasa(await b.pide(P.ana, "select raiz_id from public.chat_hilos_de($1, $2, $3)", [conv, x, y])).filas.length;
    expect([await en(s, s), await en(s + 1, s + 99), await en(0, s - 1)]).toEqual([1, 0, 0]);
  });
  it("se sigue solo al abrirlo, al responder y al ser mencionado (en la raíz, en una respuesta o al editarla); los demás no", async () => {
    const l = L.general;
    const raiz = (await envia(P.ana, l.conv, "abro", null, [P.gerente])).mensaje_id, aqui = { ...l, raiz };
    const r = await envia(P.beto, l.conv, "respondo", raiz, [P.caro]);
    for (const u of [P.ana, P.beto, P.caro, P.gerente]) expect(await mio(u, aqui), u).toMatchObject({ sigo: true });
    expect([await mio(P.ventas, aqui), await mio(P.chofer, aqui)]).toEqual([undefined, undefined]);
    pasa(await b.pide(P.beto, "select public.chat_editar($1, 'respondo mejor', $2::uuid[])", [r.mensaje_id, lista(P.caro, P.chofer)]));
    expect(await mio(P.chofer, aqui)).toMatchObject({ sigo: true, nuevas: 1 });
  });
  it("un mensaje de la línea principal no escribe ninguna fila, y una respuesta más de la misma persona tampoco", async () => {
    const foto = () => b.dueno("select *, xmin::text from public.chat_hilos_seguidos order by raiz_id, user_id");
    await envia(P.ana, L.general.conv, "respondo", L.general.raiz);
    const antes = await foto();
    await envia(P.ana, L.general.conv, "suelto", null, [P.beto]);
    await envia(P.ana, L.general.conv, "respondo otra vez", L.general.raiz);
    expect(await foto()).toEqual(antes);
  });
  it("nuevas: las de otros después de mi puntero, sin borradas; lo de antes de que me mencionaran no cuenta", async () => {
    const l = L.general;
    const x = await envia(P.ana, l.conv, "una", l.raiz);
    await envia(P.beto, l.conv, "dos", l.raiz, [P.caro]);
    expect([(await mio(P.caro, l))!.nuevas, (await mio(P.ana, l))!.nuevas, (await mio(P.beto, l))!.nuevas, (await mio(P.admin, l))!.nuevas]).toEqual([1, 1, 0, 3]);
    await borra(P.ana, x.mensaje_id);
    expect((await mio(P.admin, l))!.nuevas).toBe(2);
  });
  it("el puntero solo avanza, es solo mío y no pasa de la última respuesta", async () => {
    const l = L.privado, leido = async (u: string) => Number((await b.uno("select leido_hasta l from public.chat_hilos_seguidos where raiz_id = $1 and user_id = $2", [l.raiz, u])).l);
    const deAdmin = await leido(P.admin);
    pasa(await b.pide(P.admin2, MARCAR, [l.raiz, 999999]));
    expect(await leido(P.admin2)).toBe(l.ultimoSeq);
    for (const n of [1, 0, -5, null]) pasa(await b.pide(P.admin2, MARCAR, [l.raiz, n]));
    expect([await leido(P.admin2), await leido(P.admin)]).toEqual([l.ultimoSeq, deAdmin]);
    expect((await mio(P.admin2, l))!.nuevas).toBe(0);
    pasa(await b.pide(P.ana, MARCAR, [l.raiz, 999999])); // no lo sigue: no guarda nada ni la hace seguirlo
    expect(await cuenta("public.chat_hilos_seguidos where raiz_id = $1 and user_id = $2", [l.raiz, P.ana])).toBe(0);
  });
  it("primero los que tienen respuestas nuevas, y dentro el más reciente", async () => {
    const abre = async (t: string) => (await envia(P.ana, L.general.conv, t)).mensaje_id as string;
    const [x, y, z] = [await abre("x"), await abre("y"), await abre("z")];
    for (const m of [x, y, z]) await envia(P.beto, L.general.conv, "r", m);
    pasa(await b.pide(P.ana, MARCAR, [z, 999999]));
    expect(pasa(await b.pide(P.ana, MIS_HILOS)).filas.map((f) => f.raiz_id)).toEqual([y, x, z]);
  });
  it("seguir y dejar de seguir decide a quién se avisa; la mención avisa siempre, y volver a responder lo vuelve a seguir", async () => {
    const l = L.privado, r = async (m: string[] = []) => avisa((await envia(P.admin, l.conv, "r", l.raiz, m)).mensaje_id);
    expect(await r()).toEqual([P.admin2]);
    pasa(await b.pide(P.ana, SEGUIR, [l.raiz, true]));
    expect(await r()).toEqual([P.admin2, P.ana].sort());
    pasa(await b.pide(P.admin2, SEGUIR, [l.raiz, false]));
    pasa(await b.pide(P.ana, SEGUIR, [l.raiz, false]));
    expect(await r()).toEqual([]);
    expect(await mio(P.ana, l)).toBeUndefined();
    expect(await r([P.ana])).toEqual([P.ana]);
    expect(await r(), "la mención no la vuelve a meter en el hilo").toEqual([]);
    await envia(P.ana, l.conv, "vuelvo", l.raiz);
    expect(await r()).toEqual([P.ana]);
  });
  it("dejar de seguir ANTES de que me toque también vale; y volver a seguir no trae lo atrasado", async () => {
    const l = L.privado;
    pasa(await b.pide(P.ana, SEGUIR, [l.raiz, false]));
    await envia(P.admin, l.conv, "te menciono", l.raiz, [P.ana]);
    expect(await mio(P.ana, l)).toBeUndefined();
    pasa(await b.pide(P.ana, SEGUIR, [l.raiz, true]));
    expect(await mio(P.ana, l)).toMatchObject({ sigo: true, nuevas: 0 });
  });
  it("seguirlo no salta lo silenciado ni «nada»; y quien sigue un hilo de un público sin ser miembro no recibe avisos", async () => {
    const l = L.privado, r = async () => avisa((await envia(P.admin, l.conv, "r", l.raiz)).mensaje_id);
    const prefiere = async (p: object) => pasa(await b.pide(P.admin2, "select public.chat_mis_preferencias($1, $2::jsonb)", [l.conv, JSON.stringify(p)]));
    for (const p of [{ silenciado: true }, { silenciado: false, avisos: "nada" }]) { await prefiere(p); expect(await r()).toEqual([]); }
    await prefiere({ avisos: "menciones" });
    expect(await r()).toEqual([P.admin2]);
    pasa(await b.pide(P.ventas, SEGUIR, [L.publico.raiz, true]));
    expect(await avisa((await envia(P.admin2, L.publico.conv, "r", L.publico.raiz)).mensaje_id)).toEqual([P.admin]);
  });
  it("avisar a todo el canal no vale dentro de un hilo", async () => {
    const m = pasa(await b.pide(P.admin, "select * from public.chat_enviar($1, 'todos', null, $2, false, '{}', 'canal')", [L.general.conv, L.general.raiz])).filas[0].mensaje_id;
    expect((await b.uno("select mencion_masiva x from public.chat_mensajes where id = $1", [m])).x).toBeNull();
    expect(await avisa(m)).toEqual([P.admin2]);
  });
  it("seguir algo ajeno contesta lo mismo que algo que no existe; una respuesta no abre un hilo; y hay que decir sí o no", async () => {
    expect(await b.pide(P.ventas, SEGUIR, [L.privado.raiz, true])).toEqual(await b.pide(P.ventas, SEGUIR, [NADIE, true]));
    const respuesta = (await b.uno("select id from public.chat_mensajes where hilo_de = $1", [L.privado.raiz])).id;
    rechaza(await b.pide(P.ana, SEGUIR, [respuesta, true]), "42501", /no se puede leer/);
    rechaza(await b.pide(P.ana, SEGUIR, [L.privado.raiz, null]), "22023", /falta decir/);
  });
  it("si se borra la cuenta de alguien mencionado, responder en ese hilo sigue funcionando", async () => {
    await b.dueno("update public.chat_mensajes set menciones = $1::uuid[] where id = $2", [lista(NADIE), L.privado.raiz]);
    await envia(P.ana, L.privado.conv, "sigo", L.privado.raiz);
  });
});

// =====================================================================================================================
describe("búsqueda", () => {
  const busca = async (uid: string, q: string | null, amr: Amr = CON_CLAVE) => pasa(await b.pide(uid, BUSCAR, [q], amr)).filas;
  const textos = async (uid: string, q: string) => (await busca(uid, q)).map((f) => f.cuerpo);

  it("cada quien encuentra lo que puede leer: sus conversaciones y los canales públicos, también donde no es miembro", async () => {
    const donde = async (u: string) => (await busca(u, "zanahoria")).map((f) => Object.entries(L).find(([, l]) => l.conv === f.conversacion_id)![0]).sort();
    const publicos = ["anuncios", "archivado", "general", "publico"];
    expect(await donde(P.ventas)).toEqual(publicos);
    expect(await donde(P.ana)).toEqual([...publicos, "privado"].sort());
    expect(await donde(P.beto)).toEqual([...publicos, "dm"].sort());
    await ajusta({ vista_admin: true });
    expect(await donde(P.admin), "la vista de administrador no se mezcla con la búsqueda").toEqual([...publicos, "privado"].sort());
  });
  // Por cada persona, cada sesión y cada texto: chat_buscar contra un select normal de ESA persona, filtrado igual.
  const COMPARA = `select q, c.conv, c.antes, c.limite,
      (select coalesce(jsonb_agg(to_jsonb(x) order by x.n), '[]') from (select row_number() over () n, r.* from public.chat_buscar(q, c.conv, c.antes, c.limite) r) x) busca,
      (select coalesce(jsonb_agg(to_jsonb(y) order by y.n), '[]') from (select row_number() over () n, z.* from (
          select m.id mensaje_id, m.conversacion_id, m.seq, m.autor_id, m.autor_nombre, m.cuerpo, m.creado_en, m.hilo_de from public.chat_mensajes m
           where to_tsvector('pg_catalog.simple'::regconfig, public.chat_para_buscar(m.cuerpo)) @@ public.chat_consulta(q)
             and (c.conv is null or m.conversacion_id = c.conv) and (c.antes is null or m.seq < c.antes)
           order by m.seq desc limit c.limite) z) y) normal,
      (select coalesce(jsonb_agg(id), '[]') from public.chat_candidatos(q, c.conv, c.antes, c.limite) id) candidatos
    from unnest($1::text[]) q cross join (values (null::uuid, null::bigint, 30), (null, $2::bigint, 5), ($3::uuid, null, 100), ($4::uuid, null, 100)) c(conv, antes, limite)`;
  const SESIONES: [string, Amr][] = [["contraseña", CON_CLAVE], ["contraseña, forma corta", ["password"]], ["contraseña y segundo factor", [{ method: "password" }, { method: "totp" }]], ["«olvidé mi contraseña»", [{ method: "recovery" }]], ...CERRADAS];
  const TEXTOS = ["zanahoria", "ZANAHÓRIA", "zana", "respuesta", "tomate", "borrado", "secreta", "nueva", "a"];
  const SITUACIONES: [string, () => Promise<unknown>][] = [
    ["encendido", async () => {}],
    ["con la vista de administrador", () => ajusta({ vista_admin: true })],
    ["en ensayo, solo para dos", () => ajusta({ activo: false, piloto: [P.ana, P.admin] })],
    ["apagado", () => ajusta({ activo: false, piloto: [] })],
  ];
  it.each(SITUACIONES)("las mismas filas y en el mismo orden que un select normal, para cada persona y cada sesión (%s)", async (_n, pon) => {
    for (const l of Object.values(L)) await b.dueno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) select $1, $2, 'x', 'tomate ' || i from generate_series(1, 12) i", [l.conv, P.caro]);
    const borrado = await envia(P.ana, L.privado.conv, "tomate borrado"), editado = await envia(P.ana, L.general.conv, "tomate secreta");
    pasa(await b.pide(P.ana, "select public.chat_borrar($1)", [borrado.mensaje_id]));
    pasa(await b.pide(P.ana, "select public.chat_editar($1, 'tomate nueva')", [editado.mensaje_id]));
    await pon();
    const encontradas: Record<string, number> = {};
    for (const [quien, uid] of [...Object.entries(P), ["nadie", null] as const]) for (const [sesion, amr] of SESIONES) {
      const filas = pasa(await b.pide(uid, COMPARA, ["{" + TEXTOS.map((x) => '"' + x + '"').join(",") + "}", editado.mensaje_seq, L.privado.conv, L.dm.conv], amr)).filas;
      expect(filas).toHaveLength(TEXTOS.length * 4);
      const legibles = new Set(pasa(await b.pide(uid, "select id from public.chat_mensajes", [], amr)).filas.map((f) => f.id));
      for (const f of filas) {
        const donde = [quien, sesion, f.q, f.conv, f.antes].join(" · ");
        expect(f.busca, donde).toEqual(f.normal);
        // Y los ids de la función de dentro, que no pasa por la política: los mismos, y ninguno que no se pueda leer.
        expect(f.candidatos, donde).toEqual((f.busca as Fila[]).map((x) => x.mensaje_id));
        expect((f.candidatos as string[]).filter((x) => !legibles.has(x)), donde).toEqual([]);
        if (f.q === "borrado" || f.q === "secreta") expect(f.busca, donde).toEqual([]);
      }
      const n = filas.reduce((s, f) => s + (f.busca as Fila[]).length, 0);
      if (CERRADAS.some(([x]) => x === sesion)) expect(n, quien + " · " + sesion).toBe(0);
      else encontradas[quien] = (encontradas[quien] ?? 0) + n;
    }
    // Que no se comparen dos listas vacías: encuentra algo quien usa el chat en esa situación, y nadie más.
    const usan = _n === "apagado" ? [] : _n.startsWith("en ensayo") ? ["admin", "ana"] : Object.keys(P).filter((k) => k !== "baja");
    expect(Object.keys(encontradas).filter((k) => encontradas[k] > 0).sort()).toEqual([...usan].sort());
  }, 4 * TIEMPO);
  it("los candidatos no se piden sin sesión, y chat_buscar no se salta la política", async () => {
    rechaza(await b.pide(null, CANDIDATOS, ["zanahoria"], undefined, "anon"), "42501", /permission denied/);
    expect(await b.dueno("select proname, prosecdef from pg_proc where proname in ('chat_buscar', 'chat_candidatos') order by 1")).toEqual([{ proname: "chat_buscar", prosecdef: false }, { proname: "chat_candidatos", prosecdef: true }]);
  });
  it("ni un mensaje borrado, ni lo que decía antes de editarlo", async () => {
    const m = await envia(P.ana, L.general.conv, "precio berenjena");
    pasa(await b.pide(P.ana, "select public.chat_editar($1, 'precio calabaza')", [m.mensaje_id]));
    expect([await textos(P.ana, "berenjena"), await textos(P.ana, "calabaza")]).toEqual([[], ["precio calabaza"]]);
    pasa(await b.pide(P.ana, "select public.chat_borrar($1)", [m.mensaje_id]));
    expect(await textos(P.ana, "calabaza")).toEqual([]);
  });
  it("sin mayúsculas ni acentos, por el principio de cada palabra, y con todas las palabras", async () => {
    await envia(P.ana, L.general.conv, "Mañana ENTREGAMOS la fábrica: pedido SO-12345 (12.5 pies) para el Señor");
    for (const q of ["mañana", "MANANA", "man", "fabri", "FÁBRICA", "entrega sen", "12345", "so-123", "SO 12345", "12.5", "señ", "  pedido   so  "]) expect(await textos(P.beto, q), q).toHaveLength(1);
    for (const q of ["añana", "2345", "mañana ayer", "fabricas"]) expect(await textos(P.beto, q), q).toEqual([]);
  });
  it("menos de 2 letras, o solo signos: nada, y sin fallar", async () => {
    await envia(P.ana, L.general.conv, "a b c 3 piso 3");
    for (const q of [null, "", " ", "a", "a b", "3", "''", "👍", "¿?", "&|!"]) expect(await busca(P.ana, q), String(q)).toEqual([]);
    expect(await textos(P.ana, "piso 3")).toHaveLength(1);
  });
  it("ningún texto rompe la consulta ni mete operadores", async () => {
    await envia(P.ana, L.general.conv, "zapallo solo");
    const raros: string[] = [];
    for (let i = 1; i < 128; i++) { const c = String.fromCharCode(i); raros.push(c + "zapallo", "zapallo" + c, "zapallo" + c + c + "solo", c.repeat(4)); }
    raros.push("zapallo' | 'zanahoria", "zapallo & !solo", "zapallo:*A", "\\'zapallo\\'", "(zapallo", "zapallo <-> solo", "'; drop table public.chat_mensajes; --", "%", "_%", "zapallo—solo", "x".repeat(5000), "ab ".repeat(500), "日本語 ß İ");
    // Todos en una consulta: si uno solo fallara, fallaría entera. Los 127 «zapallo» con un signo delante o detrás, casi todos encuentran.
    expect(pasa(await b.pide(P.ana, "select count(distinct q)::int n from unnest($1::text[]) q cross join lateral public.chat_buscar(q)", [raros])).filas[0].n).toBeGreaterThan(100);
    expect(await textos(P.ana, "zapallo | zanahoria"), "«|» no es «o»").toEqual([]);
    expect(await textos(P.ana, "zapallo & !solo"), "«!» no es «no»").toEqual(["zapallo solo"]);
  });
  it("del más nuevo al más viejo, por conversación, por páginas, y de 1 a 100", async () => {
    await b.dueno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) select $1, $2, 'x', 'tomate ' || i from generate_series(1, 130) i", [L.general.conv, P.caro]);
    await b.dueno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) values ($1, $2, 'x', 'tomate directo')", [L.dm.conv, P.caro]);
    const con = async (conv: string | null, antes: number | null, limite: number | null) => pasa(await b.pide(P.beto, "select seq, cuerpo from public.chat_buscar('tomate', $1, $2, $3)", [conv, antes, limite])).filas;
    expect([(await con(null, null, null)).length, (await con(null, null, 0)).length, (await con(null, null, 9999)).length, (await con(null, null, -1)).length]).toEqual([30, 1, 100, 1]);
    expect(await con(L.dm.conv, null, 30)).toHaveLength(1);
    const uno = await con(L.general.conv, null, 2), dos = await con(L.general.conv, Number(uno[1].seq), 1);
    expect([...uno, ...dos].map((f) => f.cuerpo)).toEqual(["tomate 130", "tomate 129", "tomate 128"]);
    expect(pasa(await b.pide(P.ana, "select 1 from public.chat_buscar('tomate', $1)", [L.dm.conv])).filas).toEqual([]);
  });
  it("devuelve las columnas del contrato, y dice si es de un hilo", async () => {
    const f = (await busca(P.ana, "respuesta")).find((x) => x.conversacion_id === L.privado.conv)!;
    expect(Object.keys(f)).toEqual(["mensaje_id", "conversacion_id", "seq", "autor_id", "autor_nombre", "cuerpo", "creado_en", "hilo_de"]);
    expect(f).toMatchObject({ hilo_de: L.privado.raiz, autor_id: P.admin });
  });
  it("los candidatos salen del índice; por debajo de la política no se usaría (por eso son dos pasos)", async () => {
    await b.dueno("insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo) select $1, $2, 'x', 'relleno ' || md5(i::text) from generate_series(1, 5000) i", [L.general.conv, P.caro]);
    await b.db.exec("analyze public.chat_mensajes");
    const cuerpo = (await b.uno("select prosrc from pg_proc where proname = 'chat_candidatos'")).prosrc as string;
    const plan = "explain " + cuerpo.replaceAll("p_texto", "'zanahoria'").replaceAll("p_conv", "null::uuid").replaceAll("p_antes", "null::bigint").replaceAll("p_limite", "30");
    expect(JSON.stringify(await b.dueno(plan))).toContain("chat_mensajes_busca");
    expect(JSON.stringify(pasa(await b.pide(P.ana, plan)).filas)).not.toContain("chat_mensajes_busca");
  });
});

// =====================================================================================================================
describe("el ensayo contra la base real (scripts/chat/ensayo-443.mjs), corrido aquí contra la de mentira", () => {
  const corre = async (x: BaseDePrueba) => {
    const casos: { id: string; estado: boolean | null; detalle: string }[] = [];
    await x.db.exec("commit");
    await ensaya({ q: (sql: string, p: unknown[] = []) => x.dueno(sql, p), exec: (sql: string) => x.db.exec(sql) }, lee443(),
      (id: string, _texto: string, estado: boolean | null, detalle = "") => { casos.push({ id, estado, detalle }); });
    return casos;
  };
  it.each([["la 441", baseCon441], ["la 441 y la 442", baseCon442]] as const)("con %s: todos sus casos salen OK (o son datos) y después del ROLLBACK no queda nada", async (_n, base) => {
    const x = await base();
    const casos = await corre(x);
    expect(casos.filter((c) => c.estado === false)).toEqual([]);
    expect(casos.filter((c) => c.estado === true).length).toBeGreaterThan(25);
    expect(casos.at(-1)).toMatchObject({ id: "Z1", estado: true });
    expect((await x.uno("select to_regclass('public.chat_reacciones') t")).t).toBeNull();
    await x.cierra();
  }, TIEMPO);
  it("si una política dejara al navegador tocar el cubo sin nombrarlo, el ensayo lo dice", async () => {
    const x = await baseCon441();
    await x.db.exec("create policy ancha on storage.objects to authenticated using (bucket_id <> 'otro-cubo') with check (bucket_id <> 'otro-cubo')");
    const mal = (await corre(x)).filter((c) => c.estado === false).map((c) => c.id);
    expect(mal.slice(0, 3)).toEqual(["S2", "S3", "S5"]);
    await x.cierra();
  }, TIEMPO);
  it("con la 443 ya aplicada, o sin la 441, no corre nada", async () => {
    for (const base of [baseCon443, baseDeHoy]) {
      const x = await base();
      expect(await corre(x)).toMatchObject([{ id: "B0", estado: false }]);
      await x.cierra();
    }
  }, TIEMPO);
});
