#!/usr/bin/env node
// ============================================================================
// Ensayo de la migracion 443 (iFloor Chat, parte 2) contra la base, DENTRO DE UNA TRANSACCION QUE SIEMPRE TERMINA EN
// ROLLBACK. No deja nada: ni la migracion, ni un mensaje, ni un archivo, ni una persona en la lista del ensayo.
//
//   node scripts/chat/ensayo-443.mjs                     -> SUPABASE_DB_URL del entorno o de ./.env.local
//   node scripts/chat/ensayo-443.mjs --env <ruta/.env.local>
//
// Necesita la 441 YA aplicada. Aplica la 443 dentro de la transaccion, elige perfiles por ROL (nunca por nombre) y se pone
// en la piel de cada uno, como el ensayo de la 441. Imprime OK, MAL o DATO; nunca nombres de persona, ids, rutas ni textos.
//
// EL ALMACEN. El navegador no lo toca: solo el servidor, con su llave, despues de preguntar a la base. Aqui se comprueba:
//   · que ninguna sesion puede leer, subir, cambiar ni borrar en el cubo del chat (S2, S3, S5), haya las politicas que haya;
//   · que storage.objects tiene lo que ata una revision a SU objeto: id (sin el, MAL), version, eTag y tamano (S1, S1b);
//   · que lo sin revisar, lo ajeno y lo cambiado despues de revisar no entra en un mensaje (A1 a A5).
// Los pases de subida y de lectura los da el SERVICIO, que usa otra conexion y no ve nada sin confirmar: eso se comprueba
// despues de aplicar (docs/PLAN-chat-parte-2-rls.md, seccion 6).
//
// OJO: mientras dura tiene candados sobre chat_mensajes: nadie puede enviar en el chat nuevo hasta que termina (unos segundos). Los
// archivos del resto del hub siguen funcionando. Si no consigue los candados en unos segundos, se rinde sola.
//
// Sale con codigo 0 solo si no hay ningun MAL y el rollback dejo la base como estaba.
// "ensaya" se exporta para que src/lib/chat/rls-443.test.ts corra estos mismos casos contra una base en memoria.
// ============================================================================
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { llevaTransaccionPropia } from "../db/ledger.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NOMBRE = "443_chat_parte_2.sql";
const MIGRACION = join(RAIZ, "supabase", "migrations", NOMBRE);
const CON_CLAVE = [{ method: "password", timestamp: 1 }];
const ENTRAR_COMO = [{ method: "magiclink", timestamp: 1 }];

/** Codigo del error. El mensaje solo si lo escribio la propia migracion (P0001): los demas pueden llevar datos. */
const porque = (e) => (e?.code ?? "?") + (e?.code === "P0001" ? " " + String(e.message ?? "").slice(0, 200) : "");

/**
 * Los casos. db = { q(sql, params) -> filas, exec(sql) }, sin transaccion abierta.
 * dice(id, texto, estado, detalle): estado true = OK, false = MAL, null = dato (o caso que se salta).
 */
export async function ensaya(db, texto, dice) {
  if (llevaTransaccionPropia(texto)) { dice("B0", "la migracion lleva su propia transaccion: un ensayo la aplicaria de verdad. No se corre", false); return; }
  const uno = async (sql, p = []) => (await db.q(sql, p))[0];
  const hay = await uno("select to_regclass('public.chat_mensajes') is not null c441, to_regclass('public.chat_reacciones') is not null c443");
  if (!hay.c441) { dice("B0", "falta la 441: la 443 va encima de ella", false); return; }
  if (hay.c443) { dice("B0", "la 443 ya esta aplicada: no hay nada que ensayar", false); return; }

  const n = async (sql, p = []) => (await uno("select count(*)::int n from " + sql, p)).n;
  const marca = "ensayo-443 " + randomUUID(); // para reconocer (y buscar despues) lo que escribe este ensayo
  const palabra = "ensayo" + randomUUID().replaceAll("-", "");
  /** Algo que puede fallar, como esa persona, sin tumbar la transaccion: { filas } o { codigo }. */
  const pide = async (uid, sql, p = [], amr = CON_CLAVE, rol = "authenticated") => {
    await db.exec("savepoint intento");
    try {
      await db.q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid ?? undefined, role: rol, amr })]);
      await db.exec("set local role " + rol);
      const filas = await db.q(sql, p);
      await db.exec("reset role");
      await db.q("select set_config('request.jwt.claims', '', true)");
      await db.exec("release savepoint intento");
      return { filas };
    } catch (e) { await db.exec("rollback to savepoint intento; release savepoint intento"); return { codigo: e.code ?? "?" }; }
  };
  const cod = (r) => r.codigo ?? "paso";
  const huella = "select (select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname like 'chat\\_%') funciones, " +
    "(select md5(string_agg(schemaname || tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), '|' order by schemaname, tablename, policyname)) from pg_policies where schemaname in ('public', 'storage')) politicas, " +
    "(select count(*)::int from storage.buckets) cubos, (select md5(a::text) from public.chat_ajustes a) ajustes";
  const antes = await uno(huella);

  // Con que se ata una revision a su objeto. version y eTag pueden faltar: la huella sigue con lo que haya.
  const col = await uno("select bool_or(column_name = 'id') id, bool_or(column_name = 'version') version, bool_or(column_name = 'metadata') metadata from information_schema.columns where table_schema = 'storage' and table_name = 'objects'");
  dice("S1", "almacen: storage.objects tiene id, que es lo minimo para saber si un objeto es el que se reviso", col.id === true);
  const o = await uno("select count(*)::int objetos, count(o.f ->> 'version')::int con_version, count(o.f -> 'metadata' ->> 'eTag')::int con_etag, count(o.f -> 'metadata' ->> 'size')::int con_tamano " +
    "from (select to_jsonb(x) f from (select * from storage.objects order by created_at desc nulls last limit 500) x) o");
  dice("S1b", "almacen: que mas traen los objetos recientes (version, eTag y tamano)", null, "columna version: " + (col.version ? "si" : "no") + "; columna metadata: " + (col.metadata ? "si" : "no") + "; " + JSON.stringify(o));

  await db.exec("begin");
  try {
    await db.exec("set local lock_timeout = '3s'");
    const t0 = Date.now();
    try { await db.exec(texto); dice("B1", "la 443 se aplica y su bloque de comprobacion pasa", true, Date.now() - t0 + " ms"); }
    catch (e) { dice("B1", "la 443 se aplica y su bloque de comprobacion pasa", false, porque(e)); return; }

    const elige = async (donde, p = []) => (await uno("select id from public.profiles where left_at is null and " + donde + " order by id limit 1", p))?.id ?? null;
    const A = await elige("role = 'admin'"), A2 = A && (await elige("role = 'admin' and id <> $1", [A]));
    const V = await elige("role <> 'admin'"), Q = V && (await elige("role <> 'admin' and id <> $1", [V]));
    if (!A || !A2 || !V || !Q) { dice("B2", "hay dos admins y dos personas que no lo son para el reparto", false); return; }
    // V y Q entran en el ensayo SOLO dentro de esta transaccion.
    await db.q("update public.chat_ajustes set activo = false, piloto = $1::uuid[], vista_admin = true where id = 1", ["{" + [A, A2, V, Q].join(",") + "}"]);
    for (const u of [A, A2, V, Q]) await pide(u, "select public.chat_aceptar_aviso()");
    const canal = (await pide(A, "select public.chat_crear_canal($1, true, null, array[$2::uuid]) id", ["ensayo-" + randomUUID().slice(0, 8), V])).filas?.[0]?.id;
    dice("B2", "un canal privado de prueba con un admin y una persona que no lo es", !!canal);
    if (!canal) return;

    // El servidor, como en la web: con la sesion de la persona pide sitio; con su llave mira la huella y apunta la revision.
    const servidor = (sql, p) => pide(null, sql, p, null, "service_role");
    const pideSitio = (uid, amr, tipo = "image/jpeg") => pide(uid, "select public.chat_archivo_nuevo($1, $2, 1234) ruta", [canal, tipo], amr);
    const huella = async (x) => (await servidor("select public.chat_huella_de_objeto($1) h", [x])).filas?.[0]?.h ?? null;
    const revisa = (x, h, uid, rol = "service_role") => pide(uid ?? null, "select public.chat_archivo_revisado($1, true, 'image/jpeg', 1234, null, $2) bien", [x, h], CON_CLAVE, rol);
    // Lo que haria el servicio del almacen al recibir los bytes: su fila.
    const sube = (x) => db.q("insert into storage.objects (bucket_id, name, metadata) values ('chat-files', $1, $2::jsonb)", [x, JSON.stringify({ mimetype: "image/jpeg", size: 1234, eTag: "ensayo" })]);
    const lee = async (uid, x, amr, rol) => { const y = await pide(uid, "select public.chat_puede_leer_archivo($1) si", [x], amr, rol); return y.codigo ?? (y.filas[0].si ? 1 : 0); };
    const envia = (uid, archivos, hilo = null, cuerpo = marca) => pide(uid, "select * from public.chat_enviar($1, $2, null, $3, false, '{}', null, '{}', $4::jsonb)", [canal, cuerpo, hilo, JSON.stringify(archivos.map((x) => ({ ruta: x, nombre: "x.jpg", tipo: "text/html", tamano: 1 })))]);

    let r = await pideSitio(V);
    const ruta = r.filas?.[0]?.ruta, otra = (await pideSitio(V)).filas?.[0]?.ruta;
    dice("F1", "pedir sitio: un miembro si, y la ruta es de su conversacion", !!ruta && !!otra && ruta.startsWith(canal + "/") && ruta.endsWith(".jpg"), cod(r));
    if (!ruta || !otra) return;
    const no = [await pideSitio(Q), await pideSitio(A2), await pideSitio(V, ENTRAR_COMO), await pideSitio(null, CON_CLAVE)];
    dice("F2", "pedir sitio: ni quien no es miembro, ni un admin de fuera, ni dentro de «Cambiar usuario», ni sin persona", no.every((x) => x.codigo === "42501"), no.map(cod).join(" "));
    r = await pideSitio(V, CON_CLAVE, "text/html");
    dice("F3", "pedir sitio: un tipo que no esta en la lista, no", r.codigo === "22023", cod(r));
    await sube(ruta); await sube(otra);

    const nombran = await n("pg_policies where schemaname = 'storage' and tablename = 'objects' and (coalesce(qual, '') || coalesce(with_check, '')) like '%chat-files%'");
    const ve = [], mete = [], toca = [];
    for (const [uid, amr, rol] of [[V, CON_CLAVE], [A, CON_CLAVE], [A2, CON_CLAVE], [Q, CON_CLAVE], [V, ENTRAR_COMO], [null, CON_CLAVE, "anon"]]) {
      const cuantos = async (sql) => { const x = await pide(uid, sql, [], amr, rol); return x.codigo ?? x.filas.length; };
      ve.push(await cuantos("select 1 from storage.objects where bucket_id = 'chat-files'"));
      mete.push(cod(await pide(uid, "insert into storage.objects (bucket_id, name) values ('chat-files', $1)", [canal + "/" + randomUUID() + ".jpg"], amr, rol)));
      toca.push(await cuantos("update storage.objects set metadata = '{}'::jsonb where bucket_id = 'chat-files' returning 1"), await cuantos("delete from storage.objects where bucket_id = 'chat-files' returning 1"));
    }
    dice("S2", "el navegador no LEE nada del cubo del chat, y ninguna politica lo nombra", nombran === 0 && ve.every((x) => x === 0 || x === "42501"), "politicas: " + nombran + "; " + ve.join(" "));
    dice("S3", "el navegador no SUBE nada al cubo del chat", mete.every((x) => x === "42501"), mete.join(" "));
    dice("S5", "el navegador no CAMBIA ni BORRA nada en el cubo del chat", toca.every((x) => typeof x === "string" || x === 0) && (await n("storage.objects where bucket_id = 'chat-files' and metadata ->> 'size' = '1234'")) === 2, toca.join(" "));

    r = await envia(V, [ruta]);
    dice("A1", "enviar: un archivo sin revisar, no", r.codigo === "42501" && (await lee(V, ruta)) === 0, cod(r));
    const h = await huella(ruta);
    const colada = [await revisa(ruta, h, V, "authenticated"), await revisa(ruta, h, A, "authenticated"), await pide(V, "select public.chat_huella_de_objeto($1)", [ruta])];
    dice("A2", "revisar es solo del servidor", colada.every((x) => x.codigo === "42501"), colada.map(cod).join(" "));
    r = await revisa(ruta, h);
    dice("A3", "el servidor revisa: queda atado a ese objeto, y hasta enviarlo solo lo lee quien lo subio", !!h && r.filas?.[0]?.bien === true && (await lee(V, ruta)) === 1 && (await lee(A, ruta)) === 0 && (await lee(Q, ruta)) === 0, cod(r));
    // El segundo, cambiado por otro despues de revisado.
    r = await revisa(otra, await huella(otra));
    await db.q("update storage.objects set metadata = metadata || '{\"eTag\":\"otro\"}'::jsonb where bucket_id = 'chat-files' and name = $1", [otra]);
    const cambiado = await envia(V, [otra]);
    dice("A4", "enviar: si el objeto ya no es el que se reviso, no", r.filas?.[0]?.bien === true && cambiado.codigo === "42501", cod(cambiado));
    r = await envia(A, [ruta]);
    dice("A5", "enviar: el archivo revisado de otra persona, no", r.codigo === "42501", cod(r));
    r = await envia(V, [ruta], null, marca + " " + palabra);
    const m = r.filas?.[0]?.mensaje_id;
    const guardado = m && (await uno("select id, tipo, tamano::int from public.chat_adjuntos where mensaje_id = $1", [m]));
    dice("A6", "enviar con archivo: el tipo y el tamano guardados son los de la revision", !!guardado && guardado.tipo === "image/jpeg" && guardado.tamano === 1234, cod(r));
    if (!m || !guardado) return;
    const quien = [await lee(A, ruta), await lee(V, ruta), await lee(Q, ruta), await lee(A2, ruta), await lee(V, ruta, ENTRAR_COMO), await lee(null, ruta, CON_CLAVE, "anon")];
    dice("S4", "leer: enviado, los dos miembros; ni quien no lo es, ni un admin de fuera, ni «Cambiar usuario», ni anonimo", quien[0] === 1 && quien[1] === 1 && quien.slice(2).every((x) => x === 0 || x === "42501"), quien.join(" "));

    r = await pide(A, "select public.chat_reaccionar($1, '👍') a", [m]);
    dice("R1", "reaccionar: un miembro si, y la senal va solo a los miembros", r.filas?.[0]?.a?.length === 2, cod(r));
    const reNo = [await pide(Q, "select public.chat_reaccionar($1, '👍')", [m]), await pide(A2, "select public.chat_reaccionar($1, '👍')", [m]), await pide(V, "select public.chat_reaccionar($1, '👍')", [m], ENTRAR_COMO)];
    dice("R2", "reaccionar: ni quien no es miembro, ni un admin de fuera, ni dentro de «Cambiar usuario»", reNo.every((x) => x.codigo === "42501"), reNo.map(cod).join(" "));

    const busca = async (uid, amr) => (await pide(uid, "select mensaje_id from public.chat_buscar($1)", [palabra.toUpperCase().slice(0, 20)], amr)).filas?.length;
    const t1 = Date.now(), encuentra = await busca(V), ms = Date.now() - t1;
    dice("Q1", "buscar: lo encuentra un miembro, y nadie mas", encuentra === 1 && (await busca(Q)) === 0 && (await busca(A2)) === 0 && (await busca(V, ENTRAR_COMO)) === 0);
    const ids = async (uid, amr) => (await pide(uid, "select public.chat_candidatos($1, null, null, 100)", [palabra], amr)).filas?.length;
    dice("Q2", "buscar: la funcion de dentro tampoco da ids a quien no puede leerlos", (await ids(V)) === 1 && (await ids(Q)) === 0 && (await ids(A2)) === 0 && (await ids(V, ENTRAR_COMO)) === 0);
    const plan = JSON.stringify(await db.q("explain select id from public.chat_mensajes m where to_tsvector('pg_catalog.simple'::regconfig, public.chat_para_buscar(m.cuerpo)) @@ public.chat_consulta($1) order by seq desc limit 30", [palabra]));
    dice("Q3", "buscar: cuanto tarda, y si la base elige el indice (con pocos mensajes es normal que no)", null, ms + " ms con " + (await n("public.chat_mensajes")) + " mensajes; indice: " + (plan.includes("chat_mensajes_busca") ? "si" : "no"));

    r = await envia(A, [], m);
    const respuesta = r.filas?.[0]?.mensaje_id ?? null;
    const avisar = async () => (await uno("select public.chat_a_quien_avisar($1) a", [respuesta])).a;
    // Solo el hilo de este ensayo: esas personas pueden seguir otros de verdad.
    const mios = async (uid, amr) => (await pide(uid, "select nuevas from public.chat_mis_hilos() where raiz_id = $1", [m], amr)).filas;
    dice("H1", "hilo: quien lo abrio lo sigue solo, con una respuesta nueva, y se le avisa", (await mios(V))?.[0]?.nuevas === 1 && (await avisar()).includes(V), cod(r));
    const hilos = async (uid, amr) => (await pide(uid, "select 1 from public.chat_hilos_de($1, 0, 9223372036854775807)", [canal], amr)).filas?.length;
    dice("H2", "hilo: lo ve un miembro; no quien no lo es, ni un admin de fuera, ni dentro de «Cambiar usuario»", (await hilos(A)) === 1 && (await hilos(Q)) === 0 && (await hilos(A2)) === 0 && (await hilos(V, ENTRAR_COMO)) === 0 && (await mios(V, ENTRAR_COMO))?.length === 0);
    await pide(V, "select public.chat_seguir_hilo($1, false)", [m]);
    dice("H3", "hilo: al dejar de seguirlo ya no se le avisa", !(await avisar()).includes(V) && (await mios(V))?.length === 0);

    await pide(V, "select public.chat_borrar($1)", [m]);
    dice("D1", "borrado el mensaje: su archivo y su reaccion dejan de leerse en el acto, tambien para quien lo subio, y la busqueda no lo da",
      (await lee(V, ruta)) === 0 && (await lee(A, ruta)) === 0 && (await pide(A, "select 1 from public.chat_reacciones where mensaje_id = $1", [m])).filas?.length === 0 && (await busca(V)) === 0);

    const rastros = () => n("public.chat_registro where accion = 'abrir_archivo' and conversacion_id = $1", [canal]);
    const abre = () => pide(A2, "select public.chat_admin_abrir_archivo($1)", [guardado.id]);
    r = await abre();
    dice("V1", "vista de administrador: sin abrir antes la conversacion, no", r.codigo === "55000", cod(r));
    await pide(A2, "select public.chat_admin_abrir($1)", [canal]);
    const lista = (await pide(A2, "select ruta from public.chat_admin_adjuntos($1)", [canal])).filas?.length, sinRastro = await lee(A2, ruta);
    r = await abre();
    dice("V2", "vista de administrador: ve la lista (tambien lo borrado), y lee el archivo solo despues de dejar su rastro", lista === 1 && sinRastro === 0 && !r.codigo && (await lee(A2, ruta)) === 1 && (await rastros()) === 1, cod(r));
    await db.q("update public.chat_registro set cuando = now() - interval '6 minutes' where accion = 'abrir_archivo' and conversacion_id = $1", [canal]);
    dice("V3", "vista de administrador: a los 5 minutos el rastro ya no abre el archivo", (await lee(A2, ruta)) === 0);
    r = await pide(Q, "select * from public.chat_admin_adjuntos($1)", [canal]);
    dice("V4", "vista de administrador: quien no es admin, no", r.codigo === "42501", cod(r));
  } finally {
    await db.exec("rollback");
    const q = await uno("select (select count(*)::int from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname in ('chat_reacciones', 'chat_adjuntos', 'chat_hilos_seguidos', 'chat_archivos_subidos', 'chat_mensajes_busca')) tablas, " +
      "(select count(*)::int from storage.buckets where id = 'chat-files') cubo, (select count(*)::int from storage.objects where bucket_id = 'chat-files') objetos, " +
      "(select count(*)::int from public.chat_mensajes where cuerpo like $1) mensajes, (select count(*)::int from public.schema_migrations where name = $2) registro", [marca + "%", NOMBRE]);
    const igual = JSON.stringify(await uno(huella)) === JSON.stringify(antes);
    dice("Z1", "despues del ROLLBACK no queda nada, y funciones, politicas, cubos y ajustes estan como antes", igual && Object.values(q).every((x) => x === 0), JSON.stringify(q) + (igual ? "" : " ALGO CAMBIO"));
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
  setTimeout(() => { console.error("TIEMPO AGOTADO: se sale sin commit."); process.exit(2); }, 90000).unref();
  const url = urlDeLaBase();
  if (!url) { console.error("Falta SUPABASE_DB_URL (en el entorno, en ./.env.local o con --env <ruta>)."); process.exit(1); }
  const { conexionVerificada } = await import("../db/conexion-verificada.mjs"); // TLS verificado (auditoria 2026-12-14)
  const { default: pg } = await import("pg");
  const c = new pg.Client(conexionVerificada(url, { statement_timeout: 60000, connectionTimeoutMillis: 15000 }));

  let ok = 0, mal = 0, datos = 0, limpio = false;
  const dice = (id, texto, estado, detalle = "") => {
    if (estado === true) ok++; else if (estado === false) mal++; else datos++;
    if (id === "Z1") limpio = estado === true;
    console.log(id.padEnd(4) + " " + texto.padEnd(130) + " " + (estado === true ? "OK" : estado === false ? "MAL" : "DATO") + (detalle === "" ? "" : "  " + detalle));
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
