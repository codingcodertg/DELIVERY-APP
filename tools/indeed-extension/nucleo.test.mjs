// Pruebas de las funciones puras de la extensión. Se corren con `node --test tools/indeed-extension/`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const N = createRequire(import.meta.url)("./nucleo.js");

test("el externalId sale de la URL cuando trae el id", async () => {
  assert.equal(await N.externalIdDe({ kind: "message", url: "https://employers.indeed.com/messages/Ab12cd34ef" }), "msg-Ab12cd34ef");
  assert.equal(await N.externalIdDe({ kind: "application", url: "https://employers.indeed.com/applications/Xy98Zw76" }), "app-Xy98Zw76");
  assert.equal(await N.externalIdDe({ kind: "message", url: "https://employers.indeed.com/messages?conversationId=QQ11ww22" }), "msg-QQ11ww22");
});

test("sin id en la URL, el hash es estable para el mismo contenido y distinto si cambia", async () => {
  const datos = { kind: "application", url: "https://employers.indeed.com/applications", nombre: "Maria Lopez", puesto: "Cashier", primerTiempo: "2026-11-13T14:05:00.000Z" };
  const a = await N.externalIdDe(datos);
  const b = await N.externalIdDe({ ...datos });
  const c = await N.externalIdDe({ ...datos, puesto: "Driver" });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^app-h[0-9a-f]{32}$/);
  assert.doesNotMatch(a, /\s/);
});

test("el deduplicado recuerda los envíos y recorta los más viejos", () => {
  let mapa = {};
  assert.equal(N.yaEnviado(mapa, "msg-1"), false);
  mapa = N.anotaEnviado(mapa, "msg-1", "created");
  assert.equal(N.yaEnviado(mapa, "msg-1"), true);
  for (let i = 0; i < 10; i++) mapa = N.anotaEnviado(mapa, `x-${i}`, "noted", 5);
  assert.equal(Object.keys(mapa).length, 5);
  assert.equal(N.yaEnviado(mapa, "msg-1"), false);
  assert.equal(N.yaEnviado(mapa, "x-9"), true);
});

test("el texto del resultado: nombre, frase y agenda; nunca el teléfono", () => {
  const t = N.textoDeResultado(
    { ok: true, resultado: { result: "created", scheduledAt: "2026-11-16T18:00:00.000Z", error: null } },
    "Jesse Sanchez",
  );
  assert.match(t, /^Jesse Sanchez: ✓ Enviado a RTG Hub · perfil creado · llamada agendada/);
  assert.match(t, /12:00/);
  assert.equal(N.textoDeResultado({ ok: true, resultado: { result: "skipped", error: "ya recibido antes (mismo externalId): no se vuelve a procesar" } }), "✓ Ya estaba enviado");
  assert.equal(N.textoDeResultado({ ok: true, resultado: { result: "duplicate" } }), "✓ Ya estaba en RTG Hub");
  assert.equal(N.textoDeResultado({ ok: false, error: "Falta el token" }), "Falta el token");
  assert.match(N.mensajePorEstado(401), /Token incorrecto/);
  assert.match(N.mensajePorEstado(403), /0\.2\.1/);
});

test("teléfono, vacante y calificaciones desde texto", () => {
  assert.equal(N.telefonoDeTexto("Phone: (956) 555-0182"), "9565550182");
  assert.equal(N.telefonoDeTexto("+1 956.555.0199"), "9565550199");
  assert.equal(N.telefonoDeTexto("sin número"), null);
  assert.deepEqual(N.datosDeVacante("Hola\nCashier • McAllen, TX 78501"), { puesto: "Cashier", ubicacion: "McAllen, TX 78501" });
  assert.deepEqual(N.calificacionesDeTexto("Qualifications\nForklift • Spanish\nSee full application"), ["Forklift", "Spanish"]);
});

test("bandeja nueva de Indeed: id en ?id=, en el hash o en la ruta; tipo por la URL", () => {
  assert.equal(N.idDeUrl("https://employers.indeed.com/inbox?id=Zz99yy88"), "Zz99yy88");
  assert.equal(N.idDeUrl("https://employers.indeed.com/messages#/conversations/AbCd1234Ef"), "AbCd1234Ef");
  assert.equal(N.idDeUrl("https://employers.indeed.com/messages#id=QQ11ww22"), "QQ11ww22");
  assert.equal(N.idDeUrl("https://employers.indeed.com/messages"), null);
  assert.equal(N.tipoDeUrl("https://employers.indeed.com/inbox?id=Zz99yy88"), "message");
  assert.equal(N.tipoDeUrl("https://employers.indeed.com/conversations/AbCd1234Ef"), "message");
  assert.equal(N.tipoDeUrl("https://employers.indeed.com/candidates?applicationId=Xy98Zw76"), "application");
  assert.equal(N.tipoDeUrl("https://employers.indeed.com/jobs"), null);
});

test("encabezado «Applied to <puesto> in <ciudad>»", () => {
  assert.deepEqual(N.vacanteAplicada("Korin Corral\nApplied to Inventory and Warehouse Coordinator in McAllen, TX\nView resume"), {
    puesto: "Inventory and Warehouse Coordinator",
    ubicacion: "McAllen, TX",
  });
  assert.deepEqual(N.vacanteAplicada("Se postuló a Chofer en Pharr, TX 78577"), { puesto: "Chofer", ubicacion: "Pharr, TX 78577" });
  assert.equal(N.vacanteAplicada("Hola, quiero el trabajo"), null);
});

test("solo enlaces https de indeed.com", () => {
  assert.equal(N.enlaceIndeed("https://www.indeed.com/x"), "https://www.indeed.com/x");
  assert.equal(N.enlaceIndeed("http://www.indeed.com/x"), null);
  assert.equal(N.enlaceIndeed("https://indeed.com.evil.net/x"), null);
});

// Lunes 7 dic 2026, 10:00 en Chicago (16:00 UTC).
const LUNES_10 = "2026-12-07T16:00:00Z";
const sug = (t, base = LUNES_10) => {
  const s = N.sugerirLlamada(t, base);
  return s && `${s.fecha} ${s.hora}`;
};

test("hora de llamada en español, frases reales", () => {
  assert.equal(sug("llámame a las 3"), "2026-12-07 15:00");
  assert.equal(sug("Mañana en la mañana porfa"), "2026-12-08 10:00");
  assert.equal(sug("puedes llamarme hoy en la tarde?"), "2026-12-07 15:00");
  assert.equal(sug("Después de las 5 estoy libre"), "2026-12-07 17:00");
  assert.equal(sug("el viernes a las 11:30"), "2026-12-11 11:30");
  assert.equal(sug("pasado mañana a mediodía"), "2026-12-09 12:00");
  assert.equal(sug("Buenas tardes, me interesa. Llámeme mañana a las 2 p.m."), "2026-12-08 14:00");
  assert.equal(sug("en la noche"), "2026-12-07 18:00");
});

test("hora de llamada en inglés, frases reales", () => {
  assert.equal(sug("tomorrow at 10"), "2026-12-08 10:00");
  assert.equal(sug("call me after 5pm"), "2026-12-07 17:00");
  assert.equal(sug("Hi, call me Friday"), "2026-12-11 10:00");
  assert.equal(sug("I'm free at 9"), "2026-12-08 09:00"); // las 9 ya pasaron hoy → mañana
  assert.equal(sug("you can reach me this afternoon"), "2026-12-07 15:00");
  assert.equal(sug("Monday morning works"), "2026-12-14 10:00"); // hoy lunes 10:00 ya pasó → el próximo lunes
  assert.equal(sug("text me at 7:30 PM tonight"), "2026-12-07 19:30");
  assert.equal(sug("anytime before 3"), "2026-12-07 14:00");
});

test("sin hora no sugiere nada; los teléfonos no se leen como horas; manda el mensaje más reciente", () => {
  assert.equal(sug("Mi número es 956-555-0182, gracias"), null);
  assert.equal(sug("Yes I am interested"), null);
  assert.equal(sug("tomorrow at 10\nactually better Friday at 4"), "2026-12-11 16:00");
  const s = N.sugerirLlamada("Hola. Llámame mañana a las 3. Gracias", LUNES_10);
  assert.equal(s.cita, "Llámame mañana a las 3.");
  assert.equal(s.iso, "2026-12-08T21:00:00.000Z");
});

test("zona America/Chicago con cambio de horario", () => {
  // Verano (CDT, UTC-5): 15:00 Chicago = 20:00 UTC.
  assert.equal(N.sugerirLlamada("tomorrow at 3pm", "2026-07-06T15:00:00Z").iso, "2026-07-07T20:00:00.000Z");
  assert.equal(N.instanteChicago(2026, 11, 2, 9, 0).toISOString(), "2026-11-02T15:00:00.000Z");
});

const PUESTOS = ["Accounting Associate", "Driver", "Inventory Coordinator", "Sales Representative", "Warehouse Associate", "Warehouse Supervisor"];

test("puesto de RTG Hub para el título de Indeed", () => {
  assert.deepEqual(N.mejorPuesto("Sales Representative", PUESTOS, {}), { puesto: "Sales Representative", seguro: true, puntos: 1 });
  assert.equal(N.mejorPuesto("Sales Rep", PUESTOS, {}).puesto, "Sales Representative");
  assert.equal(N.mejorPuesto("CDL Driver", PUESTOS, {}).puesto, "Driver");
  // El caso del dueño: no es seguro (podría ser Inventory Coordinator o Warehouse Associate) → el panel pide revisar.
  const iwc = N.mejorPuesto("Inventory and Warehouse Coordinator", PUESTOS, {});
  assert.equal(iwc.puesto, "Inventory Coordinator");
  assert.equal(iwc.seguro, false);
  // Lo que eligió antes manda y es seguro.
  const rec = { [N.claveDeTitulo("Inventory and Warehouse Coordinator")]: "Warehouse Associate" };
  assert.deepEqual(N.mejorPuesto("Inventory and Warehouse Coordinator", PUESTOS, rec), { puesto: "Warehouse Associate", seguro: true, puntos: 1 });
  assert.deepEqual(N.mejorPuesto("Chef", PUESTOS, {}), { puesto: null, seguro: false, puntos: 0 });
  assert.equal(N.mejorPuesto("Sales Representative", [], {}).puesto, null);
});
