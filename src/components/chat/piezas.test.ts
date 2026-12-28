import { readFileSync, readdirSync } from "node:fs";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PrefsConIdioma } from "@/lib/prefs";
import { cola, type ArchivoEnCola } from "@/lib/chat/adjuntos-de-pantalla";
import { creaMotor } from "./archivos/motor";
import { Piezas } from "./Piezas";

vi.mock("next/navigation", () => ({ usePathname: () => "/home/chat/piezas" }));
const pinta = (lang: "es" | "en") => renderToStaticMarkup(createElement(PrefsConIdioma, { lang } as ComponentProps<typeof PrefsConIdioma>, createElement(Piezas)));

describe("las piezas del chat, pintadas en los dos idiomas", () => {
  it("el texto de un mensaje sale como texto, y solo una dirección http(s) es enlace", () => {
    const html = pinta("es");
    expect(html).toContain("&lt;b&gt;Esto se pinta tal cual&lt;/b&gt;");
    expect(html).toContain('<a href="https://ejemplo.test/lista" target="_blank" rel="noopener noreferrer">');
  });
  it("cada estado dice lo suyo; en una archivada no hay cuadro de escribir ni Borrar", () => {
    const html = pinta("es");
    for (const x of ["No se envió", "Deshacer", "Todavía no hay mensajes.", "Unirme al canal", "no existe o no tienes acceso", "En este canal solo escriben los administradores."]) expect(html).toContain(x);
    const trozo = (titulo: string) => html.split("<h3>" + titulo + "</h3>")[1].split("</section><section")[0];
    expect(trozo("Archivada")).not.toMatch(/<textarea|title="Borrar"|title="Editar"/);
    expect(trozo("Conversación: nuevos, mención, editado, enlaces")).toMatch(/title="Borrar"/);
    expect(trozo("Anuncios, sin ser administrador")).not.toMatch(/<textarea|title="Editar"/);
    expect(trozo("Anuncios, sin ser administrador")).toMatch(/title="Borrar"/);
  });
  it("sin la parte 2 no hay rastro de ella; con ella, pies, reacciones, el borrado y el panel", () => {
    const html = pinta("es");
    const trozo = (titulo: string) => html.split("<h3>" + titulo + "</h3>")[1].split("</section><section class=\"chat-pieza\"")[0];
    const DE_LA_2 = /Responder en hilo|respuestas|Reaccionar|chat-reacci|chat-pie-hilo|chat-fila-hilos|chat-panel-hilo|Adjuntar|en los mensajes/;
    for (const x of ["Lista", "Conversación: nuevos, mención, editado, enlaces", "Enviando y sin enviar", "Archivada", "Anuncios, sin ser administrador"]) expect(trozo(x), x).not.toMatch(DE_LA_2);
    const linea = trozo("Reacciones, hilos y un mensaje borrado");
    for (const x of ["4 respuestas", "2 nuevas", "Este mensaje se borró", "Respondió en un hilo", 'title="Responder en hilo"', 'aria-pressed="true"']) expect(linea).toContain(x);
    const panel = trozo("Un hilo, con respuestas nuevas").split('class="chat-panel-hilo"')[1];
    expect(panel).toContain('aria-label="Hilo en #ventas"');
    for (const x of ["Perfecto.", "Nuevas", "Enviar también al canal", "Cerrar el hilo", "Enviado también a la conversación"]) expect(panel).toContain(x);
    expect(panel).not.toContain("Responder en hilo");   // un solo nivel
    expect(trozo("Un hilo con el primer mensaje borrado").split('class="chat-panel-hilo"')[1]).toMatch(/Este mensaje se borró[^]*Ya quedó, gracias\./);
    const anuncios = trozo("Un hilo en anuncios, sin ser administrador").split('class="chat-panel-hilo"')[1];
    expect(anuncios).toContain("<textarea");
    expect(anuncios).not.toContain("Enviar también");
    expect(trozo("Hilos: ninguno")).toContain("Todavía no sigues ningún hilo.");
    expect(trozo("Lista con hilos")).toContain("1 con respuestas nuevas");
  });
  it("archivos y búsqueda: solo con su capacidad; las fotos en rejilla, el PDF en ficha, y la tira con cada estado", () => {
    const html = pinta("es");
    const trozo = (titulo: string) => html.split("<h3>" + titulo + "</h3>")[1].split("</section><section class=\"chat-pieza\"")[0];
    expect(trozo("Vacía")).not.toMatch(/type="file"|chat-tira|chat-adjuntos/);
    const m = trozo("Mensajes con fotos y un PDF");
    expect(m).toContain("8 fotos");
    expect(m).toContain('aria-label="Ver foto-6.png y 2 más"');
    expect(m).toContain('aria-label="Descargar: Lista de enero con un nombre bastante largo para la ficha.pdf"');
    const e = trozo("Archivos por enviar: listo, subiendo y sin subir");
    for (const x of ["Quitar plano.pdf", "Subiendo…", "Reintentar con medidas-de-la-sala", 'aria-label="Añadir al mensaje"']) expect(e).toContain(x);
    expect(e).toMatch(/class="chat-enviar" disabled=""/);   // con uno a medias o fallado, no se envía
    // Soltar y pegar buscan estas tres cajas alrededor del botón.
    expect(e).toMatch(/<main class="chat-conv"[^]*<form class="chat-cuadro"[^]*type="file"/);
    expect(trozo("Un hilo, con respuestas nuevas")).toMatch(/<section class="chat-panel-hilo"[^]*<form class="chat-cuadro"[^]*type="file"/);
    expect(trozo("Búsqueda: con resultados")).toContain("Solo en esta conversación");
  });
  it("al volver a un borrador, lo que se quedó subiendo se sube otra vez; lo que falló espera a que se reintente", async () => {
    const uno = (clave: string, estado: "subiendo" | "fallo"): ArchivoEnCola => ({ clave, estado, nombre: clave, tipo: "application/pdf", tamano: 1, blob: new Blob(["x"]), preparado: true });
    let lista: readonly ArchivoEnCola[] = [uno("a", "subiendo"), uno("b", "fallo")];
    const subidos: string[] = [];
    creaMotor({ lee: () => lista, cambia: (a) => { lista = cola(lista, a); }, prepara: async (a) => ({ ...a, ancho: null, alto: null }),
      sube: async (a) => { subidos.push(a.nombre); return { ruta: "r", nombre: a.nombre, tipo: a.tipo, tamano: 1 }; } }).sigue();
    await vi.waitFor(() => expect(lista.map((x) => x.estado)).toEqual(["listo", "fallo"]));
    expect(subidos).toEqual(["a"]);
  });
  it("sin aviso de la empresa: ni al pie de la lista, ni pantalla de entrada, ni nada en el chat que lo mande aceptar", () => {
    expect(pinta("es")).not.toMatch(/es de la empresa|Aviso de la empresa|chat-lado-pie/);
    expect(pinta("en")).not.toMatch(/belongs to the company|Company notice/);
    const dir = "src/components/chat/";
    const ficheros = readdirSync(dir, { recursive: true }).map(String).filter((x) => /\.tsx?$/.test(x) && !x.includes(".test."));
    expect(ficheros.length).toBeGreaterThan(20);
    for (const f of ficheros) expect(readFileSync(dir + f, "utf8"), f).not.toMatch(/aviso_aceptado|chat_aceptar_aviso|aceptarAviso/);
  });
  it("puerta: nada de HTML crudo ni de sondeo en las pantallas del chat", () => {
    const dir = "src/components/chat/";
    for (const f of [...readdirSync(dir), ...readdirSync(dir + "estado").map((x) => "estado/" + x)].filter((x) => /\.tsx?$/.test(x) && !x.includes(".test."))) {
      expect(readFileSync(dir + f, "utf8"), f).not.toMatch(/dangerouslySetInnerHTML|innerHTML|setInterval\(/);
    }
  });
  it("la franja sin red no promete enviar nada: los mensajes nuevos «aparecerán»", () => {
    const fuente = readFileSync("src/components/chat/ChatDeLaEmpresa.tsx", "utf8");
    expect(fuente).toContain("Sin conexión. Los mensajes nuevos aparecerán cuando vuelva.");
    expect(fuente).not.toMatch(/saldrán cuando/);
  });
  it("las iniciales no llevan el color puesto a mano: el tono lo pinta chat.css", () => {
    const fuente = readFileSync("src/components/chat/Comunes.tsx", "utf8");
    expect(fuente).toContain("data-tono={foto ? undefined : tonoDe(nombre)}");
    expect(fuente).not.toMatch(/avatarColor/);
  });
});
