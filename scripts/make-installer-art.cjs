// Makes the Overseer installer art from HTML.
// Run with: ./node_modules/electron/dist/electron.exe scripts/make-installer-art.cjs
// Writes build-resources/installerSidebar.bmp, installerHeader.bmp and icon.ico.

const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");

// Child windows close one by one here, so keep the process alive.
app.on("window-all-closed", () => {});
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("force-device-scale-factor", "1");

const OUT = path.join(__dirname, "..", "build-resources");
const PREVIEW = path.join(require("os").tmpdir(), "overseer-installer-art");
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

const palette = {
  navy: "#174f91",
  blue: "#123e73",
  deep: "#0b2444",
  line: "#0d2e56",
  yellow: "#ffd447",
  ink: "#f4f8fc",
  muted: "#a8c4e0",
};

const mark = (cls) => `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">
  <path d="M50 6 93 31 50 56 7 31Z M50 19 29 31 50 43 71 31Z" fill-rule="evenodd" />
  <path d="M7 43 50 68 93 43V56L50 81 7 56Z" transform="translate(0 -3) scale(1 .95)" />
  <path d="M7 64 50 89 93 64V77L50 102 7 77Z" transform="translate(0 -3) scale(1 .95)" />
</svg>`;

const html = (body, css, width, height) => `<!doctype html><html><head><meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: ${Math.max(width, 260)}px; height: ${Math.max(height, 220)}px; overflow: hidden; }
  body { font-family: "Segoe UI", "Segoe UI Variable Text", Arial, sans-serif; }
  ${css}
</style></head><body>${body}</body></html>`;

const sidebarHtml = html(
  `<div class="side">
    <div class="top">
      ${mark("mark")}
      <div class="wordmark">OVERSEER</div>
      <div class="tag">Complete Control<br/>Over Your Game</div>
    </div>
    <div class="rule"></div>
    <div class="bottom">
      <div class="barcode"></div>
      <div class="num">FIRST TIME SETUP</div>
      <div class="ver">VERSION ${pkg.version}</div>
    </div>
  </div>`,
  `
  .side {
    position: relative; box-sizing: border-box; width: 164px; height: 314px;
    padding: 22px 16px 14px;
    background: linear-gradient(180deg, ${palette.navy} 0%, ${palette.blue} 48%, ${palette.deep} 100%);
    border-right: 1px solid ${palette.line};
    color: ${palette.ink};
  }
  .top { display: flex; flex-direction: column; align-items: center; text-align: center; }
  .mark {
    width: 78px; height: 78px; fill: ${palette.yellow};
    filter: drop-shadow(0 0 14px rgba(255,212,71,.35));
  }
  .wordmark {
    margin-top: 14px; font-size: 19px; font-weight: 800;
    letter-spacing: 2.1px; color: #ffffff; line-height: 1;
  }
  .tag {
    margin-top: 9px; font-size: 6.5px; font-weight: 700; letter-spacing: 1.5px;
    color: ${palette.yellow}; line-height: 1.7; text-transform: uppercase;
  }
  .rule {
    height: 2px; margin: 20px 0 0;
    background: linear-gradient(90deg, rgba(255,212,71,0), ${palette.yellow} 22%, ${palette.yellow} 78%, rgba(255,212,71,0));
  }
  .bottom { position: absolute; left: 16px; right: 16px; bottom: 16px; text-align: center; }
  .barcode {
    height: 14px; opacity: .45; margin-bottom: 10px;
    background: repeating-linear-gradient(90deg, ${palette.ink} 0 1px, transparent 1px 3px, ${palette.ink} 3px 5px, transparent 5px 7px, ${palette.ink} 7px 8px, transparent 8px 11px);
  }
  .num { font-size: 6.5px; font-weight: 700; letter-spacing: 1.8px; color: ${palette.ink}; }
  .ver { margin-top: 4px; font-size: 6px; letter-spacing: 1.6px; color: ${palette.muted}; }
  `,
  164,
  314,
);

const headerHtml = html(
  `<div class="hdr">
    ${mark("mark")}
    <div class="txt"><div class="t">OVERSEER</div><div class="s">FIRST TIME SETUP</div></div>
  </div>`,
  `
  .hdr {
    box-sizing: border-box; width: 150px; height: 57px;
    display: flex; align-items: center; gap: 8px; padding: 0 9px;
    background: ${palette.blue}; border-left: 1px solid ${palette.line};
  }
  .mark { flex: 0 0 30px; width: 30px; height: 30px; fill: ${palette.yellow}; }
  .t { font-size: 11px; font-weight: 800; letter-spacing: 1.2px; color: #ffffff; white-space: nowrap; }
  .s { margin-top: 2px; font-size: 5.5px; font-weight: 700; letter-spacing: 1.4px; color: ${palette.yellow}; white-space: nowrap; }
  `,
  150,
  57,
);

const iconHtml = html(
  `<div class="tile">${mark("mark")}</div>`,
  `
  .tile {
    box-sizing: border-box; width: 256px; height: 256px;
    background: linear-gradient(155deg, ${palette.navy} 0%, ${palette.blue} 52%, ${palette.deep} 100%);
    display: flex; align-items: center; justify-content: center;
  }
  .mark {
    width: 176px; height: 176px; fill: ${palette.yellow};
    filter: drop-shadow(0 4px 10px rgba(0,0,0,.35));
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
    backgroundColor: palette.blue,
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
