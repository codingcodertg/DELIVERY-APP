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

test("puesto de RTG Hub: regla fija de dos puestos", () => {
  const W = { puesto: "Warehouse Associate", seguro: true, puntos: 1 };
  const S = { puesto: "Sales Representative", seguro: true, puntos: 1 };
  assert.deepEqual(N.mejorPuesto("Inventory and Warehouse Coordinator", PUESTOS, {}), W);
  assert.deepEqual(N.mejorPuesto("Warehouse Supervisor", PUESTOS, {}), W);
  assert.deepEqual(N.mejorPuesto("Inventory Clerk", PUESTOS, {}), W);
  assert.deepEqual(N.mejorPuesto("Sales Representative", PUESTOS, {}), S);
  assert.deepEqual(N.mejorPuesto("Delivery Driver", PUESTOS, {}), S);
  assert.deepEqual(N.mejorPuesto("", PUESTOS, {}), S);
  // Sin esos puestos en la lista, vuelve al parecido (no seguro).
  assert.equal(N.mejorPuesto("CDL Driver", ["Driver", "Accounting Associate"], {}).puesto, "Driver");
  assert.equal(N.mejorPuesto("Sales Representative", [], {}).puesto, null);
});

test("CV: tipo por bytes mágicos y tamaño", () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
  const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const doc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]);
  const html = new TextEncoder().encode("<!doctype html><html>");
  assert.equal(N.tipoPorFirma(pdf), "pdf");
  assert.equal(N.tipoPorFirma(docx), "docx");
  assert.equal(N.tipoPorFirma(doc), "doc");
  assert.equal(N.tipoPorFirma(html), null);
  assert.deepEqual(N.validaCvBytes(pdf), { ok: true, ext: "pdf" });
  assert.equal(N.validaCvBytes(html).ok, false);
  assert.equal(N.validaCvBytes(new Uint8Array()).ok, false);
  const grande = new Uint8Array(N.MAX_CV_EXTENSION + 1);
  grande.set(pdf);
  assert.match(N.validaCvBytes(grande).motivo, /pasa de 4 MB/);
  assert.deepEqual([...N.deBase64(N.aBase64(doc))], [...doc]);
});

// Descriptores como los que saca extractor.js (zona: cabecera/detalle/pagina; enMensaje: dentro de una burbuja).
const RESUME_API = "https://employers.indeed.com/api/ctws/resume/AbC123xyZ?download=1";
test("CV: solo controles del detalle con ruta de descarga conocida de Indeed", () => {
  const cab = [
    { zona: "cabecera", tag: "a", texto: "Messages", href: "https://employers.indeed.com/c/messages" },
    { zona: "cabecera", tag: "button", texto: "", aria: "More actions" },
    { zona: "cabecera", tag: "a", texto: "", aria: "Download resume for Ana Peña", href: RESUME_API },
  ];
  assert.equal(N.eligeEnlaceCv(cab), RESUME_API);
  // Rutas aceptadas.
  for (const p of ["/resume/download?id=1", "/candidates/Q1w2e3/resume", "/resumes/Q1w2e3/pdf", "/api/catws/x/resume"]) {
    assert.equal(N.eligeEnlaceCv([{ zona: "detalle", tag: "a", texto: "View resume", href: "https://employers.indeed.com" + p }]), "https://employers.indeed.com" + p);
  }
  // Texto de CV pero ruta desconocida: no se baja.
  assert.equal(N.eligeEnlaceCv([{ zona: "detalle", tag: "a", texto: "Ver currículum", href: "https://employers.indeed.com/x/Q1" }]), null);
  // Fuera de indeed.com o http: nunca.
  assert.equal(N.eligeEnlaceCv([{ zona: "detalle", tag: "a", texto: "View resume", href: "https://evil.example/api/resume" }]), null);
  assert.equal(N.eligeEnlaceCv([{ zona: "detalle", tag: "a", texto: "View resume", href: "http://employers.indeed.com/api/resume" }]), null);
  // Botón sin href: se detecta pero no hay URL.
  const boton = [{ zona: "cabecera", tag: "button", texto: "View resume", aria: "" }];
  assert.equal(N.eligeEnlaceCv(boton), null);
  assert.equal(N.hayBotonCv(boton), true);
  assert.equal(N.hayBotonCv(cab.slice(0, 2)), false);
});

test("CV: un enlace que pega el candidato en su mensaje o fuera del detalle nunca se baja", () => {
  const trampa = { zona: "detalle", enMensaje: true, tag: "a", texto: "my resume", href: "https://employers.indeed.com/api/ctws/resume/OTRA1234" };
  assert.equal(N.eligeEnlaceCv([trampa]), null);
  assert.equal(N.motivoDescarte(trampa), "dentro de un mensaje");
  const pagina = { zona: "pagina", tag: "a", texto: "View resume", href: RESUME_API };
  assert.equal(N.eligeEnlaceCv([pagina]), null);
  assert.equal(N.motivoDescarte(pagina), "fuera del detalle");
  // Con un enlace bueno en la cabecera, gana ese aunque la trampa vaya antes.
  assert.equal(N.eligeEnlaceCv([trampa, pagina, { zona: "cabecera", tag: "a", texto: "", href: RESUME_API }]), RESUME_API);
  // El diagnóstico marca los descartados sin texto personal.
  const p = N.pistaDiagnostico(trampa);
  assert.match(p, /descartado: dentro de un mensaje/);
  assert.doesNotMatch(p, /OTRA1234/);
  assert.match(N.pistaDiagnostico({ zona: "cabecera", tag: "a", texto: "", aria: "Download resume", href: RESUME_API }), /elegible/);
});

test("CV: el diagnóstico solo muestra palabras clave y largos, nunca el nombre", () => {
  const p = N.pistaDiagnostico({ tag: "a", testid: "resume-link", aria: "Download resume for Ana Peña", texto: "", href: "https://employers.indeed.com/api/resume/AbC123xyZ" });
  assert.match(p, /aria\[download,resume; largo 28\]/);
  assert.match(p, /href=employers\.indeed\.com\/api\/resume\/:id/);
  assert.doesNotMatch(p, /Ana|Peña|AbC123/);
  assert.equal(N.pistaDiagnostico({ tag: "button", texto: "Send message", aria: "" }), null);
});

test("CV: textos del panel", () => {
  assert.equal(N.textoDeCv({ result: "saved" }), "CV guardado en RTG Hub");
  assert.match(N.textoDeCv({ result: "exists" }), /ya tenía CV/);
  assert.equal(N.textoDeCv({ result: "not-found", error: null }), "CV no encontrado");
  assert.match(N.textoDeCv({ result: "failed", error: "Indeed respondió 403" }), /CV no guardado: Indeed respondió 403/);
});

test("enlace «Abrir perfil en RTG Hub»", () => {
  const id = "3f2a1b4c-0000-4000-8000-123456789abc";
  assert.equal(N.enlacePerfil({ result: "created", candidateId: id }), `https://rtg-hub.vercel.app/recruiting?candidato=${id}`);
  assert.equal(N.enlacePerfil({ result: "duplicate", candidateId: id }), `https://rtg-hub.vercel.app/recruiting?candidato=${id}`);
  assert.equal(N.enlacePerfil({ result: "skipped", candidateId: null }), null);
  assert.equal(N.enlacePerfil(null), null);
  assert.equal(N.enlacePerfil({ candidateId: "x/../../evil" }), null);
  assert.equal(N.enlacePerfil({ candidateId: id }, "https://evil.example"), null);
  assert.equal(N.enlacePerfil({ candidateId: id }, "http://rtg-hub.vercel.app"), null);
});


test("CV: botón Download resume de Indeed con blob de employers.indeed.com se acepta", () => {
  const blob = "blob:https://employers.indeed.com/3f1c2a9e-1111-2222-3333-444455556666";
  const d = { tag: "a", testid: "download-resume-inline", texto: "Download resume", href: blob, zona: "pagina", enMensaje: false };
  assert.equal(N.motivoDescarte(d), null);
  assert.equal(N.eligeEnlaceCv([d]), blob);
});

test("CV: blob sin testid de Indeed, blob de otro origen o dentro de un mensaje se descarta", () => {
  const blob = "blob:https://employers.indeed.com/3f1c2a9e-1111-2222-3333-444455556666";
  assert.notEqual(N.motivoDescarte({ tag: "a", testid: "", texto: "resume", href: blob, zona: "detalle" }), null);
  assert.notEqual(N.motivoDescarte({ tag: "a", testid: "download-resume-inline", texto: "resume", href: "blob:https://evil.example/abc", zona: "detalle" }), null);
  assert.notEqual(N.motivoDescarte({ tag: "a", testid: "download-resume-inline", texto: "resume", href: blob, zona: "detalle", enMensaje: true }), null);
  assert.equal(N.blobDeIndeed("blob:http://employers.indeed.com/x"), null);
});

test("Sourcing: tipo por URL, externalId src-<id> y la bandeja sigue siendo mensaje", async () => {
  assert.equal(N.tipoDeUrl("https://employers.indeed.com/sourcing/candidates/Ab12Cd34Ef"), "sourcing");
  assert.equal(N.tipoDeUrl("https://resumes.indeed.com/resume/Ab12Cd34Ef"), "sourcing");
  assert.equal(N.tipoDeUrl("https://employers.indeed.com/messages?tab=sourcing"), "message");
  assert.equal(N.tipoDeUrl("https://employers.indeed.com/candidates/Ab12Cd34Ef/view"), "application");
  assert.equal(await N.externalIdDe({ kind: "sourcing", url: "https://employers.indeed.com/sourcing/candidates/Ab12Cd34Ef" }), "src-Ab12Cd34Ef");
  assert.equal(await N.externalIdDe({ kind: "sourcing", url: "https://employers.indeed.com/sourcing/profile?resumeKey=Zz99Yy88" }), "src-Zz99Yy88");
  const h = await N.externalIdDe({ kind: "sourcing", url: "https://employers.indeed.com/sourcing", nombre: "Ana Lopez", puesto: "", primerTiempo: "McAllen, TX" });
  assert.match(h, /^src-h[0-9a-f]{32}$/);
  assert.doesNotMatch(h, /Ana|Lopez/);
});

test("Sourcing: icono de descarga con blob de Indeed vale solo en el perfil de Sourcing", () => {
  const blob = "blob:https://employers.indeed.com/3f1c2a9e-1111-2222-3333-444455556666";
  const icono = { zona: "detalle", tag: "a", texto: "", aria: "Download", href: blob };
  assert.equal(N.eligeEnlaceCv([icono], true), blob);
  assert.equal(N.eligeEnlaceCv([icono]), null); // en Messages un «Download» puede ser un adjunto
  assert.equal(N.eligeEnlaceCv([{ ...icono, aria: "", testid: "download-button" }], true), blob);
  assert.equal(N.eligeEnlaceCv([{ ...icono, enMensaje: true }], true), null);
  assert.equal(N.eligeEnlaceCv([{ ...icono, href: "blob:https://evil.example/x" }], true), null);
  assert.equal(N.eligeEnlaceCv([{ ...icono, href: "https://employers.indeed.com/x/Q1" }], true), null);
  // Sin enlace: se detecta como botón y no hay URL (no se pulsa).
  const sinEnlace = [{ zona: "detalle", tag: "button", texto: "", aria: "Download" }];
  assert.equal(N.eligeEnlaceCv(sinEnlace, true), null);
  assert.equal(N.hayBotonCv(sinEnlace, true), true);
  assert.equal(N.textoDeCv({ result: "not-found", error: "Indeed lo muestra como botón sin enlace" }), "CV no encontrado: Indeed lo muestra como botón sin enlace");
  // Diagnóstico: botón con data-testid de descarga y sin texto sale en la lista.
  assert.match(N.pistaDiagnostico({ tag: "button", testid: "download-resume-btn", texto: "", aria: "" }, true), /data-testid=download-resume-btn/);
  assert.match(N.pistaDiagnostico({ tag: "button", texto: "", aria: "Descargar" }, true), /aria\[descargar; largo 9\]/);
});

test("solo coincide por nombre: el panel pide revisar a mano y no enlaza perfil", () => {
  const res = { ok: true, resultado: { result: "duplicate", candidateId: null, error: "Coincide solo por nombre; no se completó. Hay una ficha con el mismo nombre en RTG Hub: revísala a mano." } };
  assert.match(N.textoDeResultado(res, "Ana Lopez"), /mismo nombre.*revísala a mano/);
  assert.equal(N.enlacePerfil(res.resultado), null);
});


// --- 0.5.5: privacidad del diagnóstico, resumeKey y captura del CV de Sourcing ---
const URL_SRC = "https://resumes.indeed.com/resume/a1B2c3D4e5F6g7H8?from=messaging&token=SECRETOtoken123&_gl=1*abc*_ga*XYZ";

test("diagnóstico: solo nombres de parámetros, nunca valores ni hash", () => {
  const u = new URL(URL_SRC + "#_gl=1*hashsecreto");
  const p = N.clavesDeParametros(u.search);
  const h = N.clavesDeParametros(u.hash);
  assert.equal(p, "from,token,_gl");
  assert.equal(h, "_gl");
  for (const s of [p, h, N.rutaSegura(u.href), N.ocultaRuta(u.pathname)]) {
    assert.doesNotMatch(s, /token=|SECRETO|messaging|hashsecreto|a1B2c3D4e5F6g7H8|=/);
  }
  assert.equal(N.rutaSegura(u.href), "resumes.indeed.com/resume/:id");
});

test("diagnóstico: iframes solo host+ruta, sin query, hash ni ;params", () => {
  const dc = "https://12345.fls.doubleclick.net/activityi;src=999;type=x;oref=" + encodeURIComponent(URL_SRC) + "?q=1#h";
  const r = N.rutaSegura(dc);
  assert.equal(r, "12345.fls.doubleclick.net/activityi");
  assert.doesNotMatch(r, /token|oref|src=|;|\?|#/);
  assert.equal(N.rutaSegura("https://www.indeed.com/a/b?token=x#y"), "www.indeed.com/a/b");
  assert.equal(N.rutaSegura("blob:https://resumes.indeed.com/1234-abcd"), "blob:resumes.indeed.com");
  const pista = N.pistaDiagnostico({ tag: "a", texto: "Download", aria: "", href: "https://resumes.indeed.com/resume/abc123XYZ;x=1?token=zzz", testid: "" }, true);
  assert.doesNotMatch(pista, /token|zzz|abc123XYZ|x=1/);
});

test("externalId de Sourcing = src-<resumeKey>, nunca el token", async () => {
  assert.equal(N.resumeKeyDeUrl(URL_SRC), "a1B2c3D4e5F6g7H8");
  assert.equal(await N.externalIdDe({ kind: "sourcing", url: URL_SRC, nombre: "Ana Ruiz" }), "src-a1B2c3D4e5F6g7H8");
  assert.equal(N.resumeKeyDeUrl("http://resumes.indeed.com/resume/a1B2c3D4e5F6"), null);
  assert.equal(N.resumeKeyDeUrl("https://evil.com/resume/a1B2c3D4e5F6"), null);
  assert.equal(N.tipoDeUrl(URL_SRC), "sourcing");
});

test("captura del CV: solo blob del mismo origen y del mismo resumeKey", () => {
  const blob = "blob:https://resumes.indeed.com/0f0e-1234";
  const ok = JSON.stringify({ url: blob, ruta: "/resume/a1B2c3D4e5F6g7H8" });
  assert.equal(N.capturaValida(ok, URL_SRC), blob);
  assert.equal(N.capturaValida({ url: blob, ruta: "/resume/OTROkey99999" }, URL_SRC), null);
  assert.equal(N.capturaValida({ url: "https://resumes.indeed.com/x.pdf", ruta: "/resume/a1B2c3D4e5F6g7H8" }, URL_SRC), null);
  assert.equal(N.capturaValida({ url: "blob:https://evil.com/1", ruta: "/resume/a1B2c3D4e5F6g7H8" }, URL_SRC), null);
  assert.equal(N.capturaValida({ url: "blob:https://employers.indeed.com/1", ruta: "/resume/a1B2c3D4e5F6g7H8" }, URL_SRC), null);
  assert.equal(N.capturaValida("no es json", URL_SRC), null);
  assert.equal(N.capturaValida(null, URL_SRC), null);
  assert.equal(N.capturaValida(ok, "https://employers.indeed.com/messages?id=1"), null);
});

// --- 0.6.0: perfil desde Messages ---------------------------------------------------------------------------------
const cab = (href, extra = {}) => ({ tag: "a", href, zona: "cabecera", enMensaje: false, ...extra });

test("perfil de Sourcing: resumes.indeed.com/resume/<key> → src-<key>, el mismo id que el perfil", async () => {
  const p = N.perfilDeEnlace("https://resumes.indeed.com/resume/abc123XYZ?from=msg&token=secreto");
  assert.equal(p.tipo, "sourcing");
  assert.equal(p.externalId, "src-abc123XYZ");
  assert.equal(p.externalId, await N.externalIdDe({ kind: "sourcing", url: "https://resumes.indeed.com/resume/abc123XYZ?token=otro" }));
});

test("perfil de solicitud: /view o parámetro de candidato; el id coincide con el de la página del perfil", async () => {
  const url = "https://employers.indeed.com/candidates/Qw12Er34Ty/view";
  const p = N.perfilDeEnlace(url);
  assert.equal(p.tipo, "application");
  assert.equal(p.externalId, await N.externalIdDe({ kind: N.tipoDeUrl(url), url }));
  assert.equal(N.perfilDeEnlace("https://employers.indeed.com/candidates/view?applicationId=Zx98Cv76").externalId, "app-Zx98Cv76");
});

test("perfil: rechaza vacantes, otros hosts, http, credenciales y enlaces sin id", () => {
  for (const u of [
    "https://employers.indeed.com/jobs/Ab12Cd34Ef/candidates",
    "https://employers.indeed.com/candidates/Ab12Cd34Ef",
    "https://employers.indeed.com/messages?conversationId=Ab12Cd34Ef",
    "https://evil.com/resume/abc123XYZ",
    "https://resumes.indeed.com.evil.com/resume/abc123XYZ",
    "https://indeed.com/resume/abc123XYZ",
    "http://resumes.indeed.com/resume/abc123XYZ",
    "https://x:y@resumes.indeed.com/resume/abc123XYZ",
    "https://resumes.indeed.com/search?q=x",
    "javascript:alert(1)",
    "no es url",
  ]) assert.equal(N.perfilDeEnlace(u), null, u);
});

test("eligePerfil: solo enlaces de la cabecera, nunca de un mensaje; dos perfiles distintos = ninguno", () => {
  const bueno = "https://resumes.indeed.com/resume/abc123XYZ";
  assert.equal(N.eligePerfil([cab(bueno)]).externalId, "src-abc123XYZ");
  assert.equal(N.eligePerfil([cab(bueno, { enMensaje: true })]), null);
  assert.equal(N.eligePerfil([cab(bueno, { zona: "detalle" })]), null);
  assert.equal(N.eligePerfil([cab(bueno, { zona: "pagina" })]), null);
  assert.equal(N.eligePerfil([cab(bueno, { tag: "button" })]), null);
  assert.equal(N.eligePerfil([cab(bueno), cab(bueno + "?from=x")]).externalId, "src-abc123XYZ");
  assert.equal(N.eligePerfil([cab(bueno), cab("https://resumes.indeed.com/resume/otra999KEY")]), null);
  assert.equal(N.eligePerfil([]), null);
});

test("externalIdUnificado: usa el del perfil salvo que este Chrome ya mandara el id viejo", () => {
  const p = { externalId: "src-abc123XYZ" };
  assert.equal(N.externalIdUnificado("msg-Conv1234", p, {}), "src-abc123XYZ");
  assert.equal(N.externalIdUnificado("msg-Conv1234", p, N.anotaEnviado({}, "msg-Conv1234", "noted")), "msg-Conv1234");
  assert.equal(N.externalIdUnificado("msg-Conv1234", null, {}), "msg-Conv1234");
});

test("aterrizoEnPerfil: mismo resumeKey en Sourcing; employers sin login en solicitud", () => {
  const s = { tipo: "sourcing", clave: "abc123XYZ" };
  assert.equal(N.aterrizoEnPerfil(s, "https://resumes.indeed.com/resume/abc123XYZ?x=1"), true);
  assert.equal(N.aterrizoEnPerfil(s, "https://resumes.indeed.com/resume/otra999KEY"), false);
  assert.equal(N.aterrizoEnPerfil(s, "https://secure.indeed.com/auth"), false);
  const a = { tipo: "application", clave: "Qw12Er34Ty" };
  assert.equal(N.aterrizoEnPerfil(a, "https://employers.indeed.com/candidates/Qw12Er34Ty/view"), true);
  assert.equal(N.aterrizoEnPerfil(a, "https://employers.indeed.com/account/login"), false);
  assert.equal(N.aterrizoEnPerfil(null, "https://employers.indeed.com/x"), false);
});


test("puesto desde el mensaje automático de la empresa", () => {
  assert.equal(N.puestoDeMensajeDeEmpresa("Hi Nicholas, thanks for applying to our Inventory and Warehouse Coordinator job. We reviewed"), "Inventory and Warehouse Coordinator");
  assert.equal(N.puestoDeMensajeDeEmpresa("thanks for applying for the Sales Representative position!"), "Sales Representative");
  assert.equal(N.puestoDeMensajeDeEmpresa("hola, mi numero es 555"), null);
});


test("descargaDeIndeed: https de Indeed con referrer del perfil da el resumeKey y oculta la query", () => {
  const d = N.descargaDeIndeed({
    id: 7,
    url: "https://resumes.indeed.com/rpc/resume/abc123XYZ/pdf?token=SECRETO",
    referrer: "https://resumes.indeed.com/resume/abc123XYZ?from=x&token=SECRETO",
    mime: "application/pdf",
    filename: "C:\\Users\\x\\Downloads\\Oscar-Barrientos-profile.pdf",
  });
  assert.equal(d.esquema, "https");
  assert.equal(d.clave, "abc123XYZ");
  assert.equal(d.perfilIndeed, true);
  assert.equal(d.extension, "pdf");
  assert.ok(!d.ruta.includes("SECRETO") && !d.refRuta.includes("SECRETO"));
  assert.ok(!JSON.stringify({ ...d, url: undefined }).includes("Oscar"));
});

test("descargaDeIndeed: blob de Indeed sí, de otro origen o http no", () => {
  const ref = "https://resumes.indeed.com/resume/abc123XYZ";
  assert.equal(N.descargaDeIndeed({ url: "blob:https://resumes.indeed.com/1111-2222", referrer: ref }).esquema, "blob");
  assert.equal(N.descargaDeIndeed({ url: "blob:https://evil.com/1111", referrer: ref }), null);
  assert.equal(N.descargaDeIndeed({ url: "http://resumes.indeed.com/x.pdf", referrer: ref }), null);
  assert.equal(N.descargaDeIndeed({ url: "https://indeed.com.evil.com/x.pdf", referrer: ref }), null);
  assert.equal(N.descargaDeIndeed({ url: "https://u:p@resumes.indeed.com/x.pdf", referrer: ref }), null);
  assert.equal(N.descargaDeIndeed({ url: "data:application/pdf;base64,JVBERg==", referrer: "https://evil.com/" }), null);
  const dd = N.descargaDeIndeed({ url: "data:application/pdf;base64,JVBERg==", referrer: ref });
  assert.equal(dd.esquema, "data");
  assert.equal(dd.ruta, "data:");
  // blob sin referrer: no hay clave (no se usa para ningún envío)
  assert.equal(N.descargaDeIndeed({ url: "blob:https://resumes.indeed.com/1111" }).clave, null);
});

test("descargaParaClave: misma clave, dentro de la ventana, la más reciente", () => {
  const lista = [
    { id: 1, clave: "AAAAAA", en: 1000 },
    { id: 2, clave: "AAAAAA", en: 5000 },
    { id: 3, clave: "BBBBBB", en: 6000 },
    { id: 4, clave: null, en: 6000 },
  ];
  assert.equal(N.descargaParaClave(lista, "AAAAAA", 6000, 10000).id, 2);
  assert.equal(N.descargaParaClave(lista, "AAAAAA", 20000, 10000), null);
  assert.equal(N.descargaParaClave(lista, null, 6000, 10000), null);
  assert.equal(N.descargaParaClave(lista, "CCCCCC", 6000, 10000), null);
});

test("bytesDeDataUrl y lineaDescarga", () => {
  const b = N.bytesDeDataUrl("data:application/pdf;base64,JVBERi0xLjQ=");
  assert.equal(N.validaCvBytes(b).ext, "pdf");
  assert.equal(N.bytesDeDataUrl("https://x"), null);
  assert.match(N.lineaDescarga(null), /ninguna/);
  const l = N.lineaDescarga({ esquema: "https", ruta: "resumes.indeed.com/rpc/resume/:id/pdf", refRuta: "resumes.indeed.com/resume/:id", mime: "application/pdf", extension: "pdf", perfilIndeed: true, mismoPerfil: true, resultado: "created", en: Date.now() });
  assert.match(l, /Indeed profile/);
  assert.match(l, /mismo perfil: sí/);
});

test("0.7.1 eligeOpcionDescarga: CV antes que el perfil, perfil si no hay CV, nada fuera del action bar", () => {
  const D = (texto, dentro = true) => ({ texto, dentro });
  assert.deepEqual(N.eligeOpcionDescarga([D("Download Indeed profile"), D("Download resume (PDF)")]), { indice: 1, tipo: "cv" });
  assert.deepEqual(N.eligeOpcionDescarga([D("Descargar perfil de Indeed"), D("Descargar currículum")]), { indice: 1, tipo: "cv" });
  assert.deepEqual(N.eligeOpcionDescarga([D("Download CV")]), { indice: 0, tipo: "cv" });
  assert.deepEqual(N.eligeOpcionDescarga([D("Download Indeed profile")]), { indice: 0, tipo: "perfil" });
  assert.deepEqual(N.eligeOpcionDescarga([D("Indeed Resume profile")]), { indice: 0, tipo: "perfil" });
  assert.deepEqual(N.eligeOpcionDescarga([D("Export"), D("Save as PDF")]), { indice: 1, tipo: "pdf" });
  // Fuera del action bar / menú (p. ej. un enlace en un mensaje) nunca cuenta.
  assert.equal(N.eligeOpcionDescarga([D("Download resume", false), D("Indeed profile", false)]), null);
  assert.deepEqual(N.eligeOpcionDescarga([D("Download resume", false), D("Download Indeed profile")]), { indice: 1, tipo: "perfil" });
  assert.equal(N.eligeOpcionDescarga([D("Share"), D("Save")]), null);
  assert.equal(N.eligeOpcionDescarga(null), null);
  assert.equal(N.textoDeCv({ result: "saved", perfil: true }), "Perfil de Indeed guardado en RTG Hub");
  assert.equal(N.textoDeCv({ result: "saved" }), "CV guardado en RTG Hub");
});

// --- 0.7.2: motivo cuando la pestaña oculta (Messages → perfil de Sourcing) no trae el CV ----------------------------
test("0.7.2 motivoAuxiliar dice la etapa y la versión", () => {
  assert.match(N.motivoAuxiliar({ version: "0.7.2" }), /^\[v0\.7\.2\] la ventana del perfil no llegó al perfil/);
  assert.match(N.motivoAuxiliar({ version: "0.7.2", aterrizo: true }), /no apareció la flecha de descarga/);
  assert.match(N.motivoAuxiliar({ version: "0.7.2", aterrizo: true, flecha: true, menu: "opciones: Share | Save" }), /sin opción CV\/perfil\/PDF \(opciones: Share \| Save\)/);
  assert.equal(N.motivoAuxiliar({ version: "0.7.2", aterrizo: true, flecha: true, opcion: "perfil" }), "[v0.7.2] se pulsó «perfil» en el menú de Indeed · menú: sin menú");
  assert.match(N.motivoAuxiliar(null), /^\[v\?\]/);
});

test("0.7.2 resumenDescargasAux: ninguna, otra clave, sin clave y la del perfil", () => {
  const desde = 1000;
  assert.equal(N.resumenDescargasAux([], "k1", desde), "Chrome no vio ninguna descarga de Indeed");
  assert.equal(N.resumenDescargasAux([{ en: 500, clave: "k1", resultado: "saved" }], "k1", desde), "Chrome no vio ninguna descarga de Indeed");
  const otra = { en: 2000, clave: "k2", esquema: "https", ruta: "resumes.indeed.com/x", refRuta: "-" };
  assert.match(N.resumenDescargasAux([otra], "k1", desde), /de otro perfil \(https resumes\.indeed\.com\/x · referrer -\); no se usó/);
  assert.match(N.resumenDescargasAux([{ ...otra, clave: null }], "k1", desde), /sin clave de perfil en el referrer/);
  assert.equal(N.resumenDescargasAux([otra, { en: 1500, clave: "k1", resultado: "failed (hub caído)" }], "k1", desde), "descarga del perfil vista: failed (hub caído)");
});

// --- 0.7.3: Indeed abre el PDF en vez de descargarlo -------------------------------------------------------------------
test("0.7.3 describeOpcion: atributos sin query ni ids", () => {
  const s = N.describeOpcion({ tag: "A", role: "menuitem", testid: "download-pdf", href: "/api/resume/abc123def456/pdf?token=SECRETO", base: "https://resumes.indeed.com/resume/k1", download: "", target: "_blank" });
  assert.match(s, /^a role=menuitem testid=download-pdf href=resumes\.indeed\.com\/api\/resume\/:id\/pdf download target=_blank$/);
  assert.ok(!s.includes("SECRETO"));
  assert.equal(N.describeOpcion({ tag: "BUTTON" }), "button");
  assert.equal(N.describeOpcion(null), "?");
});

test("0.7.3 urlAbiertaValida: solo Indeed, mismo perfil y después del clic", () => {
  const href = "https://resumes.indeed.com/resume/abcdef1234567890";
  const ruta = "/resume/abcdef1234567890";
  const dato = (o) => JSON.stringify({ ruta, en: 2000, via: "window.open", ...o });
  assert.deepEqual(N.urlAbiertaValida(dato({ url: "https://resumes.indeed.com/api/pdf/x.pdf" }), href, 1000), { url: "https://resumes.indeed.com/api/pdf/x.pdf", via: "window.open" });
  assert.equal(N.urlAbiertaValida(dato({ url: "https://evil.example.com/x.pdf" }), href, 1000), null);
  assert.equal(N.urlAbiertaValida(dato({ url: "https://resumes.indeed.com/api/pdf/x.pdf" }), href, 3000), null, "anterior al clic");
  assert.equal(N.urlAbiertaValida(dato({ url: "https://resumes.indeed.com/api/pdf/x.pdf", ruta: "/resume/otraclave99999999" }), href, 1000), null);
  assert.ok(N.urlAbiertaValida(dato({ url: "blob:https://resumes.indeed.com/1234-5678" }), href, 0));
  assert.equal(N.urlAbiertaValida(dato({ url: "blob:https://employers.indeed.com/1234" }), href, 0), null, "blob de otro origen");
  assert.ok(N.urlAbiertaValida(dato({ url: "data:application/pdf;base64,JVBERi0=" }), href, 0));
  assert.equal(N.urlAbiertaValida(dato({ url: href }), href, 0), null, "la propia página del perfil no es un archivo");
  assert.equal(N.urlAbiertaValida("no json", href, 0), null);
});

test("0.7.3 urlDePestanaHija", () => {
  assert.deepEqual(N.urlDePestanaHija("https://resumes.indeed.com/x.pdf"), { esquema: "https", url: "https://resumes.indeed.com/x.pdf" });
  assert.equal(N.urlDePestanaHija("blob:https://resumes.indeed.com/1").esquema, "blob");
  assert.equal(N.urlDePestanaHija("data:application/pdf;base64,JVBERi0=").esquema, "data");
  assert.equal(N.urlDePestanaHija("https://google.com/x.pdf"), null);
  assert.equal(N.urlDePestanaHija("about:blank"), null);
});

test("0.7.3 motivoAuxiliar con opción, reintento y lo que abrió la página; textoDeCv con vía", () => {
  const s = N.motivoAuxiliar({ version: "0.7.3", aterrizo: true, flecha: true, opcion: "cv", elemento: "div role=menuitem", intentos: 2, probadas: ["perfil", "cv"], pagina: "la página no abrió ni enlazó nada" });
  assert.equal(s, "[v0.7.3] se pulsó «cv» en el menú de Indeed · opción: div role=menuitem · intentos: 2 (perfil→cv, ventana aparte) · página: la página no abrió ni enlazó nada · menú: sin menú");
  assert.equal(N.textoDeCv({ result: "saved", via: "window.open" }), "CV guardado en RTG Hub (vía window.open)");
  assert.equal(N.textoDeCv({ result: "saved" }), "CV guardado en RTG Hub");
});

test("0.7.5 descargaManual acepta los nombres y URLs reales de Indeed", () => {
  const a = N.descargaManual({ url: "https://resumes.indeed.com/rpc/download/abc123def456", filename: "C:\\Users\\x\\Downloads\\Jose-Salas-profile.pdf", mime: "application/pdf", referrer: "https://resumes.indeed.com/resume/abcdef1234" });
  assert.equal(a.esquema, "https");
  assert.equal(a.nombre, "*-profile.pdf");
  assert.equal(a.perfilIndeed, true);
  assert.equal(N.descargaManual({ url: "https://d2q79iu7y748jz.indeed-cdn.com/x/resume.pdf", filename: "resume" }).nombre, "resume*");
  assert.equal(N.descargaManual({ url: "https://www.indeed-cdn.com/files/resume.pdf" }).esquema, "https");
  assert.equal(N.descargaManual({ url: "blob:https://resumes.indeed.com/1234-5678" }).esquema, "blob");
  assert.equal(N.descargaManual({ url: "data:application/pdf;base64,JVBERi0=", referrer: "https://employers.indeed.com/x" }).esquema, "data");
  assert.equal(N.descargaManual({ url: "data:application/pdf;base64,JVBERi0=" }), null, "data: sin referrer de Indeed");
  assert.equal(N.descargaManual({ url: "https://indeed-cdn.evil.com/r.pdf" }), null, "host parecido");
  assert.equal(N.descargaManual({ url: "https://indeed-cdn.com.evil.net/r.pdf" }), null, "sufijo falso");
  assert.equal(N.descargaManual({ url: "https://evil.com/resume.pdf" }), null);
  assert.equal(N.descargaManual({ url: "http://resumes.indeed.com/x.pdf" }), null);
  assert.equal(N.descargaManual({ url: "blob:https://evil-indeed.com/1" }), null);
  assert.equal(N.descargaManual({ url: "https://indeed.com.evil.com/x" }), null);
});

test("0.7.5 patronNombre y lineaGrabaDescarga no llevan el nombre del candidato", () => {
  assert.equal(N.patronNombre("Jose-Salas-profile.pdf"), "*-profile.pdf");
  assert.equal(N.patronNombre("resume (1).pdf"), "resume*.pdf");
  assert.equal(N.patronNombre("Jose Salas Resume.docx"), "*resume*.docx");
  assert.equal(N.patronNombre("Jose.pdf"), "*.pdf");
  const l = N.lineaGrabaDescarga({ url: "https://resumes.indeed.com/download/Ab12345678?token=SECRETO", filename: "Jose-Salas-profile.pdf", mime: "application/pdf", referrer: "https://resumes.indeed.com/resume/abcdef1234?x=1" });
  assert.ok(!/Jose|Salas|SECRETO|abcdef1234/.test(l), l);
  assert.ok(l.includes("aceptada"));
});

test("0.7.5 enmascara y lineaRed quitan datos personales y valores", () => {
  assert.equal(N.enmascara("Jose Salas jose@mail.com (956) 555-1234", ["Jose Salas"]), "[nombre] [nombre] [correo] (#");
  const r = N.lineaRed({ via: "fetch", metodo: "post", url: "https://resumes.indeed.com/api/resume/abcdef1234/pdf?id=999&name=Jose", status: 200, tipo: "application/pdf; charset=x" });
  assert.equal(r, "fetch POST resumes.indeed.com/api/resume/:id/pdf ?id,name → 200 application/pdf");
});

test("0.7.7 eligeOpcionDescarga respeta excluye; el menú real con solo «Download profile» da perfil", () => {
  const D = (texto) => ({ texto, dentro: true });
  assert.deepEqual(N.eligeOpcionDescarga([D("Download profile")]), { indice: 0, tipo: "perfil" });
  assert.deepEqual(N.eligeOpcionDescarga([D("Download resume"), D("Download profile")], ["cv"]), { indice: 1, tipo: "perfil" });
  assert.deepEqual(N.eligeOpcionDescarga([D("Download resume"), D("Save as PDF")], ["cv"]), { indice: 1, tipo: "pdf" });
  assert.equal(N.eligeOpcionDescarga([D("Download profile")], ["perfil"]), null);
  assert.deepEqual(N.eligeOpcionDescarga([D("Download resume")], []), { indice: 0, tipo: "cv" });
});

test("0.7.7 motivoAuxiliar siempre lleva las opciones del menú", () => {
  const s = N.motivoAuxiliar({ version: "0.7.7", aterrizo: true, flecha: true, opcion: "perfil", menu: "opciones: Download profile" });
  assert.match(s, /se pulsó «perfil».* · menú: Download profile$/);
  assert.match(N.motivoAuxiliar({ version: "0.7.7", aterrizo: true, flecha: true, opcion: "cv" }), / · menú: sin menú$/);
});

test("0.7.8 urlAuxiliar marca la pestaña auxiliar y aterrizoEnPerfil la acepta", () => {
  assert.equal(N.urlAuxiliar("https://resumes.indeed.com/resume/abc?x=1"), "https://resumes.indeed.com/resume/abc?x=1#rtg-aux");
  assert.equal(N.urlAuxiliar("https://resumes.indeed.com/resume/abc#otro"), "https://resumes.indeed.com/resume/abc#rtg-aux");
  const p = N.perfilDeEnlace("https://resumes.indeed.com/resume/abc123");
  if (p) assert.equal(N.aterrizoEnPerfil(p, N.urlAuxiliar(p.url)), true);
});
test("0.7.8 tocaOtroIntento: a los 5 s y como mucho dos opciones", () => {
  assert.equal(N.tocaOtroIntento(1000, 5999, ["perfil"]), false);
  assert.equal(N.tocaOtroIntento(1000, 6000, ["perfil"]), true);
  assert.equal(N.tocaOtroIntento(1000, 60000, ["perfil", "cv"]), false);
  assert.equal(N.tocaOtroIntento(0, 60000, []), false);
});
test("0.7.9 geometriaVentanaAux: esquina inferior derecha dentro de la ventana del dueño", () => {
  assert.deepEqual(N.geometriaVentanaAux({ left: 0, top: 0, width: 1920, height: 1040 }), { width: 420, height: 600, left: 1492, top: 432 });
  assert.deepEqual(N.geometriaVentanaAux({ left: 100, top: 50, width: 300, height: 300 }), { width: 420, height: 600, left: 92, top: 42 });
  assert.deepEqual(N.geometriaVentanaAux(null), { width: 420, height: 600, left: 852, top: 192 });
});
test("0.7.9 motivoAuxiliar incluye visibilidad y rAF", () => {
  const m = N.motivoAuxiliar({ version: "0.7.9", aterrizo: true, flecha: true, opcion: "perfil", intentos: 1, probadas: ["perfil"], visibilidad: "hidden", raf: false });
  assert.match(m, /ventana: hidden, rAF no/);
});


// 0.8.0: cola de perfiles/CV en segundo plano
test("cola: deduplica por externalId y no vuelve a encolar lo ya guardado", () => {
  let { cola, estado } = N.colaAgrega([], { id: "src-AAA111", url: "https://resumes.indeed.com/resume/AAA111", nombre: "Ana Ruiz", tabId: 5 }, 1000);
  assert.equal(estado, "encolado");
  ({ cola, estado } = N.colaAgrega(cola, { id: "src-AAA111", url: "u", nombre: "Ana Ruiz", tabId: 9 }, 2000));
  assert.equal(estado, "ya-en-cola");
  assert.equal(cola.length, 1);
  assert.equal(cola[0].tabId, 9);
  cola = N.colaMarcaCorriendo(cola, "src-AAA111", 3000);
  cola = N.colaTermina(cola, "src-AAA111", { result: "saved" }, 4000);
  assert.equal(cola[0].estado, "listo");
  ({ cola, estado } = N.colaAgrega(cola, { id: "src-AAA111", url: "u" }, 5000));
  assert.equal(estado, "ya-listo");
});

test("cola: el siguiente es el pendiente más antiguo con su hora cumplida", () => {
  let cola = [];
  cola = N.colaAgrega(cola, { id: "a", url: "u" }, 100).cola;
  cola = N.colaAgrega(cola, { id: "b", url: "u" }, 200).cola;
  assert.equal(N.colaSiguiente(cola, 300).id, "a");
  cola = N.colaMarcaCorriendo(cola, "a", 300);
  assert.equal(N.colaSiguiente(cola, 300).id, "b");
  assert.equal(N.colaSiguiente([], 300), null);
});

test("cola: reintenta con espera creciente y se rinde tras el máximo", () => {
  let cola = N.colaAgrega([], { id: "x", url: "u" }, 0).cola;
  let t = 0;
  for (let i = 1; i <= N.COLA_MAX_INTENTOS; i++) {
    assert.ok(N.colaSiguiente(cola, t), `intento ${i} disponible`);
    cola = N.colaMarcaCorriendo(cola, "x", t);
    cola = N.colaTermina(cola, "x", { result: "failed", error: "el perfil no dio el CV en 23 s" }, t);
    if (i < N.COLA_MAX_INTENTOS) {
      assert.equal(cola[0].estado, "pendiente");
      assert.equal(cola[0].proximo - t, N.COLA_BACKOFF_MS * 2 ** (i - 1));
      assert.equal(N.colaSiguiente(cola, t + 1), null, "espera el backoff");
      t = cola[0].proximo;
    }
  }
  assert.equal(cola[0].estado, "fallo");
  // El dueño lo vuelve a pedir: se reencola desde cero.
  const r = N.colaAgrega(cola, { id: "x", url: "u" }, t + 10);
  assert.equal(r.estado, "reencolado");
  assert.equal(r.cola[0].intentos, 0);
});

test("cola: errores que no se arreglan solos no se reintentan", () => {
  let cola = N.colaMarcaCorriendo(N.colaAgrega([], { id: "x", url: "u" }, 0).cola, "x", 0);
  cola = N.colaTermina(cola, "x", { result: "failed", error: "falta el token" }, 1);
  assert.equal(cola[0].estado, "fallo");
  assert.equal(N.colaReintentable({ result: "exists" }), false);
  assert.equal(N.colaReintentable({ result: "failed", error: "sin conexión con RTG Hub" }), true);
});

test("cola: al reiniciar el worker lo que quedó corriendo vuelve a pendiente y se olvidan los viejos", () => {
  let cola = N.colaAgrega([], { id: "x", url: "u" }, 0).cola;
  cola = N.colaMarcaCorriendo(cola, "x", 0);
  const r = N.colaRepara(cola, 1000, null);
  assert.equal(r[0].estado, "pendiente");
  // Con el worker vivo corriendo ese mismo trabajo, no se toca; uno ajeno atascado sí.
  assert.equal(N.colaRepara(cola, 1000, "x")[0].estado, "corriendo");
  assert.equal(N.colaRepara(cola, N.COLA_ATASCO_MS + 1, "otro")[0].estado, "pendiente");
  const viejo = [{ id: "v", estado: "listo", fin: 0, creado: 0 }];
  assert.equal(N.colaRepara(viejo, 25 * 3600 * 1000, null).length, 0);
});

test("cola: resumen, número del icono y líneas del panel", () => {
  const cola = [
    { id: "a", nombre: "Ana", estado: "pendiente", creado: 1, intentos: 0 },
    { id: "b", nombre: "Beto", estado: "corriendo", creado: 2 },
    { id: "c", nombre: "Caro", estado: "listo", result: "saved", creado: 3 },
    { id: "d", nombre: "Dani", estado: "fallo", error: "x", creado: 4 },
  ];
  assert.deepEqual(N.colaResumen(cola), { pendientes: 1, corriendo: 1, listos: 1, fallos: 1 });
  assert.equal(N.colaBadge(cola).texto, "2");
  assert.equal(N.colaBadge([cola[3]]).texto, "!");
  assert.equal(N.colaBadge([]).texto, "");
  const l = N.colaLineas(cola);
  assert.match(l[0], /Dani/);
  assert.match(l[3], /Ana: en cola/);
});

test("0.8.1 pestaña auxiliar reutilizada: solo vale el mensaje con el nonce del trabajo actual", () => {
  const url = "https://resumes.indeed.com/resume/KEYNEW123456";
  const perfil = N.perfilDeEnlace(url);
  const aux = { tabId: 7, nonce: "aaaa1111bbbb2222", perfil };
  const u = N.urlAuxiliar(url, aux.nonce);
  assert.equal(N.nonceDeHash(new URL(u).hash), aux.nonce);
  assert.equal(N.urlAuxiliar(url), url + "#" + N.MARCA_AUX);
  assert.equal(N.auxMensajeValido(aux, 7, aux.nonce, u), true);
  // nonce del perfil anterior (mensaje tardío) → rechazado
  assert.equal(N.auxMensajeValido(aux, 7, "oldoldoldold0000", u), false);
  assert.equal(N.auxMensajeValido(aux, 7, undefined, u), false);
  // URL del perfil anterior aunque el nonce coincida → rechazado
  assert.equal(N.auxMensajeValido(aux, 7, aux.nonce, "https://resumes.indeed.com/resume/KEYOLD654321"), false);
  // otra pestaña o pestaña aún sin confirmar (tabId -1) → rechazado
  assert.equal(N.auxMensajeValido(aux, 8, aux.nonce, u), false);
  assert.equal(N.auxMensajeValido({ ...aux, tabId: -1 }, -1, aux.nonce, u), false);
  assert.equal(N.auxMensajeValido(null, 7, aux.nonce, u), false);
});

test("0.8.2 descargaEsDelArmado: solo «si» con prueba de que es del mismo perfil", () => {
  const A = "https://resumes.indeed.com/resume/aaaaaa1111";
  const B = "https://resumes.indeed.com/resume/bbbbbb2222";
  const url = "https://resumes.indeed.com/rpc/download/x1";
  const armado = N.perfilDelArmado("src-aaaaaa1111");
  assert.equal(N.descargaEsDelArmado({ url, referrer: A }, armado), "si");
  assert.equal(N.descargaEsDelArmado({ url, referrer: B }, armado), "otro");
  assert.equal(N.descargaEsDelArmado({ url }, armado), "no-se-sabe", "sin página de origen");
  assert.equal(N.descargaEsDelArmado({ url: "blob:https://resumes.indeed.com/1-2" }, armado), "no-se-sabe");
  assert.equal(N.descargaEsDelArmado({ url: "https://x.indeed-cdn.com/r.pdf", referrer: "https://resumes.indeed.com/" }, armado), "no-se-sabe", "solo el origen");
  assert.equal(N.descargaEsDelArmado({ url: B, referrer: A }, armado), "no-se-sabe", "página y archivo de personas distintas");
  assert.equal(N.descargaEsDelArmado({ url: B }, armado), "otro");
  assert.equal(N.descargaEsDelArmado({ url, referrer: "https://evil.com/resume/aaaaaa1111" }, armado), "no-se-sabe");
  assert.equal(N.descargaEsDelArmado({ url, referrer: A }, null), "no-se-sabe");
});

test("0.8.2 perfilDelArmado: un id viejo de Messages solo vale con el enlace de su perfil; solicitudes por su id", () => {
  assert.equal(N.perfilDelArmado("msg-zz11yy22"), null);
  assert.equal(N.perfilDelArmado("msg-zz11yy22", "https://resumes.indeed.com/resume/aaaaaa1111?from=x"), "src-aaaaaa1111");
  assert.equal(N.perfilDelArmado("msg-zz11yy22", "https://evil.com/resume/aaaaaa1111"), null);
  assert.equal(N.perfilDelArmado("src-aaaaaa1111", "https://resumes.indeed.com/resume/bbbbbb2222"), "src-aaaaaa1111");
  assert.equal(N.perfilDelArmado(null), null);
  const vista = "https://employers.indeed.com/candidates/view?id=abc123def456";
  const app = N.perfilDeEnlace(vista).externalId;
  assert.equal(N.descargaEsDelArmado({ url: "https://employers.indeed.com/api/file", referrer: vista }, app), "si");
  assert.equal(N.descargaEsDelArmado({ url: "https://employers.indeed.com/api/file", referrer: vista.replace("abc123", "zzz999") }, app), "otro");
  assert.match(N.textoDescargaNoAdjuntada("otro"), /otro candidato.*Descargas/);
  assert.match(N.textoDescargaNoAdjuntada("no-se-sabe"), /no pude comprobar.*Descargas/);
});
