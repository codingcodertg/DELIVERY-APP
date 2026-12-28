import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { COOKIE_RETORNO, desempaquetar } from "@/lib/impersonation-cookie";
import { accessibleModules, canReachHub, HUB_TOOLS, landingRoute } from "@/lib/constants";
import { HomeSelector } from "@/components/HomeSelector";
import { CUENTA_DEMO, PERFIL_DEMO, personaDelDemo } from "@/lib/home/demo-data";
import type { Profile } from "@/lib/types";
import { tieneElChat } from "@/lib/chat/entrada";
import { ProfileReadError } from "@/components/ProfileReadError";
import { estadoDeLectura, puedeVerDetalle } from "@/lib/profile-read";
import { identidadVisible } from "@/lib/profile-identity";
import { ahoraDelNegocio } from "@/lib/salida-de-la-medida";
import { temaActivo, temaForzado, type ModoDelTema } from "@/lib/temas-del-hub";
import { leeModoDelTema } from "@/lib/temas-del-hub-servidor";
import { CABECERA_DISPOSITIVO, appsEnElTelefono, dispositivoDeLaPeticion, type PuertaDeDispositivo } from "@/lib/security/reglas";

// The hub. Landing here automatically vs. being ALLOWED to visit are two
// different questions now (D-056) — they used to be the same one.
//
// landingRoute() answers "where do you land after login". Desde el pedido del
// dueño (9 nov) ese destino es el hub para casi todos: quien pueda llegar aquí
// empieza aquí y elige su app, en vez de caer directo en ella. El chofer es la
// excepción (su ruta) y quien no tiene módulo va a /no-access.
// `hasReasonToBeHere` below is the new, separate question — "is
// there anything on this page for you if you navigate here on purpose" —
// which an admin with 1 module now answers yes to (Users, in HUB_TOOLS)
// even though their landing route is still their module, not here. Keeping
// these as two distinct expressions (not folding one into the other) is
// deliberate: mixing "where you land" and "what you're allowed to visit"
// into one function is exactly the kind of blur that produced D-052's bugs.
/** El demo (`NEXT_PUBLIC_LOCAL_MODE`, D-940): sin base ni sesión. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/** El tema de hoy (fechas del negocio + interruptor), el interruptor mismo y qué enseñaría forzado, como props del hub. */
function temaDelHub(modoDelTema: ModoDelTema) {
  const { fecha } = ahoraDelNegocio();
  return { tema: temaActivo(fecha, modoDelTema), modoDelTema, temaSiSeFuerza: temaForzado(fecha).id };
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Tema de temporada (Navidad, Año Nuevo): fechas del negocio + el interruptor del admin. Se decide aquí, en el
  // servidor, para que el navegador no calcule fechas al pintar (y no haya diferencia de hidratación).
  const comoDemo = LOCAL_MODE ? personaDelDemo((await searchParams).como) : null;
  if (comoDemo) return <HomeSelector me={comoDemo} suplantando={false} cuenta={CUENTA_DEMO} soloApps={null} {...temaDelHub(await leeModoDelTema())} />;
  if (LOCAL_MODE) return <HomeSelector me={PERFIL_DEMO} suplantando={false} cuenta={CUENTA_DEMO} soloApps={null} {...temaDelHub(await leeModoDelTema())} />;

  const sp = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // A deep-link (e.g. a notification's ?order=<id>) always wins — never trap
  // it behind the selector. Forward it into deliveries, params intact.
  const qs = new URLSearchParams(
    Object.entries(sp).flatMap(([k, v]) =>
      v == null ? [] : (Array.isArray(v) ? v : [v]).map((val) => [k, val] as [string, string]),
    ),
  ).toString();
  if (qs) redirect(`/?${qs}`);

  const { data: profile, error: errorPerfil } = await supabase
    .from("profiles")
    .select("id, full_name, role, module_access, username")
    .eq("id", user.id)
    .maybeSingle();
  // Tres desenlaces, no dos (D-234): si la CONSULTA fallo no se redirige, porque el
  // login vuelve aqui y el fallo se convierte en un bucle. Solo la fila ausente
  // —error nulo— sigue siendo la sesion degradada de D-081 que manda al login.
  if (estadoDeLectura({ data: profile, error: errorPerfil }) === "fallo") {
    return <ProfileReadError error={errorPerfil!} verDetalle={puedeVerDetalle(user)} />;
  }

  // Degraded session, not a new user — see the identical guard in
  // (app)/layout.tsx. Fabricating role:"sales" here used to route people
  // into the wrong module picker for their real role.
  if (!profile) redirect("/login");
  const me: Profile & { chat?: boolean } = profile;

  // La regla vive en canReachHub() con el candado del chofer (D-173): D-056 la escribió
  // aquí en línea y sin él, y `ModuleSwitcher` tenía la suya. Una sola, con prueba.
  // 2026-11-25: el hub es el destino de todos (landingRoute); solo rebota quien no tiene ningún módulo (/no-access).
  // Antes rebotaba a quien tenía un solo módulo a esa app: ahora ve su tile aquí.
  if (landingRoute(me) !== "/home") redirect(landingRoute(me));

  // ¿Está dentro de la sesión de otra persona? (D-306). Se lee de la cookie de retorno, aquí y
  // una sola vez, con el mismo lector que usan las rutas de impersonación: ninguna herramienta
  // tiene que preguntarlo por su cuenta. Sin cookie no hay impersonación, que es casi siempre.
  const suplantando = desempaquetar((await cookies()).get(COOKIE_RETORNO)?.value ?? null) !== null;

  // D-765: Mi perfil y Personalizar se abren como tarjeta encima del hub; lo que Mi perfil enseña se lee aquí.
  const cuenta = identidadVisible({ email: user.email, username: me.username });
  // D-811: en un teléfono aprobado con la regla encendida, el hub solo ofrece lo que el middleware deja pasar. La misma
  // puerta que mira él; si no se puede leer, sin límite (la dirección segura).
  const h = await headers();
  const dispositivo = dispositivoDeLaPeticion({ cabecera: h.get(CABECERA_DISPOSITIVO), cookie: h.get("cookie") })?.id ?? "";
  const [{ data: puerta }, modoDelTema, conChat] = await Promise.all([
    supabase.rpc("security_gate", { p_device: dispositivo }).single<PuertaDeDispositivo>(),
    leeModoDelTema(),
    tieneElChat(supabase),
  ]);
  if (conChat) me.chat = true; // sin el chat nuevo, `me` queda como estaba
  const soloApps = appsEnElTelefono(puerta ?? null, h.get("user-agent"));
  return <HomeSelector me={me} suplantando={suplantando} cuenta={cuenta} soloApps={soloApps} {...temaDelHub(modoDelTema)} />;
}
