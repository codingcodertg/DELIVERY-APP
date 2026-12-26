import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MarcoDelChat } from "@/components/chat/MarcoDelChat";
import { ProfileReadError } from "@/components/ProfileReadError";
import { NOMBRE_DEL_CHAT } from "@/lib/chat/contrato";
import { estadoDeLectura, puedeVerDetalle } from "@/lib/profile-read";
import { createClient } from "@/lib/supabase/server";
import type { UserRole } from "@/lib/types";
import "./chat.css";

export const metadata: Metadata = { title: NOMBRE_DEL_CHAT };

/** El demo (`NEXT_PUBLIC_LOCAL_MODE`, D-940): sin base ni sesión. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/**
 * Aquí solo se pide sesión. Quién puede USAR el chat (la lista del ensayo o el interruptor general, nunca el papel) lo
 * contesta la base y lo pregunta la pantalla: los ajustes cuelgan de este mismo layout y un admin llega a ellos antes de
 * estar en la lista. El papel y los módulos son solo para la casa de la barra.
 */
export default async function LayoutDelChat({ children }: { children: React.ReactNode }) {
  if (LOCAL_MODE) return <MarcoDelChat deliveriesRole="admin" moduleAccess={null} persona="Demo">{children}</MarcoDelChat>;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/home/chat");

  const { data: profile, error: errorPerfil } = await supabase
    .from("profiles").select("role, module_access, full_name").eq("id", user.id).maybeSingle();
  if (estadoDeLectura({ data: profile, error: errorPerfil }) === "fallo") {
    return <ProfileReadError error={errorPerfil!} verDetalle={puedeVerDetalle(user)} />;
  }
  return (
    <MarcoDelChat deliveriesRole={(profile?.role ?? "sales") as UserRole} moduleAccess={profile?.module_access} persona={profile?.full_name?.trim() || user.email || ""}>
      {children}
    </MarcoDelChat>
  );
}
