// La invitación de la Posada 2026 de empleados (diseño del contratista, Axen; handoff del 17 dic 2026), TAL CUAL.
// Cambios contra el index.html del handoff: las metas OG apuntan a posada.rdztilegroup.com, el logo se pide de
// /posada/logo.png y el RSVP va a /api/posada/rsvp (antes web3forms, sin configurar). Se sirve completa desde
// src/app/posada/route.ts, fuera del layout del hub: ni marco, ni burbujas, ni CSS del hub.
// No lleva acentos graves ni dólar-llave: va dentro de un template literal.
export const HTML_DE_LA_INVITACION = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Posada 2026 · Rodriguez Tile Group</title>
<meta name="description" content="Rodriguez Tile Group te invita a nuestra Posada 2026 — Martes 22 de Diciembre, 7–9 PM en Pappadeaux Seafood Kitchen, Pharr. Confirma tu asistencia.">
<!-- Vista previa del link (Open Graph / Twitter) -->
<meta property="og:type" content="website">
<meta property="og:site_name" content="Rodriguez Tile Group">
<meta property="og:locale" content="es_MX">
<meta property="og:url" content="https://posada.rdztilegroup.com/">
<meta property="og:title" content="Posada 2026 · Rodriguez Tile Group">
<meta property="og:description" content="Martes 22 de Diciembre · 7–9 PM · Pappadeaux Seafood Kitchen, Pharr. Confirma tu asistencia.">
<meta property="og:image" content="https://posada.rdztilegroup.com/og.png">
<meta property="og:image:secure_url" content="https://posada.rdztilegroup.com/og.png">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Sobre de invitación — Posada 2026 de Rodriguez Tile Group">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Posada 2026 · Rodriguez Tile Group">
<meta name="twitter:description" content="Martes 22 de Diciembre · 7–9 PM · Pappadeaux Seafood Kitchen, Pharr. Confirma tu asistencia.">
<meta name="twitter:image" content="https://posada.rdztilegroup.com/og.png">
<meta name="theme-color" content="#731316">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,600;0,800;0,900;1,700&family=EB+Garamond:ital,wght@0,400;0,500;0,600;1,500&display=swap" rel="stylesheet">
<style>
  /* Posada de empleados 2026 — Rodriguez Tile Group. Celebrada en Pappadeaux (Pharr).
     Mismo mundo visual que la posada de clientes: mármol crema + rojo navideño + verde pino + oro. */
  :root{
    --cream:#ece4d2; --card:#f8f1e2; --ink:#2b2420; --soft:#6f655b;
    --red:#991d24; --red-deep:#731316; --green:#1b472b; --gold:#b68a22; --gold-soft:#e7d49a;
    --rule:rgba(43,36,32,.14);
    --disp:'Playfair Display',Georgia,serif; --body:'EB Garamond',Georgia,serif;
  }
  *{box-sizing:border-box}
  html,body{margin:0}
  body{
    font-family:var(--body); color:var(--ink); color-scheme:light;
    background:radial-gradient(130% 70% at 50% -8%, #f4eedf 0%, var(--cream) 58%, #ddd1b7 100%);
    min-height:100%; padding:22px 16px 40px; line-height:1.5; -webkit-font-smoothing:antialiased;
  }
  .wrap{max-width:500px;margin:0 auto}
  body.has-env .wrap{opacity:0;transform:scale(.93);transform-origin:50% 20%;transition:opacity .9s ease,transform .95s cubic-bezier(.22,1,.36,1);will-change:opacity,transform}
  body.has-env .wrap.reveal{opacity:1;transform:none}
  .card{
    position:relative; background:var(--card); border-radius:20px; overflow:hidden;
    border:1px solid rgba(192,152,47,.35);
    box-shadow:0 1px 0 rgba(255,255,255,.8) inset, 0 24px 60px -24px rgba(43,36,32,.45), 0 4px 14px rgba(43,36,32,.08);
  }

  /* ---- sobre (envelope) que se abre al tocar ---- */
  .env-scene{display:none;position:fixed;top:0;left:0;right:0;height:100dvh;z-index:20;flex-direction:column;align-items:center;justify-content:center;gap:30px;padding:20px;background:radial-gradient(120% 80% at 50% 28%, #2b0e0f 0%, #1a0708 70%, #120405 100%);perspective:1300px;cursor:pointer;overflow:hidden;transition:opacity .9s ease,transform .9s cubic-bezier(.4,0,.2,1);will-change:opacity,transform}
  body.has-env .env-scene{display:flex}
  .env-scene.gone{opacity:0;transform:scale(1.09);pointer-events:none}
  .env{position:relative;width:min(350px,82vw);height:min(233px,55vw);transform-style:preserve-3d;filter:drop-shadow(0 34px 44px rgba(0,0,0,.55))}
  .env-body{position:absolute;inset:0;border-radius:11px;background:linear-gradient(160deg,#851d1f,#641214);z-index:0}
  .letter{position:absolute;left:6%;right:6%;top:6%;height:92%;background:linear-gradient(180deg,#fffdf8,#f5eede);border-radius:7px;box-shadow:0 8px 18px rgba(0,0,0,.25);z-index:1;transform:translateY(0);transition:transform .9s cubic-bezier(.22,1,.36,1);will-change:transform;display:flex;flex-direction:column;align-items:center;gap:7px;padding-top:14%}
  .letter img{width:56%;height:auto}
  .letter .lt{font-family:var(--disp);color:var(--red);font-weight:800;font-size:23px;line-height:1;text-align:center}
  .letter .lt i{display:block;color:var(--green);font-style:italic;font-weight:700;font-size:20px;margin-top:2px}
  /* frente OPACO (esconde la carta cuando está cerrado) */
  .pocket{position:absolute;inset:0;z-index:2;border-radius:11px;overflow:hidden;pointer-events:none;background:linear-gradient(160deg,#951f23,#731316)}
  .pocket::before{content:"";position:absolute;inset:0;background:linear-gradient(0deg,#8c1d20,#6c1215);clip-path:polygon(0 100%,50% 30%,100% 100%)}
  .pocket::after{content:"";position:absolute;inset:0;background:rgba(0,0,0,.12);clip-path:polygon(0 0,50% 56%,100% 0)}
  .flap{position:absolute;left:0;top:0;width:100%;height:62%;background:linear-gradient(160deg,#9e2327,#7a1518);clip-path:polygon(0 0,100% 0,50% 100%);transform-origin:top center;transform:rotateX(0deg);transition:transform .85s cubic-bezier(.34,0,.16,1);z-index:3;border-radius:11px 11px 0 0;backface-visibility:hidden;will-change:transform}
  .seal{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:4;width:62px;height:62px;border-radius:50%;background:radial-gradient(circle at 38% 34%,#d8b457,#9c7b2a);display:grid;place-items:center;box-shadow:0 3px 9px rgba(0,0,0,.45),inset 0 1px 2px rgba(255,255,255,.4);transition:opacity .35s ease,transform .35s ease}
  .seal span{font-family:var(--disp);font-weight:800;color:#601315;font-size:19px}
  .env.open .flap{transform:rotateX(-166deg);z-index:0}
  .env.open .seal{opacity:0;transform:translate(-50%,-50%) scale(.4)}
  .env.open .letter{transform:translateY(-24%) scale(1.03)}
  .open-hint{color:#f3e3b0;font-family:var(--body);font-size:18px;font-style:italic;letter-spacing:.02em;animation:pulse 1.9s ease-in-out infinite;transition:opacity .4s}
  @keyframes pulse{0%,100%{opacity:.55;transform:translateY(0)}50%{opacity:1;transform:translateY(-3px)}}
  @media (prefers-reduced-motion:reduce){ .flap,.letter,.seal,.open-hint,.env-scene{transition:none;animation:none} }
  @media (prefers-reduced-motion:reduce){ .card{animation:none!important} }
  .lights{display:block;width:100%;height:30px}
  .inner{padding:4px 26px 30px}

  .logo-img{display:block;margin:16px auto 0;width:min(250px,64%);height:auto}

  .eyebrow{text-align:center;color:var(--gold);font-weight:600;letter-spacing:.3em;text-transform:uppercase;font-size:11px;margin:20px 0 2px}
  h1{font-family:var(--disp);text-align:center;line-height:.92;margin:0;font-weight:800;letter-spacing:.01em}
  h1 .p{display:block;color:var(--red);font-size:clamp(56px,17vw,80px)}
  h1 .n{display:block;color:var(--green);font-style:italic;font-weight:700;font-size:clamp(48px,15vw,70px);margin-top:-2px}
  .invite{display:flex;align-items:center;justify-content:center;gap:12px;margin:16px 0 2px}
  .holly{width:30px;height:16px;flex:none}
  .ln{height:1px;width:46px;background:linear-gradient(90deg,transparent,var(--gold))}
  .ln.r{background:linear-gradient(90deg,var(--gold),transparent)}
  .sub-invite{text-align:center;font-style:italic;color:var(--red-deep);font-size:18px;margin:8px 0 0}
  .sub-invite .anio{display:block;color:var(--green);font-family:var(--disp);font-style:italic;font-weight:700;font-size:clamp(40px,12vw,56px);line-height:1;margin-top:4px}

  .feats{list-style:none;padding:0;margin:26px auto 4px;max-width:330px;display:flex;flex-direction:column}
  .feat{display:flex;align-items:center;gap:16px;padding:13px 2px;border-top:1px solid var(--rule)}
  .feat:last-child{border-bottom:1px solid var(--rule)}
  .feat svg{width:30px;height:30px;color:var(--red);flex:none}
  .feat b{font-family:var(--disp);font-weight:600;font-size:19px;color:var(--ink);line-height:1.12}

  /* ---- venue (Pappadeaux) ---- */
  .venue{margin:30px 0 6px;background:linear-gradient(180deg,#911c21,#6c1316);color:#fff5e9;border-radius:16px;padding:22px 20px 20px;border:1.5px solid var(--gold-soft);box-shadow:0 10px 26px -14px rgba(108,19,22,.85)}
  .venue .host{font-size:10.5px;letter-spacing:.2em;text-transform:uppercase;color:var(--gold-soft);text-align:center;font-weight:600;margin-bottom:12px}
  .venue .pdx{display:block;width:min(230px,74%);height:auto;margin:0 auto 4px;color:#fff5e9}
  .venue .rows{margin-top:16px;display:flex;flex-direction:column;gap:12px}
  .vrow{display:flex;align-items:baseline;gap:12px;border-top:1px solid rgba(231,212,154,.28);padding-top:11px}
  .vrow:first-child{border-top:none;padding-top:0}
  .vrow .lab{font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--gold-soft);font-weight:600;width:74px;flex:none}
  .vrow .val{font-size:16px;font-weight:500;line-height:1.25}
  .vrow .val.big{font-family:var(--disp);font-style:italic;font-size:20px;color:#fff}
  .maps{display:flex;align-items:center;justify-content:center;gap:9px;margin-top:18px;background:rgba(255,245,233,.12);border:1px solid var(--gold-soft);color:#fff5e9;text-decoration:none;font-family:var(--body);font-weight:600;font-size:16px;padding:12px;border-radius:11px}
  .maps svg{width:19px;height:19px}

  .rsvp{margin:32px -4px 0;background:linear-gradient(180deg,#fbfaf4,#f3ecdc);border:1px solid rgba(192,152,47,.4);border-radius:16px;padding:22px 20px}
  .rsvp h2{font-family:var(--disp);text-align:center;color:var(--green);font-size:26px;margin:0 0 2px;font-weight:800}
  .rsvp .sub{text-align:center;color:var(--soft);font-size:15px;margin:0 0 18px}
  label.fl{display:block;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--soft);font-weight:600;margin:0 0 6px}
  .field{margin-bottom:16px}
  input[type=text]{width:100%;font-family:var(--body);font-size:17px;padding:12px 14px;border:1px solid var(--rule);border-radius:10px;background:#fff;color:var(--ink)}
  input[type=text]:focus{outline:2px solid var(--gold);outline-offset:1px;border-color:var(--gold)}
  .suc{display:flex;gap:10px}
  .suc button{flex:1;font-family:var(--body);font-size:16px;font-weight:600;padding:12px 8px;border-radius:10px;border:1.5px solid var(--rule);background:#fff;color:var(--ink);cursor:pointer;line-height:1.15;transition:.15s}
  .suc button small{display:block;font-size:12px;color:var(--soft);font-weight:400;margin-top:2px}
  .suc button[aria-pressed=true]{background:var(--green);border-color:var(--green);color:#fff}
  .suc button[aria-pressed=true] small{color:var(--gold-soft)}
  .suc button.no[aria-pressed=true]{background:var(--red-deep);border-color:var(--red-deep)}
  .counts{display:flex;gap:12px}
  .counts.hide{display:none}
  .counter{flex:1}
  .stepper{display:flex;align-items:center;justify-content:space-between;border:1px solid var(--rule);border-radius:10px;background:#fff;padding:5px 8px}
  .stepper button{width:38px;height:38px;border:none;background:var(--cream);color:var(--red);font-size:24px;line-height:1;border-radius:8px;cursor:pointer;font-family:var(--body)}
  .stepper button:active{transform:scale(.94)}
  .stepper .num{font-family:var(--disp);font-size:24px;font-weight:700;min-width:28px;text-align:center}
  .go{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;margin-top:20px;background:linear-gradient(180deg,#237a46,#1f4d30);color:#fff;font-family:var(--disp);font-weight:700;font-size:19px;padding:15px;border:none;border-radius:12px;cursor:pointer;box-shadow:0 10px 24px -12px rgba(31,77,48,.9)}
  .go:active{transform:translateY(1px)}
  .go svg{width:22px;height:22px}
  .err{color:var(--red);font-size:14px;margin-top:8px;min-height:1px;text-align:center}
  .done{display:none;text-align:center;padding:10px 4px}
  .done.show{display:block}
  .done .big{font-family:var(--disp);color:var(--green);font-size:30px;font-weight:800;margin:6px 0 4px}
  .done p{color:var(--ink);font-size:17px;margin:0}
  .done .tree{font-size:40px}
  .foot{text-align:center;color:var(--soft);font-size:14px;margin:22px 4px 0;font-style:italic}
  .snow{position:fixed;inset:0;pointer-events:none;z-index:5}
</style>
</head>
<body>
<canvas class="snow" id="snow" aria-hidden="true"></canvas>

<div class="env-scene" id="envScene">
  <div class="env" role="button" tabindex="0" aria-label="Abrir invitación">
    <div class="env-body"></div>
    <div class="letter"><img src="/posada/logo.png" alt=""><div class="lt">Posada<i>2026</i></div></div>
    <div class="pocket"></div>
    <div class="flap"></div>
    <div class="seal"><span>RTG</span></div>
  </div>
  <div class="open-hint">Toca para abrir ✨</div>
</div>

<div class="wrap">
  <div class="card">
    <svg class="lights" viewBox="0 0 500 30" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 6 Q62 26 125 6 T250 6 T375 6 T500 6" fill="none" stroke="#b9962f" stroke-width="1.4"/>
      <g fill="#f2cf52"><circle cx="31" cy="17" r="4"/><circle cx="94" cy="17" r="4"/><circle cx="156" cy="17" r="4"/><circle cx="219" cy="17" r="4"/><circle cx="281" cy="17" r="4"/><circle cx="344" cy="17" r="4"/><circle cx="406" cy="17" r="4"/><circle cx="469" cy="17" r="4"/></g>
    </svg>

    <div class="inner">
      <img class="logo-img" src="/posada/logo.png" alt="Rodriguez Tile Group">

      <div class="eyebrow">Rodriguez Tile Group te invita a nuestra</div>
      <h1><span class="p">Posada</span></h1>
      <div class="invite">
        <span class="ln"></span>
        <svg class="holly" viewBox="0 0 40 22" aria-hidden="true">
          <path d="M20 4 C14 6 11 12 20 18 C29 12 26 6 20 4Z" fill="#1f4d30"/>
          <path d="M8 8 C5 11 6 16 12 16 C14 11 12 9 8 8Z" fill="#256b3f"/>
          <path d="M32 8 C35 11 34 16 28 16 C26 11 28 9 32 8Z" fill="#256b3f"/>
          <circle cx="18" cy="19" r="2.1" fill="#c0392b"/><circle cx="22" cy="19" r="2.1" fill="#9e2325"/><circle cx="20" cy="16" r="2.1" fill="#c0392b"/>
        </svg>
        <span class="ln r"></span>
      </div>
      <p class="sub-invite">Celebremos juntos el cierre de este gran año 2026 🥂</p>

      <div class="venue">
        <div class="host">Celebrado en</div>
        <svg class="pdx" viewBox="0 0 180 41.207" role="img" aria-label="Pappadeaux Seafood Kitchen"><defs><clipPath id="pdxclip"><path fill="currentColor" d="M0 0h180v41.207H0z"></path></clipPath></defs><g fill="currentColor" clip-path="url(#pdxclip)"><path d="M15.885 7.762c-.05 4.992-4.444 8.351-9.168 8.608a14 14 0 0 1-1.463-.023v9.369a6.33 6.33 0 0 0 .859 3.583c-.649.013-1.515.1-2.435.2l-1.245.132c-.92.1-1.785.191-2.434.317a7.47 7.47 0 0 0 .866-3.826V3.68A6.8 6.8 0 0 0 0-.001a17 17 0 0 0 1.79.059 173 173 0 0 0 4.774-.059c4.595-.1 9.371 2.722 9.321 7.758m-4.175.21a4.59 4.59 0 0 0-4.823-4.84l-1.627.018V13.26a12 12 0 0 0 1.35.039 5.206 5.206 0 0 0 5.1-5.331"></path><path d="M33.38 26.973c-1.085.074-2.169.1-3.2.177-1.085.079-2.169.209-3.253.292a2.02 2.02 0 0 0 .653-1.538 6 6 0 0 0-.161-1.229l-.645-3.088-.054-.2c-2.429.145-3.643.221-6.071.381l-.055.206-.655 3.239a6.3 6.3 0 0 0-.165 1.231 1.53 1.53 0 0 0 .811 1.5c-1.029.087-2.113.129-3.142.22s-2.058.235-3.142.334a6.85 6.85 0 0 0 1.738-3.5q2.524-10.794 5.126-21.57a13 13 0 0 0 .274-2.061 2.1 2.1 0 0 0-.43-1.364c.922.051 1.736.05 2.658.05h.488c.922 0 1.736 0 2.658-.05a2.04 2.04 0 0 0-.436 1.344 17 17 0 0 0 .214 1.842q2.64 10.6 5.33 21.19a5.57 5.57 0 0 0 1.459 2.6M23.71 6.726c-.111 1.507-.657 3.338-2.35 11.716 1.865-.1 2.8-.153 4.662-.248-1.72-8.333-2.206-9.964-2.312-11.467"></path><path d="M50.903 7.1c-.054 4.793-4.786 7.584-9.184 7.7-.485.013-.976-.016-1.464-.047l-.017 8.458a5.4 5.4 0 0 0 .862 3.264c-.651-.009-1.519.043-2.441.1l-1.248.078c-.922.059-1.79.116-2.441.208a6 6 0 0 0 .874-3.408l.039-20.152a5.6 5.6 0 0 0-.862-3.3c.434.049 1.085.048 1.79.048 2.061 0 3.4-.015 4.774-.048 4.262-.1 9.372 2.256 9.318 7.1m-4.178.152c0-2.228-1.565-4.447-4.82-4.427l-1.628.01-.018 9.131a13 13 0 0 0 1.356.059c3.255-.087 5.1-2.357 5.109-4.774"></path><path d="M68.451 6.927c-.005 4.356-4.08 7.3-9.182 7.407-.489.01-.977-.026-1.465-.061l-.013 8.18a5.15 5.15 0 0 0 .864 3.174c-.652-.022-1.52.012-2.443.05l-1.249.052c-.923.039-1.792.078-2.443.154a5.55 5.55 0 0 0 .874-3.269l.035-19.426a5.23 5.23 0 0 0-.863-3.183c.434.047 1.085.047 1.79.047 2.061 0 3.363-.047 4.774-.047 6.618 0 9.327 3.393 9.322 6.924m-4.178.125c0-2.165-1.568-4.326-4.823-4.313l-1.628.007-.014 8.831a13 13 0 0 0 1.357.069c3.256-.056 5.1-2.245 5.108-4.594"></path><path d="M85.99 25.04c-1.086.005-2.173-.033-3.205-.024-1.086.01-2.173.067-3.259.08a1.67 1.67 0 0 0 .653-1.371 5.3 5.3 0 0 0-.162-1.134l-.65-2.857-.054-.181c-2.433.024-3.649.04-6.082.079l-.055.183-.654 2.888a5 5 0 0 0-.164 1.1 1.445 1.445 0 0 0 .813 1.4c-1.032.021-2.118 0-3.15.024s-2.064.1-3.15.128a5.5 5.5 0 0 0 1.741-3.027q2.554-9.613 5.123-19.221a10.7 10.7 0 0 0 .273-1.871 1.77 1.77 0 0 0-.433-1.232c.922.046 1.736.046 2.658.046h.488c.922 0 1.736 0 2.658-.046a1.76 1.76 0 0 0-.435 1.228 14 14 0 0 0 .216 1.682q2.677 9.821 5.365 19.64a5.5 5.5 0 0 0 1.466 2.487m-9.71-18.935c-.11 1.367-.653 3.045-2.343 10.549 1.868-.024 2.8-.034 4.669-.051-1.732-7.67-2.219-9.132-2.326-10.5"></path><path d="M104.69 12.446c.14 6.246-3.5 12.5-10.366 12.551-1.717-.008-2.575-.008-4.292-.008h-.054c-.924 0-1.793 0-2.445.049a5.16 5.16 0 0 0 .869-3.131V3.09a4.95 4.95 0 0 0-.868-3.084c1.031.046 1.844.046 2.767.046h3.254c7.315-.025 10.98 5.629 11.132 12.4m-4.4.149c.081-4.008-.969-9.9-6.191-9.915h-1.3v19.635l1.576.006c3.857.018 5.787-3.407 5.915-9.726"></path><path d="m120.405 20.398-.48 5.127a699 699 0 0 0-10.536-.314c-.923-.022-1.793-.04-2.444-.008a5.06 5.06 0 0 0 .866-3.134l-.019-18.96a5.02 5.02 0 0 0-.871-3.107c.271 0 .542.046.868.046h12.146l.116 4.494a3.86 3.86 0 0 0-3.312-1.45l-4.557-.016c0 2.368 0 3.551.007 5.919 1.791.017 2.987.033 3.907-.006a5.1 5.1 0 0 0 2.5-.71c-.054.554-.049 3.883.007 4.439a6.2 6.2 0 0 0-2.715-.782c-.92-.063-2.063-.076-3.691-.1l.013 10.461c1.108.026 1.662.04 2.769.07 2.335.062 4.4-.148 5.427-1.972"></path><path d="M140.747 26.59c-1.084-.067-2.17-.179-3.2-.239-1.085-.062-2.17-.075-3.256-.134a1.65 1.65 0 0 0 .649-1.391 6 6 0 0 0-.165-1.2l-.657-3.022-.055-.192c-2.431-.1-3.647-.148-6.079-.235l-.054.186-.646 2.929a5.2 5.2 0 0 0-.161 1.118 1.61 1.61 0 0 0 .817 1.489c-1.031-.047-2.118-.142-3.149-.185s-2.063-.038-3.149-.08a5.1 5.1 0 0 0 1.732-2.958q2.549-9.734 5.065-19.479a11.4 11.4 0 0 0 .267-1.925 1.86 1.86 0 0 0-.436-1.269c.922.047 1.736.047 2.658.047h.488c.922 0 1.736 0 2.658-.047a1.88 1.88 0 0 0-.431 1.281 15 15 0 0 0 .22 1.756q2.727 10.4 5.412 20.821a6.45 6.45 0 0 0 1.47 2.729m-9.75-20.264c-.106 1.414-.645 3.173-2.313 10.825 1.867.058 2.8.089 4.667.153-1.752-8.071-2.243-9.562-2.354-10.979"></path><path d="M159.001.003a5.98 5.98 0 0 0-.863 3.43l.025 15.789a7.552 7.552 0 0 1-8.279 8.178 8.557 8.557 0 0 1-8.044-9l-.029-15.115a5.54 5.54 0 0 0-.874-3.284c1.031.048 1.845.048 2.767.048h.6c.922 0 1.736 0 2.766-.048a5.63 5.63 0 0 0-.861 3.319l.03 15.864c.006 3.026 1.365 4.766 3.859 4.927s3.9-1.434 3.9-4.524l-.028-16.2a5.85 5.85 0 0 0-.874-3.389c1.031.05 1.844.05 2.767.05h.38c.922 0 1.736 0 2.767-.05"></path><path d="M180.001 29.893a668 668 0 0 0-7.033-.739 1.71 1.71 0 0 0 .594-1.424 5.9 5.9 0 0 0-.381-1.943 786 786 0 0 0-3.364-8.145c-1.276 3.211-1.913 4.8-3.188 7.945a4.6 4.6 0 0 0-.215 1.431 2.02 2.02 0 0 0 .6 1.557c-2.6-.243-3.9-.36-6.5-.582a4.5 4.5 0 0 0 1.73-2.046q2.585-6.39 5.1-12.811a1021 1021 0 0 0-3.935-10.058 6.6 6.6 0 0 0-2.176-3.024h7.052a1.88 1.88 0 0 0-.6 1.507 5 5 0 0 0 .382 1.823c.835 2.445 1.251 3.676 2.086 6.155a769 769 0 0 0 2.9-6.468 5.7 5.7 0 0 0 .271-1.48 1.93 1.93 0 0 0-.6-1.537h6.509c-1.194.865-1.682 2.1-2.332 3.647a819 819 0 0 1-4.691 10.283q2.892 6.278 5.672 12.609a8.6 8.6 0 0 0 2.11 3.3"></path><path d="M38.582 37.447c-.983-.353-1.488-.488-1.488-.933 0-.311.278-.555.807-.555a1.247 1.247 0 0 1 1.366 1.021h1a2.06 2.06 0 0 0-2.362-1.9c-1.387 0-2.261.732-2.261 1.69 0 1.085.521 1.438 1.951 1.959 1.076.395 1.412.547 1.412.975 0 .37-.26.63-1.043.63a1.376 1.376 0 0 1-1.538-1.236h-1.009a2.383 2.383 0 0 0 2.648 2.1c2.085 0 2.4-1.118 2.4-1.816 0-.95-.445-1.429-1.883-1.942"></path><path d="M44.644 38.674h2.438v-1.042h-2.438V36.27h3.287v-1.068h-4.726v5.885h4.8v-1.07h-3.363Z"></path><path d="m52.463 35.209-2.308 5.876h1.288l.4-1.082h2.145l.4 1.082h1.5l-2.154-5.881Zm-.286 3.9.707-1.9h.07l.7 1.9Z"></path><path d="M58.334 41.088h1.437v-2.329h2.354v-1.042h-2.354v-1.446h3.372v-1.068h-4.809Z"></path><path d="M67.852 35.086a3.06 3.06 0 1 0 3.053 3.063 2.863 2.863 0 0 0-3.053-3.063m0 5.113c-.885 0-1.5-.538-1.5-2.051s.614-2.051 1.5-2.051 1.5.538 1.5 2.051-.618 2.051-1.5 2.051"></path><path d="M75.798 35.086a3.06 3.06 0 1 0 3.053 3.063 2.863 2.863 0 0 0-3.053-3.063m0 5.113c-.881 0-1.494-.538-1.494-2.051s.613-2.051 1.494-2.051 1.5.538 1.5 2.051-.614 2.051-1.5 2.051"></path><path d="M83.66 35.2h-2.6v5.886h2.515a2.727 2.727 0 0 0 3.021-2.941A2.7 2.7 0 0 0 83.66 35.2m-.234 4.818h-.927v-3.751h1.026c.9 0 1.517.412 1.517 1.878 0 1.587-.866 1.873-1.615 1.873"></path><path d="M100.502 36.269h1.5v3.751h-1.5v1.069h4.435V40.02h-1.5v-3.751h1.5v-1.064h-4.435Z"></path><path d="M98.046 35.202h-1.529l-2.093 2.522v-2.522h-1.438v5.885h1.438v-1.723l.614-.7 1.665 2.421h1.556l-2.4-3.38Z"></path><path d="M143.331 35.209v3.615h-.168l-1.95-3.615h-1.982v5.885h1.261v-3.951h.168l2.144 3.951h1.782v-5.885Z"></path><path d="M118.058 40.198c-.832 0-1.547-.538-1.547-2.051 0-1.5.706-2.051 1.488-2.051a1.357 1.357 0 0 1 1.462 1.328h1.144a2.41 2.41 0 0 0-2.606-2.337 3.06 3.06 0 0 0-.033 6.12 2.43 2.43 0 0 0 2.665-2.387h-1.149a1.37 1.37 0 0 1-1.429 1.378"></path><path d="M107.488 36.273h2.026v4.817h1.438v-4.817h2.026v-1.064h-5.49Z"></path><path d="M133.128 38.676h2.438v-1.042h-2.438v-1.362h3.29v-1.064h-4.724v5.884h4.8v-1.067h-3.366Z"></path><path d="M127.199 37.44h-2.43v-2.232h-1.437v5.884h1.437v-2.584h2.43v2.581h1.437v-5.881h-1.437Z"></path></g></svg>
        <div class="rows">
          <div class="vrow"><span class="lab">Fecha</span><span class="val big">Martes 22 de diciembre</span></div>
          <div class="vrow"><span class="lab">Horario</span><span class="val">7:00 – 9:00 PM</span></div>
          <div class="vrow"><span class="lab">Lugar</span><span class="val">Pappadeaux Seafood Kitchen</span></div>
          <div class="vrow"><span class="lab">Dirección</span><span class="val">1610 W. Expressway 83, Pharr, TX 78577</span></div>
        </div>
        <a class="maps" href="https://www.google.com/maps/search/?api=1&query=Pappadeaux%20Seafood%20Kitchen%201610%20W.%20Expressway%2083%20Pharr%20TX%2078577" target="_blank" rel="noopener">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>
          Cómo llegar
        </a>
      </div>

      <div class="rsvp">
        <h2>Confirma tu asistencia</h2>
        <p class="sub">Dinos si nos acompañas para apartar tu lugar 🎄</p>

        <!-- Las confirmaciones se guardan en RTG Hub (POST /api/posada/rsvp). -->
        <form id="rsvpForm">
          <p hidden aria-hidden="true"><label>No llenar: <input id="hp" tabindex="-1" autocomplete="off"></label></p>

          <div class="field">
            <label class="fl" for="nombre">Tu nombre</label>
            <input type="text" id="nombre" name="nombre" placeholder="Nombre y apellido" autocomplete="name">
          </div>

          <div class="field">
            <label class="fl">¿Vas a ir?</label>
            <div class="suc" id="suc">
              <button type="button" data-asiste="Sí" aria-pressed="true">Sí, ahí estaré</button>
              <button type="button" class="no" data-asiste="No" aria-pressed="false">No podré ir</button>
            </div>
          </div>

          <button type="submit" class="go">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>
            Confirmar asistencia
          </button>
          <div class="err" id="err"></div>
        </form>

        <div class="done" id="done">
          <div class="tree">🎄</div>
          <div class="big">¡Confirmado!</div>
          <p id="doneMsg"></p>
        </div>
      </div>

      <p class="foot">¡Nos vemos en la posada! · Rodriguez Tile Group</p>
    </div>
  </div>
</div>

<script>
  var $ = function(id){ return document.getElementById(id); };

  // ---- Sobre que se abre ----
  (function(){
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var scene = $('envScene');
    if(reduced || !scene){ document.querySelector('.wrap').classList.add('reveal'); return; }
    document.body.classList.add('has-env');
    var env = scene.querySelector('.env');
    function open(){
      if(env.classList.contains('open')) return;
      env.classList.add('open');
      scene.querySelector('.open-hint').style.opacity = '0';
      setTimeout(function(){ document.querySelector('.wrap').classList.add('reveal'); scene.classList.add('gone'); }, 600);
      setTimeout(function(){ scene.remove(); }, 1650);
    }
    scene.addEventListener('click', open);
    scene.addEventListener('keydown', function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); open(); } });
  })();

  // RSVP: se guarda en RTG Hub (tabla public.posada_rsvp) por POST /api/posada/rsvp. Si el servidor no confirma,
  // el formulario lo dice y deja intentar otra vez: nunca enseña «¡Confirmado!» sin que se haya guardado.
  var state = { asiste:'Sí' };

  document.querySelectorAll('#suc button').forEach(function(b){
    b.onclick = function(){
      document.querySelectorAll('#suc button').forEach(function(x){ x.setAttribute('aria-pressed','false'); });
      b.setAttribute('aria-pressed','true');
      state.asiste = b.dataset.asiste;
    };
  });

  $('rsvpForm').addEventListener('submit', function(e){
    e.preventDefault();
    var nombre = $('nombre').value.trim();
    if(!nombre){ $('err').textContent = 'Escribe tu nombre para confirmar.'; $('nombre').focus(); return; }
    $('err').textContent = '';

    var btn = e.target.querySelector('.go');
    var btnHTML = btn.innerHTML;
    btn.textContent = 'Enviando…'; btn.disabled = true;

    fetch('/api/posada/rsvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ nombre: nombre, asistencia: state.asiste === 'No' ? 'no' : 'si', hp: $('hp').value })
    })
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ if(r.ok && d && d.ok){ success(nombre); } else { throw new Error((d && d.error) || 'bad'); } }); })
      .catch(function(err){
        btn.disabled = false; btn.innerHTML = btnHTML;
        var avisos = {
          muchos: 'Demasiados intentos. Espera unos minutos e intenta de nuevo.',
          cerrado: 'Las confirmaciones ya cerraron: la posada fue el martes 22 de diciembre. ¡Gracias!',
          lleno: 'La lista ya no acepta más confirmaciones aquí. Avísale a tu gerente o a Recursos Humanos.'
        };
        $('err').textContent = avisos[err && err.message] || 'No se pudo registrar. Revisa tu internet e intenta de nuevo.';
      });
  });

  function success(nombre){
    $('rsvpForm').style.display = 'none';
    var msg = state.asiste === 'No'
      ? 'Gracias por avisar, ' + nombre + '. Te vamos a extrañar 🎄'
      : 'Gracias, ' + nombre + '. Te esperamos el martes 22 en Pappadeaux 🥂';
    $('doneMsg').textContent = msg;
    $('done').classList.add('show');
    $('done').scrollIntoView({behavior:'smooth', block:'center'});
  }

  (function(){
    if(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var c = $('snow'), x = c.getContext('2d'), W, H, flakes;
    function size(){ W = c.width = innerWidth; H = c.height = innerHeight;
      flakes = Array.from({length: Math.min(70, Math.floor(W/14))}, function(){
        return { x:Math.random()*W, y:Math.random()*H, r:Math.random()*2.2+0.6, s:Math.random()*0.6+0.2, d:Math.random()*Math.PI };
      });
    }
    size(); addEventListener('resize', size);
    (function loop(){
      x.clearRect(0,0,W,H); x.fillStyle='rgba(255,255,255,.9)';
      flakes.forEach(function(f){ f.y += f.s; f.x += Math.sin(f.d += 0.01)*0.4;
        if(f.y > H+4){ f.y = -4; f.x = Math.random()*W; }
        x.beginPath(); x.arc(f.x, f.y, f.r, 0, 7); x.fill(); });
      requestAnimationFrame(loop);
    })();
  })();
</script>
</body>
</html>
`;
