// El service worker con un chrome de mentira: qué hace el respaldo manual con cada descarga (0.8.2). Sin red.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const aqui = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const PERFIL = (k) => `https://resumes.indeed.com/resume/${k}`;
const URL_PDF = "https://resumes.indeed.com/rpc/download/x1";
const espera = () => new Promise((r) => setTimeout(r, 20));

function arranca({ hub = "saved" } = {}) {
  const oyentes = {};
  const visto = { subidas: [], borradas: [], avisos: [] };
  const ev = (n) => ({ addListener: (f) => (oyentes[n] ||= []).push(f), removeListener() {} });
  const area = (datos = {}) => ({ get: async (k) => (typeof k === "string" && k in datos ? { [k]: datos[k] } : {}), set: async (o) => { Object.assign(datos, o); }, remove: async () => {} });
  const chrome = {
    runtime: { id: "x", getManifest: () => ({ version: "t" }), onMessage: ev("mensaje"), onStartup: ev("s"), onInstalled: ev("i") },
    storage: { local: area({ token: "t" }), session: area(), onChanged: ev("c") },
    alarms: { onAlarm: ev("a"), create: async () => {}, clear: async () => {}, get: async () => null },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
    tabs: { onCreated: ev("tc"), onUpdated: ev("tu"), onRemoved: ev("tr"), query: async () => [], get: async () => null, remove: async () => {}, sendMessage: async (id, m) => { visto.avisos.push(m); } },
    windows: { onRemoved: ev("w"), remove: async () => {} },
    downloads: {
      onCreated: ev("bajada"), onChanged: ev("cambio"),
      search: async ({ id }) => [{ id, state: "complete" }], removeFile: async (id) => { visto.borradas.push(id); }, cancel: async () => {}, erase: async () => {},
    },
  };
  const fetch = async (url) => {
    if (String(url).startsWith("https://rtg-hub.vercel.app/")) {
      visto.subidas.push(new URL(url).searchParams.get("externalId"));
      return { ok: true, url, json: async () => ({ result: hub }) };
    }
    const pdf = new Uint8Array(200).fill(32);
    pdf.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    let leido = false;
    return { ok: true, url, headers: { get: () => null }, body: { getReader: () => ({ read: async () => (leido ? { done: true } : ((leido = true), { done: false, value: pdf })), cancel: async () => {} }) } };
  };
  const ctx = vm.createContext({ chrome, fetch, URL, URLSearchParams, crypto, atob, btoa, TextEncoder, TextDecoder, setTimeout, clearTimeout, console });
  ctx.importScripts = (f) => vm.runInContext(aqui(`./${f}`), ctx);
  vm.runInContext(aqui("./background.js"), ctx);
  const arma = (msg) => { let r; oyentes.mensaje[0]({ tipo: "armaManual", ms: 60000, ...msg }, { tab: { id: 7 } }, (x) => { r = x; }); return r; };
  const baja = async (item) => { oyentes.bajada.forEach((f) => f(item)); await espera(); };
  return { visto, arma, baja };
}

test("la descarga del candidato armado se sube a su ficha y se borra el duplicado", async () => {
  const { visto, arma, baja } = arranca();
  assert.equal(arma({ externalId: "src-aaaaaa1111" }).ok, true);
  await baja({ id: 1, url: URL_PDF, referrer: PERFIL("aaaaaa1111"), filename: "a-profile.pdf" });
  assert.deepEqual(visto.subidas, ["src-aaaaaa1111"]);
  assert.deepEqual(visto.borradas, [1]);
});

test("la de otro candidato no se sube ni se borra, se avisa, y la del bueno aún entra después", async () => {
  const { visto, arma, baja } = arranca();
  arma({ externalId: "src-aaaaaa1111" });
  await baja({ id: 1, url: URL_PDF, referrer: PERFIL("bbbbbb2222"), filename: "b-profile.pdf" });
  assert.deepEqual([visto.subidas, visto.borradas], [[], []]);
  assert.deepEqual(visto.avisos.map((m) => [m.tipo, m.motivo]), [["cvNoAdjuntado", "otro"]]);
  await baja({ id: 2, url: URL_PDF, referrer: PERFIL("aaaaaa1111"), filename: "a-profile.pdf" });
  assert.deepEqual([visto.subidas, visto.borradas], [["src-aaaaaa1111"], [2]]);
});

test("sin prueba de quién es (blob, CDN o id viejo sin perfil): no se sube, no se borra y se avisa", async () => {
  for (const [armado, item] of [
    [{ externalId: "src-aaaaaa1111" }, { url: "blob:https://resumes.indeed.com/1-2" }],
    [{ externalId: "src-aaaaaa1111" }, { url: "https://x.indeed-cdn.com/r.pdf", referrer: "https://resumes.indeed.com/" }],
    [{ externalId: "msg-zz11yy22" }, { url: URL_PDF, referrer: PERFIL("aaaaaa1111") }],
  ]) {
    const { visto, arma, baja } = arranca();
    arma(armado);
    await baja({ id: 3, filename: "r.pdf", ...item });
    assert.deepEqual([visto.subidas, visto.borradas], [[], []]);
    assert.deepEqual(visto.avisos.map((m) => [m.tipo, m.motivo]), [["cvNoAdjuntado", "no-se-sabe"]]);
  }
});

test("un id viejo de Messages con el enlace de su perfil sí se comprueba; al cambiar de candidato manda el último", async () => {
  const { visto, arma, baja } = arranca();
  arma({ externalId: "msg-zz11yy22", url: PERFIL("aaaaaa1111") });
  arma({ externalId: "src-bbbbbb2222" });
  await baja({ id: 4, url: URL_PDF, referrer: PERFIL("aaaaaa1111"), filename: "a.pdf" });
  assert.deepEqual(visto.subidas, []);
  arma({ externalId: "msg-zz11yy22", url: PERFIL("aaaaaa1111") });
  await baja({ id: 5, url: URL_PDF, referrer: PERFIL("aaaaaa1111"), filename: "a.pdf" });
  assert.deepEqual(visto.subidas, ["msg-zz11yy22"]);
});

test("si la ficha ya tenía CV, el archivo del dueño no se borra; sin ventana armada no pasa nada", async () => {
  const { visto, arma, baja } = arranca({ hub: "exists" });
  await baja({ id: 6, url: URL_PDF, referrer: PERFIL("aaaaaa1111"), filename: "a.pdf" });
  assert.deepEqual([visto.subidas, visto.avisos], [[], []]);
  arma({ externalId: "src-aaaaaa1111" });
  await baja({ id: 7, url: URL_PDF, referrer: PERFIL("aaaaaa1111"), filename: "a.pdf" });
  assert.deepEqual([visto.subidas, visto.borradas], [["src-aaaaaa1111"], []]);
});
