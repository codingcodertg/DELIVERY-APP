import "server-only";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { sesionDeEntrarComo } from "@/lib/impersonation";
import { limita, respuesta429 } from "@/lib/rate-limit";
import type { CodigoDeError } from "../contrato";
import { TEXTO_DEL_ERROR, traduceError } from "./errores";

type Sesion = Extract<Awaited<ReturnType<typeof requireUser>>, { ok: true }>;

export const responde = (codigo: CodigoDeError, estado: number, cabeceras?: Record<string, string>) =>
  NextResponse.json({ error: TEXTO_DEL_ERROR[codigo], codigo }, { status: estado, headers: cabeceras });

/**
 * Lo común a las rutas del chat, en este orden: sesión; que no sea «Cambiar usuario» (sin tocar la base, que lo rechaza
 * por su cuenta con la misma marca del token); entrada válida; y el tope por persona. `entrada`: de dónde sale lo que
 * llega, si no es el cuerpo. Sin `max` no hay tope: medirlo escribe en la base, y para solo leer no compensa.
 */
export async function puertaDelChat<T>(
  req: Request, op: { clave: string; max?: number; lee: (x: unknown) => T | null; entrada?: (req: Request) => unknown },
): Promise<{ ok: true; auth: Sesion; datos: T } | { ok: false; response: Response }> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const { data: { session } } = await auth.supabase.auth.getSession();
  if (!session?.access_token || sesionDeEntrarComo(session.access_token)) return { ok: false, response: responde("no-disponible", 403) };
  const datos = op.lee(op.entrada ? op.entrada(req) : await req.json().catch(() => null));
  if (datos === null) return { ok: false, response: responde("no-valido", 400) };
  if (op.max === undefined) return { ok: true, auth, datos };
  const lim = await limita(req, { clave: op.clave, max: op.max, ventanaSeg: 60, usuario: auth.user.id });
  if (!lim.ok) return { ok: false, response: responde("muy-seguido", 429, { "Retry-After": respuesta429(lim.reset).headers.get("Retry-After") ?? "60" }) };
  return { ok: true, auth, datos };
}

/** La base dijo que no. Al log va SOLO el código: los detalles de Postgres pueden traer la fila, y con ella el mensaje. */
export function respuestaDeError(etiqueta: string, e: { code?: string | null; message?: string | null } | null): NextResponse {
  const t = traduceError(e);
  if (t.codigo === "sin-conexion") console.error(`[${etiqueta}]`, e?.code || "sin código");
  return responde(t.codigo, t.estado);
}
