import { redirect } from "next/navigation";

/** `/entrar` la resuelve el middleware (`entrada-al-app.ts`) y nunca llega a pintarse. Si algún día no corriera (el demo),
 *  el menú del hub, que es el destino por defecto. */
export default function EntrarPage() {
  redirect("/home");
}
