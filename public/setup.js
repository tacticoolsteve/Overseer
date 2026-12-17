/* First time setup: pick a game, check its files, paint its theme. */
(function () {
  const $ = (id) => document.getElementById(id);
  const Look = window.OverseerLook;
  const api = (channel, payload) => window.vault.invoke(channel, payload ?? {});
  const state = { data: null, mode: "light", picked: "", busy: false };

  const LOGO_MARK =
    '<svg viewBox="0 0 100 100" aria-hidden="true"><path class="brand-top" d="M50 6 93 31 50 56 7 31Z M50 19 29 31 50 43 71 31Z" fill-rule="evenodd" /><path class="brand-mid" d="M7 43 50 68 93 43V56L50 81 7 56Z" transform="translate(0 -3) scale(1 .95)" /><path class="brand-bot" d="M7 64 50 89 93 64V77L50 102 7 77Z" transform="translate(0 -3) scale(1 .95)" /></svg>';

  function paintTheme() {
    const data = state.data;
    if (!data) return;
    const settings = data.settings ?? {};
    const game = data.game ?? {};
    // With no game picked the window keeps the saved theme. A picked game previews its own.
    const preset = state.picked ? Look.presetOf(settings) : settings.themePreset || "vault-tec";
    Look.paint({ ...settings, preset, mode: state.mode, gameId: state.picked || game.id });
  }

  function render() {
    const data = state.data;
    if (!data) return;
    const picked = state.picked;
    const game = data.game ?? {};
    const folder = data.folder ?? {};
    const checks = data.checks ?? {};
    const adding = Boolean(data.settings?.adding);

    $("setup-title").textContent = adding ? "Add Game" : "First Time Setup";
    $("btn-start").textContent = adding ? "Add Game" : "Open Overseer";
    $("folder-count").textContent = data.games.filter((one) => one.found).length
      ? `${data.games.filter((one) => one.found).length} Found`
      : "";

    $("game-grid").innerHTML = data.games
      .map((one) => {
        const sub = one.id === "skyrimse" ? "Special Edition · Anniversary Edition" : "";
        const on = one.id === picked;
        return `<button class="game-pick${on ? " is-on" : ""}" data-game="${one.id}">
          <span class="name">${escapeHtml(one.name)}</span>
          <span class="sub">${sub ? `<span>${escapeHtml(sub)}</span>` : one.found ? `<span class="dot"></span><span>Found</span>` : `<span class="dot missing"></span><span>Not Found</span>`}</span>
        </button>`;
      })
      .join("");

    const card = $("folder-card");
    if (!picked) {
      card.hidden = true;
    } else {
      card.hidden = false;
      $("folder-path").textContent = folder.gameDir || "No Folder Found";
      $("folder-hint").hidden = Boolean(folder.gameDir);
      paintCheck("game", checks.game);
      paintCheck("data", checks.data);
    }

    for (const button of $("mode-switch").querySelectorAll("button")) {
      button.classList.toggle("is-on", button.dataset.mode === state.mode);
    }

    const start = $("btn-start");
    const none = adding && !data.games.length;
    const ready = Boolean(picked) && Boolean(checks.ok);
    start.disabled = state.busy || !ready;
    const note = $("foot-note");
    if (none) {
      note.textContent = "All Games Are Already Added.";
      note.classList.remove("bad");
    } else if (!picked) {
      note.textContent = adding ? "Pick The Game You Want To Add." : "Pick The Game You Want To Mod.";
      note.classList.remove("bad");
    } else if (checks.ok) {
      note.textContent = `${game.name} Is Ready.`;
      note.classList.remove("bad");
    } else {
      const bad = !checks.game?.ok ? checks.game?.message : checks.data?.message;
      note.textContent = bad || "Check The Game Folder.";
      note.classList.add("bad");
    }
  }

  function paintCheck(which, check) {
    const box = $(`check-${which}`);
    const mark = $(`check-${which}-mark`);
    const value = $(`check-${which}-value`);
    const ok = Boolean(check?.ok);
    box.classList.toggle("bad", !ok);
    mark.textContent = ok ? "✓" : "!";
    value.textContent = ok
      ? which === "game"
        ? gameExeName()
        : "Found"
      : check?.message || "Not Found";
  }

  function gameExeName() {
    return state.data?.game?.exe || "Game Files";
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function pickGame(gameId) {
    if (state.busy) return;
    state.busy = true;
    try {
      const data = await api("setup:pick", { gameId });
      state.data = data;
      state.picked = gameId;
      state.mode = data.settings?.theme === "dark" ? "dark" : "light";
      paintTheme();
      render();
    } catch (error) {
      toastNote(error.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  function toastNote(message) {
    const note = $("foot-note");
    note.textContent = message;
    note.classList.add("bad");
  }

  $("game-grid").addEventListener("click", (event) => {
    const button = event.target.closest(".game-pick");
    if (button) void pickGame(button.dataset.game);
  });

  $("btn-change-folder").addEventListener("click", async () => {
    if (state.busy) return;
    const current = state.data?.folder?.gameDir || "";
    const picked = await window.vault.pickFolder(current, "Choose Game Folder");
    if (!picked) return;
    state.busy = true;
    try {
      const data = await api("setup:folder", { gameDir: picked });
      state.data = data;
      render();
    } catch (error) {
      toastNote(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });

  $("mode-switch").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-mode]");
    if (!button) return;
    state.mode = button.dataset.mode === "dark" ? "dark" : "light";
    paintTheme();
    render();
    try {
      const data = await api("setup:mode", { mode: state.mode });
      state.data = data;
      render();
    } catch (error) {
      toastNote(error.message);
    }
  });

  $("btn-start").addEventListener("click", async () => {
    if (state.busy) return;
    state.busy = true;
    render();
    try {
      await api("setup:finish");
    } catch (error) {
      state.busy = false;
      toastNote(error.message);
      render();
    }
  });

  $("setup-close").addEventListener("click", () => {
    api("setup:close").catch(() => {});
  });

  async function start() {
    try {
      const data = await api("setup:state");
      state.data = data;
      state.mode = data.settings?.theme === "dark" ? "dark" : "light";
      // A saved pick from an unfinished setup comes back as it was.
      if (data.settings?.gameId) state.picked = data.settings.gameId;
      paintTheme();
      render();
    } catch (error) {
      toastNote(error.message);
    }
  }

  void start();
})();
