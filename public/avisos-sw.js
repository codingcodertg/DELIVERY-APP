// Avisos del hub en la web (Web Push): iPhone con el icono en la pantalla de inicio, Chrome, Edge, Firefox y Safari.
// Enseña el aviso que llega, abre su pantalla al tocarlo y guarda la suscripción si el navegador la cambia. NO tiene un
// manejador de `fetch` ni caché a propósito: un service worker que guarda páginas acaba sirviendo una versión vieja del hub.
// Convive con el viejo `clockin-sw.js` (alcance /timetracker/clock-in/): la página lo da de baja al arrancar
// (`limpiaRegistrosViejos`), porque sus dos suscripciones harían sonar el mismo aviso dos veces.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Regla única de rutas de aviso (servidor, estado.ts y avisos-sw.js): de este origen, y ningún segmento del pathname, ya decodificado y en minúsculas, es exactamente «api» o «auth»; si no vale, «/».
function rutaSegura(url) {
  try {
    const u = new URL(String(url || "/"), self.location.origin);
    if (u.origin !== self.location.origin || decodeURIComponent(u.pathname).toLowerCase().split("/").some((s) => s === "api" || s === "auth")) return "/";
    if (u.pathname.startsWith("//")) return "/"; // «/.//otro.com» queda en «//otro.com», que ya es otro sitio
    return u.pathname + u.search + u.hash;
  } catch (e) {
    return "/";
  }
}

self.addEventListener("push", (event) => {
  let d = null;
  try { d = event.data ? event.data.json() : null; } catch (e) { d = null; }
  if (!d || typeof d !== "object") d = {};
  // Pase lo que pase se enseña algo: Safari le quita el permiso al sitio que recibe un push y no muestra nada.
  // Con el mismo tag el nuevo sustituye al anterior; sin renotify lo haría callado. Sin tag, renotify lanza TypeError.
  const tag = typeof d.tag === "string" ? d.tag : "";
  event.waitUntil(self.registration.showNotification(typeof d.title === "string" && d.title ? d.title : "iFloor", {
    body: typeof d.body === "string" ? d.body : "",
    icon: "/icon-192.png",
    badge: "/insignia-96.png", // Android la pinta de un color: con un icono opaco sale un cuadro liso
    ...(tag ? { tag, renotify: true } : {}),
    silent: false, // en un Mac no suena si no se pide (Apple, WWDC23 10120)
    data: { url: rutaSegura(d.url), para: typeof d.para === "string" ? d.para : "" },
  }));
});

// ---- El respaldo: a dónde iba el toque ----
// En un iPhone, focus() y openWindow() pueden traer la app al frente sin llevarla a la pantalla (WebKit 263687 y 268797). La
// página mira esto al arrancar y al ponerse delante: `src/lib/avisos-web/destino-guardado.ts`, con los mismos nombres.
function apunta(ruta, para) {
  return new Promise((listo) => {
    if (ruta === "/" || !para) return listo();
    try {
      const a = indexedDB.open("rtg-avisos", 1);
      a.onupgradeneeded = () => { a.result.createObjectStore("toque"); };
      a.onerror = a.onblocked = () => listo();
      a.onsuccess = () => {
        const fin = () => { a.result.close(); listo(); };
        try {
          const tx = a.result.transaction("toque", "readwrite");
          tx.oncomplete = tx.onerror = tx.onabort = fin;
          tx.objectStore("toque").put({ ruta, para, t: Date.now() }, "ultimo");
        } catch (e) { fin(); }
      };
    } catch (e) { listo(); }
  });
}

// ---- Al tocarlo ----
// El worker no sabe en qué pantalla está cada pestaña (`WindowClient.url` es la dirección con la que CARGÓ, y el hub cambia
// de pantalla sin recargar) ni si hay algo a medias. Por eso no la mueve él: pregunta a todas, elige una y ella va sola.
const LO_MEJOR = ["exacta", "aqui", "menu"];
// Tras el toque, Firefox de escritorio solo da 1 s para enfocar o abrir (Safari 2, Chromium 10).
const ESPERA_MS = 400;
/** Lo más que se espera a que quede apuntado. Suele estar antes de que contesten las pestañas. */
const APUNTAR_MS = 150;

/** La pestaña que mejor puede enseñar `ruta` sin perder nada, o null. Una congelada no contesta: se deja de esperar. */
function quienPuede(ventanas, ruta) {
  return new Promise((listo) => {
    const dicho = ventanas.map(() => null);
    let faltan = ventanas.length;
    const puertos = [];
    const fin = () => {
      clearTimeout(reloj);
      let i = -1;
      for (const r of LO_MEJOR) if (i < 0) i = dicho.indexOf(r);
      puertos.forEach((p, j) => { if (j !== i) p.close(); });
      listo(i < 0 ? null : { ventana: ventanas[i], ve: () => puertos[i].postMessage("ve") });
    };
    const reloj = setTimeout(fin, faltan ? ESPERA_MS : 0);
    ventanas.forEach((w, i) => {
      const canal = new MessageChannel();
      puertos.push(canal.port1);
      canal.port1.onmessage = (e) => { if (dicho[i] === null) { dicho[i] = String(e.data); if (--faltan === 0 || e.data === "exacta") fin(); } };
      w.postMessage({ tipo: "rtg:abre-aviso", ruta }, [canal.port2]);
    });
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const ruta = rutaSegura(event.notification.data && event.notification.data.url);
  const apuntado = apunta(ruta, event.notification.data && event.notification.data.para);
  event.waitUntil(apuntado);
  event.waitUntil((async () => {
    let una = null;
    try {
      const abiertas = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((w) => w.frameType !== "nested");
      una = await quienPuede(abiertas, ruta);
    } catch (e) { /* sin saber de ninguna pestaña, se abre aparte */ }
    await Promise.race([apuntado, new Promise((r) => setTimeout(r, APUNTAR_MS))]);
    if (!una) return self.clients.openWindow(ruta);
    try {
      // Un toque deja enfocar o abrir UNA vez: si ya está delante, no se gasta.
      if (!una.ventana.focused) await una.ventana.focus();
    } catch (e) {
      // El permiso del toque ya se gastó en focus(), así que lo más probable es que tampoco deje abrir. Entonces la pestaña
      // elegida va igual, sin ponerse delante: el aviso queda a la vista cuando la persona vuelva a ella.
      try { return await self.clients.openWindow(ruta); } catch (e2) { /* sigue abajo */ }
    }
    una.ve();
  })());
});

// El navegador cambió la suscripción por su cuenta: se guarda la nueva con la sesión que haya. No todos lo avisan, y sin
// sesión el servidor dice 401: en los dos casos lo arregla la página (`ponAlDia`).
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    try {
      let sub = event.newSubscription || (await self.registration.pushManager.getSubscription());
      if (!sub) {
        const clave = event.oldSubscription && event.oldSubscription.options && event.oldSubscription.options.applicationServerKey;
        if (!clave) return;
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clave });
      }
      const llaves = sub.toJSON().keys || {};
      await fetch("/api/push/web", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint, p256dh: llaves.p256dh || "", auth: llaves.auth || "" }),
      });
    } catch (e) { /* lo arregla la página */ }
  })());
});
