import "./formato.css";
import { leeFormato, type Bloque, type EnLinea } from "@/lib/chat/formato";

/** El texto de un mensaje que nació con formato. Los datos de formato.ts, en elementos: SIEMPRE nodos de texto, y solo http(s) es enlace. */
export function TextoConFormato({ cuerpo, menciones, yo, nombreDe, editado }: { cuerpo: string; menciones: readonly string[]; yo: string; nombreDe: (id: string) => string; editado: string | null }) {
  const bloques = leeFormato(cuerpo, menciones.map((id) => ({ id, nombre: nombreDe(id) })), yo);
  const nota = editado && <small> {editado}</small>, ultimo = bloques.at(-1);
  // Lo más corriente, un texto sin listas ni citas: el mismo párrafo de siempre.
  if (bloques.length < 2 && (!ultimo || ultimo.clase === "parrafo")) return <p className="chat-texto">{ultimo && enLinea(ultimo.trozos)}{nota}</p>;
  const alFinal = ultimo?.clase === "parrafo";
  return (
    <div className="chat-texto chat-fmt">
      {bloques.map((b, i) => <UnBloque key={i} b={b} nota={alFinal && b === ultimo ? nota : null} />)}
      {nota && !alFinal && <p>{nota}</p>}
    </div>
  );
}

function UnBloque({ b, nota }: { b: Bloque; nota: React.ReactNode }) {
  if (b.clase === "lista") return <ul>{b.puntos.map((p, i) => <li key={i}>{enLinea(p)}</li>)}</ul>;
  if (b.clase === "numerada") return <ol>{b.puntos.map((p, i) => <li key={i} value={p.n}>{enLinea(p.trozos)}</li>)}</ol>;
  if (b.clase === "cita") return <blockquote>{enLinea(b.trozos)}</blockquote>;
  return <p>{enLinea(b.trozos)}{nota}</p>;
}

const enLinea = (trozos: readonly EnLinea[]): React.ReactNode[] => trozos.map((x, i) => {
  switch (x.clase) {
    case "texto": return x.texto;
    // De un enlace con texto, a dónde va se lee siempre al lado; entero, al pasar por encima. «dir» lo aísla: nada de alrededor le da la vuelta.
    case "enlace": return (
      <a key={i} href={x.href} title={x.dominio ? x.href : undefined} target="_blank" rel="noopener noreferrer">{x.texto}{x.dominio && <span className="chat-fmt-dominio" dir="ltr"> ({x.dominio})</span>}</a>
    );
    case "mencion": return <span key={i} className={"chat-mencion" + (x.yo ? " yo" : "")}>{x.texto}</span>;
    case "codigo": return <code key={i}>{x.texto}</code>;
    case "negrita": return <strong key={i}>{enLinea(x.trozos)}</strong>;
    case "cursiva": return <em key={i}>{enLinea(x.trozos)}</em>;
    case "tachado": return <del key={i}>{enLinea(x.trozos)}</del>;
  }
});
