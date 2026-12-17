const { readFileSync, writeFileSync, cpSync } = require("node:fs");
const { resolve, join } = require("node:path");
const nsis = require("app-builder-lib/out/targets/nsis/nsisUtil");

// Retain electron-builder's two-pass uninstaller generation. Patch only a
// private template copy, and fail if the pinned builder changes its flow.
const base = resolve("dist/nsis-template");
cpSync(nsis.nsisTemplatesDir, base, { recursive: true });
const file = join(base, "include/installUtil.nsh");
const util = readFileSync(file, "utf8");
const marker = '  ${if} $installMode == "CurrentUser"';
if (util.split(marker).length !== 2)
  throw Error("Review the new electron-builder uninstall flow before packaging.");
const guard = `
  Push $uninstallerFileName
  Call GetFileParent
  Pop $R1
  \${if} $R1 != $INSTDIR
  \${orIf} $installationDir != $INSTDIR
    DetailPrint "Keeping the separate Overseer installation in $R1"
    ClearErrors
    Return
  \${endif}
`;
writeFileSync(file, util.replace(marker, () => guard + marker));
nsis.nsisTemplatesDir = base;
