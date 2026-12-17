/* Overseer look: turns a theme palette into every tone the window paints with. */
(function () {
  const PRESETS = ["vault-tec", "nordic", "imperial", "constellation", "custom"];
  const THEME_NAMES = {
    "vault-tec": "Vault-Tec",
    nordic: "Nordic",
    imperial: "Imperial",
    constellation: "Constellation",
    custom: "Custom",
  };
  const THEMES = PRESETS.map((id) => ({ id, name: THEME_NAMES[id] }));
  const GAME_THEMES = {
    fallout4: "vault-tec",
    fallout3: "vault-tec",
    falloutnv: "vault-tec",
    skyrimse: "nordic",
    oblivion: "imperial",
    oblivionremastered: "imperial",
    starfield: "constellation",
  };

  // The seven colours of a palette, in the order the editor shows them.
  const PALETTE_KEYS = [
    { key: "background", css: "--background", label: "Background" },
    { key: "surface", css: "--surface", label: "Surface" },
    { key: "elevated", css: "--elevated", label: "Elevated" },
    { key: "accent", css: "--accent", label: "Accent" },
    { key: "text", css: "--text", label: "Text" },
    { key: "mutedText", css: "--muted-text", label: "Muted Text" },
    { key: "border", css: "--border", label: "Border" },
  ];

  // A custom palette starts as the Vault-Tec palette, the same as a new install.
  const DEFAULT_CUSTOM = {
    light: {
      background: "#e8eff6",
      surface: "#ffffff",
      elevated: "#d5e3f2",
      accent: "#ffd447",
      text: "#153653",
      mutedText: "#5a7189",
      border: "#b8cce0",
    },
    dark: {
      background: "#080f08",
      surface: "#101c10",
      elevated: "#1a2d18",
      accent: "#39ff65",
      text: "#b6efb8",
      mutedText: "#659b65",
      border: "#284a28",
    },
  };

  // The colour tokens each theme block in style.css may set.
  const UI_TOKENS = {
    sidebar: "--ui-sidebar",
    sidebarInk: "--ui-sidebar-ink",
    sidebarMuted: "--ui-sidebar-muted",
    sidebarHover: "--ui-sidebar-hover",
    sidebarLine: "--ui-sidebar-line",
    titlebar: "--ui-titlebar",
    barInk: "--ui-bar-ink",
    barHover: "--ui-bar-hover",
    barLine: "--ui-bar-line",
    hover: "--ui-hover",
    navBg: "--ui-nav-bg",
    navInk: "--ui-nav-ink",
    navEdge: "--ui-nav-edge",
    navGlow: "--ui-nav-glow",
    headBg: "--ui-head-bg",
    headInk: "--ui-head-ink",
    headLine: "--ui-head-line",
    headTallyBg: "--ui-head-tally-bg",
    headTallyInk: "--ui-head-tally-ink",
    headFieldBg: "--ui-head-field-bg",
    headFieldInk: "--ui-head-field-ink",
    accentText: "--ui-accent-text",
    primary: "--ui-primary",
    primaryInk: "--ui-primary-ink",
    primaryLine: "--ui-primary-line",
    primaryGlow: "--ui-primary-glow",
    selectedBg: "--ui-selected-bg",
    selectedLine: "--ui-selected-line",
    switchOn: "--ui-switch",
    switchInk: "--ui-switch-ink",
    logoTop: "--ui-logo-top",
    logoMid: "--ui-logo-mid",
    logoBot: "--ui-logo-bot",
    logoGlow: "--ui-logo-glow",
    warn: "--ui-warn",
    error: "--ui-error",
    ok: "--ui-ok",
    progress: "--ui-progress",
    info: "--ui-info",
  };

  // Tokens that are always plain hex colours.
  const HEX_TOKENS = [
    "sidebar",
    "sidebarInk",
    "sidebarMuted",
    "sidebarLine",
    "titlebar",
    "barInk",
    "barLine",
    "headBg",
    "headInk",
    "headLine",
    "headFieldBg",
    "headFieldInk",
    "accentText",
    "primary",
    "primaryInk",
    "primaryLine",
    "selectedLine",
    "switchOn",
    "switchInk",
    "logoTop",
    "logoMid",
    "logoBot",
    "warn",
    "error",
    "ok",
    "progress",
    "info",
  ];

  const ROW_SIZES = ["compact", "normal", "roomy"];

  function themeForGame(gameId) {
    return GAME_THEMES[String(gameId ?? "").toLowerCase()] || "vault-tec";
  }

  /** The preset for the saved settings: a known pick, or the game theme. */
  function presetOf(settings) {
    const raw = String(settings?.themePreset ?? "").trim().toLowerCase();
    if (PRESETS.includes(raw)) return raw;
    return themeForGame(settings?.gameId);
  }

  function pickOf(value, list, fallback) {
    const text = String(value ?? "").toLowerCase();
    return list.includes(text) ? text : fallback;
  }

  function isHex(value) {
    return /^#[0-9a-f]{6}$/i.test(String(value ?? ""));
  }

  function hexOf(value, fallback) {
    return isHex(value) ? String(value).toLowerCase() : fallback;
  }

  function rgbOf(hex) {
    return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  }

  /** Two hex colours mixed into one hex colour. */
  function blendHex(hex, other, amount) {
    const a = rgbOf(hex);
    const b = rgbOf(other);
    const list = a.map((one, at) => Math.round(one + (b[at] - one) * amount));
    return `#${list
      .map((one) => Math.min(255, Math.max(0, one)).toString(16).padStart(2, "0"))
      .join("")}`;
  }

  const tintHex = (hex, amount) => blendHex(hex, "#ffffff", amount);
  const shadeHex = (hex, amount) => blendHex(hex, "#000000", amount);
  const alphaHex = (hex, alpha) => `rgba(${rgbOf(hex).join(", ")}, ${alpha})`;

  /** Dark ink or light ink, whichever reads better on the colour. */
  function inkFor(hex) {
    const channels = rgbOf(hex).map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : Math.pow((part + 0.055) / 1.055, 2.4);
    });
    const lum = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    const lightContrast = 1.05 / (lum + 0.05);
    const darkContrast = (lum + 0.05) / (0.008 + 0.05);
    return darkContrast >= lightContrast ? "#101820" : "#ffffff";
  }

  function luminance(hex) {
    const channels = rgbOf(hex).map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : Math.pow((part + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  function contrast(a, b) {
    const one = luminance(a);
    const two = luminance(b);
    return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
  }

  /** The accent as text on a surface, moved toward ink until it reads well. */
  function accentTextFor(accent, dark, surface) {
    const target = dark ? "#ffffff" : "#000000";
    let out = accent;
    for (let step = 1; step <= 4 && contrast(out, surface) < 4.2; step += 1) {
      out = blendHex(accent, target, step * 0.18);
    }
    return out;
  }

  /** Every role colour for a custom palette, worked out from its seven colours. */
  function customUi(base, dark) {
    const accent = base.accent;
    const ink = inkFor(accent);
    const readable = accentTextFor(accent, dark, base.surface);
    const warn = dark ? "#e6a23c" : "#9a6414";
    const error = dark ? "#ff6b6b" : "#bd493d";
    const ok = dark ? "#4ecf8b" : "#39845b";
    return {
      sidebar: base.background,
      sidebarInk: base.text,
      sidebarMuted: base.mutedText,
      sidebarHover: blendHex(base.background, accent, dark ? 0.16 : 0.1),
      sidebarLine: base.border,
      titlebar: base.surface,
      barInk: base.text,
      barHover: blendHex(base.surface, accent, dark ? 0.16 : 0.12),
      barLine: accent,
      hover: base.elevated,
      navBg: accent,
      navInk: ink,
      navEdge: shadeHex(accent, 0.2),
      navGlow: alphaHex(accent, dark ? 0.35 : 0.22),
      headBg: base.surface,
      headInk: readable,
      headLine: base.border,
      headTallyBg: alphaHex(accent, dark ? 0.16 : 0.12),
      headTallyInk: readable,
      headFieldBg: dark ? base.elevated : base.surface,
      headFieldInk: base.text,
      accentText: readable,
      primary: accent,
      primaryInk: ink,
      primaryLine: shadeHex(accent, 0.24),
      primaryGlow: alphaHex(accent, dark ? 0.4 : 0.26),
      selectedBg: alphaHex(accent, dark ? 0.16 : 0.12),
      selectedLine: accent,
      switchOn: accent,
      switchInk: ink,
      logoTop: accent,
      logoMid: accent,
      logoBot: accent,
      logoGlow: alphaHex(accent, dark ? 0.4 : 0.24),
      warn,
      error,
      ok,
      progress: accent,
      info: accent,
    };
  }

  /**
   * Paint the whole window with one look.
   * options: { preset, mode, gameId, customLight, customDark, rowSize } or { settings }
   */
  function paint(options) {
    const opts = options || {};
    const settings = opts.settings || opts;
    const dark = opts.mode ? opts.mode === "dark" : settings.theme === "dark";
    const preset = PRESETS.includes(opts.preset) ? opts.preset : presetOf(opts);
    const customLight = opts.customLight || settings.customLight;
    const customDark = opts.customDark || settings.customDark;
    const rowSize = opts.rowSize || settings.rowSize;
    const html = document.documentElement;
    const root = html.style;
    html.dataset.mode = dark ? "dark" : "light";
    html.dataset.theme = preset;

    const base = {};
    let ui = {};
    const modeKey = dark ? "dark" : "light";
    if (preset === "custom") {
      const picked = (dark ? customDark : customLight) || {};
      for (const one of PALETTE_KEYS) {
        const value = hexOf(picked[one.key], DEFAULT_CUSTOM[modeKey][one.key]);
        root.setProperty(one.css, value);
        base[one.key] = value;
      }
      ui = customUi(base, dark);
    } else {
      for (const one of PALETTE_KEYS) root.removeProperty(one.css);
      const style = getComputedStyle(html);
      for (const one of PALETTE_KEYS) {
        base[one.key] = hexOf(
          style.getPropertyValue(one.css).trim().toLowerCase(),
          DEFAULT_CUSTOM[modeKey][one.key],
        );
      }
      const fallback = customUi(base, dark);
      const raw = {};
      for (const [name, css] of Object.entries(UI_TOKENS)) {
        raw[name] = style.getPropertyValue(css).trim();
      }
      for (const name of Object.keys(UI_TOKENS)) {
        ui[name] =
          HEX_TOKENS.includes(name)
            ? hexOf(raw[name], fallback[name])
            : raw[name] || fallback[name];
      }
    }

    const { background, surface, elevated, border, text, mutedText, accent } = base;
    const ink = inkFor(accent);

    root.setProperty("--amber", accent);
    root.setProperty("--amber-dim", alphaHex(accent, dark ? 0.16 : 0.12));
    root.setProperty("--accent-soft", tintHex(accent, dark ? 0.3 : 0.82));
    root.setProperty("--accent-deep", shadeHex(accent, 0.15));
    root.setProperty("--accent-line", shadeHex(accent, 0.24));
    root.setProperty("--accent-ink", ink);
    root.setProperty("--accent-on", inkFor(tintHex(accent, dark ? 0.3 : 0.82)));
    root.setProperty("--accent-btn-top", ink === "#101820" ? tintHex(accent, 0.3) : tintHex(accent, 0.08));
    root.setProperty("--accent-glow", alphaHex(accent, dark ? 0.4 : 0.26));
    root.setProperty("--tint-08", alphaHex(accent, dark ? 0.08 : 0.1));
    root.setProperty("--tint-12", alphaHex(accent, dark ? 0.12 : 0.16));
    root.setProperty("--tint-18", alphaHex(accent, dark ? 0.18 : 0.24));
    root.setProperty("--tint-35", alphaHex(accent, dark ? 0.35 : 0.42));
    root.setProperty("--tint-70", alphaHex(accent, dark ? 0.7 : 0.75));

    root.setProperty("--bg", background);
    root.setProperty("--bg-deep", blendHex(background, border, dark ? 0.35 : 0.55));
    root.setProperty("--panel", surface);
    root.setProperty("--panel-top", surface);
    root.setProperty("--panel-2", elevated);
    root.setProperty("--panel-3", blendHex(elevated, text, dark ? 0.09 : 0.07));
    root.setProperty("--line", border);
    root.setProperty("--line-soft", blendHex(border, surface, dark ? 0.42 : 0.5));
    root.setProperty("--field", dark ? elevated : surface);
    root.setProperty("--text", text);
    root.setProperty("--text-2", blendHex(text, mutedText, 0.45));
    root.setProperty("--muted", mutedText);
    root.setProperty("--cream", text);
    root.setProperty("--blue-deep", shadeHex(accent, 0.15));
    root.setProperty("--blue-soft", tintHex(accent, dark ? 0.3 : 0.82));
    root.setProperty("--blue-dim", alphaHex(accent, dark ? 0.16 : 0.12));

    root.setProperty("--rail", ui.sidebar);
    root.setProperty("--rail-ink", ui.sidebarInk);
    root.setProperty("--rail-muted", ui.sidebarMuted);
    root.setProperty("--rail-hover", ui.sidebarHover);
    root.setProperty("--rail-line", ui.sidebarLine);
    root.setProperty("--bar", ui.titlebar);
    root.setProperty("--bar-ink", ui.barInk);
    root.setProperty("--bar-hover", ui.barHover);
    root.setProperty("--bar-line", ui.barLine);
    root.setProperty("--hover-bg", ui.hover);
    root.setProperty("--nav-bg", ui.navBg);
    root.setProperty("--nav-ink", ui.navInk);
    root.setProperty("--nav-edge", ui.navEdge);
    root.setProperty("--nav-glow", ui.navGlow);
    root.setProperty("--head-bg", ui.headBg);
    root.setProperty("--head-ink", ui.headInk);
    root.setProperty("--head-line", ui.headLine);
    root.setProperty("--head-tally-bg", ui.headTallyBg);
    root.setProperty("--head-tally-ink", ui.headTallyInk);
    root.setProperty("--head-field-bg", ui.headFieldBg);
    root.setProperty("--head-field-ink", ui.headFieldInk);
    root.setProperty("--accent-text", ui.accentText);
    root.setProperty("--primary-bg", ui.primary);
    root.setProperty("--primary-ink", ui.primaryInk);
    root.setProperty(
      "--primary-top",
      inkFor(ui.primary) === "#101820" ? tintHex(ui.primary, 0.24) : tintHex(ui.primary, 0.08),
    );
    root.setProperty("--primary-line", ui.primaryLine);
    root.setProperty("--primary-glow", ui.primaryGlow);
    root.setProperty("--selected-bg", ui.selectedBg);
    root.setProperty("--selected-line", ui.selectedLine);
    root.setProperty("--switch-on", ui.switchOn);
    root.setProperty("--switch-ink", ui.switchInk);
    root.setProperty("--logo-top", ui.logoTop);
    root.setProperty("--logo-mid", ui.logoMid);
    root.setProperty("--logo-bot", ui.logoBot);
    root.setProperty("--logo-glow", ui.logoGlow);
    root.setProperty("--warn", ui.warn);
    root.setProperty("--warn-ink", inkFor(ui.warn));
    root.setProperty("--green", ui.ok);
    root.setProperty("--green-ink", inkFor(ui.ok));
    root.setProperty("--red", ui.error);
    root.setProperty("--red-ink", inkFor(ui.error));
    root.setProperty("--progress", ui.progress);
    root.setProperty("--info", ui.info);

    html.dataset.rows = pickOf(rowSize, ROW_SIZES, "normal");
  }

  window.OverseerLook = {
    PRESETS,
    THEMES,
    THEME_NAMES,
    GAME_THEMES,
    PALETTE_KEYS,
    DEFAULT_CUSTOM,
    ROW_SIZES,
    themeForGame,
    presetOf,
    pickOf,
    isHex,
    hexOf,
    rgbOf,
    blendHex,
    tintHex,
    shadeHex,
    alphaHex,
    inkFor,
    contrast,
    accentTextFor,
    paint,
  };
})();
