import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { kindsQuePuedenSonar, MATRIZ_DE_LA_JUNTA, SEMILLA_DE_AVISOS } from "@/lib/avisos-config";
import { creadorPuedeAvisar, destinosDelPush, KINDS_CON_PUSH, MARCA_ANDROID, suenaEnElTelefono, textoDelPush, textoDeServidor } from "@/lib/push-de-avisos";

describe("qué suena en el teléfono", () => {
  it("lo que pidió el dueño suena", () => {
    for (const k of ["assigned", "route_published", "ayuda_respuesta", "canceled", "rejected", "rescheduled", "customer_rejected", "pending", "pallets_corrected", "pending_deadline_manager",
      // Matriz del dueño 2026-12-07.
      "scrap_adjusted", "scrap_approved", "scrap_daily_summary", "fee_below_discount", "delivery_scheduled", "picked_up_not_ready_sup", "no_delivery_date_7d",
      "ready", "picked_up", "delivered", "lead_appointment", "quote_created", "cliente_solicitud_nueva_gerente",
      "solicitud_respondida_gerente", "inventory_request_new", "inventory_request_updated", "employee_added"]) {
      expect(suenaEnElTelefono(k), k).toBe(true);
    }
  });
  it("lo demás no suena; el chat lo empuja su propia ruta", () => {
    // Matriz 2026-12-07: las solicitudes de cliente al admin y al vendedor son solo campana; «aprobada» al almacén y
    // «recogida sin lista» a logística, también; la escalada al vendedor ya no existe.
    for (const k of ["ayuda_mensaje", "chat", "approved", "tomada_por_chofer", "picked_up_not_ready", "pending_deadline_sales",
      "cliente_solicitud_nueva", "cliente_solicitud_aprobada", "cliente_solicitud_rechazada", "cliente_solicitud_revisar", "", null]) {
      expect(suenaEnElTelefono(k as string), String(k)).toBe(false);
    }
  });
  it("la lista fija del trigger es la misma que la de TypeScript, en la última migración que lo define", () => {
    const ultima = readdirSync("supabase/migrations").filter((f) => /^\d+_.*\.sql$/.test(f)).sort()
      .filter((f) => /create or replace function public\.avisa_al_telefono\(\)/.test(readFileSync("supabase/migrations/" + f, "utf8"))).at(-1)!;
    const sql = readFileSync("supabase/migrations/" + ultima, "utf8");
    const m = sql.match(/kind = any \(array\[([^\]]*)\]\)/);
    expect(m).not.toBeNull();
    const enSql = [...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
    expect(enSql).toEqual([...KINDS_CON_PUSH].sort());
  });
});

describe("el push en el idioma de quien lo recibe", () => {
  it("español: plantilla desde el inglés guardado", () => {
    const t = textoDelPush({ message: "Your order #12 was canceled: duplicate" }, "es");
    expect(t.body).toBe("Tu orden #12 fue anulada: duplicate");
    expect(t.title).toBe("RTG Hub · Aviso");
  });
  it("español: message_es manda (pallets corregidos)", () => {
    expect(textoDelPush({ message: "Ana changed the pallets on #7: 5 → 10. Check the route and the truck.", message_es: "Ana cambió los pallets de #7: 5 → 10. Revisa la ruta y el camión." }, "es").body)
      .toBe("Ana cambió los pallets de #7: 5 → 10. Revisa la ruta y el camión.");
  });
  it("inglés (o sin idioma): el inglés", () => {
    expect(textoDelPush({ message: "Order #3 is awaiting your approval", message_es: "x" }, "en")).toEqual({ title: "RTG Hub · Notice", body: "Order #3 is awaiting your approval" });
    expect(textoDelPush({ message: "Order #3 is awaiting your approval" }, null).body).toBe("Order #3 is awaiting your approval");
  });
  it("la escalada de la hora de corte también se traduce (filas viejas sin message_es)", () => {
    expect(textoDelPush({ message: "Order #9 is still pending approval and needs immediate action" }, "es").body)
      .toBe("La orden #9 sigue esperando aprobación y necesita atención inmediata");
  });
});

describe("a qué aparatos: a todos, y a cada uno una vez", () => {
  const listo = { fcmListo: true, webListo: true };
  const iphone = { endpoint: "https://web.push.apple.com/a" };
  const pc = { endpoint: "https://fcm.googleapis.com/fcm/send/pc" };
  const chromeAndroid = { endpoint: "https://fcm.googleapis.com/fcm/send/tel" + MARCA_ANDROID + ".abcd-1234" };
  it("solo la app de Android: igual que antes", () => {
    expect(destinosDelPush({ tokens: ["t"], subs: [], ...listo })).toEqual({ tokens: ["t"], subs: [], reserva: [] });
  });
  it("app de Android + iPhone + PC: los tres", () => {
    expect(destinosDelPush({ tokens: ["t"], subs: [iphone, pc], ...listo })).toEqual({ tokens: ["t"], subs: [iphone, pc], reserva: [] });
  });
  it("la app y el navegador del mismo Android: suena la app y el navegador queda de reserva", () => {
    expect(destinosDelPush({ tokens: ["t"], subs: [chromeAndroid, iphone], ...listo })).toEqual({ tokens: ["t"], subs: [iphone], reserva: [chromeAndroid] });
  });
  it("quien prueba el chat: suenan la app y el navegador del mismo Android", () => {
    expect(destinosDelPush({ tokens: ["t"], subs: [chromeAndroid, iphone], ...listo, enTodos: true })).toEqual({ tokens: ["t"], subs: [chromeAndroid, iphone], reserva: [] });
  });
  it("Android sin la app: suena su navegador", () => {
    expect(destinosDelPush({ tokens: [], subs: [chromeAndroid], ...listo }).subs).toEqual([chromeAndroid]);
  });
  it("un sistema sin configurar no cuenta, ni calla al otro", () => {
    expect(destinosDelPush({ tokens: ["t"], subs: [chromeAndroid], fcmListo: false, webListo: true })).toEqual({ tokens: [], subs: [chromeAndroid], reserva: [] });
    expect(destinosDelPush({ tokens: ["t"], subs: [pc], fcmListo: true, webListo: false })).toEqual({ tokens: ["t"], subs: [], reserva: [] });
  });
});

describe("ningún aviso que puede sonar sale como «Tienes un aviso nuevo»", () => {
  // Los que se quedan genéricos A PROPÓSITO: los de clientes dicen «Nuevo aviso en Clientes» (el nombre está en la campana).
  const GENERICOS_A_PROPOSITO = ["cliente_solicitud_nueva", "cliente_solicitud_nueva_gerente", "cliente_solicitud_aprobada", "cliente_solicitud_rechazada", "cliente_solicitud_revisar"];
  // Todo lo que está en la matriz, aunque hoy su celda sea solo campana: el admin la puede encender desde el Notification Center.
  const todos = [...new Set([...kindsQuePuedenSonar(MATRIZ_DE_LA_JUNTA, KINDS_CON_PUSH), ...[...MATRIZ_DE_LA_JUNTA, ...SEMILLA_DE_AVISOS].flatMap((x) => x.celdas.flatMap((c) => c.kinds))])];
  it("cada uno tiene su texto, en los dos idiomas", () => {
    for (const k of ["approved", "tomada_por_chofer", "assign_request", ...KINDS_CON_PUSH]) expect(todos).toContain(k);
    for (const l of ["en", "es"]) {
      const generico = textoDeServidor("algo", null, l).body, deClientes = textoDeServidor("cliente_algo", null, l).body;
      expect(todos.filter((k) => textoDeServidor(k, "#1", l).body === generico)).toEqual([]);
      expect(todos.filter((k) => textoDeServidor(k, "#1", l).body === deClientes).sort()).toEqual([...GENERICOS_A_PROPOSITO].sort());
    }
    for (const k of todos) if (!GENERICOS_A_PROPOSITO.includes(k)) expect(textoDeServidor(k, "#1", "es").body, k).not.toBe(textoDeServidor(k, "#1", "en").body);
  });
  it("dicen lo mismo que la campana, con la orden si se sabe", () => {
    const de = (k: string, x: string | null) => ["en", "es"].map((l) => textoDeServidor(k, x, l).body);
    expect(de("approved", "#12")).toEqual(["Order #12 is approved — ready to prepare", "La orden #12 está aprobada — lista para preparar"]); // vale también para una restaurada
    expect(de("tomada_por_chofer", "#12")).toEqual(["A driver took order #12", "Un chofer tomó la orden #12"]);
    expect(de("assign_request", "#12")).toEqual(["New assign request: #12", "Nueva solicitud de asignación: #12"]);
    expect(de("assign_request_rejected", null)).toEqual(["Your assign request was rejected", "Tu solicitud de asignación fue rechazada"]);
    for (const k of todos) for (const b of de(k, null)) expect(b, k).not.toMatch(/ {2}|: ?$|undefined|null/);
  });
});

describe("avisos insertados por un navegador (created_by)", () => {
  const orden = { created_by: "s1", assigned_sales_rep: null, assigned_driver: "Julio" };
  it("el texto lo arma el servidor por kind, en el idioma de quien lo recibe", () => {
    expect(textoDeServidor("canceled", "#12", "es").body).toBe("La orden #12 fue anulada");
    expect(textoDeServidor("pallets_corrected", "#7", "en").body).toBe("Pallets changed on order #7 — check the route and the truck");
    expect(textoDeServidor("algo", null, "en").body).toBe("You have a new notice");
    expect(textoDeServidor("assigned", "#5", "es").body).toBe("Se te asignó la parada #5");
    expect(textoDeServidor("route_published", null, "en").body).toBe("Your route was published — open the app to see it");
  });
  it("un vendedor cualquiera no puede hacer sonar el teléfono de otro con un aviso sin orden suya", () => {
    expect(creadorPuedeAvisar({ creador: { id: "s9", role: "sales", full_name: "X" }, destinatario: "u1", orden: null })).toBe(false);
    expect(creadorPuedeAvisar({ creador: { id: "s9", role: "sales", full_name: "X" }, destinatario: "u1", orden })).toBe(false);
    expect(creadorPuedeAvisar({ creador: null, destinatario: "u1", orden })).toBe(false);
  });
  it("sí: gerencia, oficina/almacén con orden, el vendedor de la orden, su chofer, o a sí mismo", () => {
    expect(creadorPuedeAvisar({ creador: { id: "m", role: "manager", full_name: "" }, destinatario: "u1", orden: null })).toBe(true);
    expect(creadorPuedeAvisar({ creador: { id: "w", role: "warehouse", full_name: "" }, destinatario: "u1", orden })).toBe(true);
    expect(creadorPuedeAvisar({ creador: { id: "s1", role: "sales", full_name: "" }, destinatario: "u1", orden })).toBe(true);
    expect(creadorPuedeAvisar({ creador: { id: "d", role: "driver", full_name: "Julio" }, destinatario: "u1", orden })).toBe(true);
    expect(creadorPuedeAvisar({ creador: { id: "u1", role: "sales", full_name: "" }, destinatario: "u1", orden: null })).toBe(true);
  });
});
