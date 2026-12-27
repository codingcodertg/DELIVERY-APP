"use client";

import { extensionDe, tamanoEnPalabras, tipoBase } from "@/lib/chat/archivos";

/** Lo que comparten las fichas de archivo: la de la tira, la del mensaje y la del administrador. */

function familia(tipo: string): string {
  const b = tipoBase(tipo);
  if (b.startsWith("image/")) return "foto";
  if (b.startsWith("video/")) return "video";
  if (b === "application/pdf") return "pdf";
  if (b === "text/csv" || b.includes("excel") || b.includes("spreadsheet")) return "hoja";
  if (b.includes("powerpoint") || b.includes("presentation")) return "laminas";
  return "texto";
}

/** El icono de un archivo: su extensión sobre el color de su clase. Decorativo: el nombre va al lado. */
export function IconoDeArchivo({ tipo }: { tipo: string }) {
  return <span aria-hidden className={"chat-archivo-icono " + familia(tipo)}>{(extensionDe(tipo) ?? "?").toUpperCase()}</span>;
}

export function NombreDeArchivo({ nombre, tamano, children }: { nombre: string; tamano: number; children?: React.ReactNode }) {
  return (
    <span className="chat-archivo-datos">
      <span className="chat-archivo-nombre" title={nombre}>{nombre}</span>
      <small>{tamanoEnPalabras(tamano)}{children}</small>
    </span>
  );
}
