/* OmniKeyboard Studio Renderer v0.2.0 */
(() => {
  const { KEYS, MAX_X, MAX_Y, CODE_TO_LED, DESIGNS, renderDesign } = window.__kbLayout;

  const MODES = [
    "Static", "Breathe", "Fade", "Reactive", "Little Stars", "Laser",
    "Wave", "Neon", "Raindrop", "Ripple", "Diagonal Wave", "Swirl",
  ];
  const PALETTE = [
    { name: "Red", rgb: [239, 83, 80] },
    { name: "Green", rgb: [114, 195, 138] },
    { name: "Yellow", rgb: [226, 178, 84] },
    { name: "Blue", rgb: [97, 169, 246] },
    { name: "Cyan", rgb: [87, 193, 221] },
    { name: "Magenta", rgb: [198, 120, 221] },
  ];
  const THEMES = [
    { id: "cobalt", color: "#61a9f6", name: "Cobalt" },
    { id: "glacier", color: "#67c8db", name: "Glacier" },
    { id: "iris", color: "#9e97f2", name: "Iris" },
    { id: "copper", color: "#e1985e", name: "Copper" },
    { id: "sage", color: "#72be96", name: "Sage" },
    { id: "silver", color: "#d8dbdf", name: "Silver" },
  ];
  const DELAY_LABELS = ["0 (Shortest)", "1 (Short)", "2 (Medium)", "3 (Longest)"];
  const PAGE_ORDER = ["overview", "effects", "perkey", "presets", "tester", "system"];
  const PAGE_LABELS = {
    overview: "Overview", effects: "Effects", perkey: "Per-key",
    presets: "Presets", tester: "Key tester", system: "Windows & HID", universal: "Device studio",
  };

  let state = {
    theme: "cobalt",
    tray_mode: false,
    auto_switch_enabled: false,
    last_custom_rgb: [97, 169, 246],
    active_preset_id: null,
    draft_lighting: { mode: 6, brightness: 63, speed: 4, direction: 1, color: 6, custom_rgb: [97, 169, 246] },
    draft_per_key: {},
    presets: [],
    app_rules: [],
  };
  let appliedSnapshotJson = "";
  let dirty = false;
  let hwSnapshot = { connected: false, writes_this_hour: 0, max_writes_per_hour: 60, cooldown_ms: 0 };
  let activePage = "overview";
  let hoverMode = null;
  let animPaused = false;
  let pkTool = "brush";
  let pkColor = [97, 169, 246];
  let pkPainting = false;
  let pkEraseDrag = false;
  let designCat = "All";
  let winKb = { repeat_delay: 1, repeat_speed: 31 };

  // Undo / Redo stack for Per-Key Studio
  const undoStack = [];
  const redoStack = [];

  // NKRO + Chatter + CPS diagnostics
  const heldCodes = new Set();
  const testedCodes = new Set();
  const chatterCodes = new Set();
  const releaseTimes = new Map();
  const pressTimestamps = [];
  let nkroPeak = 0;
  let nkroTotal = 0;
  let chatterCount = 0;
  let lastPressTime = 0;
  let keyAudioCtx = null;

  const boards = {};

  function post(obj) {
    if (window.ipc && window.ipc.postMessage) window.ipc.postMessage(JSON.stringify(obj));
  }
  function saveState() { post({ type: "save_state", state }); }
  function rgbToHex([r, g, b]) {
    return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  function hexToRgb(hex) {
    const h = String(hex || "").replace("#", "");
    return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
  }
  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  }
  function toast(level, message) {
    const stack = document.getElementById("toast-stack");
    if (!stack) return;
    const el = document.createElement("div");
    el.className = `toast ${level === "ok" ? "is-ok" : level === "warn" ? "is-warn" : level === "bad" ? "is-bad" : ""}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }
  window.__kbToast = toast;

  // Synthesized tactile mechanical switch click (zero external audio files, opt-in)
  function playKeyClick() {
    if (!document.getElementById("chk-key-sound")?.checked) return;
    try {
      if (!keyAudioCtx) keyAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const now = keyAudioCtx.currentTime;
      const osc = keyAudioCtx.createOscillator();
      const gain = keyAudioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(68, now + 0.032);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
      osc.connect(gain);
      gain.connect(keyAudioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    } catch {}
  }

  function draftSig() {
    return JSON.stringify({ l: state.draft_lighting, pk: state.draft_per_key });
  }
  function markApplied() {
    appliedSnapshotJson = draftSig();
    dirty = false;
    updatePendingBar();
  }
  function checkDirty() {
    if (!appliedSnapshotJson) return;
    dirty = draftSig() !== appliedSnapshotJson;
    updatePendingBar();
  }
  function updatePendingBar() {
    const bar = document.getElementById("pending-bar");
    if (bar) bar.classList.toggle("is-visible", dirty && activePage !== "universal");
  }

  function pushUndo() {
    undoStack.push(JSON.stringify(state.draft_per_key));
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
    syncUndoUi();
  }
  function doUndo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(state.draft_per_key));
    state.draft_per_key = JSON.parse(undoStack.pop());
    updatePerKeyBoard();
    saveState();
    checkDirty();
    syncUndoUi();
  }
  function doRedo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(state.draft_per_key));
    state.draft_per_key = JSON.parse(redoStack.pop());
    updatePerKeyBoard();
    saveState();
    checkDirty();
    syncUndoUi();
  }
  function syncUndoUi() {
    const u = document.getElementById("btn-pk-undo");
    const r = document.getElementById("btn-pk-redo");
    if (u) u.disabled = undoStack.length === 0;
    if (r) r.disabled = redoStack.length === 0;
  }

  // Subtle ambient ASCII field
  function drawAsciiField() {
    const canvas = document.getElementById("ascii-field");
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#61a9f6";
    ctx.font = '500 11px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = accent;
    const ramp = " .:-=+*#%@";
    const cw = 9.2, ch = 15;
    const cols = Math.min(92, Math.floor(w / cw));
    const rows = Math.min(34, Math.floor(h / ch));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const nx = c / cols, ny = r / rows;
        const glow = Math.max(0, 1 - Math.hypot((nx - 0.92) * 1.15, ny * 1.4));
        const noise = 0.5 + 0.5 * Math.sin(c * 0.42 + r * 0.31) * Math.cos(r * 0.57 - c * 0.19);
        const val = glow * (0.45 + 0.55 * noise);
        if (val < 0.09) continue;
        ctx.globalAlpha = Math.min(0.24, val * 0.25);
        ctx.fillText(ramp[Math.min(ramp.length - 1, Math.floor(val * ramp.length))], c * cw, (r + 1) * ch);
      }
    }
    ctx.globalAlpha = 1;
  }

  function applyTheme(themeId, persist = true) {
    state.theme = themeId;
    document.documentElement.setAttribute("data-theme", themeId);
    document.querySelectorAll(".theme-dot").forEach((d) => d.classList.toggle("is-active", d.dataset.theme === themeId));
    drawAsciiField();
    if (persist) saveState();
  }

  function updateRangeFill(el) {
    if (!el) return;
    const min = Number(el.min || 0), max = Number(el.max || 100), val = Number(el.value || 0);
    el.style.setProperty("--pct", `${max > min ? ((val - min) / (max - min)) * 100 : 0}%`);
  }

  function buildBoard(containerId, interactive = false) {
    const host = document.getElementById(containerId);
    if (!host) return null;
    const plate = document.createElement("div");
    plate.className = "kb-plate";
    const board = document.createElement("div");
    board.className = "kb-board";
    const keyEls = [];
    for (const k of KEYS) {
      const el = document.createElement("div");
      el.className = "kb-key";
      el.textContent = k.label;
      el.dataset.led = String(k.led);
      el.dataset.row = String(k.row);
      el.style.left = `${(k.x / MAX_X) * 100}%`;
      el.style.top = `${(k.y / MAX_Y) * 100}%`;
      el.style.width = `calc(${(k.w / MAX_X) * 100}% - 3px)`;
      el.style.height = `calc(${(1 / MAX_Y) * 100}% - 3px)`;
      if (interactive) {
        el.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          pushUndo();
          pkPainting = true;
          pkEraseDrag = e.button === 2;
          paintKey(k, pkEraseDrag);
        });
        el.addEventListener("pointerenter", () => {
          const info = document.getElementById("pk-hover-info");
          if (info) {
            const c = state.draft_per_key[k.led];
            info.textContent = c ? `${k.label} · LED ${k.led} · ${rgbToHex(c)}` : `${k.label} · LED ${k.led} · Off`;
          }
          if (pkPainting) paintKey(k, pkEraseDrag);
        });
        el.addEventListener("contextmenu", (e) => e.preventDefault());
      }
      board.appendChild(el);
      keyEls.push({ k, el });
    }
    plate.appendChild(board);
    host.innerHTML = "";
    host.appendChild(plate);
    return keyEls;
  }

  window.addEventListener("pointerup", () => { pkPainting = false; pkEraseDrag = false; });

  function paintKey(k, forceErase = false) {
    const tool = forceErase ? "eraser" : pkTool;
    if (tool === "pick") {
      const c = state.draft_per_key[k.led];
      if (c) { pkColor = c.slice(); syncPkColorUi(); toast("ok", `Picked ${rgbToHex(pkColor)}`); }
      return;
    }
    if (tool === "row") {
      for (const other of KEYS) if (other.row === k.row) state.draft_per_key[other.led] = pkColor.slice();
    } else if (tool === "eraser") {
      delete state.draft_per_key[k.led];
    } else {
      state.draft_per_key[k.led] = pkColor.slice();
    }
    state.draft_lighting.mode = 0x33;
    updatePerKeyBoard();
    saveState();
    checkDirty();
  }

  function applyZoneMask(mask) {
    pushUndo();
    const sets = {
      wasd: new Set(["W", "A", "S", "D"]),
      arrows: new Set(["▲", "◄", "▼", "►"]),
      mods: new Set(["Shift", "Ctrl", "Alt", "Win", "Fn", "App", "Tab", "Caps", "Enter", "Back", "Esc"]),
      frow: new Set(["Esc", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"]),
    };
    const hit = sets[mask];
    if (!hit) return;
    for (const k of KEYS) if (hit.has(k.label)) state.draft_per_key[k.led] = pkColor.slice();
    state.draft_lighting.mode = 0x33;
    updatePerKeyBoard();
    saveState();
    checkDirty();
  }

  function mirrorPerKey() {
    pushUndo();
    const next = { ...state.draft_per_key };
    for (const k of KEYS) {
      if (k.cx <= MAX_X / 2 && state.draft_per_key[k.led]) {
        const targetX = MAX_X - k.cx;
        let best = null, bestD = 999;
        for (const o of KEYS) {
          if (o.row !== k.row) continue;
          const d = Math.abs(o.cx - targetX);
          if (d < bestD) { bestD = d; best = o; }
        }
        if (best) next[best.led] = state.draft_per_key[k.led].slice();
      }
    }
    state.draft_per_key = next;
    state.draft_lighting.mode = 0x33;
    updatePerKeyBoard();
    saveState();
    checkDirty();
    toast("ok", "Mirrored left side to right");
  }

  function activeColorForMode(lighting) {
    if (lighting.color === 6) return lighting.custom_rgb || [97, 169, 246];
    return (PALETTE[lighting.color] || PALETTE[0]).rgb;
  }

  function keyGlowStyle(el, rgb, brFactor) {
    const r = Math.round(rgb[0] * brFactor);
    const g = Math.round(rgb[1] * brFactor);
    const b = Math.round(rgb[2] * brFactor);
    if (r + g + b < 10) {
      el.style.background = "";
      el.style.boxShadow = "";
      el.style.borderColor = "";
      el.style.borderBottomColor = "";
    } else {
      el.style.background = `linear-gradient(180deg, rgba(${r},${g},${b},0.34) 0%, rgba(${r},${g},${b},0.16) 55%, rgba(${Math.round(r*0.45)},${Math.round(g*0.45)},${Math.round(b*0.45)},0.32) 100%), var(--key-cap)`;
      el.style.borderColor = `rgba(${r},${g},${b},0.72)`;
      el.style.borderBottomColor = `rgba(${Math.round(r*0.55)},${Math.round(g*0.55)},${Math.round(b*0.55)},0.9)`;
      el.style.boxShadow = `0 0 14px rgba(${r},${g},${b},0.36), inset 0 1px 0 rgba(255,255,255,0.12), inset 0 0 10px rgba(${r},${g},${b},0.16)`;
    }
  }

  function hslRgb(h) {
    const hh = (((h % 1) + 1) % 1) * 6;
    const i = Math.floor(hh), f = hh - i, q = 1 - f;
    const m = [[1, f, 0], [q, 1, 0], [0, 1, f], [0, q, 1], [f, 0, 1], [1, 0, q]][i % 6];
    return [m[0] * 255, m[1] * 255, m[2] * 255];
  }

  let pausedTime = 0;
  function animateBoards(ts) {
    if (!animPaused) pausedTime = ts;
    const t = pausedTime * 0.001;
    const l = state.draft_lighting;
    const mode = hoverMode !== null ? hoverMode : l.mode;
    const br = (l.brightness ?? 63) / 63;
    const spd = 0.35 + (l.speed ?? 4) * 0.28;
    const dir = l.direction === 0 ? -1 : 1;
    const baseRgb = activeColorForMode(l);

    const targets = activePage === "overview" ? [boards.overview] : activePage === "effects" ? [boards.effects] : [];
    for (const keyList of targets) {
      if (!keyList) continue;
      for (const { k, el } of keyList) {
        if (mode === 0x33) { keyGlowStyle(el, state.draft_per_key[k.led] || [0, 0, 0], Math.max(0.25, br)); continue; }
        let rgb = baseRgb, kBr = br;
        const nx = k.cx / MAX_X, ny = k.cy / MAX_Y;
        switch (mode) {
          case 0: break;
          case 1: kBr *= 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * spd * 1.4)); break;
          case 2: rgb = hslRgb(t * spd * 0.12); break;
          case 3: kBr *= Math.pow(Math.max(0, Math.sin(t * spd * 2 + k.led * 1.7)), 14); break;
          case 4: kBr *= 0.15 + 0.85 * Math.pow(0.5 + 0.5 * Math.sin(t * spd * 1.6 + k.led * 4.3), 5); break;
          case 5: { const rp = ((t * spd * 1.1 + k.row * 0.45) % 2.2) - 0.1; kBr *= Math.max(0, 1 - Math.abs(nx - rp) * 5.5); break; }
          case 6: rgb = hslRgb(nx * dir - t * spd * 0.28); break;
          case 7: rgb = hslRgb(t * spd * 0.18 + Math.sin(t) * 0.05); break;
          case 8: { const col = ((t * spd * 0.9 + (k.led % 17) * 0.23) % 1.4) - 0.2; kBr *= Math.max(0, 1 - Math.abs(ny - col) * 4); break; }
          case 9: { const d = Math.hypot(nx - 0.45, ny - 0.5); kBr *= 0.2 + 0.8 * Math.pow(0.5 + 0.5 * Math.sin(d * 14 - t * spd * 3.5), 3); break; }
          case 10: rgb = hslRgb((nx + ny * 0.65) * dir - t * spd * 0.26); break;
          case 11: rgb = hslRgb(Math.atan2(ny - 0.5, nx - 0.5) / (Math.PI * 2) - t * spd * 0.25); break;
        }
        keyGlowStyle(el, rgb, kBr);
      }
    }
    requestAnimationFrame(animateBoards);
  }

  function updatePerKeyBoard() {
    if (!boards.perkey) return;
    let lit = 0;
    for (const { k, el } of boards.perkey) {
      const c = state.draft_per_key[k.led];
      if (c) { lit++; keyGlowStyle(el, c, 1); } else keyGlowStyle(el, [0, 0, 0], 0);
    }
    const cnt = document.getElementById("pk-count");
    if (cnt) cnt.textContent = `${lit} / ${KEYS.length} lit`;
  }

  function switchPage(page) {
    activePage = page;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("is-active", b.dataset.page === page));
    document.querySelectorAll(".page").forEach((p) => p.classList.toggle("hidden", p.dataset.page !== page));
    const crumb = document.getElementById("crumb-page");
    if (crumb) crumb.textContent = PAGE_LABELS[page] || page;
    if (page === "perkey") updatePerKeyBoard();
    updatePendingBar();
  }

  function renderModeGrid() {
    const grid = document.getElementById("mode-grid");
    if (!grid) return;
    grid.innerHTML = MODES.map((m, i) => `<button class="mode-chip ${state.draft_lighting.mode === i ? "is-active" : ""}" data-mode="${i}">${esc(m)}</button>`).join("");
    grid.querySelectorAll(".mode-chip").forEach((btn) => {
      const m = Number(btn.dataset.mode);
      btn.addEventListener("mouseenter", () => { hoverMode = m; document.getElementById("effects-preview-badge").textContent = `Previewing ${MODES[m]}`; });
      btn.addEventListener("mouseleave", () => { hoverMode = null; document.getElementById("effects-preview-badge").textContent = "Draft preview"; });
      btn.addEventListener("click", () => {
        state.draft_lighting.mode = m;
        if (m === 11) state.draft_lighting.direction = 0;
        syncEffectsUi();
        saveState();
        checkDirty();
      });
    });
  }

  function renderPalette() {
    const row = document.getElementById("fx-palette");
    if (!row) return;
    const hex = rgbToHex(state.draft_lighting.custom_rgb || [97, 169, 246]);
    row.innerHTML = PALETTE.map((p, i) =>
      `<button class="pal-btn ${state.draft_lighting.color === i ? "is-active" : ""}" data-slot="${i}" title="${p.name}" style="--sw:${rgbToHex(p.rgb)}"></button>`
    ).join("") + `<label class="color-chip-input" title="Custom color slot"><input type="color" id="fx-custom-color" value="${hex}" /><span class="mono">Custom</span></label>`;

    row.querySelectorAll(".pal-btn").forEach((b) => b.addEventListener("click", () => {
      state.draft_lighting.color = Number(b.dataset.slot);
      syncEffectsUi();
      saveState();
      checkDirty();
    }));
    const picker = document.getElementById("fx-custom-color");
    picker?.addEventListener("input", () => {
      state.draft_lighting.color = 6;
      state.draft_lighting.custom_rgb = hexToRgb(picker.value);
      state.last_custom_rgb = state.draft_lighting.custom_rgb;
      syncEffectsUi();
      checkDirty();
    });
    picker?.addEventListener("change", saveState);
  }

  function syncEffectsUi() {
    const l = state.draft_lighting;
    renderModeGrid();
    renderPalette();
    const fb = document.getElementById("fx-bright");
    const fs = document.getElementById("fx-speed");
    const ob = document.getElementById("ov-bright");
    fb.value = String(l.brightness); updateRangeFill(fb);
    ob.value = String(l.brightness); updateRangeFill(ob);
    document.getElementById("ov-bright-val").textContent = String(l.brightness);
    document.getElementById("fx-bright-val").textContent = `${l.brightness} / 63`;
    fs.value = String(l.speed); updateRangeFill(fs);
    document.getElementById("fx-speed-val").textContent = `${l.speed} / 7`;
    document.getElementById("fx-color-hex").textContent = rgbToHex(activeColorForMode(l));
    document.getElementById("fx-param-summary").textContent = `${l.mode === 0x33 ? "Per-key" : MODES[l.mode] || "Mode"} · ${l.brightness}`;
    document.querySelectorAll("#fx-dir-seg button").forEach((b) => {
      b.classList.toggle("is-active", Number(b.dataset.dir) === l.direction);
      b.disabled = l.mode === 11 && Number(b.dataset.dir) === 1;
    });
    document.getElementById("fx-dir-note").textContent = l.mode === 11 ? "Swirl locks direction 0" : "Normal or reverse";
  }

  function syncPkColorUi() {
    const hex = rgbToHex(pkColor);
    const inp = document.getElementById("pk-color");
    const lbl = document.getElementById("pk-color-hex");
    if (inp) inp.value = hex;
    if (lbl) lbl.textContent = hex;
  }

  function renderDesigns() {
    const grid = document.getElementById("design-grid");
    if (!grid) return;
    const filtered = designCat === "All" ? DESIGNS : DESIGNS.filter((d) => d.cat === designCat);
    grid.innerHTML = filtered.map((d) => {
      const colors = renderDesign(d.id);
      const keysHtml = KEYS.map((k) => {
        const c = colors[k.led] || [28, 32, 40];
        return `<div class="design-preview-key" style="left:${(k.x / MAX_X) * 100}%;top:${(k.y / MAX_Y) * 100}%;width:calc(${(k.w / MAX_X) * 100}% - 1px);height:calc(${(1 / MAX_Y) * 100}% - 1px);background:${rgbToHex(c)}"></div>`;
      }).join("");
      return `<button class="design-card" data-design="${esc(d.id)}">
        <div class="design-preview">${keysHtml}</div>
        <div class="design-card-foot"><strong>${esc(d.name)}</strong><span class="muted-sm">${esc(d.cat)}</span></div>
      </button>`;
    }).join("");

    grid.querySelectorAll(".design-card").forEach((card) => card.addEventListener("click", () => {
      pushUndo();
      const id = card.dataset.design;
      state.draft_per_key = renderDesign(id);
      state.draft_lighting.mode = 0x33;
      updatePerKeyBoard();
      saveState();
      checkDirty();
      toast("ok", `Loaded ${DESIGNS.find((x) => x.id === id)?.name}`);
    }));
  }

  function renderPresetsAndRules() {
    const strip = document.getElementById("overview-presets");
    if (strip) {
      strip.innerHTML = state.presets.map((p) =>
        `<button class="om-btn is-sm ${state.active_preset_id === p.id ? "is-selected" : ""}" data-apply-preset="${esc(p.id)}">${esc(p.name)}</button>`
      ).join("") || `<span class="muted">No saved presets</span>`;
      strip.querySelectorAll("[data-apply-preset]").forEach((b) => b.addEventListener("click", () => applyPresetById(b.dataset.applyPreset)));
    }
    const list = document.getElementById("preset-list");
    if (list) {
      list.innerHTML = state.presets.map((p) => `
        <div class="list-row">
          <div>
            <strong>${esc(p.name)}</strong>
            <div class="muted-sm mono">${p.kind === "perkey" ? `Per-key · ${Object.keys(p.per_key_colors || {}).length} keys` : `${MODES[p.lighting?.mode] || "Mode"} · ${p.lighting?.brightness ?? 63}`}</div>
          </div>
          <div class="btn-row">
            <button class="om-btn is-sm ${state.active_preset_id === p.id ? "is-selected" : ""}" data-apply-preset="${esc(p.id)}">Apply</button>
            <button class="om-btn is-sm is-danger" data-del-preset="${esc(p.id)}">Delete</button>
          </div>
        </div>
      `).join("") || `<div class="muted">No presets saved</div>`;
      list.querySelectorAll("[data-apply-preset]").forEach((b) => b.addEventListener("click", () => applyPresetById(b.dataset.applyPreset)));
      list.querySelectorAll("[data-del-preset]").forEach((b) => b.addEventListener("click", () => {
        state.presets = state.presets.filter((x) => x.id !== b.dataset.delPreset);
        saveState();
        renderPresetsAndRules();
      }));
    }
    const sel = document.getElementById("rule-preset");
    if (sel) sel.innerHTML = state.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
    const rList = document.getElementById("rules-list");
    if (rList) {
      rList.innerHTML = state.app_rules.map((r) => {
        const pn = state.presets.find((p) => p.id === r.preset_id)?.name || "Missing";
        return `<div class="list-row">
          <div><strong class="mono">${esc(r.exe_name)}</strong><div class="muted-sm">${esc(pn)}</div></div>
          <div class="btn-row">
            <label class="switch-inline"><input type="checkbox" ${r.enabled ? "checked" : ""} data-tog-rule="${esc(r.id)}" /></label>
            <button class="om-btn is-sm is-danger" data-del-rule="${esc(r.id)}">Remove</button>
          </div>
        </div>`;
      }).join("") || `<div class="muted">No auto-switch rules configured</div>`;
      rList.querySelectorAll("[data-tog-rule]").forEach((c) => c.addEventListener("change", () => {
        const rule = state.app_rules.find((x) => x.id === c.dataset.togRule);
        if (rule) { rule.enabled = c.checked; saveState(); }
      }));
      rList.querySelectorAll("[data-del-rule]").forEach((b) => b.addEventListener("click", () => {
        state.app_rules = state.app_rules.filter((x) => x.id !== b.dataset.delRule);
        saveState();
        renderPresetsAndRules();
      }));
    }
    const autoChk = document.getElementById("chk-auto-switch");
    if (autoChk) autoChk.checked = Boolean(state.auto_switch_enabled);
  }

  function applyPresetById(id) {
    const p = state.presets.find((x) => x.id === id);
    if (!p) return;
    state.active_preset_id = p.id;
    if (p.kind === "perkey") {
      state.draft_per_key = { ...(p.per_key_colors || {}) };
      state.draft_lighting = { ...(p.lighting || state.draft_lighting), mode: 0x33 };
      post({ type: "apply_per_key", colors: state.draft_per_key, brightness: state.draft_lighting.brightness, custom_rgb: state.draft_lighting.custom_rgb });
    } else {
      state.draft_lighting = { ...(p.lighting || state.draft_lighting) };
      post({ type: "apply_lighting", lighting: state.draft_lighting, force: false });
    }
    syncEffectsUi();
    updatePerKeyBoard();
    renderPresetsAndRules();
    saveState();
    markApplied();
  }

  function promptSavePreset(kind) {
    const name = prompt("Preset name:", kind === "perkey" ? "Custom Per-Key" : (MODES[state.draft_lighting.mode] || "Lighting"));
    if (!name || !name.trim()) return;
    const id = "preset-" + Date.now();
    state.presets.push({
      id, name: name.trim().slice(0, 40), kind,
      lighting: { ...state.draft_lighting },
      per_key_colors: kind === "perkey" ? { ...state.draft_per_key } : {},
    });
    state.active_preset_id = id;
    saveState();
    renderPresetsAndRules();
    toast("ok", `Saved ${name.trim()}`);
  }

  function updateSnapshotUi(snap) {
    hwSnapshot = snap;
    document.getElementById("sb-dot")?.classList.toggle("is-ok", Boolean(snap.connected));
    const link = document.getElementById("sb-link");
    if (link) link.textContent = snap.connected ? "Connected" : "Disconnected";
    const fwVer = snap.firmware?.version || "–";
    document.getElementById("sb-fw").textContent = `FW ${fwVer}`;
    document.getElementById("sb-meta").textContent = `04D9:A1CD · Guard ${snap.writes_this_hour}/${snap.max_writes_per_hour}`;
    document.getElementById("kpi-mode").textContent = snap.status?.mode_name || "–";
    document.getElementById("kpi-mode-meta").textContent = snap.connected ? (snap.last_message || "Synced over HID") : "Unplugged";
    document.getElementById("kpi-bright").textContent = snap.status ? `${snap.status.brightness} / 63` : "–";
    document.getElementById("kpi-fw").textContent = fwVer;
    document.getElementById("kpi-guard").textContent = `${snap.writes_this_hour} / ${snap.max_writes_per_hour}`;
    document.getElementById("kpi-guard-meta").textContent = snap.cooldown_ms > 0
      ? `Cooldown ${(snap.cooldown_ms / 1000).toFixed(1)} s`
      : "Writes per hour";
    document.getElementById("hero-status-badge").textContent = snap.connected ? `Live · ${snap.status?.mode_name || "Ready"}` : "Offline";
    document.getElementById("badge-fw").textContent = snap.connected && snap.firmware ? `04D9:A1CD · FW ${fwVer}` : "04D9:A1CD";
  }

  function appendLogs(entries) {
    if (!entries || !entries.length) return;
    const box = document.getElementById("packet-log");
    if (!box) return;
    if (box.querySelector(".muted")) box.innerHTML = "";
    for (const e of entries) {
      const row = document.createElement("div");
      row.className = "log-line";
      row.innerHTML = `<span class="log-dir-${esc(e.dir)}">${esc(e.dir)}</span><span>${esc(e.label)}</span><span class="muted-sm">${esc(e.hex)}</span>`;
      box.appendChild(row);
    }
    while (box.children.length > 140) box.firstChild.remove();
    box.scrollTop = box.scrollHeight;
  }

  function updateWinKbUi() {
    const wd = document.getElementById("win-delay"), ws = document.getElementById("win-speed");
    wd.value = String(winKb.repeat_delay); updateRangeFill(wd);
    document.getElementById("win-delay-val").textContent = DELAY_LABELS[winKb.repeat_delay] || String(winKb.repeat_delay);
    ws.value = String(winKb.repeat_speed); updateRangeFill(ws);
    document.getElementById("win-speed-val").textContent = `${winKb.repeat_speed} / 31`;
  }

  function updateLocks(e) {
    if (!e || typeof e.getModifierState !== "function") return;
    document.getElementById("lock-caps")?.classList.toggle("is-on", e.getModifierState("CapsLock"));
    document.getElementById("lock-num")?.classList.toggle("is-on", e.getModifierState("NumLock"));
    document.getElementById("lock-scroll")?.classList.toggle("is-on", e.getModifierState("ScrollLock"));
  }

  function updateNkroUi() {
    const now = performance.now();
    while (pressTimestamps.length && now - pressTimestamps[0] > 3000) pressTimestamps.shift();
    const cps = pressTimestamps.length / 3;
    document.getElementById("nkro-held").textContent = String(heldCodes.size);
    document.getElementById("nkro-peak").textContent = String(nkroPeak);
    document.getElementById("nkro-total").textContent = `${nkroTotal} presses`;
    document.getElementById("nkro-cps").textContent = cps.toFixed(1);
    document.getElementById("nkro-chatter").textContent = String(chatterCount);
    document.getElementById("nkro-chatter-meta").textContent = chatterCount > 0 ? "Bounce detected" : "Bounce under 35 ms";

    const testedCount = Array.from(testedCodes).map((c) => CODE_TO_LED[c]).filter((v) => v !== undefined);
    const uniqueTested = new Set(testedCount).size;
    document.getElementById("nkro-coverage-text").textContent = `${uniqueTested} / ${KEYS.length} keys tested`;
    document.getElementById("nkro-coverage-fill").style.width = `${Math.min(100, (uniqueTested / KEYS.length) * 100)}%`;

    const active = document.getElementById("nkro-active-list");
    if (active) {
      active.innerHTML = heldCodes.size
        ? Array.from(heldCodes).map((c) => `<kbd class="keycap">${esc(c)}</kbd>`).join("")
        : `<span class="muted">No keys held</span>`;
    }
    if (boards.tester) {
      const heldLeds = new Set(Array.from(heldCodes).map((c) => CODE_TO_LED[c]).filter((v) => v !== undefined));
      const testedLeds = new Set(testedCount);
      const chatterLeds = new Set(Array.from(chatterCodes).map((c) => CODE_TO_LED[c]).filter((v) => v !== undefined));
      for (const { k, el } of boards.tester) {
        el.classList.toggle("is-held", heldLeds.has(k.led));
        el.classList.toggle("is-tested", testedLeds.has(k.led));
        el.classList.toggle("is-chatter", chatterLeds.has(k.led));
      }
    }
  }

  function triggerApplyGlobal() {
    if (activePage === "perkey" || state.draft_lighting.mode === 0x33) {
      post({ type: "apply_per_key", colors: state.draft_per_key, brightness: state.draft_lighting.brightness, custom_rgb: state.draft_lighting.custom_rgb });
    } else {
      post({ type: "apply_lighting", lighting: state.draft_lighting, force: false });
    }
    markApplied();
  }

  function toggleModal(id, forceShow) {
    const bd = document.getElementById(id);
    if (!bd) return;
    const show = typeof forceShow === "boolean" ? forceShow : bd.classList.contains("hidden");
    bd.classList.toggle("hidden", !show);
    if (id === "cmd-backdrop" && show) {
      const inp = document.getElementById("cmd-input");
      inp.value = "";
      renderCmdList("");
      inp.focus();
    }
  }

  function renderCmdList(q) {
    const items = [
      ...PAGE_ORDER.map((k, idx) => ({ label: `Go to ${PAGE_LABELS[k]}`, hint: String(idx + 1), run: () => switchPage(k) })),
      ...MODES.map((m, i) => ({ label: `Effect: ${m}`, hint: "Preview", run: () => { state.draft_lighting.mode = i; syncEffectsUi(); switchPage("effects"); saveState(); checkDirty(); } })),
      ...THEMES.map((t) => ({ label: `Theme: ${t.name}`, hint: "Color", run: () => applyTheme(t.id) })),
      { label: "Apply to keyboard", hint: "Ctrl S", run: triggerApplyGlobal },
      { label: "Rescan devices", hint: "Ctrl R", run: () => { post({ type: "rescan" }); window.__omniKbUniversal.refreshDevices(); } },
      { label: "Keyboard shortcuts", hint: "?", run: () => toggleModal("help-backdrop", true) },
    ].filter((it) => it.label.toLowerCase().includes(q.toLowerCase()));
    const list = document.getElementById("cmd-list");
    list.innerHTML = items.map((it, i) => `<button class="cmd-item" data-cmd-i="${i}"><span>${esc(it.label)}</span><kbd class="keycap">${esc(it.hint)}</kbd></button>`).join("");
    list.querySelectorAll(".cmd-item").forEach((b) => b.addEventListener("click", () => {
      items[Number(b.dataset.cmdI)].run();
      toggleModal("cmd-backdrop", false);
    }));
  }

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    updateLocks(e);
    const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); toggleModal("cmd-backdrop"); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); document.getElementById("shell").classList.toggle("is-collapsed"); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); triggerApplyGlobal(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "q") { e.preventDefault(); post({ type: "save_and_exit", lighting: state.draft_lighting }); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") { e.preventDefault(); post({ type: "rescan" }); window.__omniKbUniversal.refreshDevices(); toast("ok", "Rescanning HID devices"); return; }
    if (e.key === "Escape") { toggleModal("cmd-backdrop", false); toggleModal("help-backdrop", false); return; }

    if (!inField && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === "?") { toggleModal("help-backdrop", true); return; }
      const tabIdx = Number(e.key) - 1;
      if (activePage !== "tester" && tabIdx >= 0 && tabIdx < PAGE_ORDER.length && e.key >= "1" && e.key <= "6") {
        switchPage(PAGE_ORDER[tabIdx]);
        return;
      }
    }

    if (activePage === "perkey" && (e.ctrlKey || e.metaKey)) {
      if (e.key.toLowerCase() === "z") { e.preventDefault(); doUndo(); return; }
      if (e.key.toLowerCase() === "y") { e.preventDefault(); doRedo(); return; }
    }

    if (activePage === "tester") {
      if (!heldCodes.has(e.code)) {
        const now = performance.now();
        const prevRel = releaseTimes.get(e.code);
        if (prevRel && now - prevRel < 35) {
          chatterCount++;
          chatterCodes.add(e.code);
          toast("bad", `Chatter detected on ${e.code} (${Math.round(now - prevRel)} ms)`);
        }
        if (lastPressTime > 0) {
          document.getElementById("nkro-latency").textContent = `Gap ${Math.round(now - lastPressTime)} ms`;
        }
        lastPressTime = now;
        pressTimestamps.push(now);
        heldCodes.add(e.code);
        testedCodes.add(e.code);
        nkroTotal++;
        nkroPeak = Math.max(nkroPeak, heldCodes.size);
        document.getElementById("nkro-last").textContent = e.key === " " ? "Space" : e.key;
        playKeyClick();
        updateNkroUi();
      }
      if (["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
    }
  });
  window.addEventListener("keyup", (e) => {
    updateLocks(e);
    releaseTimes.set(e.code, performance.now());
    if (heldCodes.delete(e.code)) updateNkroUi();
  });

  window.__kbReceive = (msg) => {
    switch (msg.type) {
      case "init":
        state = { ...state, ...(msg.state || {}) };
        if (msg.win_kb) winKb = msg.win_kb;
        if (msg.config_path) document.getElementById("config-path-label").textContent = msg.config_path;
        document.getElementById("app-version-label").textContent = "v0.2.0";
        applyTheme(state.theme || "cobalt", false);
        document.getElementById("chk-tray-mode").checked = Boolean(state.tray_mode);
        syncEffectsUi();
        updatePerKeyBoard();
        renderPresetsAndRules();
        updateWinKbUi();
        updateSnapshotUi(msg.snapshot);
        markApplied();
        setTimeout(() => window.__omniKbUniversal.refreshDevices(), 220);
        break;
      case "tick":
        updateSnapshotUi(msg.snapshot);
        appendLogs(msg.logs);
        for (const ev of msg.events || []) if (ev.kind === "toast") toast(ev.level, ev.message);
        break;
      case "toast": toast(msg.level, msg.message); break;
      case "auto_switch":
        state.active_preset_id = msg.preset_id;
        renderPresetsAndRules();
        toast("ok", `Switched to ${msg.preset_name}`);
        break;
      case "win_kb": winKb = msg.win_kb; updateWinKbUi(); break;
      case "running_apps": {
        const dl = document.getElementById("running-apps-list");
        if (dl) dl.innerHTML = (msg.apps || []).map((a) => `<option value="${esc(a)}"></option>`).join("");
        break;
      }
      case "export_json": {
        const blob = new Blob([msg.json], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = "omnikeyboard-backup.json"; a.click();
        URL.revokeObjectURL(url);
        toast("ok", "Exported backup JSON");
        break;
      }
      case "state_replaced":
        state = msg.state;
        applyTheme(state.theme || "cobalt", false);
        syncEffectsUi();
        updatePerKeyBoard();
        renderPresetsAndRules();
        markApplied();
        break;
    }
  };

  function wireUi() {
    boards.overview = buildBoard("overview-kb-stage", false);
    boards.effects = buildBoard("effects-kb-stage", false);
    boards.perkey = buildBoard("perkey-kb-stage", true);
    boards.tester = buildBoard("tester-kb-stage", false);

    const dots = document.getElementById("theme-dots");
    dots.innerHTML = THEMES.map((t) => `<button class="theme-dot" data-theme="${t.id}" title="${t.name}" style="--dot-color:${t.color}"></button>`).join("");
    dots.querySelectorAll(".theme-dot").forEach((d) => d.addEventListener("click", () => applyTheme(d.dataset.theme)));

    document.querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => switchPage(b.dataset.page)));
    document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => switchPage(b.dataset.goto)));
    document.getElementById("sidebar-toggle").addEventListener("click", () => document.getElementById("shell").classList.toggle("is-collapsed"));
    document.getElementById("btn-open-cmd").addEventListener("click", () => toggleModal("cmd-backdrop", true));
    document.getElementById("btn-open-help").addEventListener("click", () => toggleModal("help-backdrop", true));
    document.getElementById("btn-close-help").addEventListener("click", () => toggleModal("help-backdrop", false));
    document.getElementById("cmd-input").addEventListener("input", (e) => renderCmdList(e.target.value));
    document.getElementById("cmd-backdrop").addEventListener("click", (e) => { if (e.target.id === "cmd-backdrop") toggleModal("cmd-backdrop", false); });
    document.getElementById("help-backdrop").addEventListener("click", (e) => { if (e.target.id === "help-backdrop") toggleModal("help-backdrop", false); });

    document.getElementById("device-switcher").addEventListener("change", (e) => {
      const cat = window.__omniKbUniversal.getCatalog();
      const entry = cat.find((c) => c.id === e.target.value);
      window.__omniKbUniversal.updateSwitcherMeta();
      const uniNav = document.querySelector('[data-page="universal"].nav-item');
      if (entry && entry.kind !== "firefly") {
        uniNav.classList.remove("hidden");
        window.__omniKbUniversal.openUniversalDevice(entry);
        switchPage("universal");
      } else {
        uniNav.classList.add("hidden");
        switchPage("overview");
      }
    });

    document.getElementById("btn-rescan").addEventListener("click", () => { post({ type: "rescan" }); window.__omniKbUniversal.refreshDevices(); toast("ok", "Rescanning HID devices"); });
    document.getElementById("btn-apply-global").addEventListener("click", triggerApplyGlobal);
    document.getElementById("btn-pending-apply").addEventListener("click", triggerApplyGlobal);
    document.getElementById("btn-pending-discard").addEventListener("click", () => {
      if (!appliedSnapshotJson) return;
      const prev = JSON.parse(appliedSnapshotJson);
      state.draft_lighting = prev.l;
      state.draft_per_key = prev.pk;
      syncEffectsUi();
      updatePerKeyBoard();
      markApplied();
      saveState();
      toast("ok", "Reverted unsaved changes");
    });
    document.getElementById("btn-save-exit").addEventListener("click", () => post({ type: "save_and_exit", lighting: state.draft_lighting }));

    // Overview quick controls
    document.getElementById("ov-bright").addEventListener("input", (e) => { state.draft_lighting.brightness = Number(e.target.value); syncEffectsUi(); checkDirty(); });
    document.getElementById("ov-bright").addEventListener("change", saveState);
    document.getElementById("btn-toggle-anim").addEventListener("click", (e) => { animPaused = !animPaused; e.currentTarget.textContent = animPaused ? "Resume preview" : "Pause preview"; });
    document.getElementById("btn-night-dim").addEventListener("click", () => { state.draft_lighting.brightness = 16; syncEffectsUi(); saveState(); checkDirty(); });
    document.getElementById("btn-quick-off").addEventListener("click", () => { post({ type: "apply_lighting", lighting: { mode: 0, brightness: 0, speed: 1, direction: 1, color: 6, custom_rgb: [0, 0, 0] }, force: true }); });

    // Effects
    document.getElementById("fx-bright").addEventListener("input", (e) => { state.draft_lighting.brightness = Number(e.target.value); syncEffectsUi(); checkDirty(); });
    document.getElementById("fx-bright").addEventListener("change", saveState);
    document.getElementById("fx-speed").addEventListener("input", (e) => { state.draft_lighting.speed = Number(e.target.value); syncEffectsUi(); checkDirty(); });
    document.getElementById("fx-speed").addEventListener("change", saveState);
    document.querySelectorAll("#fx-dir-seg button").forEach((b) => b.addEventListener("click", () => {
      if (b.disabled) return;
      state.draft_lighting.direction = Number(b.dataset.dir);
      syncEffectsUi(); saveState(); checkDirty();
    }));
    document.getElementById("btn-fx-off").addEventListener("click", () => post({ type: "apply_lighting", lighting: { mode: 0, brightness: 0, speed: 1, direction: 1, color: 6, custom_rgb: [0, 0, 0] }, force: true }));
    document.getElementById("btn-fx-save-preset").addEventListener("click", () => promptSavePreset("mode"));

    // Per-key studio
    const pkSwatches = document.getElementById("pk-swatches");
    pkSwatches.innerHTML = [[97, 169, 246], [103, 200, 219], [158, 151, 242], [239, 115, 110], [225, 152, 94], [114, 195, 138], [237, 240, 244]]
      .map((rgb) => `<button class="sw-dot" style="--sw:${rgbToHex(rgb)}" data-rgb="${rgbToHex(rgb)}"></button>`).join("");
    pkSwatches.querySelectorAll(".sw-dot").forEach((s) => s.addEventListener("click", () => { pkColor = hexToRgb(s.dataset.rgb); syncPkColorUi(); }));
    document.getElementById("pk-color").addEventListener("input", (e) => { pkColor = hexToRgb(e.target.value); syncPkColorUi(); });
    document.querySelectorAll("#pk-tools button").forEach((b) => b.addEventListener("click", () => {
      pkTool = b.dataset.tool;
      document.querySelectorAll("#pk-tools button").forEach((x) => x.classList.toggle("is-active", x === b));
    }));
    document.getElementById("btn-pk-undo").addEventListener("click", doUndo);
    document.getElementById("btn-pk-redo").addEventListener("click", doRedo);
    document.getElementById("btn-pk-mirror").addEventListener("click", mirrorPerKey);
    document.getElementById("btn-pk-fill-all").addEventListener("click", () => { pushUndo(); for (const k of KEYS) state.draft_per_key[k.led] = pkColor.slice(); state.draft_lighting.mode = 0x33; updatePerKeyBoard(); saveState(); checkDirty(); });
    document.getElementById("btn-pk-clear").addEventListener("click", () => { pushUndo(); state.draft_per_key = {}; updatePerKeyBoard(); saveState(); checkDirty(); });
    document.querySelectorAll("[data-mask]").forEach((b) => b.addEventListener("click", () => applyZoneMask(b.dataset.mask)));
    document.getElementById("btn-pk-export").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ version: 1, layout: "CB-GK-16-TKL", colors: state.draft_per_key }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = "omnikeyboard-perkey.json"; a.click(); URL.revokeObjectURL(url);
      toast("ok", "Exported per-key design");
    });
    document.getElementById("btn-pk-import").addEventListener("click", () => document.getElementById("pk-import-file").click());
    document.getElementById("pk-import-file").addEventListener("change", (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const parsed = JSON.parse(String(r.result));
          const map = parsed.colors || parsed;
          pushUndo();
          state.draft_per_key = map;
          state.draft_lighting.mode = 0x33;
          updatePerKeyBoard(); saveState(); checkDirty();
          toast("ok", "Imported per-key design");
        } catch { toast("bad", "Invalid per-key JSON file"); }
      };
      r.readAsText(f);
    });
    document.getElementById("btn-pk-save-preset").addEventListener("click", () => promptSavePreset("perkey"));
    document.querySelectorAll("#design-cats button").forEach((b) => b.addEventListener("click", () => {
      designCat = b.dataset.cat;
      document.querySelectorAll("#design-cats button").forEach((x) => x.classList.toggle("is-active", x === b));
      renderDesigns();
    }));
    renderDesigns();

    // Presets & rules
    document.getElementById("btn-new-preset").addEventListener("click", () => promptSavePreset(state.draft_lighting.mode === 0x33 ? "perkey" : "mode"));
    document.getElementById("chk-auto-switch").addEventListener("change", (e) => { state.auto_switch_enabled = e.target.checked; saveState(); });
    document.getElementById("btn-refresh-apps").addEventListener("click", () => { post({ type: "list_running_apps" }); toast("ok", "Scanned running apps"); });
    document.getElementById("btn-add-rule").addEventListener("click", () => {
      const exe = document.getElementById("rule-exe").value.trim();
      const pid = document.getElementById("rule-preset").value;
      if (!exe || !pid) { toast("warn", "Enter an executable and pick a preset"); return; }
      state.app_rules.push({ id: "rule-" + Date.now(), exe_name: exe, preset_id: pid, enabled: true });
      document.getElementById("rule-exe").value = "";
      saveState(); renderPresetsAndRules();
    });

    // NKRO
    document.getElementById("btn-nkro-reset").addEventListener("click", () => {
      heldCodes.clear(); testedCodes.clear(); chatterCodes.clear(); releaseTimes.clear(); pressTimestamps.length = 0;
      nkroPeak = 0; nkroTotal = 0; chatterCount = 0; lastPressTime = 0;
      document.getElementById("nkro-last").textContent = "Press any key";
      document.getElementById("nkro-latency").textContent = "Latency –";
      updateNkroUi();
    });

    // System & HID
    document.getElementById("win-delay").addEventListener("input", (e) => { winKb.repeat_delay = Number(e.target.value); updateRangeFill(e.target); document.getElementById("win-delay-val").textContent = DELAY_LABELS[winKb.repeat_delay]; });
    document.getElementById("win-speed").addEventListener("input", (e) => { winKb.repeat_speed = Number(e.target.value); updateRangeFill(e.target); document.getElementById("win-speed-val").textContent = `${winKb.repeat_speed} / 31`; });
    document.getElementById("btn-win-kb-apply").addEventListener("click", () => post({ type: "apply_win_kb", win_kb: winKb }));
    document.getElementById("btn-win-kb-reload").addEventListener("click", () => post({ type: "reload_win_kb" }));
    document.getElementById("btn-open-win-kb").addEventListener("click", () => post({ type: "open_win_kb_settings" }));
    document.getElementById("chk-tray-mode").addEventListener("change", (e) => { state.tray_mode = e.target.checked; saveState(); toast("ok", e.target.checked ? "Tray mode enabled" : "Tray mode disabled"); });
    document.getElementById("btn-open-config").addEventListener("click", () => post({ type: "open_config_folder" }));
    document.getElementById("btn-export-json").addEventListener("click", () => post({ type: "export_json" }));
    document.getElementById("btn-import-json").addEventListener("click", () => document.getElementById("import-json-file").click());
    document.getElementById("import-json-file").addEventListener("change", (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      const r = new FileReader(); r.onload = () => post({ type: "import_json", json: String(r.result) }); r.readAsText(f);
    });
    document.getElementById("btn-export-hid").addEventListener("click", () => window.__omniKbUniversal.exportHidDescriptorJson());
    document.getElementById("btn-clear-logs").addEventListener("click", () => { post({ type: "clear_logs" }); document.getElementById("packet-log").innerHTML = `<div class="muted">Log cleared</div>`; });

    window.addEventListener("resize", drawAsciiField);
    drawAsciiField();
    syncPkColorUi();
    syncUndoUi();
    requestAnimationFrame(animateBoards);
    post({ type: "ready" });
    post({ type: "list_running_apps" });
  }

  document.addEventListener("DOMContentLoaded", wireUi);
})();
