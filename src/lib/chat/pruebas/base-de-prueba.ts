import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Un Postgres de verdad en memoria, con un Supabase de mentira alrededor, para demostrar los permisos de la 441 y la 443.
// Solo se importa desde pruebas: no abre red, no lee .env y muere con el proceso.

export const NOMBRE_441 = "441_chat_canales.sql";
export const RUTA_441 = join(process.cwd(), "supabase", "migrations", NOMBRE_441);
export const lee441 = () => readFileSync(RUTA_441, "utf8").replace(/\r\n/g, "\n");
export const NOMBRE_442 = "442_chat_cierre_del_chat_de_siempre.sql";
export const lee442 = () => readFileSync(join(process.cwd(), "supabase", "migrations", NOMBRE_442), "utf8").replace(/\r\n/g, "\n");
export const NOMBRE_443 = "443_chat_parte_2.sql";
export const lee443 = () => readFileSync(join(process.cwd(), "supabase", "migrations", NOMBRE_443), "utf8").replace(/\r\n/g, "\n");
export const NOMBRE_448 = "448_chat_sin_aviso.sql";
export const lee448 = () => readFileSync(join(process.cwd(), "supabase", "migrations", NOMBRE_448), "utf8").replace(/\r\n/g, "\n");
export const NOMBRE_450 = "450_chat_avisos_por_canal.sql";
export const lee450 = () => readFileSync(join(process.cwd(), "supabase", "migrations", NOMBRE_450), "utf8").replace(/\r\n/g, "\n");
const STUB = join(process.cwd(), "src", "lib", "chat", "pruebas", "stub-supabase.sql");

const id = (fin: string) => "00000000-0000-4000-8000-" + fin.padStart(12, "0");
/** Personas inventadas. «ventas»… «oficina» son los cinco papeles que no son admin. */
export const P = {
  admin: id("1"), admin2: id("2"),
  ventas: id("a"), chofer: id("b"), bodega: id("c"), gerente: id("d"), oficina: id("e"),
  ana: id("a1"), beto: id("a2"), caro: id("a3"),
  baja: id("f"),
};
export const PAPELES_SIN_ADMIN = [
  ["sales", P.ventas], ["driver", P.chofer], ["warehouse", P.bodega], ["manager", P.gerente], ["accounting", P.oficina],
] as const;
const PAPEL: Record<string, string> = {
  admin: "admin", admin2: "admin", chofer: "driver", bodega: "warehouse", gerente: "manager", oficina: "accounting",
};

export type Amr = unknown;
/** Cómo se abrió la sesión (claim «amr»). */
export const CON_CLAVE: Amr = [{ method: "password", timestamp: 1 }];
/** Un token que no trae «amr». (Con `undefined` se confundiría con «no me lo dijeron», que es contraseña.) */
export const SIN_AMR: Amr = Symbol("sin amr");

export type Fila = Record<string, any>;
/** Lo que contesta la base: filas, o el código SQLSTATE y su mensaje. */
export interface Respuesta { filas: Fila[]; codigo: string | null; mensaje: string }

export class BaseDePrueba {
  constructor(readonly db: PGlite) {}

  /** Como dueño de la base (sin RLS): para preparar y para comprobar. */
  async dueno(sql: string, p: unknown[] = []): Promise<Fila[]> { return (await this.db.query<Fila>(sql, p)).rows; }
  async uno(sql: string, p: unknown[] = []): Promise<Fila> { return (await this.dueno(sql, p))[0]; }

  /** En la piel de una persona, como llega una sesión del navegador: rol authenticated y sus claims. */
  async como<T>(uid: string | null, amr: Amr, fn: () => Promise<T>, rol = "authenticated", tema = ""): Promise<T> {
    const claims = uid === null ? {} : amr === SIN_AMR ? { sub: uid, role: rol } : { sub: uid, role: rol, amr };
    await this.db.exec("savepoint persona");
    try {
      await this.dueno("select set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)", [JSON.stringify(claims), tema]);
      await this.db.exec("set local role " + rol);
      const r = await fn();
      await this.db.exec("reset role; select set_config('request.jwt.claims', '', true), set_config('realtime.topic', '', true); release savepoint persona");
      return r;
    } catch (e) {
      await this.db.exec("rollback to savepoint persona; release savepoint persona"); // devuelve también el rol y los claims
      throw e;
    }
  }

  /** Una consulta de esa persona. Si la base la rechaza, no deja nada escrito y devuelve el código. */
  async pide(uid: string | null, sql: string, p: unknown[] = [], amr: Amr = CON_CLAVE, rol = "authenticated", tema = ""): Promise<Respuesta> {
    try { return { filas: await this.como(uid, amr, () => this.dueno(sql, p), rol, tema), codigo: null, mensaje: "" }; }
    catch (e) {
      const x = e as { code?: string; message?: string };
      return { filas: [], codigo: x.code ?? "?", mensaje: String(x.message ?? "") };
    }
  }

  /** Todo corre dentro de una transacción abierta: `fija` se queda con lo hecho; `deshaz` vuelve a lo último fijado. */
  async fija() { await this.db.exec("commit; begin"); }
  async deshaz() { await this.db.exec("rollback; begin"); }
  async cierra() { await this.db.close(); }
}

/** El hub de hoy: personas, y directos de la 184 (ana↔beto: 3, dos ya leídos por beto; ana↔baja: 1). SIN la 441. */
export async function baseDeHoy(): Promise<BaseDePrueba> {
  const b = new BaseDePrueba(new PGlite());
  await b.db.exec(readFileSync(STUB, "utf8"));
  await b.db.exec("begin");
  for (const [k, uid] of Object.entries(P))
    await b.dueno("insert into public.profiles (id, full_name, role, left_at) values ($1, $2, $3, $4)", [uid, "Persona " + k, PAPEL[k] ?? "sales", k === "baja" ? "2026-01-01" : null]);
  await b.dueno(`insert into public.chat_messages (from_user, to_user, body, created_at, read_at) values
    ($1, $2, 'viejo 1', now() - interval '3 days', now() - interval '2 days'),
    ($1, $2, 'viejo 2', now() - interval '2 days', now() - interval '1 day'),
    ($2, $1, 'viejo 3', now() - interval '1 day', null),
    ($1, $3, 'viejo 4', now() - interval '5 days', null)`, [P.ana, P.beto, P.baja]);
  await b.fija();
  return b;
}

/** Con la 441 recién aplicada: los interruptores como nacen. */
export async function baseCon441(): Promise<BaseDePrueba> {
  const b = await baseDeHoy();
  await b.db.exec(lee441());
  await b.fija();
  return b;
}

/** Con la 441 y la 442 (el cierre del chat de siempre), también con los interruptores como nacen. */
export async function baseCon442(): Promise<BaseDePrueba> {
  const b = await baseCon441();
  await b.db.exec(lee442());
  await b.fija();
  return b;
}

/** Con la 441 y la 443 recién aplicadas (sin la 442: así la matriz de la 441 se compara con lo mismo): los interruptores, como nacen. */
export async function baseCon443(): Promise<BaseDePrueba> {
  const b = await baseDeHoy();
  await b.db.exec(lee441());
  await b.db.exec(lee443());
  await b.fija();
  return b;
}

/** Como quedará la base real: 441, 442 y 443, en ese orden. */
export async function baseCon442y443(): Promise<BaseDePrueba> {
  const b = await baseCon442();
  await b.db.exec(lee443());
  await b.fija();
  return b;
}

/** Lista de ids como la espera Postgres. */
export const lista = (...ids: string[]) => "{" + ids.join(",") + "}";
