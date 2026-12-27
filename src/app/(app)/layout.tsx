import { redirect } from "next/navigation";
import { TabGate } from "@/components/TabGate";
import { createClient } from "@/lib/supabase/server";
import { DataProvider } from "@/lib/data-provider";
import { ConfirmProvider } from "@/lib/confirm";
import { LocalApp } from "@/components/LocalApp";
import { TopBar } from "@/components/TopBar";
import { VersionFooter } from "@/components/VersionFooter";
import { AplicaTextoGrande } from "@/components/TextoGrande";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { DriverGate } from "@/components/DriverGate";
import { AssignmentPing } from "@/components/AssignmentPing";
import { PidePermisoDeAvisos } from "@/components/PushRegistrar";
import { LocationTracker } from "@/components/LocationTracker";
import type { Profile } from "@/lib/types";
import { ProfileReadError } from "@/components/ProfileReadError";
import { estadoDeLectura, puedeVerDetalle } from "@/lib/profile-read";
// La capa visual de Entregas (Órdenes y la ficha de la orden), colgada de `.entregas-ordenes` y `.modal.ficha-orden`.
import "./entregas.css";
// «Texto grande» del chofer (D-881): todo colgado de `[data-texto-grande="on"]`, que solo se pone para el rol driver.
import "./texto-grande.css";

const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Local demo mode: no Supabase, everything runs in the browser.
  if (LOCAL_MODE) return <ConfirmProvider><LocalApp>{children}</LocalApp></ConfirmProvider>;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // G-2 (D-198): con ?next=, como erp/layout.tsx y timetracker/(timetracker)/layout.tsx. Un
  // layout de servidor no ve la ruta exacta; desde G-29 (D-208) la conserva el middleware
  // (updateSession, en lib/supabase/middleware.ts), que rebota ANTES de llegar aquí con
  // `next=<ruta exacta>`. Esta línea queda como red por si el middleware no corre (es lo que
  // pasó en D-119): el destino es la raíz del grupo (app), "/", el tablero — el chofer cae ahí
  // y landingRoute lo lleva a /driver. Ruta interna fija, nada que sanear; `safeNext` la acepta.
  if (!user) redirect("/login?next=/");

  const { data: profile, error: errorPerfil } = await supabase
    .from("profiles")
    // permissions + store come along because `me` is what every capability
    // check runs against — without them an admin's own extra grants and store
    // scope silently read as absent. recruiting_role + module_access are here
    // for the same reason: landingRoute() and the module selector need them.
    // title/title_color: la pastilla de "Mi cuenta" se pinta con `me`, y sin estas dos
    // columnas la persona con título vería ahí la etiqueta de su rol y en el resto de
    // la app su título (D-252).
    .select("id, full_name, username, role, store, permissions, avatar_url, recruiting_role, module_access, title, title_color")
    .eq("id", user.id)
    .maybeSingle();
  // Tres desenlaces, no dos (D-234): si la CONSULTA fallo no se redirige, porque el
  // login vuelve aqui y el fallo se convierte en un bucle. Solo la fila ausente
  // —error nulo— sigue siendo la sesion degradada de D-081 que manda al login.
  if (estadoDeLectura({ data: profile, error: errorPerfil }) === "fallo") {
    return <ProfileReadError error={errorPerfil!} verDetalle={puedeVerDetalle(user)} />;
  }


  // A valid `user` but no `profile` row is a degraded session (RLS reading
  // this request as effectively anonymous — same class of bug as D-081,
  // just server-side/cookie-based instead of client-side), NOT a new user
  // with nothing to show yet: everyone with an account gets a profiles row
  // on signup. Silently fabricating role:"sales" here used to show a driver
  // (or anyone else) the sales board instead of their own view, with no
  // error anywhere. Bouncing to /login instead forces a real re-auth
  // instead of guessing an identity.
  if (!profile) redirect("/login?next=/");
  const me: Profile = profile;

  return (
    <ConfirmProvider>
      <DataProvider me={me}>
        <TopBar me={me} />
        {/* D-881: letra y botones grandes para el chofer (lo apaga en Mi ruta). Otros roles, sin cambios. */}
        <AplicaTextoGrande />
        {/* Buzzes the phone when a driver is handed a stop. Renders nothing. */}
        <AssignmentPing role={me.role} />
        {/* Asks for the notification permission in the APK. Which phone to push to is recorded from the root layout. */}
        <PidePermisoDeAvisos />
        {/* Position sharing for the whole shift. Must be mounted ABOVE the
            pages: on a single screen it stopped on every navigation. */}
        {me.role === "driver" && <LocationTracker me={me} />}
        {/* Drivers don't get in until their phone can actually report. Only
            they are gated: nobody else's work depends on background GPS, and
            the gate is inert outside the APK anyway. */}
        {me.role === "driver" ? (
          <DriverGate><div className="wrap entregas-app"><ErrorBoundary role={me.role}><TabGate>{children}</TabGate></ErrorBoundary></div></DriverGate>
        ) : (
          <div className="wrap entregas-app"><ErrorBoundary role={me.role}><TabGate>{children}</TabGate></ErrorBoundary></div>
        )}
        {/* La burbuja de Ayuda ya no se monta aquí: está en el layout raíz, la misma para todas las apps (D-530). */}
        <VersionFooter />
      </DataProvider>
    </ConfirmProvider>
  );
}
