#!/usr/bin/env node
// ============================================================================
// Ensayo de la migracion 441 (iFloor Chat) contra la base, DENTRO DE UNA TRANSACCION QUE SIEMPRE TERMINA EN
// ROLLBACK. No deja nada: ni la migracion, ni un mensaje, ni una persona en la lista del ensayo.
//
//   node scripts/chat/ensayo-441.mjs                     -> SUPABASE_DB_URL del entorno o de ./.env.local
//   node scripts/chat/ensayo-441.mjs --env <ruta/.env.local>
//
// Que hace: aplica supabase/migrations/441_chat_canales.sql dentro de la transaccion, elige perfiles reales por ROL
// (nunca por nombre) y se pone en la piel de cada uno con "set local role authenticated" + "request.jwt.claims", que
// es como llega una sesion a la RLS. Imprime una linea por caso (OK, MAL o DATO); nunca nombres, ids ni textos: solo
// cuentas y codigos de error. Al final hace ROLLBACK y comprueba que no quedo nada.
//
// Mientras dura tiene candados sobre profiles y chat_messages: conviene un rato tranquilo. Lleva lock_timeout de 3 s,
// asi que si no los consigue se rinde sola.
//
// Sale con codigo 0 solo si todos los casos son OK y el rollback dejo la base como estaba.
//
// "ensaya" se exporta para que src/lib/chat/rls.test.ts corra estos mismos casos contra una base en memoria.
// ============================================================================
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { llevaTransaccionPropia } from "../db/ledger.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NOMBRE = "441_chat_canales.sql";
const MIGRACION = join(RAIZ, "supabase", "migrations", NOMBRE);
const PAPELES = ["sales", "driver", "warehouse", "manager", "accounting"];
const CON_CLAVE = [{ method: "password", timestamp: 1 }];
const ENTRAR_COMO = [{ method: "magiclink", timestamp: 1 }];
const SIN_AMR = Symbol("sin amr"); // un token que no dice como se abrio la sesion

/** Codigo del error. El mensaje solo si lo escribio la propia migracion (P0001): los demas pueden llevar datos. */
const porque = (e) => (e?.code ?? "?") + (e?.code === "P0001" ? " " + String(e.message ?? "").slice(0, 140) : "");

/**
 * Los casos. db = { q(sql, params) -> filas, exec(sql) }, sin transaccion abierta.
 * dice(id, texto, estado, detalle): estado true = OK, false = MAL, null = dato (o caso que se salta).
 */
export async function ensaya(db, texto, dice) {
  if (llevaTransaccionPropia(texto)) { dice("B0", "la migracion lleva su propia transaccion: un ensayo la aplicaria de verdad. No se corre", false); return; }
  const uno = async (sql, p = []) => (await db.q(sql, p))[0];
  if ((await uno("select to_regclass('public.chat_mensajes') is not null ya")).ya) { dice("B0", "la 441 ya esta aplicada: no hay nada que ensayar", false); return; }

  const n = async (sql, p = []) => (await uno("select count(*)::int n from " + sql, p)).n;
  const marca = "ensayo-441 " + randomUUID(); // para reconocer (y buscar despues) lo que escribe este ensayo
  /** En la piel de una persona. amr = como se abrio la sesion. */
  const como = async (uid, amr, hace, tema = "") => {
    await db.q("select set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)", [JSON.stringify({ sub: uid, role: "authenticated", amr: amr === SIN_AMR ? undefined : amr }), tema]);
    await db.exec("set local role authenticated");
    try { return await hace(); }
    finally { await db.exec("reset role"); await db.q("select set_config('request.jwt.claims', '', true), set_config('realtime.topic', '', true)"); }
  };
  /** Algo que puede fallar, como esa persona, sin tumbar la transaccion: { filas } o { codigo }. */
  const pide = (uid, sql, p = [], amr = CON_CLAVE, tema = "") => como(uid, amr, async () => {
    await db.exec("savepoint intento");
    try { const filas = await db.q(sql, p); await db.exec("release savepoint intento"); return { filas }; }
    catch (e) { await db.exec("rollback to savepoint intento"); return { codigo: e.code ?? "?" }; }
  }, tema);
  const ve = async (uid, amr = CON_CLAVE) => (await pide(uid, "select count(*)::int n from public.chat_conversaciones", [], amr)).filas?.[0]?.n;
  const ajusta = (uid, cambios, amr) => pide(uid, "select public.chat_admin_ajustes($1::jsonb)", [JSON.stringify(cambios)], amr);
  const cod = (r) => r.codigo ?? "paso";

  await db.exec("begin");
  try {
    await db.exec("set local lock_timeout = '3s'");
    const t0 = Date.now();
    try { await db.exec(texto); dice("B1", "la 441 se aplica y su bloque de comprobacion pasa", true, Date.now() - t0 + " ms con los candados tomados"); }
    catch (e) { dice("B1", "la 441 se aplica y su bloque de comprobacion pasa", false, porque(e)); return; }

    // El reparto, por ROL. Si falta un papel, sus casos se saltan y se dice.
    const elige = async (donde, p = []) => (await uno("select id from public.profiles where left_at is null and " + donde + " order by id limit 1", p))?.id ?? null;
    const A = await elige("role = 'admin'");
    const A2 = A && (await elige("role = 'admin' and id <> $1", [A]));
    const conChat = "role <> 'admin' and id in (select from_user from public.chat_messages union select to_user from public.chat_messages)";
    const V = (await elige(conChat)) ?? (await elige("role <> 'admin'"));
    const Q = V && (await elige("role <> 'admin' and id <> $1", [V]));
    if (!A || !A2 || !V || !Q) { dice("B2", "hay dos admins y dos personas que no lo son para el reparto", false); return; }

    const viejos = await n("public.chat_messages"), copiados = await n("public.chat_mensajes where meta ->> 'origen' = '184'");
    dice("B2", "la copia del chat de hoy cuadra con lo que habia", viejos === copiados, copiados + " de " + viejos + " mensajes");
    dice("B3", "recien aplicada: nadie ve nada, ni un admin", (await ve(A)) === 0 && (await ve(V)) === 0);
    const a = (await pide(A, "select * from public.chat_mi_acceso()")).filas?.[0];
    dice("B4", "recien aplicada: chat_mi_acceso() le dice al admin que no puede, y que es admin", !!a && a.puedo === false && a.soy_admin === true && a.vista_admin === false);
    const suyos = await n("public.chat_messages where from_user = $1 or to_user = $1", [V]);
    dice("B5", "el chat de hoy se sigue leyendo igual", (await pide(V, "select count(*)::int n from public.chat_messages")).filas?.[0]?.n === suyos, suyos + " mensajes suyos");

    let r = await ajusta(V, { activo: true });
    dice("B6", "quien no es admin NO cambia los ajustes", r.codigo === "42501", cod(r));
    r = await ajusta(A, { activo: true }, ENTRAR_COMO);
    dice("B7", "un admin dentro de «Cambiar usuario» NO cambia los ajustes", r.codigo === "42501", cod(r));
    r = await ajusta(A, { piloto: [A, A2] });
    dice("B8", "un admin pone a los dos admins en la lista del ensayo", !r.codigo, r.codigo ?? "");
    dice("B9", "ensayo: el admin ve solo el canal general; los demas siguen sin ver nada", (await ve(A)) === 1 && (await ve(V)) === 0 && (await ve(Q)) === 0);
    dice("B10", "ensayo: el mismo admin dentro de «Cambiar usuario» no ve nada (ni con un token que no diga como entro)",
      (await ve(A, ENTRAR_COMO)) === 0 && (await ve(A, ["otp"])) === 0 && (await ve(A, [])) === 0 && (await ve(A, SIN_AMR)) === 0);

    const general = (await uno("select id from public.chat_conversaciones where es_general")).id;
    const envia = (uid, conv = general) => pide(uid, "select * from public.chat_enviar($1, $2)", [conv, marca]);
    r = await envia(A);
    dice("B11", "sin aceptar el aviso no se envia", r.codigo === "42501", cod(r));
    await pide(A, "select public.chat_aceptar_aviso()");
    r = await envia(A);
    const env = r.filas?.[0];
    const avisar = env ? (await uno("select public.chat_a_quien_avisar($1) a", [env.mensaje_id])).a : [];
    dice("B12", "el admin envia al general: la señal va solo a quien esta en el ensayo, y el aviso nunca al autor",
      !!env && env.senal.includes(A2) && !env.senal.includes(V) && !avisar.includes(A) && env.avisar === undefined, r.codigo ?? "señal a " + env.senal.length + " · aviso a " + avisar.length);
    r = await pide(A, "select public.chat_a_quien_avisar($1)", [env?.mensaje_id ?? null]);
    dice("B12b", "a quien se avisa (delata quien silencio) no lo puede preguntar el navegador", r.codigo === "42501", cod(r));
    r = await envia(V);
    dice("B13", "quien no esta en el ensayo NO envia", r.codigo === "42501", cod(r));

    // La vista de administrador, sobre un directo que no es del admin.
    const ajeno = (await uno("select c.id from public.chat_conversaciones c where c.tipo = 'directo' and exists (select 1 from public.chat_mensajes x where x.conversacion_id = c.id) " +
      "and not exists (select 1 from public.chat_miembros m where m.conversacion_id = c.id and m.user_id = $1) limit 1", [A]))?.id;
    const vista = (uid, amr) => pide(uid, "select count(*)::int n from public.chat_admin_mensajes($1)", [ajeno], amr);
    const abre = (uid, amr) => pide(uid, "select public.chat_admin_abrir($1)", [ajeno], amr);
    if (ajeno) {
      r = await vista(A);
      dice("B14", "vista de administrador apagada (como nace): el admin NO lee un directo ajeno", r.codigo === "42501", cod(r));
      await ajusta(A, { vista_admin: true });
      r = await vista(A);
      dice("B14b", "vista encendida: sin dejar antes el rastro (chat_admin_abrir) tampoco contesta", r.codigo === "55000" && (await n("public.chat_lecturas_admin")) === 0, cod(r));
      await abre(A);
      r = await vista(A);
      dice("B15", "encendida y abierta: lo lee (tambien lo antiguo), sin hacerse miembro y dejando rastro", r.filas?.[0]?.n > 0 &&
        (await n("public.chat_miembros where conversacion_id = $1 and user_id = $2", [ajeno, A])) === 0 && (await n("public.chat_lecturas_admin")) === 1, r.codigo ?? "");
      const dentro = [await abre(A, ENTRAR_COMO), await vista(A, ENTRAR_COMO)], sinAdmin = [await abre(V), await vista(V)];
      dice("B16", "vista de administrador: ni abrir ni leer dentro de «Cambiar usuario»", dentro.every((x) => x.codigo === "42501"), dentro.map(cod).join(" "));
      dice("B16b", "vista de administrador: ni abrir ni leer para quien no es admin", sinAdmin.every((x) => x.codigo === "42501"), sinAdmin.map(cod).join(" "));
      r = await pide(A, "select count(*)::int n from public.chat_mensajes where conversacion_id = $1", [ajeno]);
      dice("B17", "por consulta directa el admin sigue sin leer ese directo", r.filas?.[0]?.n === 0, r.codigo ?? "");
    } else dice("B14", "no hay ningun directo ajeno con el que ensayar la vista de administrador", null);

    // Encendido para todos, solo dentro de esta transaccion: cada papel que NO es admin.
    r = await ajusta(A, { activo: true });
    dice("B18", "encendido para todos (se deshace al final)", !r.codigo, r.codigo ?? "");
    const privado = (await pide(A, "select public.chat_crear_canal('ensayo-441', true) id")).filas?.[0]?.id;
    await envia(A, privado);
    for (const [i, papel] of PAPELES.entries()) {
      const yo = await elige("role = $1", [papel]);
      const id = "P" + (i + 1);
      if (!yo) { dice(id, "no hay nadie activo con el papel " + papel + ": se salta", null); continue; }
      const antes = await envia(yo);
      await pide(yo, "select public.chat_aceptar_aviso()");
      const despues = await envia(yo);
      const lee = (await pide(yo, "select count(*)::int n from public.chat_mensajes where conversacion_id = $1", [privado])).filas?.[0]?.n;
      const codigos = [
        (await pide(yo, "select public.chat_crear_canal('ensayo-441-no', false)")).codigo,
        (await pide(yo, "select public.chat_miembros_de_canal($1, array[$2::uuid], '{}')", [privado, yo])).codigo,
        (await envia(yo, privado)).codigo, (await ajusta(yo, { vista_admin: true })).codigo,
        (await pide(yo, "select * from public.chat_admin_mensajes($1)", [privado])).codigo,
      ];
      dice(id, papel + ": escribe en el general tras el aviso; ni canales, ni ajustes, ni vista de administrador, ni un privado ajeno",
        antes.codigo === "42501" && !despues.codigo && lee === 0 && codigos.every((c) => c === "42501"), "codigos " + codigos.map((c) => c ?? "paso").join(" "));
    }

    // Tiempo real: la condicion de la politica, y que ninguna OTRA politica abra temas ajenos (se suman con «o»).
    const pasaTema = async (uid, amr, tema) => (await pide(uid, "select (realtime.topic() = 'chat:u:' || (select auth.uid())::text) and public.chat_sesion_propia() pasa, (select count(*) from realtime.messages) >= 0 corre", [], amr, tema)).filas?.[0];
    const propio = await pasaTema(A, CON_CLAVE, "chat:u:" + A), otro = await pasaTema(A, CON_CLAVE, "chat:u:" + A2), dentro = await pasaTema(A, ENTRAR_COMO, "chat:u:" + A);
    dice("B19", "tema privado: el propio si; el de otra persona no; dentro de «Cambiar usuario» tampoco", propio?.pasa === true && propio.corre === true && otro?.pasa === false && dentro?.pasa === false);
    const otras = await n("pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname not like 'chat:%'");
    dice("B20", "realtime.messages no tiene otras politicas que puedan abrir el tema de otra persona", otras === 0, otras + " (si hay alguna, leerla antes de aplicar)");

    // El chat de hoy sigue escribiendo y el puente copia. Solo si chat_messages no tiene otros disparadores que dispararian algo de verdad.
    const otros = await n("pg_trigger where tgrelid = 'public.chat_messages'::regclass and not tgisinternal and tgname <> 'chat_puente_del_184'");
    if (otros === 0) {
      const n0 = await n("public.chat_mensajes");
      const viejo = (amr) => pide(V, "insert into public.chat_messages (from_user, to_user, body) values ($1, $2, $3)", [V, Q, marca], amr);
      r = await viejo(CON_CLAVE);
      dice("B21", "el chat de hoy sigue escribiendo y el puente copia el mensaje nuevo", !r.codigo && (await n("public.chat_mensajes")) === n0 + 1, r.codigo ?? "");
      r = await viejo(ENTRAR_COMO);
      dice("B22", "lo escrito alli dentro de «Cambiar usuario» se guarda alli y NO pasa al chat nuevo", !r.codigo && (await n("public.chat_mensajes")) === n0 + 1, r.codigo ?? "");
    } else dice("B21", "chat_messages tiene otros disparadores: el envio de prueba se salta para no dispararlos", null, String(otros));
  } finally {
    await db.exec("rollback");
    // "tablas" cuenta TODAS las chat_* menos la de hoy: tambien chat_registro y chat_puente_omitidos.
    const q = await uno("select (select count(*)::int from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r' and c.relname like 'chat\\_%' and c.relname <> 'chat_messages') tablas, " +
      "(select count(*)::int from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname like 'chat\\_%') funciones, " +
      "(select count(*)::int from pg_trigger where tgname = 'chat_puente_del_184') puente, (select count(*)::int from pg_policies where schemaname = 'realtime' and policyname like 'chat:%') politicas, " +
      "(select count(*)::int from public.chat_messages where body = $1) mensajes, (select count(*)::int from public.schema_migrations where name = $2) registro", [marca, NOMBRE]);
    dice("Z1", "despues del ROLLBACK no queda nada: tablas, funciones, puente, politica, mensajes de prueba ni registro", Object.values(q).every((x) => x === 0), JSON.stringify(q));
  }
}

function urlDeLaBase() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL;
  const i = process.argv.indexOf("--env");
  const ruta = i > 0 ? process.argv[i + 1] : join(process.cwd(), ".env.local");
  if (!ruta || !existsSync(ruta)) return null;
  const linea = readFileSync(ruta, "utf8").split(/\r?\n/).find((l) => l.trim().startsWith("SUPABASE_DB_URL="));
  return linea ? linea.slice(linea.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "") : null;
}

async function principal() {
  // Que no se cuelgue nunca: si la base no contesta, se sale (la conexion cae y la transaccion se deshace sola).
  setTimeout(() => { console.error("TIEMPO AGOTADO: se sale sin commit."); process.exit(2); }, 150000).unref();
  const url = urlDeLaBase();
  if (!url) { console.error("Falta SUPABASE_DB_URL (en el entorno, en ./.env.local o con --env <ruta>)."); process.exit(1); }
  const { conexionVerificada } = await import("../db/conexion-verificada.mjs"); // TLS verificado (auditoria 2026-12-14)
  const { default: pg } = await import("pg");
  const c = new pg.Client(conexionVerificada(url, { statement_timeout: 60000, connectionTimeoutMillis: 15000 }));

  let ok = 0, mal = 0, datos = 0, limpio = false;
  const dice = (id, texto, estado, detalle = "") => {
    if (estado === true) ok++; else if (estado === false) mal++; else datos++;
    if (id === "Z1") limpio = estado === true;
    console.log(id.padEnd(4) + " " + texto.padEnd(112) + " " + (estado === true ? "OK" : estado === false ? "MAL" : "DATO") + (detalle === "" ? "" : "  " + detalle));
  };
  try {
    await c.connect();
    await ensaya({ q: async (sql, p = []) => (await c.query(sql, p)).rows, exec: (sql) => c.query(sql) }, readFileSync(MIGRACION, "utf8"), dice);
  } catch (e) { mal++; console.error("REVENTO: " + porque(e)); }
  await c.end().catch(() => {});
  console.log("\n" + ok + " OK, " + mal + " MAL, " + datos + " datos o casos saltados");
  process.exit(mal === 0 && limpio ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await principal();
