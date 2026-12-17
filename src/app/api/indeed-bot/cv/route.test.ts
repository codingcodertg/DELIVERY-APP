import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

// `POST /api/indeed-bot/cv`: token, tamaño antes de leer, ficha solo desde el registro del envío y nunca sobrescribir.
const h = vi.hoisted(() => ({
  registro: new Map<string, { candidate_id: string | null; error: string | null }>(),
  fichas: new Map<string, { name: string; resume_path: string | null }>(),
  subidos: [] as string[],
  upserts: [] as unknown[],
  borrados: [] as string[],
}));

function consulta(tabla: string) {
  const filtros: Record<string, unknown> = {};
  let cambios: Record<string, unknown> | null = null;
  const q = {
    select: () => q,
    update: (c: Record<string, unknown>) => ((cambios = c), q),
    eq: (k: string, v: unknown) => ((filtros[k] = v), q),
    is: (k: string, v: unknown) => ((filtros["is:" + k] = v), q),
    maybeSingle: async () => {
      if (tabla === "outlook_processed") return { data: h.registro.get(filtros.message_id as string) ?? null, error: null };
      return { data: h.fichas.get(filtros.id as string) ?? null, error: null };
    },
    then: (ok: (v: unknown) => void) => {
      const f = h.fichas.get(filtros.id as string);
      if (cambios && f && (!("is:resume_path" in filtros) || f.resume_path === null)) {
        Object.assign(f, cambios);
        return ok({ data: [{ id: filtros.id }], error: null });
      }
      return ok({ data: [], error: null });
    },
  };
  return q;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () =>
    ({
      schema: () => ({ from: consulta }),
      storage: {
        from: () => ({
          upload: async (ruta: string, _b: unknown, o: { upsert?: boolean }) => (h.subidos.push(ruta), h.upserts.push(o?.upsert), { error: null }),
          remove: async (r: string[]) => (h.borrados.push(...r), { error: null }),
        }),
      },
    }) as unknown as SupabaseClient,
}));
vi.mock("@/lib/rate-limit", () => ({ limita: async () => ({ ok: true }), respuesta429: () => new Response(null, { status: 429 }) }));

import { POST } from "@/app/api/indeed-bot/cv/route";

const TOKEN = "t0k3n";
const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(100)]);
const pide = (body: BodyInit | null, { id = "msg-1", auth = `Bearer ${TOKEN}`, largo }: { id?: string; auth?: string; largo?: string } = {}) =>
  new Request(`http://x/api/indeed-bot/cv?externalId=${id}`, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/octet-stream", ...(largo ? { "content-length": largo } : {}) },
    body,
  });

beforeEach(() => {
  vi.stubEnv("INDEED_BOT_TOKEN", TOKEN);
  vi.spyOn(console, "log").mockImplementation(() => {});
  h.registro = new Map([["bot:msg-1", { candidate_id: "c1", error: null }], ["bot:solo-nombre", { candidate_id: "c2", error: "Coincide solo por nombre; no se completó" }]]);
  h.fichas = new Map([["c1", { name: "Ana Peña", resume_path: null }], ["c2", { name: "Otro", resume_path: null }], ["c3", { name: "X", resume_path: "c3/viejo.pdf" }]]);
  h.subidos = [];
  h.upserts = [];
  h.borrados = [];
});

describe("POST /api/indeed-bot/cv", () => {
  it("sin token o token malo: 401 y no toca nada", async () => {
    expect((await POST(pide(PDF, { auth: "Bearer otro" }))).status).toBe(401);
    expect((await POST(pide(PDF, { auth: "" }))).status).toBe(401);
    expect(h.subidos).toEqual([]);
  });
  it("sin variable: 503", async () => {
    vi.stubEnv("INDEED_BOT_TOKEN", "");
    expect((await POST(pide(PDF))).status).toBe(503);
  });
  it("Content-Length declarado grande: 413 sin leer el cuerpo", async () => {
    expect((await POST(pide(PDF, { largo: String(5 * 1024 * 1024) }))).status).toBe(413);
  });
  it("cuerpo real que pasa del tope: 413", async () => {
    const grande = Buffer.concat([PDF, Buffer.alloc(4 * 1024 * 1024)]);
    expect((await POST(pide(grande))).status).toBe(413);
  });
  it("externalId raro: 400", async () => {
    expect((await POST(pide(PDF, { id: "a%20b" }))).status).toBe(400);
  });
  it("guarda el CV en la ficha del envío", async () => {
    const j = await (await POST(pide(PDF))).json();
    expect(j.result).toBe("saved");
    expect(h.subidos[0]).toMatch(/^c1\//);
    expect(h.fichas.get("c1")?.resume_path).toBe(h.subidos[0]);
  });
  it("HTML en vez de PDF: rechazado", async () => {
    const j = await (await POST(pide(Buffer.from("<!doctype html>")))).json();
    expect(j.result).toBe("rejected");
    expect(h.subidos).toEqual([]);
  });
  it("ya tenía CV: no sobrescribe", async () => {
    h.registro.set("bot:msg-3", { candidate_id: "c3", error: null });
    const j = await (await POST(pide(PDF, { id: "msg-3" }))).json();
    expect(j.result).toBe("exists");
    expect(h.fichas.get("c3")?.resume_path).toBe("c3/viejo.pdf");
  });
  it("CV puesto entre la lectura y la escritura: borra lo subido y dice exists", async () => {
    const f = h.fichas.get("c1")!;
    const orig = h.fichas.get.bind(h.fichas);
    let lecturas = 0;
    h.fichas.get = (k: string) => {
      const r = orig(k);
      if (k === "c1" && ++lecturas === 2) f.resume_path = "c1/otro.pdf";
      return r;
    };
    const j = await (await POST(pide(PDF))).json();
    expect(j.result).toBe("exists");
    expect(h.borrados).toEqual(h.subidos);
  });
  it("cada subida va a una ruta propia sin upsert: dos envíos seguidos no comparten ruta", async () => {
    h.fichas.set("c4", { name: "Ana Peña", resume_path: null });
    h.registro.set("bot:msg-4", { candidate_id: "c4", error: null });
    h.fichas.get("c1")!.resume_path = null;
    await POST(pide(PDF));
    await POST(pide(PDF, { id: "msg-4" }));
    expect(h.upserts).toEqual([false, false]);
    expect(new Set(h.subidos).size).toBe(2);
    expect(h.subidos[0]).toMatch(/^c1\/\d+-[0-9a-f]{8}_/);
  });
  it("sin envío previo o solo por nombre: no toca ninguna ficha", async () => {
    expect((await (await POST(pide(PDF, { id: "nada" }))).json()).result).toBe("no-candidate");
    expect((await (await POST(pide(PDF, { id: "solo-nombre" }))).json()).result).toBe("no-candidate");
    expect(h.subidos).toEqual([]);
  });
});
