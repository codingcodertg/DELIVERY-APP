/*
 * 0.7.8: SOLO en la pestaña auxiliar (Messages → perfil de Sourcing en segundo plano). Corre en el mundo de la página
 * (document_start) y hace que Indeed crea que la pestaña está visible y con foco, para que su descarga salga sin
 * mostrar la pestaña. La pestaña se reconoce por #rtg-aux en la URL que abre la extensión (guardado en sessionStorage
 * para las redirecciones del mismo origen). En cualquier otra pestaña no hace nada.
 */
(function () {
  try {
    const MARCA = "rtg-aux";
    let es = false;
    try { es = (location.hash === "#" + MARCA || location.hash.startsWith("#" + MARCA + ".")) || sessionStorage.getItem("__rtgAux") === "1"; } catch { /* nada */ }
    if (!es) return;
    try { sessionStorage.setItem("__rtgAux", "1"); } catch { /* nada */ }
    const def = (obj, prop, valor) => { try { Object.defineProperty(obj, prop, { configurable: true, get: () => valor }); } catch { /* nada */ } };
    def(Document.prototype, "hidden", false);
    def(Document.prototype, "visibilityState", "visible");
    def(Document.prototype, "webkitHidden", false);
    def(Document.prototype, "webkitVisibilityState", "visible");
    try { Document.prototype.hasFocus = function () { return true; }; } catch { /* nada */ }
    const corta = (ev) => { ev.stopImmediatePropagation(); };
    for (const t of ["visibilitychange", "webkitvisibilitychange"]) {
      document.addEventListener(t, corta, true);
      window.addEventListener(t, corta, true);
    }
    window.addEventListener("blur", corta, true);
    document.documentElement && document.documentElement.setAttribute("data-rtg-aux", "1");
  } catch { /* nada */ }
})();
