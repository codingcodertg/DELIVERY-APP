import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { requireUser } from "@/lib/api-auth";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { COOKIE_DEL_DISPOSITIVO } from "@/lib/avisos-web/olvida";
import { borraSuscripciones } from "@/lib/avisos-web/servidor";
import { validaCambioDeContrasena, codigoDeFalloAlGuardar, type CodigoContrasena } from "@/lib/profile-password";

/**
 * Cambiar la propia contraseña, desde «Mi perfil» (D-265). Es el único sitio que lo hace.
 *
 * **Pide la contraseña actual, y la comprueba aquí.** Una sesión abierta en un equipo ajeno —la
 * tienda, un teléfono prestado— no basta para quedarse con la cuenta. Y un admin que haya
 * entrado como otra persona tampoco puede cambiarle la contraseña, porque no la sabe.
 *
 * **Cómo se comprueba, y lo que se descartó:**
 *   · `reauthenticate()` manda un código por correo o SMS. Es un efecto fuera de esta máquina, y
 *     quien entra con usuario tiene una dirección inventada que no recibe nada.
 *   · `updateUser({ current_password })` solo lo exige el servidor si el proyecto tiene activado
 *     un ajuste que desde el repo no se ve. Si no lo tiene, se ignora y no protege nada.
 *   · `signInWithPassword` en el cliente de la propia sesión, que es lo que hacía el formulario de
 *     Entregas, **reemplaza la sesión de la persona** por una nueva. Con ella cambia su hora de
 *     inicio, que es justo lo que mira el cierre de las 20:00 (D-248).
 *
 * Así que se comprueba con **un cliente aislado, sin guardar sesión ni cookies**. Si la contraseña
 * vale, esa sesión de comprobación se cierra en el acto, solo esa (`scope: "local"`), y la
 * contraseña se cambia con la sesión de siempre, que no se toca.
 */
export async function POST(request: Request) {
  const puerta = await requireUser();
  if (!puerta.ok) return puerta.response;
  const { user, supabase } = puerta;

  const cuerpo = (await request.json().catch(() => null)) as { actual?: unknown; nueva?: unknown } | null;
  const actual = typeof cuerpo?.actual === "string" ? cuerpo.actual : "";
  const nueva = typeof cuerpo?.nueva === "string" ? cuerpo.nueva : "";

  const responde = (codigo: CodigoContrasena, status: number) => NextResponse.json({ ok: false, codigo }, { status });

  const invalido = validaCambioDeContrasena({ actual, nueva });
  if (invalido) return responde(invalido, 400);

  // Sin correo no hay con qué comprobar la contraseña actual. Toda cuenta del hub tiene uno —real
  // o inventado a partir del usuario—, así que esto no debería pasar; si pasa, no se cambia nada.
  if (!user.email) return responde("sin_correo", 400);

  // Tope de intentos de la contraseña actual (auditoría 2026-12-14, F-7395018ec6): 5 cada 15 min por cuenta.
  const lim = await limita(request, { clave: "profile-password", usuario: user.id, max: 5, ventanaSeg: 900 });
  if (!lim.ok) return respuesta429(lim.reset);

  const comprobacion = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await comprobacion.auth.signInWithPassword({ email: user.email, password: actual });
  // La contraseña tiene que ser la de ESTA cuenta: si el correo apuntara a otra, no vale.
  if (error || data.user?.id !== user.id) return responde("actual_incorrecta", 403);

  // La sesión de comprobación no se queda viva: se cierra ya, y solo ella.
  await comprobacion.auth.signOut({ scope: "local" }).catch(() => {});

  // La actual viaja también a Supabase.
  const { error: errorAlGuardar } = await supabase.auth.updateUser({ password: nueva, current_password: actual });
  if (errorAlGuardar) {
    // El motivo de Supabase se DICE (D-271): igual a la anterior, o débil y por qué. Antes todo era
    // «no_guardada», cuyo texto invita a reintentar algo que va a fallar igual.
    const fallo = codigoDeFalloAlGuardar(errorAlGuardar);
    // Lo que no se reconoce queda en el log del servidor, con código, estado y mensaje, y nunca la
    // contraseña: descartar el error dejaría sin respuesta un «no me deja».
    if (fallo.codigo === "no_guardada") {
      const e = errorAlGuardar as { code?: unknown; status?: unknown; message?: unknown };
      console.error("[profile/password] Supabase no guardó la contraseña", { code: e.code, status: e.status, message: e.message });
    }
    return NextResponse.json({ ok: false, codigo: fallo.codigo, ...(fallo.motivos ? { motivos: fallo.motivos } : {}) }, { status: 400 });
  }

  // Los demás navegadores dejan de recibir avisos; uno que siga dentro se vuelve a apuntar solo en menos de una hora.
  await borraSuscripciones(user.id, (await cookies()).get(COOKIE_DEL_DISPOSITIVO)?.value);
  return NextResponse.json({ ok: true });
}
