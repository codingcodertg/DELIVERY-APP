// Next lo ejecuta en el navegador ANTES de arrancar React: el sitio para que un corte al bajar la app se reintente solo.
import { instalaLaRecuperacion } from "@/lib/conexion/trozos";

declare const __webpack_require__: Parameters<typeof instalaLaRecuperacion>[0];

instalaLaRecuperacion(typeof __webpack_require__ === "undefined" ? null : __webpack_require__);
