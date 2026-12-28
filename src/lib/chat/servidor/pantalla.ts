import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { RELEVO_SEG } from "../pantalla";

/**
 * El relevo (TURN) de Cloudflare: solo para cuando dos redes no se dejan conectar directo. Sin sus variables no hay relevo y todo
 * lo demás funciona igual. Cada pase vale `RELEVO_SEG` y se cuentan por mes: al llegar al tope no se dan más.
 *
 * El contador es el mismo de `rate-limit.ts`, pero aquí, al revés que allí, si NO se puede contar NO se da el pase: es lo único
 * que separa esto de una factura.
 */
const MES_SEG = 30 * 24 * 60 * 60;
/** A 1.5 Mbps, un pase de 2 horas son como mucho 1.35 GB: 400 pases quedan por debajo de los 1,000 GB gratis al mes. */
export const RELEVOS_AL_MES = 400;

function topeDelMes(): number {
  const x = process.env.PANTALLA_RELEVOS_AL_MES;
  if (x === undefined || x.trim() === "") return RELEVOS_AL_MES;
  const n = Number(x);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

async function cabeEsteMes(): Promise<boolean> {
  const max = topeDelMes();
  if (max === 0) return false;
  const { data, error } = await createAdminClient().rpc("check_rate_limit", { p_bucket: "chat-pantalla-relevo", p_max: max, p_window_seconds: MES_SEG });
  if (error) { console.error("[chat/pantalla] relevo sin contar", error.code); return false; }
  const cabe = (data as { allowed?: unknown } | null)?.allowed === true;
  if (!cabe) console.error("[chat/pantalla] tope de relevos del mes");
  return cabe;
}

/** Un pase corto, o null: no está configurado, se llegó al tope o Cloudflare no contestó. Nunca lanza. */
export async function pideRelevo(): Promise<RTCIceServer[] | null> {
  const llave = process.env.CLOUDFLARE_TURN_KEY_ID, secreto = process.env.CLOUDFLARE_TURN_API_TOKEN;
  if (!llave || !secreto) return null;
  try {
    if (!(await cabeEsteMes())) return null;
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(llave)}/credentials/generate-ice-servers`, {
      method: "POST", headers: { authorization: "Bearer " + secreto, "content-type": "application/json" },
      body: JSON.stringify({ ttl: RELEVO_SEG }), signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) { console.error("[chat/pantalla] relevo", r.status); return null; }
    const { iceServers } = (await r.json()) as { iceServers?: RTCIceServer | RTCIceServer[] };
    const lista = (Array.isArray(iceServers) ? iceServers : iceServers ? [iceServers] : []).filter((x) => x?.urls);
    return lista.length ? lista : null;
  } catch (e) {
    console.error("[chat/pantalla] relevo", (e as Error).name);
    return null;
  }
}
