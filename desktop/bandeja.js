// 1.7.7: iFloor sigue avisando con la ventana cerrada. La X la esconde junto al reloj (la bandeja) y con Windows arranca ya
// escondida. Aquí va la lógica, sin Electron, para poder probarla; main.js pone la ventana, el icono y los diálogos.

/** Con este argumento la app abre sin ventana: lo ponen el arranque de Windows y la actualización hecha estando escondida. */
const OCULTA = "--oculta";

/** El hub no tiene preload: para sacar la ventana al frente al tocar un aviso, la página pide abrir una ventana con este
 *  nombre. No se abre ninguna y no viaja nada más. Es el mismo texto de src/lib/avisos-escritorio/oyente.ts. */
const AL_FRENTE = "rtg-al-frente";

/** El instalador reabre la app con «--updated» y sin nada nuestro: si se actualizó escondida, lo dice este apunte. */
const RECIEN_MS = 10 * 60_000;
function naceOculta(argv, apunte = null, ahora = Date.now()) {
  if (argv.includes(OCULTA)) return true;
  const hace = ahora - Number(apunte && apunte.cuando);
  return argv.includes("--updated") && hace >= 0 && hace < RECIEN_MS;
}

/**
 * Qué hace la X. `cronometro`: Time Tracker está abierto. Antes cerrar lo paraba; escondida seguiría contando horas, así que
 * se pregunta cada vez. Si no hay icono en la bandeja no se esconde nada: nadie podría volver a abrirla.
 */
function alCerrar({ hayBandeja, saliendo, cronometro = false, explicado = false }) {
  if (saliendo || !hayBandeja) return "cerrar";
  if (cronometro) return "preguntar";
  return explicado ? "ocultar" : "explicar";
}

/**
 * El arranque del instalador propio se prendió antes sin argumentos. Devuelve lo que hay que volver a escribir para que
 * abra escondida, con el MISMO nombre y el mismo encendido o apagado: a quien lo apagó no se le vuelve a prender, y a quien
 * lo quitó no se le pone. `items`: app.getLoginItemSettings().launchItems, que ya son solo los de este programa.
 */
function arranquesPorArreglar(items) {
  return (items || [])
    .filter((x) => x && x.scope === "user" && x.name && !(x.args || []).includes(OCULTA))
    .map((x) => ({ openAtLogin: true, name: x.name, enabled: x.enabled !== false, args: [OCULTA] }));
}

function textos(idioma) {
  const es = /^es\b/i.test(String(idioma || ""));
  return es ? {
    abrir: "Abrir", salir: "Salir del todo",
    pista: "iFloor", pistaSinSesion: "iFloor: entra para recibir avisos",
    explica: { title: "iFloor sigue abierto", message: "iFloor se queda junto al reloj para seguir avisándote.", detail: "Para cerrarlo, haz clic derecho en su icono y elige «Salir del todo».", buttons: ["Entendido", "Salir del todo"] },
    cronometro: { title: "Time Tracker está abierto", message: "Si iFloor se queda junto al reloj, el cronómetro sigue contando.", detail: "", buttons: ["Dejarlo abierto", "Salir del todo", "Cancelar"] },
    sinGuardar: { title: "Hay algo sin guardar", message: "Si sales ahora, se pierde lo que no guardaste.", buttons: ["Quedarme", "Salir de todos modos"] },
    sinSesion: { title: "iFloor", body: "Entra a tu cuenta para recibir avisos." },
  } : {
    abrir: "Open", salir: "Quit iFloor",
    pista: "iFloor", pistaSinSesion: "iFloor: sign in to get notifications",
    explica: { title: "iFloor is still open", message: "iFloor stays next to the clock so it can keep notifying you.", detail: "To close it, right-click its icon and choose \"Quit iFloor\".", buttons: ["Got it", "Quit iFloor"] },
    cronometro: { title: "Time Tracker is open", message: "If iFloor stays next to the clock, the timer keeps counting.", detail: "", buttons: ["Keep it open", "Quit iFloor", "Cancel"] },
    sinGuardar: { title: "You have unsaved changes", message: "If you quit now, you lose what you did not save.", buttons: ["Stay", "Quit anyway"] },
    sinSesion: { title: "iFloor", body: "Sign in to get your notifications." },
  };
}

module.exports = { OCULTA, AL_FRENTE, RECIEN_MS, naceOculta, alCerrar, arranquesPorArreglar, textos };
