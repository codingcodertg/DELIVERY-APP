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
 * Comprobación CRIPTOGRÁFICA con WinVerifyTrust (la misma API de Windows que valida Authenticode): verifica que la
 * firma PKCS#7 es correcta Y que el hash del fichero coincide con el firmado. Sin revocación (certificado propio).
 * Solo se aceptan dos resultados:
 *   0x00000000  todo válido (la PC confía en la raíz de RTG)
 *   0x800B0109  CERT_E_UNTRUSTEDROOT: firma y hash correctos, solo falta confiar en la raíz (PC que dijo No al aviso)
 * Cualquier otro código (0x80096010 hash alterado, 0x800B0100 sin firma, …) se rechaza. Y además la huella del firmante
 * tiene que ser exactamente la de RTG (HUELLA). Devuelve null = aceptado.
 */
const WVT_ACEPTADOS = new Set(["0x00000000", "0x800B0109"]);
function decideFirma(codigo, huella) {
  if (!WVT_ACEPTADOS.has(String(codigo || "").toUpperCase().replace(/^0X/, "0x"))) return `firma no aceptada (WinVerifyTrust ${codigo || "?"})`;
  if ((huella || "").toUpperCase() !== HUELLA) return `firmado por otro certificado: ${huella || "ninguno"}`;
  return null;
}

const SCRIPT_WVT = "$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\n$src = @'\nusing System; using System.Runtime.InteropServices;\npublic static class RtgWvt {\n  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]\n  struct FileInfo { public uint cbStruct; public string pcwszFilePath; public IntPtr hFile; public IntPtr pgKnownSubject; }\n  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]\n  struct Data { public uint cbStruct; public IntPtr pPolicyCallbackData; public IntPtr pSIPClientData; public uint dwUIChoice;\n    public uint fdwRevocationChecks; public uint dwUnionChoice; public IntPtr pFile; public uint dwStateAction; public IntPtr hWVTStateData;\n    public IntPtr pwszURLReference; public uint dwProvFlags; public uint dwUIContext; public IntPtr pSignatureSettings; }\n  [DllImport(\"wintrust.dll\", CharSet = CharSet.Unicode)]\n  static extern int WinVerifyTrust(IntPtr hwnd, ref Guid action, ref Data data);\n  public static int Check(string path) {\n    var action = new Guid(\"00AAC56B-CD44-11d0-8CC2-00C04FC295EE\");\n    var fi = new FileInfo { cbStruct = (uint)Marshal.SizeOf(typeof(FileInfo)), pcwszFilePath = path };\n    IntPtr pfi = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(FileInfo)));\n    try {\n      Marshal.StructureToPtr(fi, pfi, false);\n      var d = new Data { cbStruct = (uint)Marshal.SizeOf(typeof(Data)), dwUIChoice = 2, fdwRevocationChecks = 0, dwUnionChoice = 1, pFile = pfi, dwStateAction = 1, dwProvFlags = 0x10 };\n      int r = WinVerifyTrust(new IntPtr(-1), ref action, ref d);\n      d.dwStateAction = 2; WinVerifyTrust(new IntPtr(-1), ref action, ref d);\n      return r;\n    } finally { Marshal.FreeHGlobal(pfi); }\n  }\n}\n'@\nAdd-Type -TypeDefinition $src\n$r = [RtgWvt]::Check($env:RTG_FICHERO)\n$s = Get-AuthenticodeSignature -LiteralPath $env:RTG_FICHERO\n('0x{0:X8}' -f $r) + '|' + [string]$s.SignerCertificate.Thumbprint";

/** Sin PSModulePath heredado: si la app la abrió un PowerShell 7, Windows PowerShell 5.1 no carga sus módulos. */
function entornoPowerShell(fichero) {
  const env = { ...process.env, RTG_FICHERO: fichero };
  for (const k of Object.keys(env)) if (k.toLowerCase() === "psmodulepath") delete env[k];
  return env;
}

function verificaActualizacion(_publisherNames, fichero) {
  return new Promise((resolve) => {
    // El script va codificado (-EncodedCommand) y la ruta por variable de entorno: nada que escapar.
    const codificado = Buffer.from(SCRIPT_WVT, "utf16le").toString("base64");
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", codificado],
      { windowsHide: true, timeout: 90_000, env: entornoPowerShell(fichero) },
      (err, stdout) => {
        if (err) return resolve(`no se pudo comprobar la firma: ${err.message}`);
        const ultima = String(stdout).trim().split(/\r?\n/).pop() || "";
        const [codigo, huella] = ultima.split("|");
        resolve(decideFirma(codigo, huella));
      });
  });
}

module.exports = { confiaEnCertificado, verificaActualizacion, decideFirma, cerEsLaNuestra, HUELLA };
