import { describe, expect, it } from "vitest";
import {
  cambiosDeEstado, correoDeAlerta, evaluaBase, evaluaConexiones, evaluaCron, evaluaMaps, evaluaTamano, peorNivel,
  avisoDeCampana, type Chequeo, type ResumenDeLaBase,
} from "@/lib/salud-sistema";

const resumen = (p: Partial<ResumenDeLaBase> = {}): ResumenDeLaBase => ({
  db_bytes: 220 * 1024 ** 2, conexiones: 23, conexiones_max: 60, tablas: [{ nombre: "public.route_opt_cache", bytes: 36_839_424 }],
  cron_fallas: [], http_fallas: [], errores_hora: 0, ...p,
});
const c = (id: Chequeo["id"], nivel: Chequeo["nivel"]): Chequeo => ({ id, nivel, mensaje: "m", queHacer: "q" });

describe("evaluadores", () => {
  it("base: caída es fail, lenta es warn", () => {
    expect(evaluaBase({ ok: false, ms: 6000, motivo: "no respondió en 10 s" }).nivel).toBe("fail");
    expect(evaluaBase({ ok: true, ms: 4000 }).nivel).toBe("warn");
    expect(evaluaBase({ ok: true, ms: 200 }).nivel).toBe("ok");
  });
  it("maps: lee el status del cuerpo (Google contesta 200 con la facturación apagada)", () => {
    expect(evaluaMaps({ configurado: true, status: "OK" }).nivel).toBe("ok");
    const f = evaluaMaps({ configurado: true, status: "REQUEST_DENIED", error: "You must enable Billing on the Google Cloud Project" });
    expect(f.nivel).toBe("fail");
    expect(f.queHacer).toMatch(/Billing/);
    expect(evaluaMaps({ configurado: true, status: "OVER_QUERY_LIMIT" }).nivel).toBe("warn");
    expect(evaluaMaps({ configurado: true, motivoRed: "sin respuesta" }).nivel).toBe("warn");
    expect(evaluaMaps({ configurado: false }).nivel).toBe("warn");
  });
  it("cron: un «startup timeout» suelto es ruido; amontonados u otros motivos, warn; nunca fail", () => {
    expect(evaluaCron(resumen({ cron_fallas: [{ trabajo: "rc-choferes", motivo: "job startup timeout", veces: 2 }] }), null).nivel).toBe("ok");
    expect(evaluaCron(resumen({ cron_fallas: [{ trabajo: "x", motivo: "job startup timeout", veces: 9 }] }), null).nivel).toBe("warn");
    expect(evaluaCron(resumen({ cron_fallas: [{ trabajo: "x", motivo: "ERROR: boom", veces: 1 }] }), null).nivel).toBe("warn");
    expect(evaluaCron(null, null)).toMatchObject({ nivel: "gris", mensaje: expect.stringContaining("397") });
  });
  it("tamaño y conexiones por porcentaje", () => {
    expect(evaluaTamano(resumen(), null).nivel).toBe("ok");
    expect(evaluaTamano(resumen({ db_bytes: 0.75 * 1024 ** 3 }), null).nivel).toBe("warn");
    expect(evaluaTamano(resumen({ db_bytes: 0.95 * 1024 ** 3 }), null).nivel).toBe("fail");
    expect(evaluaConexiones(resumen({ conexiones: 50 }), null).nivel).toBe("warn");
    expect(evaluaConexiones(resumen({ conexiones: 58 }), null).nivel).toBe("fail");
  });
  it("peorNivel: gris no cuenta como problema", () => {
    expect(peorNivel([c("base", "ok"), c("cron", "gris")])).toBe("ok");
    expect(peorNivel([c("base", "warn"), c("maps", "fail")])).toBe("fail");
  });
});

describe("cambiosDeEstado: solo avisa cuando cambia", () => {
  it("nada guardado + todo ok = nada", () => {
    expect(cambiosDeEstado({}, [c("base", "ok"), c("maps", "ok")])).toEqual([]);
  });
  it("pasa a fail, luego sigue en fail (sin repetir), luego se recupera", () => {
    expect(cambiosDeEstado({}, [c("maps", "fail")])).toEqual([{ id: "maps", de: "ok", a: "fail", tipo: "empeora" }]);
    expect(cambiosDeEstado({ maps: "fail" }, [c("maps", "fail")])).toEqual([]);
    expect(cambiosDeEstado({ maps: "fail" }, [c("maps", "ok")])).toEqual([{ id: "maps", de: "fail", a: "ok", tipo: "recupera" }]);
  });
  it("warn → fail avisa; fail → warn no; gris no avisa ni recupera", () => {
    expect(cambiosDeEstado({ cron: "warn" }, [c("cron", "fail")])).toHaveLength(1);
    expect(cambiosDeEstado({ cron: "fail" }, [c("cron", "warn")])).toEqual([]);
    expect(cambiosDeEstado({ cron: "fail" }, [c("cron", "gris")])).toEqual([]);
  });
});

describe("textos", () => {
  it("el correo lo arma el servidor con sus lecturas", () => {
    const { asunto, texto } = correoDeAlerta({ fallan: ["maps"], recuperados: ["base"], chequeos: [{ id: "maps", nivel: "fail", mensaje: "Google rechaza", queHacer: "Billing" }], hubUrl: "https://h" });
    expect(asunto).toMatch(/FALLA.*Google Maps/);
    expect(texto).toContain("Google rechaza");
    expect(texto).toContain("Qué hacer: Billing");
    expect(texto).toContain("Base de datos: se recuperó");
    expect(texto).toContain("https://h/security/salud");
  });
  it("la campana lleva inglés y español", () => {
    const a = avisoDeCampana({ id: "base", de: "ok", a: "fail", tipo: "empeora" }, c("base", "fail"));
    expect(a.message).toMatch(/FAILING/);
    expect(a.message_es).toMatch(/FALLA: Base de datos/);
    expect(avisoDeCampana({ id: "base", de: "fail", a: "ok", tipo: "recupera" }, undefined).message_es).toMatch(/se recuperó/);
  });
});
