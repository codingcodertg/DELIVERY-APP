import { CLAVE_AQUI, CLAVE_ENCENDIDAS, CLAVE_VIVO, RUTA_PESTANAS, SIN_PESTANA, VIVO_MS } from "./estado";

/** ¿Esta ventana es una computadora con un navegador normal? Ni teléfonos ni tabletas, ni las apps de Windows y Android. */
export const EQUIPO_DE_PESTANAS =
  "function(w){var a=w.navigator.userAgent||'';" +
  "return !/\\b(RTGHub|RDZHub|RDZDeliveries)\\//.test(a)&&!/Android|iPhone|iPad|Mobile/.test(a)&&!(w.ttDesktop&&w.ttDesktop.isDesktop)" +
  "&&w.matchMedia('(min-width:1024px) and (hover:hover)').matches}";

/** Lo mismo, para el código de la página (el texto de arriba no se puede ejecutar aquí sin `eval`). Una prueba los compara. */
export function equipoConPestanas(w: { navigator: { userAgent: string }; ttDesktop?: { isDesktop?: boolean } | null; matchMedia(q: string): { matches: boolean } }): boolean {
  const a = w.navigator.userAgent || "";
  return !/\b(RTGHub|RDZHub|RDZDeliveries)\//.test(a) && !/Android|iPhone|iPad|Mobile/.test(a) && !w.ttDesktop?.isDesktop
    && w.matchMedia("(min-width:1024px) and (hover:hover)").matches;
}

/** Las claves de `sessionStorage` que dicen «esta pestaña ya…» (app-update, stale-chunk, fallas/cliente; una prueba las compara). */
export const MARCAS_DE_RECARGA = "^rdz\\.(soft-reload|chunk-reload|recarga-de-version|accion-no-encontrada-vista)$";

/**
 * El guion de antes de pintar, en el `<head>`. Va tal cual en la página, sin plantillas: por eso es un texto.
 *
 * - **Dentro de una pestaña nuestra:** un iframe tapado cree que se ve. Aquí la página se da por oculta cuando el marco la tapa,
 *   y así paran los mismos sondeos que en una pestaña de fondo del navegador. Y el mismo aviso del sistema desde dos
 *   pestañas lleva el mismo `tag`: el navegador enseña uno. Las marcas «esta pestaña ya se recargó» van aparte por pestaña: los
 *   iframes de una ventana comparten `sessionStorage`, y la primera que se actualizara dejaría sin actualizar a las demás.
 * - **Arriba del todo, con el interruptor puesto:** lleva al marco. Sin él, lee una clave y termina.
 */
export const GUION_DE_PESTANAS =
  "(function(){try{var w=window,d=document,f=null;try{f=w.frameElement}catch(x){}" +
  "if(f&&f.hasAttribute('data-pestana-web')){" +
  "var h=Object.getOwnPropertyDescriptor(Document.prototype,'hidden').get;" +
  "var no=function(){return f.getAttribute('data-oculta')==='1'||h.call(d)};" +
  "Object.defineProperty(d,'hidden',{configurable:true,get:no});" +
  "Object.defineProperty(d,'visibilityState',{configurable:true,get:function(){return no()?'hidden':'visible'}});" +
  "new MutationObserver(function(){d.dispatchEvent(new Event('visibilitychange',{bubbles:true}))}).observe(f,{attributes:true,attributeFilter:['data-oculta']});" +
  `var T=new RegExp(${JSON.stringify(MARCAS_DE_RECARGA)}),S=Storage.prototype,ss=w.sessionStorage;` +
  "['getItem','setItem','removeItem'].forEach(function(m){var g=S[m];S[m]=function(){var a=arguments;if(this===ss&&T.test(a[0]))a[0]+=':'+f.getAttribute('data-pestana-web');return g.apply(this,a)}});" +
  "if(w.Notification){var N=w.Notification;w.Notification=class extends N{constructor(t,o){super(t,Object.assign({tag:'rtg:'+t+'|'+((o&&o.body)||'')},o))}}}" +
  "return}" +
  "if(w.top!==w.self)return;" +
  `if(localStorage.getItem('${CLAVE_ENCENDIDAS}')!=='1')return;` +
  "var l=location;" +
  `if(new RegExp(${JSON.stringify(SIN_PESTANA)}).test(l.pathname)||l.pathname.indexOf('/api/')>=0||w.opener||!(${EQUIPO_DE_PESTANAS})(w))return;` +
  `if(sessionStorage.getItem('${CLAVE_AQUI}')!=='1'&&Date.now()-Number(localStorage.getItem('${CLAVE_VIVO}')||0)<${VIVO_MS})return;` +
  `l.replace('${RUTA_PESTANAS}?ir='+encodeURIComponent(l.pathname+l.search+l.hash))` +
  "}catch(e){}})();";
