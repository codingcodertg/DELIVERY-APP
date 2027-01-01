import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { versionDeLatestYml } from "@/lib/version-latest-yml";

const blob = vi.hoisted(() => ({ get: vi.fn(), issueSignedToken: vi.fn(), presignUrl: vi.fn() }));
const limite = vi.hoisted(() => ({ limita: vi.fn() }));
vi.mock("@vercel/blob", () => blob);
vi.mock("@/lib/rate-limit", () => limite);
import { GET } from "./route";

const ENLACE = "https://almacen.test/apps/RTG-Hub-Setup.exe?firma=x";
const pide = () => GET(new Request("https://hub.test/api/descargas/ifloor"));
const aceptaElAlmacen = (status: number) => vi.stubGlobal("fetch", vi.fn(async () => new Response("M", { status })));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  limite.limita.mockResolvedValue({ ok: true });
  blob.issueSignedToken.mockResolvedValue({ delegationToken: "d", clientSigningToken: "c", validUntil: 0 });
  blob.presignUrl.mockResolvedValue({ presignedUrl: ENLACE });
  blob.get.mockImplementation(async (ruta: string) => ({
    statusCode: 200, blob: { size: 3 }, stream: new Response(ruta.endsWith(".yml") ? "version: 1.7.4\n" : "MZx").body,
  }));
  aceptaElAlmacen(206);
});
afterEach(() => vi.unstubAllGlobals());

describe("/api/descargas/ifloor (link público del instalador)", () => {
  it("lee la versión de latest.yml", () => {
    expect(versionDeLatestYml("version: 1.7.4\nfiles:\n  - url: RTG-Hub-Setup-1.7.4.exe\n")).toBe("1.7.4");
    expect(versionDeLatestYml("files: []\n")).toBeNull();
    expect(versionDeLatestYml("version: ../../x\n")).toBeNull();
  });

  it("es pública (sin sesión) y no apunta a GitHub", () => {
    const s = readFileSync("src/app/api/descargas/ifloor/route.ts", "utf8");
    expect(s).not.toContain("createClient");
    expect(s).not.toContain("github.com");
  });

  it("redirige a un enlace firmado de pocos minutos, solo de lectura y solo de ese fichero, sin caché", async () => {
    const r = await pide();
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(ENLACE);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const pase = blob.issueSignedToken.mock.calls[0][0];
    expect(pase).toMatchObject({ pathname: "apps/RTG-Hub-Setup.exe", operations: ["get"] });
    expect(pase.validUntil - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
    expect(blob.get).not.toHaveBeenCalled();
  });

  it("si no se puede firmar, o el almacén no acepta el enlace, lo transmite como antes", async () => {
    blob.issueSignedToken.mockRejectedValueOnce(new Error("x"));
    const sinFirma = await pide();
    expect(sinFirma.status).toBe(200);
    expect(sinFirma.headers.get("content-disposition")).toContain("RTG-Hub-Setup-1.7.4.exe");
    expect(await sinFirma.text()).toBe("MZx");
    aceptaElAlmacen(403);
    expect((await pide()).status).toBe(200);
  });

  const lleno = (...claves: string[]) => limite.limita.mockImplementation(async (_r: unknown, o: { clave: string }) =>
    claves.includes(o.clave) ? { ok: false, reset: Date.now() / 1000 + 60 } : { ok: true });
  const contadas = () => limite.limita.mock.calls.map((c) => c[1].clave);

  it("pasado el tope de su conexión, 429 sin tocar el almacén ni los contadores de todos", async () => {
    lleno("descarga-ifloor");
    const r = await pide();
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(contadas()).toEqual(["descarga-ifloor"]);
    expect(blob.issueSignedToken).not.toHaveBeenCalled();
  });

  it("lo de todos juntos no corta: con los dos contadores comunes llenos, sigue el enlace firmado y se avisa", async () => {
    lleno("descarga-ifloor-dia", "descarga-ifloor-transmitida");
    const r = await pide();
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(ENLACE);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(contadas()).not.toContain("descarga-ifloor-transmitida");
  });

  it("solo la vía cara tiene tope común: sin enlace y con ese contador lleno, 429 sin leer el instalador", async () => {
    aceptaElAlmacen(403);
    lleno("descarga-ifloor-dia");
    expect((await pide()).status).toBe(200);
    blob.get.mockClear();
    lleno("descarga-ifloor-transmitida");
    expect((await pide()).status).toBe(429);
    expect(blob.get).not.toHaveBeenCalled();
  });

  it("el tope por conexión deja actualizarse a toda la empresa desde la misma IP", async () => {
    await pide();
    const [conexion, aviso] = limite.limita.mock.calls.map((c) => c[1]);
    expect(conexion.max).toBeGreaterThanOrEqual(100);
    expect(conexion.usuario).toBeUndefined();
    expect(conexion.ventanaSeg).toBe(86400);
    expect(aviso).toMatchObject({ usuario: "todos", ventanaSeg: 86400 });
  });
});
