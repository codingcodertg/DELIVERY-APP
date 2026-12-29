// Una base en memoria para las pruebas de Nómina: habla lo justo de supabase-js y de PostgREST para correr las acciones
// de verdad (filtros, altas, cambios y borrados) sin red. Los datos son siempre inventados.
type Fila = Record<string, unknown>;
type Respuesta = { data: unknown; error: { message: string; code?: string } | null; count?: number };

const compara = (a: unknown, b: unknown) => {
  const x = typeof a === "string" && /^\d{4}-\d\d-\d\dT/.test(a) ? Date.parse(a) : a;
  const y = typeof b === "string" && /^\d{4}-\d\d-\d\dT/.test(b) ? Date.parse(b) : b;
  return x === y ? 0 : (x as number) < (y as number) ? -1 : 1;
};

export class BaseFalsa {
  tablas: Record<string, Fila[]> = {};
  /** «tabla:operación» → mensaje de error. Con `#n` al final, solo falla la llamada número n (desde 1). */
  fallos: Record<string, string> = {};
  usuario = "";
  rpcs: Record<string, unknown> = {};
  private llamadas: Record<string, number> = {};
  private serie = 0;

  t(nombre: string): Fila[] { return (this.tablas[nombre] ??= []); }

  private falla(clave: string) {
    const n = (this.llamadas[clave] = (this.llamadas[clave] ?? 0) + 1);
    const m = this.fallos[clave] ?? this.fallos[`${clave}#${n}`];
    return m ? { message: m } : null;
  }

  consulta(tabla: string, op: "select" | "insert" | "update" | "delete", dato?: unknown) {
    const filtros: ((f: Fila) => boolean)[] = [];
    let orden: { c: string; asc: boolean } | null = null;
    let tope = Infinity;
    const corre = (): Respuesta => {
      const error = this.falla(`${tabla}:${op}`);
      if (error) return { data: null, error };
      if (op === "insert") {
        const nuevas = (Array.isArray(dato) ? dato : [dato]).map((f) => ({
          id: `nuevo-${++this.serie}`,
          // La base pone sola la hora del aviso, y el cron la usa para no repetirlo.
          ...(tabla === "notifications" ? { created_at: new Date().toISOString() } : {}), ...(f as Fila),
        }));
        this.t(tabla).push(...nuevas);
        return { data: nuevas.map((f) => ({ ...f })), error: null };
      }
      let filas = this.t(tabla).filter((f) => filtros.every((x) => x(f)));
      if (op === "delete") this.tablas[tabla] = this.t(tabla).filter((f) => !filas.includes(f));
      if (op === "update") for (const f of filas) Object.assign(f, dato as Fila);
      if (orden) { const o = orden; filas = [...filas].sort((a, b) => compara(a[o.c], b[o.c]) * (o.asc ? 1 : -1)); }
      const cuantas = filas.length;
      return { data: filas.slice(0, tope).map((f) => ({ ...f })), error: null, count: cuantas };
    };
    const q: Record<string, unknown> = {};
    const filtra = (fn: (f: Fila) => boolean) => { filtros.push(fn); return q; };
    Object.assign(q, {
      select: () => q,
      eq: (c: string, v: unknown) => filtra((f) => (f[c] ?? null) === v),
      neq: (c: string, v: unknown) => filtra((f) => f[c] !== v),
      is: (c: string, v: unknown) => filtra((f) => (f[c] ?? null) === v),
      not: (c: string, _o: string, v: unknown) => filtra((f) => (f[c] ?? null) !== v),
      in: (c: string, v: unknown[]) => filtra((f) => v.includes(f[c])),
      gte: (c: string, v: unknown) => filtra((f) => f[c] != null && compara(f[c], v) >= 0),
      gt: (c: string, v: unknown) => filtra((f) => f[c] != null && compara(f[c], v) > 0),
      lte: (c: string, v: unknown) => filtra((f) => f[c] != null && compara(f[c], v) <= 0),
      lt: (c: string, v: unknown) => filtra((f) => f[c] != null && compara(f[c], v) < 0),
      like: (c: string, v: string) => filtra((f) => String(f[c] ?? "").startsWith(v.replace(/[*%]$/, ""))),
      order: (c: string, o?: { ascending?: boolean }) => { orden = { c, asc: o?.ascending !== false }; return q; },
      limit: (n: number) => { tope = n; return q; },
      maybeSingle: async () => { const r = corre(); return { ...r, data: (r.data as Fila[] | null)?.[0] ?? null }; },
      single: async () => {
        const r = corre();
        const d = (r.data as Fila[] | null)?.[0] ?? null;
        return { ...r, data: d, error: r.error ?? (d ? null : { message: "no rows" }) };
      },
      then: (ok: (v: Respuesta) => unknown, mal?: (e: unknown) => unknown) => Promise.resolve(corre()).then(ok, mal),
    });
    return q;
  }

  cliente(): unknown {
    const from = (prefijo: string) => (tabla: string) => ({
      select: () => this.consulta(prefijo + tabla, "select"),
      insert: (f: unknown) => this.consulta(prefijo + tabla, "insert", f),
      update: (f: unknown) => this.consulta(prefijo + tabla, "update", f),
      delete: () => this.consulta(prefijo + tabla, "delete"),
    });
    const rpc = async (nombre: string) => (nombre in this.rpcs ? { data: this.rpcs[nombre], error: null } : { data: null, error: { message: "no rpc" } });
    return {
      auth: { getUser: async () => ({ data: { user: this.usuario ? { id: this.usuario } : null } }) },
      from: from(""),
      rpc,
      schema: (s: string) => ({ from: from(s === "clockin" ? "" : `${s}.`), rpc }),
    };
  }

  /** Lo mismo, por la puerta REST que usa el cron (`fetch` a /rest/v1/...). */
  fetch = async (url: string | URL, init?: { method?: string; body?: string; headers?: Record<string, string> }): Promise<Response> => {
    const u = new URL(String(url));
    // Como en `cliente().schema()`: lo que se pide de `public` a propósito está en «public.tabla».
    const tabla = (init?.headers?.["Accept-Profile"] === "public" ? "public." : "") + u.pathname.split("/").pop()!;
    const metodo = init?.method ?? "GET";
    const op = metodo === "GET" ? "select" : metodo === "PATCH" ? "update" : metodo === "POST" ? "insert" : "delete";
    const q = this.consulta(tabla, op, init?.body ? JSON.parse(init.body) : undefined) as Record<string, (...a: unknown[]) => unknown>;
    for (const [c, v] of u.searchParams) {
      if (["select", "order"].includes(c)) continue;
      if (c === "limit") { q.limit(Number(v)); continue; }
      if (v.startsWith("like.")) { q.like(c, v.slice(5)); continue; }
      const m = /^(not\.)?(eq|is|gte|lte|gt|lt|in)\.(.*)$/.exec(v);
      if (!m) throw new Error(`filtro sin soporte: ${c}=${v}`);
      const crudo = m[3];
      const valor = crudo === "null" ? null : crudo === "true" ? true : crudo === "false" ? false : crudo;
      if (m[1]) q.not(c, m[2], valor);
      else if (m[2] === "in") q.in(c, crudo.replace(/^\(|\)$/g, "").split(","));
      else q[m[2]](c, valor);
    }
    const r = (await (q as unknown as PromiseLike<Respuesta>)) as Respuesta;
    return new Response(op === "select" ? JSON.stringify(r.data ?? { message: r.error?.message }) : null, { status: r.error ? 500 : op === "select" ? 200 : 204 });
  };
}
