/**
 * El aviso semanal de metas (opcional, rama kpi-metas): a cada persona, SOLO su propio resultado, en su idioma
 * (`profiles.language`, D-266). Tono positivo: lo logrado primero, nunca «fallaste»; sin comparar con nadie.
 * Aquí solo el texto (puro). Lo manda cada lunes a las 8 de Texas `/api/cron/avisos-diarios` (`aviso-semanal-metas.ts`).
 */
import type { Resumen } from "./kpi-metas";
import { conteoDeLogros } from "./kpi-metas";

export function textoDelAvisoSemanal(nombre: string, rs: readonly Resumen[], lang: "en" | "es"): { titulo: string; cuerpo: string } {
  const pila = (nombre || "").trim().split(/\s+/)[0] || "";
  const { logradas, conMeta } = conteoDeLogros(rs);
  const rachas = rs.filter((r) => r.racha >= 2).sort((a, b) => b.racha - a.racha)[0];
  const record = rs.find((r) => r.actual != null && r.mejor != null && (r.metrica.mejorSiSube ? r.actual > r.mejor : r.actual < r.mejor));
  const es = lang === "es";
  const nom = (r: Resumen) => (es ? r.metrica.es : r.metrica.en);
  const partes: string[] = [];
  if (conMeta) partes.push(es ? `Lograste ${logradas} de ${conMeta} metas personales.` : `You hit ${logradas} of ${conMeta} personal goals.`);
  else partes.push(es ? "Seguimos armando tu base: en unas semanas tendrás metas personales." : "We're still building your baseline: personal goals arrive in a few weeks.");
  if (record) partes.push(es ? `¡Tu mejor semana en ${nom(record)}!` : `Your best week yet in ${nom(record)}!`);
  if (rachas) partes.push(es ? `Racha de ${rachas.racha} semanas en ${nom(rachas)}.` : `${rachas.racha}-week streak in ${nom(rachas)}.`);
  partes.push(es ? "Tu tarjeta está en 🎯 Mis metas." : "See your card in 🎯 My goals.");
  return { titulo: es ? `🎯 Tu semana${pila ? ", " + pila : ""}` : `🎯 Your week${pila ? ", " + pila : ""}`, cuerpo: partes.join(" ") };
}
