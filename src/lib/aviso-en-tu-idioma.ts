// ============================================================
// El texto de un aviso en el idioma de quien lo lee (el dueño: «no está respetando lo del user language»).
//
// Casi todos los avisos se guardan en UN idioma: los de una orden en inglés (`notificationsForStage`, acciones de
// parada), los de un chofer que toma una orden en español (188/213), y los de solicitudes de asignación en los dos
// («EN · ES», 176). Aquí se reescriben por plantilla al idioma de la pantalla. Lo que no encaja en ninguna plantilla
// sale tal cual: mejor el texto original que uno inventado. Los nombres, números, fechas y motivos no se traducen.
// ============================================================

type Regla = [RegExp, (...g: string[]) => string];

/** Inglés → español. El orden importa: las más concretas primero. */
const A_ESPANOL: Regla[] = [
  [/^Order (\S+) is awaiting your approval(?:: (.*))?$/s, (x, r) => `La orden ${x} espera tu aprobación${r ? `: ${r}` : ""}`],
  [/^Order (\S+) was approved — ready to prepare$/, (x) => `La orden ${x} fue aprobada — lista para preparar`],
  [/^Your order (\S+) was approved$/, (x) => `Tu orden ${x} fue aprobada`],
  [/^Your order (\S+) was rejected(?:: (.*))?$/s, (x, r) => `Tu orden ${x} fue rechazada${r ? `: ${r}` : ""}`],
  [/^Order (\S+) is ready for delivery$/, (x) => `La orden ${x} está lista para entregar`],
  [/^Transfer step (\S+) was picked up — on its way$/, (x) => `El paso ${x} de la transferencia fue recogido — en camino`],
  [/^Order (\S+) was picked up — out for delivery$/, (x) => `La orden ${x} fue recogida — en camino a entregar`],
  [/^Transfer step (\S+) reached the relay store — .*$/s, (x) => `El paso ${x} de la transferencia llegó a la tienda de relevo — la orden aún no está entregada, falta el siguiente paso`],
  [/^Transfer step (\S+) was delivered — the order is complete$/, (x) => `El paso ${x} de la transferencia fue entregado — la orden está completa`],
  [/^Order (\S+) was delivered$/, (x) => `La orden ${x} fue entregada`],
  [/^Your order (\S+) was canceled(?:: (.*))?$/s, (x, r) => `Tu orden ${x} fue anulada${r ? `: ${r}` : ""}`],
  [/^(.+) canceled order (\S+)(?:: (.*))?$/s, (q, x, r) => `${q} anuló la orden ${x}${r ? `: ${r}` : ""}`],
  [/^Stop (\S+) was assigned to you(?: for (\S+))?$/, (x, d) => `Se te asignó la parada ${x}${d ? ` para el ${d}` : ""}`],
  [/^Your order (\S+) was rescheduled(?: from (\S+))? to (\S+)$/, (x, a, b) => `Tu orden ${x} se reprogramó${a ? ` del ${a}` : ""} al ${b}`],
  [/^Order (\S+) was rejected by the customer(?: \((.*?)\))?: (.*)$/s, (x, c, r) => `El cliente rechazó la orden ${x}${c ? ` (${c})` : ""}: ${r}`],
  [/^Order (\S+) was picked up before it was marked ready(?: \((.*?)\))?(?: at (.*?))?: (.*)$/s,
    (x, c, t, n) => `La orden ${x} se recogió antes de estar lista${c ? ` (${c})` : ""}${t ? ` en ${t}` : ""}: ${n}`],
  [/^Order (\S+) is still pending approval and needs immediate action$/, (x) => `La orden ${x} sigue esperando aprobación y necesita atención inmediata`],
  [/^Your order (\S+) is still pending approval — follow up with your manager$/, (x) => `Tu orden ${x} sigue esperando aprobación — habla con tu gerente`],
  [/^Help: (.+?) wrote(.*?) — (“.*”)$/s, (q, d, m) => `Ayuda: ${q} escribió${d.replace(/^ in /, " en ")} — ${m}`],
  [/^Reply to your help request: “(.*)”$/s, (m) => `Respuesta a tu solicitud de ayuda: «${m}»`],
];

/** Español → inglés: los que la base guarda solo en español. */
const A_INGLES: Regla[] = [
  [/^(⚠️ )?(.+?) tomó (\S+) para recogerla(?: \(era de (.*?)\))?: (.*)$/s, (w, q, x, era, n) => `${w ?? ""}${q} took ${x} to pick it up${era ? ` (was ${era}'s)` : ""}: ${n}`],
  [/^🚚 (.+?) agregó (\S+) a su ruta \(no tenía chofer\)(?:: (.*))?$/s, (q, x, n) => `🚚 ${q} added ${x} to their route (it had no driver)${n ? `: ${n}` : ""}`],
  [/^Respuesta a tu solicitud de ayuda: «(.*)»$/s, (m) => `Reply to your help request: “${m}”`],
];

function aplica(reglas: Regla[], texto: string): string | null {
  for (const [re, f] of reglas) {
    const m = texto.match(re);
    if (m) return f(...m.slice(1).map((g) => g ?? ""));
  }
  return null;
}

/** «EN · ES» (solicitudes de asignación, 176): la mitad del idioma pedido. */
function mitadBilingue(texto: string, lang: "en" | "es"): string | null {
  const i = texto.lastIndexOf(" · Solicitud ");
  if (i < 0) return null;
  return lang === "es" ? texto.slice(i + 3) : texto.slice(0, i);
}

/** El texto en `lang`. `message_es` (243), si existe, manda para el español. */
export function textoEnTuIdioma(n: { message: string; message_es?: string | null }, lang: string): string {
  const l: "en" | "es" = lang === "es" ? "es" : "en";
  if (l === "es" && n.message_es?.trim()) return n.message_es;
  const m = n.message ?? "";
  return mitadBilingue(m, l) ?? aplica(l === "es" ? A_ESPANOL : A_INGLES, m) ?? m;
}
