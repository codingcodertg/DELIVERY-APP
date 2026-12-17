// La 404 del dominio de la posada: todo lo que no es la invitación, sus ficheros o su API. Nunca el login ni el hub.
const HTML = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Posada 2026 · Rodriguez Tile Group</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#ece4d2;color:#2b2420;font-family:Georgia,serif;text-align:center;padding:24px}
h1{color:#991d24;font-size:28px;margin:0 0 8px}a{color:#1b472b;font-weight:600}</style></head>
<body><div><h1>Página no encontrada</h1><p>Esta dirección no existe.</p><p><a href="/">Ver la invitación de la Posada 2026</a></p></div></body></html>`;

function respuesta() {
  return new Response(HTML, { status: 404, headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex" } });
}

export const GET = respuesta;
export const HEAD = respuesta;
export const POST = respuesta;
