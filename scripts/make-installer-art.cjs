// Makes the Vault-Tec installer art from HTML.
// Run with: ./node_modules/.bin/electron scripts/make-installer-art.cjs
// Writes build-resources/installerSidebar.bmp, installerHeader.bmp and icon.ico.

const { app, BrowserWindow, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");

// Child windows close one by one here, so keep the process alive.
app.on("window-all-closed", () => {});
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("force-device-scale-factor", "1");

const OUT = path.join(__dirname, "..", "build-resources");
const PREVIEW = path.join(require("os").tmpdir(), "vault-installer-art");

const palette = {
  bg: "#0a1622",
  deep: "#0d1d2e",
  panel: "#143049",
  line: "#24476a",
  amber: "#ffd233",
  cream: "#f7ecd4",
  muted: "#8ea3b9",
};

const html = (body, css, width, height) => `<!doctype html><html><head><meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: ${Math.max(width, 260)}px; height: ${Math.max(height, 220)}px; overflow: hidden; }
  body { font-family: "Segoe UI", "Segoe UI Variable Text", Arial, sans-serif; }
  ${css}
</style></head><body>${body}</body></html>`;

const sidebarHtml = html(
  `<div class="side">
    <div class="emblem">V</div>
    <div class="bolt" style="left:20px;top:22px"></div>
    <div class="bolt" style="right:20px;top:22px"></div>
    <div class="bolt" style="left:20px;bottom:230px"></div>
    <div class="bolt" style="right:20px;bottom:230px"></div>
    <div class="tec">VAULT-TEC</div>
    <div class="sub">Mod Management<br/>Terminal</div>
    <div class="rule"></div>
    <div class="word a">Vault</div>
    <div class="word b">Manager</div>
    <div class="tag">Installation Program</div>
    <div class="bottom">
      <div class="barcode"></div>
      <div class="num">VAULT 111 &middot; 2077</div>
    </div>
  </div>`,
  `
  .side {
    position: relative; box-sizing: border-box; width: 164px; height: 314px;
    padding: 18px 16px 14px;
    background: linear-gradient(180deg, #123049 0%, ${palette.deep} 46%, ${palette.bg} 100%);
    border-right: 1px solid ${palette.line};
    color: ${palette.cream};
  }
  .emblem {
    width: 62px; height: 62px; border-radius: 50%;
    border: 3px solid ${palette.amber};
    background: radial-gradient(circle at 50% 32%, #2a5f8c 0%, #16344c 55%, ${palette.bg} 100%);
    box-shadow: 0 0 0 4px rgba(255,210,51,.08), inset 0 0 14px rgba(0,0,0,.6);
    display: flex; align-items: center; justify-content: center;
    font-size: 30px; font-weight: 800; color: ${palette.amber}; letter-spacing: -1px;
  }
  .bolt { position: absolute; width: 5px; height: 5px; border-radius: 50%; background: ${palette.amber}; opacity: .7; }
  .tec { margin-top: 12px; font-size: 9px; font-weight: 700; letter-spacing: 2.4px; color: ${palette.amber}; }
  .sub { margin-top: 5px; font-size: 6.5px; font-weight: 600; letter-spacing: 1.4px; color: ${palette.muted}; line-height: 1.5; text-transform: uppercase; }
  .rule { height: 1px; background: linear-gradient(90deg, ${palette.amber}, rgba(255,210,51,0)); margin: 16px 0 12px; }
  .word { font-size: 19px; font-weight: 800; letter-spacing: 1px; line-height: 1.1; text-transform: uppercase; }
  .word.a { color: ${palette.cream}; }
  .word.b { color: ${palette.amber}; }
  .tag { margin-top: 8px; font-size: 6px; font-weight: 600; letter-spacing: 1.6px; color: ${palette.muted}; text-transform: uppercase; }
  .bottom { position: absolute; left: 16px; right: 16px; bottom: 14px; }
  .barcode {
    height: 16px; opacity: .55;
    background: repeating-linear-gradient(90deg, ${palette.cream} 0 1px, transparent 1px 3px, ${palette.cream} 3px 5px, transparent 5px 7px, ${palette.cream} 7px 8px, transparent 8px 11px);
  }
  .num { margin-top: 7px; font-size: 6.5px; letter-spacing: 1.8px; color: ${palette.muted}; }
  `,
  164,
  314,
);

const headerHtml = html(
  `<div class="hdr">
    <div class="mark">V</div>
    <div class="txt"><div class="t">VAULT MANAGER</div><div class="s">VAULT-TEC</div></div>
  </div>`,
  `
  .hdr {
    box-sizing: border-box; width: 150px; height: 57px;
    display: flex; align-items: center; gap: 7px; padding: 0 8px;
    background: ${palette.deep}; border-left: 1px solid ${palette.line};
  }
  .mark {
    flex: 0 0 24px; width: 24px; height: 24px; border-radius: 50%;
    border: 2px solid ${palette.amber};
    background: radial-gradient(circle at 50% 32%, #2a5f8c 0%, #16344c 60%, ${palette.bg} 100%);
    display: flex; align-items: center; justify-content: center;
    font-size: 12px; font-weight: 800; color: ${palette.amber};
  }
  .t { font-size: 9.5px; font-weight: 800; letter-spacing: .5px; color: ${palette.cream}; white-space: nowrap; }
  .s { margin-top: 2px; font-size: 5.5px; font-weight: 700; letter-spacing: 1.6px; color: ${palette.amber}; }
  `,
  150,
  57,
);

const iconHtml = html(
  `<div class="tile"><div class="ring">V</div></div>`,
  `
  .tile {
    box-sizing: border-box; width: 256px; height: 256px;
    background: linear-gradient(160deg, ${palette.panel} 0%, ${palette.deep} 55%, ${palette.bg} 100%);
    display: flex; align-items: center; justify-content: center;
  }
  .ring {
    width: 176px; height: 176px; border-radius: 50%;
    border: 12px solid ${palette.amber};
    background: radial-gradient(circle at 50% 30%, #2f6b9d 0%, #16344c 58%, ${palette.bg} 100%);
    box-shadow: inset 0 0 26px rgba(0,0,0,.65);
    display: flex; align-items: center; justify-content: center;
    font-size: 96px; font-weight: 800; color: ${palette.amber}; line-height: 1;
  }
  `,
  256,
  256,
);

async function shot(body, width, height) {
  const win = new BrowserWindow({
    show: false,
    width: Math.max(width, 260),
    height: Math.max(height, 220),
    useContentSize: true,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    focusable: false,
    backgroundColor: palette.bg,
    webPreferences: { backgroundThrottling: false, zoomFactor: 1 },
  });
  const url = "data:text/html;charset=utf-8," + encodeURIComponent(body);
  for (let attempt = 1; ; attempt += 1) {
    try {
      await win.loadURL(url);
      break;
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  win.webContents.setZoomFactor(1);
  await new Promise((resolve) => setTimeout(resolve, 450));
  const image = await win.webContents.capturePage();
  win.destroy();
  await new Promise((resolve) => setTimeout(resolve, 400));
  return image.crop({ x: 0, y: 0, width, height });
}

function bmp(image) {
  const size = image.getSize();
  const width = size.width;
  const height = size.height;
  const pixels = image.getBitmap();
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const dataSize = rowSize * height;
  const out = Buffer.alloc(54 + dataSize, 0);
  out.write("BM", 0, "ascii");
  out.writeUInt32LE(54 + dataSize, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(dataSize, 34);
  out.writeInt32LE(2835, 38);
  out.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y += 1) {
    const src = y * width * 4;
    const dst = 54 + (height - 1 - y) * rowSize;
    for (let x = 0; x < width; x += 1) {
      out[dst + x * 3] = pixels[src + x * 4];
      out[dst + x * 3 + 1] = pixels[src + x * 4 + 1];
      out[dst + x * 3 + 2] = pixels[src + x * 4 + 2];
    }
  }
  return out;
}

function dib(image, size) {
  const pixels = image.getBitmap();
  const maskRow = Math.floor((size + 31) / 32) * 4;
  const out = Buffer.alloc(40 + size * size * 4 + maskRow * size, 0);
  out.writeUInt32LE(40, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8);
  out.writeUInt16LE(1, 12);
  out.writeUInt16LE(32, 14);
  out.writeUInt32LE(size * size * 4, 20);
  for (let y = 0; y < size; y += 1) {
    const dst = 40 + (size - 1 - y) * size * 4;
    const src = y * size * 4;
    pixels.copy(out, dst, src, src + size * 4);
  }
  return out;
}

function ico(image) {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const parts = sizes.map((size) => dib(image.resize({ width: size, height: size, quality: "best" }), size));
  const head = Buffer.alloc(6 + sizes.length * 16, 0);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((size, index) => {
    const at = 6 + index * 16;
    head.writeUInt8(size === 256 ? 0 : size, at);
    head.writeUInt8(size === 256 ? 0 : size, at + 1);
    head.writeUInt8(0, at + 2);
    head.writeUInt8(0, at + 3);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(parts[index].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += parts[index].length;
  });
  return Buffer.concat([head, ...parts]);
}

app.whenReady().then(async () => {
  process.on("unhandledRejection", (error) => {
    console.error("failed", error);
    app.exit(1);
  });
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(PREVIEW, { recursive: true });

  const sidebar = await shot(sidebarHtml, 164, 314);
  const header = await shot(headerHtml, 150, 57);
  const icon = await shot(iconHtml, 256, 256);

  fs.writeFileSync(path.join(OUT, "installerSidebar.bmp"), bmp(sidebar));
  fs.writeFileSync(path.join(OUT, "installerHeader.bmp"), bmp(header));
  fs.writeFileSync(path.join(OUT, "icon.ico"), ico(icon));

  fs.writeFileSync(path.join(PREVIEW, "sidebar.png"), sidebar.toPNG());
  fs.writeFileSync(path.join(PREVIEW, "header.png"), header.toPNG());
  fs.writeFileSync(path.join(PREVIEW, "icon.png"), icon.toPNG());

  for (const name of ["installerSidebar.bmp", "installerHeader.bmp"]) {
    const file = fs.readFileSync(path.join(OUT, name));
    console.log(name, file.readUInt32LE(18) + "x" + Math.abs(file.readInt32LE(22)), file.length, "bytes");
  }
  console.log("icon.ico", fs.statSync(path.join(OUT, "icon.ico")).size, "bytes");
  console.log("preview", PREVIEW);
  app.quit();
});
