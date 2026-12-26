"use server";

import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { COOKIE_DEL_DISPOSITIVO, olvidaEsteNavegador, olvidaTodasLasDe } from "@/lib/avisos-web/olvida";
import { borraSuscripciones } from "@/lib/avisos-web/servidor";

/** Antes de «Cerrar sesión en todos los dispositivos»: ninguno de los navegadores de quien tiene la sesión sigue sonando. */
export async function olvidaTodosMisNavegadores(): Promise<boolean> {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return false;
  const galletas = await cookies();
  // El de aquí también, aunque la fila sea de otra persona (un admin dentro de «Cambiar usuario»).
  const [todas, este] = await Promise.all([olvidaTodasLasDe(user.id), olvidaEsteNavegador(galletas, galletas)]);
  return todas && este;
}

/** Tras poner una contraseña nueva con el enlace del correo: los demás navegadores vuelven a entrar para sonar. */
export async function olvidaMisOtrosNavegadores(): Promise<boolean> {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return false;
  return borraSuscripciones(user.id, (await cookies()).get(COOKIE_DEL_DISPOSITIVO)?.value);
}
