import { beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { FALLO_RAPIDO_MS, sendToSub, suscripcionMuerta, webListo } from "@/lib/web-push-envio";

const SUB = { id: "1", endpoint: "https://web.push.apple.com/abc", p256dh: "p", auth: "a" };
let envia = vi.spyOn(webpush, "sendNotification");
const errores = vi.spyOn(console, "error").mockImplementation(() => undefined);

beforeEach(() => {
  envia.mockReset();
  errores.mockClear();
  // Claves de usar y tirar, hechas aquí mismo.
  const k = webpush.generateVAPIDKeys();
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", " " + k.publicKey + "\n");
  vi.stubEnv("VAPID_PRIVATE_KEY", k.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "");
});

describe("webListo", () => {
  it("con claves buenas, aunque se pegaran con espacios", () => expect(webListo()).toBe(true));
  it("sin claves o con una clave mala: no, y sin lanzar", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "mala");
    expect(webListo()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    expect(webListo()).toBe(false);
    expect(await sendToSub(SUB, { title: "t", body: "b" })).toEqual({ ok: false, gone: false });
    expect(envia).not.toHaveBeenCalled();
  });
});

describe("cuándo se borra una suscripción", () => {
  it("404 y 410", () => { expect(suscripcionMuerta(404, "")).toBe(true); expect(suscripcionMuerta(410, "")).toBe(true); });
  it("hecha con otra clave VAPID: Apple y Google lo dicen en el cuerpo", () => {
    expect(suscripcionMuerta(400, '{"reason":"VapidPkHashMismatch"}')).toBe(true);
    expect(suscripcionMuerta(403, "the VAPID credentials in the authorization header do not correspond to the credentials used to create the subscriptions.")).toBe(true);
  });
  it("un 403 por la clave o el correo mal puestos NO borra las de todos", () => {
    for (const c of ['{"reason":"BadJwtToken"}', '{"reason":"BadVapidPublicKey"}', "", undefined]) expect(suscripcionMuerta(403, c)).toBe(false);
    expect(suscripcionMuerta(500, "VapidPkHashMismatch")).toBe(false);
    expect(suscripcionMuerta(undefined, undefined)).toBe(false);
  });
});

describe("sendToSub", () => {
  it("manda con caducidad de un día y prioridad alta", async () => {
    envia.mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    expect(await sendToSub(SUB, { title: "t", body: "b", url: "/home" })).toEqual({ ok: true, gone: false });
    expect(envia.mock.calls[0][2]).toMatchObject({ TTL: 86400, urgency: "high" });
  });
  it("nunca a una dirección que no es de un servicio de push", async () => {
    expect(await sendToSub({ ...SUB, endpoint: "https://evil.com/x" }, { title: "t", body: "b" })).toEqual({ ok: false, gone: true });
    expect(envia).not.toHaveBeenCalled();
  });
  it("410: muerta; un corte de red, no", async () => {
    envia.mockRejectedValueOnce({ statusCode: 410, body: "" });
    expect(await sendToSub(SUB, { title: "t", body: "b" })).toEqual({ ok: false, gone: true, temporal: false, estado: 410 });
    envia.mockRejectedValueOnce(Object.assign(new Error("read"), { code: "ECONNRESET" }));
    expect(await sendToSub(SUB, { title: "t", body: "b" })).toEqual({ ok: false, gone: false, temporal: true, estado: "red" });
  });
  it.each([
    [429, false], [500, true], [503, true], [400, false], [403, false], [413, false],
  ])("un %i: ¿vale la pena reintentar? %s", async (statusCode, temporal) => {
    envia.mockRejectedValueOnce({ statusCode, body: "" });
    expect(await sendToSub(SUB, { title: "t", body: "b" })).toEqual({ ok: false, gone: false, temporal, estado: statusCode });
  });
  it.each<[number, boolean]>([[0, true], [FALLO_RAPIDO_MS - 1, true], [FALLO_RAPIDO_MS, false], [3000, false]])("un 503 o un corte de red a los %i ms: ¿se reintenta? %s", async (ms, temporal) => {
    vi.useFakeTimers();
    try {
      for (const e of [{ statusCode: 503, body: "" }, Object.assign(new Error("read"), { code: "ECONNRESET" })]) {
        envia.mockImplementationOnce(() => new Promise((_, no) => { setTimeout(() => no(e), ms); }));
        const p = sendToSub(SUB, { title: "t", body: "b" });
        await vi.advanceTimersByTimeAsync(ms);
        expect((await p).temporal).toBe(temporal);
      }
    } finally { vi.useRealTimers(); }
  });
  it("ni un tiempo agotado (pudo llegar) ni una suscripción que no sirve para cifrar se reintentan", async () => {
    for (const e of [new Error("Socket timeout"), Object.assign(new Error("connect"), { code: "ETIMEDOUT" })]) {
      envia.mockRejectedValueOnce(e);
      expect(await sendToSub(SUB, { title: "t", body: "b" })).toEqual({ ok: false, gone: false, temporal: false, dudoso: true, estado: "timeout" });
    }
    // Con la de mentira, web-push de verdad ni sale a la red: falla al cifrar.
    envia.mockRestore();
    const r = await sendToSub(SUB, { title: "t", body: "b" });
    envia = vi.spyOn(webpush, "sendNotification");
    expect(r).toEqual({ ok: false, gone: false, temporal: false, estado: "invalida" });
  });
  it("cada fallo deja una línea: el servicio y el código, y nada más", async () => {
    const sub = { id: "id-privado", endpoint: "https://web.push.apple.com/ruta-privada", p256dh: "clave-privada", auth: "auth-privado" };
    envia.mockRejectedValueOnce({ statusCode: 410, body: "cuerpo-privado", endpoint: sub.endpoint });
    await sendToSub(sub, { title: "titulo-privado", body: "texto-privado" });
    envia.mockRejectedValueOnce({ statusCode: 503, body: "" });
    await sendToSub(sub, { title: "titulo-privado", body: "texto-privado" });
    expect(errores.mock.calls).toEqual([["[web-push] web.push.apple.com 410 (muerta: se borra)"], ["[web-push] web.push.apple.com 503"]]);
    envia.mockResolvedValueOnce({ statusCode: 201, body: "", headers: {} });
    await sendToSub(sub, { title: "t", body: "b" });
    expect(errores).toHaveBeenCalledTimes(2);
  });
  it("la marca no viaja al servicio de push, y una fila vieja con un host raro no se llama", async () => {
    envia.mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    expect((await sendToSub({ ...SUB, endpoint: "https://fcm.googleapis.com/fcm/send/x#android.abcd-1234" }, { title: "t", body: "b" })).ok).toBe(true);
    expect(envia.mock.calls[0][0].endpoint).toBe("https://fcm.googleapis.com/fcm/send/x");
    envia.mockClear();
    expect(await sendToSub({ ...SUB, endpoint: "https://169.254.169.254;.push.apple.com/x" }, { title: "t", body: "b" })).toEqual({ ok: false, gone: true });
    expect(envia).not.toHaveBeenCalled();
  });
});
