import { notFound } from "next/navigation";
import { Piezas } from "@/components/chat/Piezas";

// Cada pieza del chat en todos sus estados, para mirarlas juntas. Solo en el demo; fuera, esta página no existe.
export default function PaginaDePiezas() {
  if (process.env.NEXT_PUBLIC_LOCAL_MODE !== "true") notFound();
  return <Piezas />;
}
