import { Suspense } from "react";
import { ChatDeLaEmpresa } from "@/components/chat/ChatDeLaEmpresa";

// La pantalla lee la conversación de la dirección (?c=), y eso en Next pide un Suspense alrededor.
export default function PaginaDelChat() {
  return <div className="chat-app"><Suspense><ChatDeLaEmpresa /></Suspense></div>;
}
