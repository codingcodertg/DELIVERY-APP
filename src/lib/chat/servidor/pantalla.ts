import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { RELEVO_SEG } from "../pantalla";

/**
 * El relevo (TURN) de Cloudflare: solo para cuando dos redes no se dejan conectar directo. Sin sus variables no hay relevo y todo
 * lo demás funciona igual. Cada pase vale `RELEVO_SEG` y se cuentan por mes: al llegar al tope no se dan más. Antes se cuenta por
 * PERSONA: a quien se pasa se le niega sin gastar del tope de todos, y nadie puede llevarse más de una décima parte.
 *
 * El contador es el mismo de `rate-limit.ts`, pero aquí, al revés que allí, si NO se puede contar NO se da el pase: es lo único
 * que separa esto de una factura.
 */
const MES_SEG = 30 * 24 * 60 * 60;
export const RELEVOS_AL_MES = 400;
/** La misma página reutiliza el suyo media hora: compartir o mirar gasta dos por hora. */
export const RELEVOS_POR_PERSONA_Y_HORA = 6;

function topeDelMes(): number {
  const x = process.env.PANTALLA_RELEVOS_AL_MES;
  if (x === undefined || x.trim() === "") return RELEVOS_AL_MES;
  const n = Number(x);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

async function cabe(p_bucket: string, p_max: number, p_window_seconds: number, cual: string): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("check_rate_limit", { p_bucket, p_max, p_window_seconds });
  if (error) { console.error("[chat/pantalla] relevo sin contar", error.code); return false; }
  const si = (data as { allowed?: unknown } | null)?.allowed === true;
  if (!si) console.error("[chat/pantalla] tope de relevos:", cual);
  return si;
}
/** En este orden: el contador suma también lo que niega, así que el de todos solo se toca si la persona cabe. */
async function hayParaMi(yo: string): Promise<boolean> {
  const max = topeDelMes();
  return max > 0
    && (await cabe("chat-pantalla-relevo:h:" + yo, RELEVOS_POR_PERSONA_Y_HORA, 3600, "persona y hora"))
    && (await cabe("chat-pantalla-relevo:m:" + yo, Math.max(1, Math.floor(max / 10)), MES_SEG, "persona y mes"))
    && (await cabe("chat-pantalla-relevo", max, MES_SEG, "mes"));
}

/** Un pase corto, o null: no está configurado, se llegó al tope o Cloudflare no contestó. Nunca lanza. */
export async function pideRelevo(yo: string): Promise<RTCIceServer[] | null> {
  const llave = process.env.CLOUDFLARE_TURN_KEY_ID, secreto = process.env.CLOUDFLARE_TURN_API_TOKEN;
  if (!llave || !secreto) return null;
  try {
    if (!(await hayParaMi(yo))) return null;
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
