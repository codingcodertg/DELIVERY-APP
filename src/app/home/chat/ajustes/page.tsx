import { AjustesDelChat } from "@/components/chat/admin/AjustesDelChat";

// Ajustes de iFloor Chat. Se entra aunque el chat esté apagado para uno: así se arranca el ensayo. Quién puede leerlos y
// cambiarlos lo decide la base (`chat_admin_real`); aquí solo se pinta.
export default function PaginaDeAjustes() {
  return <AjustesDelChat />;
}
