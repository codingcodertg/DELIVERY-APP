import { Personalizador } from "@/components/profile/Personalizador";
import { createClient } from "@/lib/supabase/server";
import { PERFIL_DEMO } from "@/lib/home/demo-data";
import type { QuienEntra } from "@/lib/entrada-al-app";

/** El demo (`NEXT_PUBLIC_LOCAL_MODE`, D-940): sin base ni sesión. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/** El personalizador del hub (D-490). Todo lo que pinta y guarda está en `Personalizador`; aquí solo se lee quién es, para
 *  ofrecerle sus apps en «Al entrar». Si no se puede leer, esa sección no sale y lo demás funciona. */
export default async function PersonalizarPage() {
  if (LOCAL_MODE) return <Personalizador yo={PERFIL_DEMO} />;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data } = user ? await supabase.from("profiles").select("id, role, module_access").eq("id", user.id).maybeSingle() : { data: null };
  return <Personalizador yo={(data as (QuienEntra & { id: string }) | null) ?? undefined} />;
}
