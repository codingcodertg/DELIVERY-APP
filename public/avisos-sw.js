// Avisos del hub en la web (Web Push): iPhone con el icono en la pantalla de inicio, Chrome, Edge, Firefox y Safari.
// Solo hace dos cosas: enseñar el aviso que llega y abrir su pantalla al tocarlo. NO tiene `fetch` ni caché a propósito:
// un service worker que guarda páginas acaba sirviendo una versión vieja del hub.
// Convive con el viejo `clockin-sw.js` (alcance /timetracker/clock-in/): la página lo da de baja al arrancar
// (`limpiaRegistrosViejos`), porque sus dos suscripciones harían sonar el mismo aviso dos veces.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** Solo una pantalla de este mismo sitio; cualquier otra cosa, la portada. */
function rutaSegura(url) {
  try {
    const u = new URL(String(url || "/"), self.location.origin);
    if (u.origin !== self.location.origin || /^\/(api|auth)(\/|$)/.test(u.pathname)) return "/";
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
  event.waitUntil(self.registration.showNotification(typeof d.title === "string" && d.title ? d.title : "iFloor", {
    body: typeof d.body === "string" ? d.body : "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: typeof d.tag === "string" && d.tag ? d.tag : undefined,
    data: { url: rutaSegura(d.url) },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const ruta = rutaSegura(event.notification.data && event.notification.data.url);
  event.waitUntil((async () => {
    const abiertas = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((w) => w.frameType !== "nested");
    const deLaVentana = (w) => { const u = new URL(w.url); return u.pathname + u.search; };
    const destino = ruta.split("#")[0];
    const yaAhi = abiertas.find((w) => deLaVentana(w) === destino);
    if (yaAhi) return yaAhi.focus();
    // El menú del hub no tiene nada que perder: se reutiliza. Otra pantalla puede tener un formulario a medias, así que
    // no se navega: se abre aparte (en la app instalada del teléfono, el sistema la abre dentro de la app).
    const menu = abiertas.find((w) => new URL(w.url).pathname === "/home");
    if (menu) {
      try { await menu.focus(); if (await menu.navigate(ruta)) return; } catch (e) { /* se abre abajo */ }
    }
    return self.clients.openWindow(ruta);
  })());
});
