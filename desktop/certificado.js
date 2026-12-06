// Confianza en el certificado de firma de RTG (1.6.6).
//
// Los instaladores y actualizaciones se firman con un certificado propio de la compañía (autofirmado; la .pfx vive solo
// en rtg-secretos). Para que Windows los dé por válidos, esta PC tiene que confiar en su parte PÚBLICA (.cer), que va
// dentro de la app. Al abrir:
//   1. Se añade, sin preguntar, a CurrentUser\TrustedPublisher (Windows no pide nada para ese almacén).
//   2. UNA sola vez se intenta CurrentUser\Root: Windows enseña un aviso Sí/No. Se recuerda que se intentó (fichero en la
//      carpeta de datos) y no se vuelve a preguntar nunca, diga lo que diga la persona. Nada de esto frena la app.
// No se hace durante la actualización silenciosa: corre al abrir la app, unos segundos después de la ventana.
const path = require("node:path");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { X509Certificate } = require("node:crypto");

const HUELLA = "C2BF7ED83904BA267B9706BBECC9193FCD7D65DD";
const MARCA = "certificado-root-intentado.txt";
const EKU_FIRMA_DE_CODIGO = "1.3.6.1.5.5.7.3.3";

/** La .cer que va dentro tiene que ser LA nuestra (huella fijada) y servir solo para firmar código. */
function cerEsLaNuestra(buf) {
  const x = new X509Certificate(buf);
  const huella = x.fingerprint.replace(/:/g, "").toUpperCase();
  const eku = x.keyUsage || [];
  return huella === HUELLA && eku.length === 1 && eku[0] === EKU_FIRMA_DE_CODIGO;
}

function certutil(args) {
  return new Promise((resolve) => {
    execFile("certutil.exe", args, { windowsHide: true, timeout: 120_000 }, (err) => resolve(!err));
  });
}

/** Copia la .cer de dentro del paquete (asar, que certutil no sabe leer) a la carpeta de datos. */
function cerEnDisco(userData) {
  const destino = path.join(userData, "rtg-hub-codesign.cer");
  const buf = fs.readFileSync(path.join(__dirname, "build", "rtg-hub-codesign.cer"));
  if (!cerEsLaNuestra(buf)) throw new Error("la .cer incluida no es la de RTG (huella o uso); no se instala");
  fs.writeFileSync(destino, buf);
  return destino;
}

async function confiaEnCertificado({ userData, anota = () => {} }) {
  if (process.platform !== "win32") return;
  try {
    const cer = cerEnDisco(userData);
    if (!(await certutil(["-user", "-verifystore", "TrustedPublisher", HUELLA]))) {
      anota(`cert TrustedPublisher: ${(await certutil(["-user", "-f", "-addstore", "TrustedPublisher", cer])) ? "ok" : "falló"}`);
    }
    const marca = path.join(userData, MARCA);
    if (fs.existsSync(marca)) return;
    if (await certutil(["-user", "-verifystore", "Root", HUELLA])) { fs.writeFileSync(marca, "ya estaba"); return; }
    fs.writeFileSync(marca, new Date().toISOString());   // antes de preguntar: si se cierra a medias, no se repite
    anota(`cert Root: ${(await certutil(["-user", "-f", "-addstore", "Root", cer])) ? "aceptado" : "no (o cancelado)"}`);
  } catch (e) {
    anota(`cert: ${e && e.message ? e.message : e}`);
  }
}

/**
 * Comprobación de las actualizaciones (sustituye a la de electron-updater, que exige firma «Valid», es decir, raíz de
 * confianza instalada: una PC que dijo No al aviso de Root se quedaría sin actualizar para siempre). Aquí se acepta
 * el instalador SOLO si está firmado, la firma no está rota, y el certificado firmante es exactamente el de RTG (huella
 * fijada), confíe o no la PC en la raíz. Sin firma, firma rota o de otro: se rechaza. Devuelve null = aceptado.
 */
/**
 * Lista de PERMITIDOS (nada pasa por omisión). Se acepta solo si la huella del firmante es la de RTG Y:
 *  - Valid: la PC confía en la raíz; o
 *  - NotTrusted, o UnknownError cuyo ÚNICO problema de cadena es UntrustedRoot: es el caso de una PC que dijo No al
 *    aviso de Root (así lo informa Windows para un autofirmado no instalado; comprobado en la laptop con la 1.6.5).
 * Todo lo demás (NotSigned, HashMismatch, UnknownError por otra causa, …) se rechaza.
 */
function decideFirma(estado, huella, cadena) {
  if ((huella || "").toUpperCase() !== HUELLA) return `firmado por otro certificado: ${huella || "ninguno"}`;
  if (estado === "Valid" || estado === "NotTrusted") return null;
  if (estado === "UnknownError" && cadena === "UntrustedRoot") return null;
  return `firma no aceptada: ${estado} (${cadena || "-"})`;
}

function verificaActualizacion(_publisherNames, fichero) {
  return new Promise((resolve) => {
    // La ruta va por variable de entorno, nunca dentro del comando: nada que escapar.
    const cmd = [
      "$s = Get-AuthenticodeSignature -LiteralPath $env:RTG_FICHERO",
      "$k = ''",
      "if ($s.SignerCertificate) { $ch = New-Object System.Security.Cryptography.X509Certificates.X509Chain; $ch.ChainPolicy.RevocationMode = 'NoCheck'; [void]$ch.Build($s.SignerCertificate); $k = (($ch.ChainStatus | ForEach-Object { [string]$_.Status } | Sort-Object -Unique) -join ',') }",
      "[string]$s.Status + '|' + [string]$s.SignerCertificate.Thumbprint + '|' + $k",
    ].join("; ");
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd],
      { windowsHide: true, timeout: 60_000, env: { ...process.env, RTG_FICHERO: fichero } },
      (err, stdout) => {
        if (err) return resolve(`no se pudo comprobar la firma: ${err.message}`);
        const [estado, huella, cadena] = String(stdout).trim().split("|");
        resolve(decideFirma(estado, huella, cadena));
      });
  });
}

module.exports = { confiaEnCertificado, verificaActualizacion, decideFirma, cerEsLaNuestra, HUELLA };
