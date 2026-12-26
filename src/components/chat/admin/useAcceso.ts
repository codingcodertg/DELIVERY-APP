"use client";

import { useEffect, useState } from "react";
import { ACCESO_CERRADO, type Acceso } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";

/** Quién soy para el chat; `null` mientras no se sabe. */
export function useAcceso(): (Acceso & { yo: string | null }) | null {
  const [acceso, setAcceso] = useState<(Acceso & { yo: string | null }) | null>(null);
  useEffect(() => {
    let vivo = true;
    fuenteDelChat().acceso().catch(() => ({ ...ACCESO_CERRADO, yo: null })).then((a) => { if (vivo) setAcceso(a); });
    return () => { vivo = false; };
  }, []);
  return acceso;
}
