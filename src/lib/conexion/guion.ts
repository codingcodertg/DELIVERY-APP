import { NUESTRA_CABECERA } from "./reglas";

/**
 * El guion de arranque, para `<head>` (2027-01-01). Hace dos cosas que no pueden esperar a que cargue la app:
 *
 *  1. `__rtgFranja(estado)`: la franja de conexión. Va arriba, empujando el contenido (no tapa nada), y no sale si la
 *     pantalla ya tiene su propio aviso (`.offline-banner` de Entregas, o algo con `data-aviso-sin-conexion`).
 *     Es una etiqueta propia y no un `div`: puede salir antes de que React arranque, y React tomaría un `div` por suyo.
 *  2. Los ficheros con los que ARRANCA la app. Si se corta la red mientras bajan, no hay React que enseñe un error: queda una
 *     página pintada que no responde. Aquí se quita la etiqueta que falló, se espera a que conteste el sitio y se pone otra.
 *     El orden da igual (webpack junta los trozos lleguen como lleguen). Quitarla importa: si se queda, webpack la encuentra,
 *     cree que sigue bajando y espera dos minutos.
 *     Un fichero a medias (llegó, pero no se puede leer) cuenta igual: se baja otra vez saltándose la copia guardada.
 *     Las etiquetas que pone webpack (`data-webpack`) no son de aquí: las reintenta `trozos.ts`.
 *
 * JavaScript plano y sin barras invertidas: va tal cual dentro de un `<script>`. Lo ejecuta `guion.test.ts`.
 */
export const CLAVE_DE_ARRANQUE = "rdz.arranque-sin-fichero";
export const GUION_DE_CONEXION = `(function(w,d){try{
if(w.__rtgFranja)return;
var TEXTOS={sin_internet:['No connection, retrying…','Sin conexión, reintentando…'],servidor:['iFloor is not answering, retrying…','iFloor no contesta, reintentando…'],vuelve:['Back online','Conexión recuperada']};
var barra=null,quita=null;
w.__rtgFranja=function(estado){
  clearTimeout(quita);
  if(!d.body)return;
  if(d.querySelector('.offline-banner,[data-aviso-sin-conexion]')){if(barra){barra.remove();barra=null;}return;}
  if(!barra){
    if(estado==='vuelve')return;
    barra=d.createElement('rtg-franja');barra.setAttribute('role','status');barra.setAttribute('data-franja-de-conexion','');
    d.body.insertBefore(barra,d.body.firstChild);
  }
  var es=d.documentElement.lang==='es';
  barra.textContent=TEXTOS[estado][es?1:0];
  barra.style.cssText='display:block;position:relative;z-index:1;padding:6px 16px;text-align:center;font:600 13px/1.4 system-ui,sans-serif;color:#fff;background:'+(estado==='vuelve'?'#1f7a4d':'#8a4b08');
  if(estado==='vuelve')quita=setTimeout(function(){if(barra){barra.remove();barra=null;}},2500);
};
var faltan=[],veces={},fallidos=0,reloj=null;
function contesta(si,no){
  var c=new AbortController(),t=setTimeout(function(){c.abort();},6000);
  fetch('/api/version',{cache:'no-store',credentials:'omit',signal:c.signal}).then(function(r){return r.status<500&&r.headers.get('${NUESTRA_CABECERA}')?{versions:1}:r.json();}).then(function(j){clearTimeout(t);if(j&&j.versions)si();else no();}).catch(function(){clearTimeout(t);no();});
}
function pon(x){
  fetch(x.url,{cache:'reload'}).then(function(r){
    if(r.status===404){
      var k='${CLAVE_DE_ARRANQUE}',antes=Number(sessionStorage.getItem(k)||0);
      if(Date.now()-antes>600000){sessionStorage.setItem(k,String(Date.now()));w.location.reload();}
      return;
    }
    if(!r.ok)throw 0;
    return r.arrayBuffer().then(function(){
      var n=d.createElement(x.css?'link':'script');
      if(x.css){n.rel='stylesheet';n.href=x.url;}else{n.async=true;n.src=x.url;}
      d.head.appendChild(n);
    });
  }).catch(function(){falta(x);});
}
function prueba(){
  clearTimeout(reloj);reloj=null;
  contesta(function(){
    if(fallidos)w.__rtgFranja('vuelve');
    fallidos=0;var l=faltan;faltan=[];l.forEach(pon);
  },function(){
    fallidos++;w.__rtgFranja('sin_internet');
    reloj=setTimeout(prueba,Math.min(15000,1000*Math.pow(2,fallidos)));
  });
}
function falta(x){
  veces[x.url]=(veces[x.url]||0)+1;
  if(veces[x.url]>5)return;
  faltan.push(x);
  if(!reloj)reloj=setTimeout(prueba,300*veces[x.url]);
}
w.addEventListener('error',function(ev){
  var e=ev.target;
  if(e===w&&ev.error&&ev.error.name==='SyntaxError'&&String(ev.filename).indexOf('/_next/static/')>0){
    var todos=d.getElementsByTagName('script');
    for(var i=0;i<todos.length;i++)if(todos[i].src===ev.filename&&!todos[i].hasAttribute('data-webpack')){e=todos[i];break;}
  }
  if(!e||!e.tagName||e.hasAttribute('data-webpack'))return;
  var css=e.tagName==='LINK'&&e.rel==='stylesheet',url=e.tagName==='SCRIPT'?e.src:css?e.href:'';
  if(!url||url.indexOf('/_next/static/')<0)return;
  if(!css)e.remove();
  falta({url:url,css:css});
},true);
w.addEventListener('online',function(){if(reloj)prueba();});
}catch(e){}})(window,document);`;
