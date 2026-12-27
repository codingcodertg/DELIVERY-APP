import { describe, expect, it } from "vitest";
import {
  agrupaPorMensaje, caminoDeSubida, cola, comoJpg, haySubidas, huecoDeFoto, lesToca, losListos, nombreParaGuardar, porSubir, rejilla, revisaLoElegido, separaFotos, sePuedeReintentar, seRecodifica, textoDelFallo, tipoAlRecodificar, tipoDeLoElegido, TOPE_DE_FOTO_SIN_REDUCIR, type ArchivoEnCola,
} from "./adjuntos-de-pantalla";
import { ARCHIVOS_POR_MENSAJE, TAMANO_MAXIMO_DE_ARCHIVO } from "./contrato";

const f = (name: string, type: string, size = 10) => ({ name, type, size });

describe("lo que se elige", () => {
  it.each([
    ["foto.jpg", "image/jpeg", "image/jpeg"], ["foto.jpg", "image/jpg", "image/jpeg"], ["IMG.HEIC", "", "image/heic"], ["a.jpeg", "application/octet-stream", "image/jpeg"],
    ["lista.csv", "application/vnd.ms-excel", "text/csv"], ["lista.csv", "", "text/csv"], ["libro.xls", "application/vnd.ms-excel", "application/vnd.ms-excel"], ["nota.txt", "text/plain;charset=utf-8", "text/plain"],
    // la extensión no disfraza un tipo que el sistema sí dijo
    ["foto.png", "text/html", "text/html"], ["lista.csv", "text/html", "text/html"], ["dibujo.svg", "", ""], ["sin-extension", "", ""],
  ])("%s (%j) → %j", (n, t, sale) => expect(tipoDeLoElegido(f(n, t))).toBe(sale));

  it("cada rechazado con su motivo, y lo demás entra", () => {
    const r = revisaLoElegido([f("a.png", "image/png"), f("p.html", "text/html"), f("d.svg", "image/svg+xml"), f("v.mp4", "video/mp4", TAMANO_MAXIMO_DE_ARCHIVO + 1), f("n.txt", "text/plain", 0), f("b.pdf", "application/pdf", TAMANO_MAXIMO_DE_ARCHIVO)], 0);
    expect(r.entran.map((x) => x.name)).toEqual(["a.png", "b.pdf"]);
    expect(r.rechazados).toEqual([{ nombre: "p.html", motivo: "tipo" }, { nombre: "d.svg", motivo: "tipo" }, { nombre: "v.mp4", motivo: "tamano" }, { nombre: "n.txt", motivo: "vacio" }]);
  });
  it("una foto de más de 25 MB entra (se mira después de reducirla), hasta el tope de cordura; un GIF o un video, no", () => {
    const grande = TAMANO_MAXIMO_DE_ARCHIVO + 1;
    const r = revisaLoElegido([f("a.jpg", "image/jpeg", grande), f("b.png", "image/png", TOPE_DE_FOTO_SIN_REDUCIR), f("c.jpg", "image/jpeg", TOPE_DE_FOTO_SIN_REDUCIR + 1), f("d.gif", "image/gif", grande), f("e.mp4", "video/mp4", grande)], 0);
    expect([r.entran.map((x) => x.name), r.rechazados.map((x) => x.nombre + ":" + x.motivo)]).toEqual([["a.jpg", "b.png"], ["c.jpg:tamano", "d.gif:tamano", "e.mp4:tamano"]]);
  });
  it.each([["image/jpeg", true], ["image/png", true], ["image/webp", true], ["image/heic", true], ["image/heif", true], ["image/gif", false], ["application/pdf", false], ["video/mp4", false]])(
    "¿%s se recodifica, para subir sin metadatos? %s", (tipo, si) => expect(seRecodifica(tipo)).toBe(si));
  it("un HEIC se puede elegir aunque no se guarde así", () => {
    expect(revisaLoElegido([f("IMG.HEIC", ""), f("b.heif", "image/heif", TOPE_DE_FOTO_SIN_REDUCIR)], 0).rechazados).toEqual([]);
  });
  it.each([
    ["image/jpeg", "image/jpeg", true, false, "lienzo"], ["image/heic", "image/heic", true, false, "lienzo"],
    ["image/jpeg", "image/jpeg", false, false, "limpia"], ["image/png", null, false, false, "limpia"], ["image/webp", "image/webp", true, true, "limpia"],
    ["image/gif", "image/gif", true, false, "limpia"], ["image/gif", "image/gif", false, false, "limpia"],
    ["image/heic", "image/heic", false, false, "formato-de-iphone"], ["image/heif", null, false, false, "formato-de-iphone"], ["image/jpeg", "image/heic", false, false, "formato-de-iphone"],
    ["image/heic", "image/heic", true, true, "limpia"],   // se abrió pero no se pudo guardar: «limpia» no sabe con un HEIC, y no sube
    ["video/mp4", "video/mp4", false, false, "tal-cual"], ["application/pdf", null, false, false, "tal-cual"],
  ] as const)("%s (por dentro %s), se abre %s, lienzo roto %s: %s", (tipo, real, se_abre, lienzo_fallo, sale) => expect(caminoDeSubida({ tipo, real, se_abre, lienzo_fallo })).toBe(sale));
  it("un PNG que no se reduce sigue siendo PNG; lo demás sale en JPEG", () => {
    expect([tipoAlRecodificar("image/png", false), tipoAlRecodificar("image/png", true), tipoAlRecodificar("image/webp", false), tipoAlRecodificar("image/jpeg", false)]).toEqual(["image/png", "image/jpeg", "image/jpeg", "image/jpeg"]);
  });
  it("el tope cuenta los que ya están; uno que no vale no gasta sitio", () => {
    const r = revisaLoElegido([f("x.exe", "application/x-msdownload"), f("1.png", "image/png"), f("2.png", "image/png"), f("3.png", "image/png")], ARCHIVOS_POR_MENSAJE - 2);
    expect(r.entran.map((x) => x.name)).toEqual(["1.png", "2.png"]);
    expect(r.rechazados.map((x) => x.motivo)).toEqual(["tipo", "cuantos"]);
  });
});

describe("la cola de subida", () => {
  const uno = (clave: string) => porSubir(clave + ".png", "image/png", new Blob(["abc"], { type: "image/png" }), clave);
  const lista = ["a", "b", "c"].map(uno);
  const subido = { ruta: "c/1.png", nombre: "a.png", tipo: "image/png", tamano: 3 };
  it("de dos en dos y por orden", () => {
    expect(lesToca(lista, new Set()).map((x) => x.clave)).toEqual(["a", "b"]);
    expect(lesToca(lista, new Set(["a"])).map((x) => x.clave)).toEqual(["b"]);
    expect(lesToca(lista, new Set(["a", "b"]))).toEqual([]);
  });
  it("empieza, se prepara, sube", () => {
    let l: readonly ArchivoEnCola[] = cola(lista, { t: "empieza", clave: "a" });
    expect([l[0].enEspera, l[1].enEspera]).toEqual([false, true]);
    l = cola(l, { t: "preparado", clave: "a", con: { blob: new Blob(["z"]), nombre: "a.jpg", tipo: "image/jpeg", ancho: 20, alto: 10 } });
    expect(l[0]).toMatchObject({ estado: "subiendo", nombre: "a.jpg", tipo: "image/jpeg", tamano: 1, ancho: 20, alto: 10, preparado: true });
    l = cola(l, { t: "subido", clave: "a", subido });
    expect(l[0]).toMatchObject({ estado: "listo", subido });
    expect([haySubidas(l), losListos(l)]).toEqual([true, [subido]]);
  });
  it("falla y se reintenta; lo que no se admite no se reintenta", () => {
    const l = cola(lista, { t: "falla", clave: "b", codigo: "sin-conexion" });
    expect([l[1].estado, sePuedeReintentar(l[1])]).toEqual(["fallo", true]);
    expect(cola(l, { t: "reintenta", clave: "b" })[1]).toMatchObject({ estado: "subiendo", enEspera: true, codigo: undefined });
    expect(sePuedeReintentar(cola(lista, { t: "falla", clave: "b", codigo: "no-valido" })[1])).toBe(false);
    expect(cola(lista, { t: "reintenta", clave: "a" })[0]).toBe(lista[0]);
  });
  it("el motivo manda sobre el código al decirlo, y se olvida al reintentar", () => {
    const es = (_: string, s: string) => s, falla = (motivo?: string, tamano = 3) => ({ ...cola(lista, { t: "falla", clave: "a", codigo: "no-valido", motivo })[0], tamano });
    expect(textoDelFallo(falla("formato-de-iphone", TAMANO_MAXIMO_DE_ARCHIVO + 1), es)).toMatch(/formato de iPhone \(HEIC\)/);
    expect([textoDelFallo(falla("metadatos"), es), textoDelFallo(falla("no-se-puede-limpiar"), es)]).toEqual(Array(2).fill("No se pudo preparar esta foto para enviarla, así que no se subió."));
    expect(textoDelFallo(falla("tipo"), es)).toBe("El archivo no es lo que dice su nombre.");
    expect(textoDelFallo(falla(undefined, TAMANO_MAXIMO_DE_ARCHIVO + 1), es)).toBe("Pasa de 25 MB");
    expect(textoDelFallo(falla("algo-nuevo"), es)).toMatch(/^Así no se puede guardar/);
    expect(cola([falla("tipo")], { t: "reintenta", clave: "a" })[0].motivo).toBeUndefined();
  });
  it("lo que llega de uno que ya se quitó no hace nada", () => {
    const l = cola(lista, { t: "quita", clave: "a" });
    expect(cola(l, { t: "subido", clave: "a", subido })).toEqual(l);
  });
});

describe("los de un mensaje", () => {
  it("se agrupan por mensaje, y las fotos aparte", () => {
    const a = (id: string, mensaje_id: string, tipo: string) => ({ id, mensaje_id, tipo });
    const todos = [a("1", "m", "image/png"), a("2", "n", "application/pdf"), a("3", "m", "image/heic"), a("4", "m", "video/mp4")];
    expect([...agrupaPorMensaje(todos)].map(([k, l]) => [k, l.map((x) => x.id)])).toEqual([["m", ["1", "3", "4"]], ["n", ["2"]]]);
    const s = separaFotos(todos);
    expect([s.fotos.map((x) => x.id), s.otros.map((x) => x.id)]).toEqual([["1"], ["2", "3", "4"]]);
  });
  it.each([[1, 1, 1, 0], [2, 2, 2, 0], [3, 3, 3, 0], [4, 2, 4, 0], [6, 3, 6, 0], [7, 3, 6, 1], [10, 3, 6, 4]])("%i fotos: %i columnas, %i a la vista, +%i", (n, columnas, aLaVista, resto) => expect(rejilla(n)).toEqual({ columnas, aLaVista, resto }));
  it.each([
    [2000, 1500, { ancho: 360, alto: 270 }], [1000, 2000, { ancho: 150, alto: 300 }], [100, 80, { ancho: 100, alto: 80 }], [2000, 10, { ancho: 360, alto: 56 }], [null, null, { ancho: 240, alto: 180 }], [0, 5, { ancho: 240, alto: 180 }],
  ])("el hueco de %s × %s", (a, b, sale) => expect(huecoDeFoto(a, b)).toEqual(sale));
});

describe("el nombre al guardar", () => {
  it.each([
    ["factura.pdf", "application/pdf", "factura.pdf"], ["FOTO.JPEG", "image/jpeg", "FOTO.JPEG"], ["a.heif", "image/heic", "a.heif"],
    ["pagina.html", "text/plain", "pagina.html.txt"], ["programa.exe", "application/pdf", "programa.exe.pdf"], ["../../x", "image/png", "x.png"], ["raro", "text/html", "raro.bin"],
  ])("%s (%s) → %s", (n, t, sale) => expect(nombreParaGuardar(n, t)).toBe(sale));
  it.each([["IMG_1.HEIC", "IMG_1.jpg"], ["foto.final.png", "foto.final.jpg"], ["sin", "sin.jpg"]])("%s como JPEG: %s", (a, b) => expect(comoJpg(a)).toBe(b));
});
