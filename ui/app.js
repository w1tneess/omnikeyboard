/* OmniKeyboard Studio Renderer */
(() => {
  const { KEYS, MAX_X, MAX_Y, CODE_TO_LED, DESIGNS, renderDesign } = window.__kbLayout;

  const MODES = [
    "Static", "Breathe", "Fade", "Reactive", "Little Stars", "Laser",
    "Wave", "Neon", "Raindrop", "Ripple", "Diagonal Wave", "Swirl",
  ];
  const PALETTE = [
    { name: "Red", rgb: [255, 0, 0] },
    { name: "Green", rgb: [0, 255, 0] },
    { name: "Yellow", rgb: [255, 255, 0] },
    { name: "Blue", rgb: [0, 0, 255] },
    { name: "Cyan", rgb: [0, 255, 255] },
    { name: "Magenta", rgb: [255, 0, 255] },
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
  const PAGE_LABELS = {
    overview: "Overview", effects: "Effects & RGB", perkey: "Per-key studio",
    presets: "Presets & rules", tester: "Key tester & NKRO", system: "Windows & HID", universal: "Device studio",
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
  let hwSnapshot = { connected: false, writes_this_hour: 0, max_writes_per_hour: 60, cooldown_ms: 0 };
  let activePage = "overview";
  let hoverMode = null;
  let pkTool = "brush";
  let pkColor = [97, 169, 246];
  let pkPainting = false;
  let pkEraseDrag = false;
  let designCat = "All";
  let winKb = { repeat_delay: 1, repeat_speed: 31 };

  // NKRO tester state
  const heldCodes = new Set();
  const testedCodes = new Set();
  let nkroPeak = 0;
  let nkroTotal = 0;

  const boards = {};

  function post(obj) {
    if (window.ipc && window.ipc.postMessage) {
      window.ipc.postMessage(JSON.stringify(obj));
    }
  }
  function saveState() {
    post({ type: "save_state", state });
  }
  function rgbToHex([r, g, b]) {
    return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  function hexToRgb(hex) {
    const h = hex.replace("#", "");
    return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
  }
  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  }
  function toast(level, message) {
    const stack = document.getElementById("toast-stack");
    if (!stack) return;
    const el = document.createElement("div");
    el.className = `toast ${level === "warn" ? "is-warn" : level === "bad" ? "is-bad" : ""}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => { el.remove(); }, 3200);
  }
  window.__kbToast = toast;

  // Ambient ASCII phosphor field (OpenMouse motif)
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
    const cols = Math.min(96, Math.floor(w / cw));
    const rows = Math.min(36, Math.floor(h / ch));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const nx = c / cols, ny = r / rows;
        const glow = Math.max(0, 1 - Math.hypot((nx - 0.92) * 1.15, ny * 1.4));
        const noise = 0.5 + 0.5 * Math.sin(c * 0.42 + r * 0.31) * Math.cos(r * 0.57 - c * 0.19);
        const val = glow * (0.45 + 0.55 * noise);
        if (val < 0.09) continue;
        const glyph = ramp[Math.min(ramp.length - 1, Math.floor(val * ramp.length))];
        ctx.globalAlpha = Math.min(0.26, val * 0.28);
        ctx.fillText(glyph, c * cw, (r + 1) * ch);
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
      for (const other of KEYS) {
        if (other.row === k.row) state.draft_per_key[other.led] = pkColor.slice();
      }
    } else if (tool === "eraser") {
      delete state.draft_per_key[k.led];
    } else {
      state.draft_per_key[k.led] = pkColor.slice();
    }
    updatePerKeyBoard();
    saveState();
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
      el.style.boxShadow = `0 0 14px rgba(${r},${g},${b},0.38), inset 0 1px 0 rgba(255,255,255,0.12), inset 0 0 10px rgba(${r},${g},${b},0.18)`;
    }
  }

  function updateRangeFill(el) {
    if (!el) return;
    const min = Number(el.min || 0), max = Number(el.max || 100), val = Number(el.value || 0);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    el.style.setProperty("--pct", `${pct}%`);
  }

  function hslRgb(h) {
    const hh = (((h % 1) + 1) % 1) * 6;
    const i = Math.floor(hh), f = hh - i;
    const q = 1 - f;
    const m = [[1, f, 0], [q, 1, 0], [0, 1, f], [0, q, 1], [f, 0, 1], [1, 0, q]][i % 6];
    return [m[0] * 255, m[1] * 255, m[2] * 255];
  }

  function animateBoards(ts) {
    const t = ts * 0.001;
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
        if (mode === 0x33) {
          keyGlowStyle(el, state.draft_per_key[k.led] || [0, 0, 0], Math.max(0.25, br));
          continue;
        }
        let rgb = baseRgb;
        let kBr = br;
        const nx = k.cx / MAX_X, ny = k.cy / MAX_Y;
        switch (mode) {
          case 0: break; // Static
          case 1: kBr *= 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * spd * 1.4)); break; // Breathe
          case 2: rgb = hslRgb(t * spd * 0.12); break; // Fade
          case 3: { // Reactive
            const hit = Math.pow(Math.max(0, Math.sin(t * spd * 2 + k.led * 1.7)), 14);
            kBr *= hit;
            break;
          }
          case 4: { // Little Stars
            const tw = Math.pow(0.5 + 0.5 * Math.sin(t * spd * 1.6 + k.led * 4.3), 5);
            kBr *= 0.15 + 0.85 * tw;
            break;
          }
          case 5: { // Laser
            const rowPhase = ((t * spd * 1.1 + k.row * 0.45) % 2.2) - 0.1;
            const d = Math.abs(nx - rowPhase);
            kBr *= Math.max(0, 1 - d * 5.5);
            break;
          }
          case 6: rgb = hslRgb(nx * dir - t * spd * 0.28); break; // Wave
          case 7: rgb = hslRgb(t * spd * 0.18 + Math.sin(t) * 0.05); break; // Neon
          case 8: { // Raindrop
            const col = ((t * spd * 0.9 + (k.led % 17) * 0.23) % 1.4) - 0.2;
            kBr *= Math.max(0, 1 - Math.abs(ny - col) * 4);
            break;
          }
          case 9: { // Ripple
            const dist = Math.hypot(nx - 0.45, ny - 0.5);
            kBr *= 0.2 + 0.8 * Math.pow(0.5 + 0.5 * Math.sin(dist * 14 - t * spd * 3.5), 3);
            break;
          }
          case 10: rgb = hslRgb((nx + ny * 0.65) * dir - t * spd * 0.26); break; // Diagonal Wave
          case 11: rgb = hslRgb(Math.atan2(ny - 0.5, nx - 0.5) / (Math.PI * 2) - t * spd * 0.25); break; // Swirl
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
      if (c) { lit++; keyGlowStyle(el, c, 1); }
      else keyGlowStyle(el, [0, 0, 0], 0);
    }
    const cnt = document.getElementById("pk-count");
    if (cnt) cnt.textContent = `${lit} keys lit`;
  }

  function switchPage(page) {
    activePage = page;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("is-active", b.dataset.page === page));
    document.querySelectorAll(".page").forEach((p) => p.classList.toggle("hidden", p.dataset.page !== page));
    const crumb = document.getElementById("crumb-page");
    if (crumb) crumb.textContent = PAGE_LABELS[page] || page;
    if (page === "perkey") updatePerKeyBoard();
  }

  function renderModeGrid() {
    const grid = document.getElementById("mode-grid");
    if (!grid) return;
    grid.innerHTML = MODES.map((m, i) => `<button class="mode-chip ${state.draft_lighting.mode === i ? "is-active" : ""}" data-mode="${i}">${esc(m)}</button>`).join("");
    grid.querySelectorAll(".mode-chip").forEach((btn) => {
      const m = Number(btn.dataset.mode);
      btn.addEventListener("mouseenter", () => {
        hoverMode = m;
        document.getElementById("effects-preview-badge").textContent = `Previewing ${MODES[m]}`;
      });
      btn.addEventListener("mouseleave", () => {
        hoverMode = null;
        document.getElementById("effects-preview-badge").textContent = "No flash write until Apply";
      });
      btn.addEventListener("click", () => {
        state.draft_lighting.mode = m;
        if (m === 11) state.draft_lighting.direction = 0;
        syncEffectsUi();
        saveState();
      });
    });
  }

  function renderPalette() {
    const row = document.getElementById("fx-palette");
    if (!row) return;
    const hex = rgbToHex(state.draft_lighting.custom_rgb || [97, 169, 246]);
    row.innerHTML = PALETTE.map((p, i) =>
      `<button class="pal-btn ${state.draft_lighting.color === i ? "is-active" : ""}" data-slot="${i}" title="${p.name}" style="--sw:${rgbToHex(p.rgb)}"></button>`
    ).join("") + `<label class="color-chip-input" title="Custom color (slot 6)"><input type="color" id="fx-custom-color" value="${hex}" /><span class="mono" id="fx-custom-lbl">Custom</span></label>`;

    row.querySelectorAll(".pal-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.draft_lighting.color = Number(b.dataset.slot);
        syncEffectsUi();
        saveState();
      });
    });
    const picker = document.getElementById("fx-custom-color");
    picker?.addEventListener("input", () => {
      state.draft_lighting.color = 6;
      state.draft_lighting.custom_rgb = hexToRgb(picker.value);
      state.last_custom_rgb = state.draft_lighting.custom_rgb;
      syncEffectsUi();
    });
    picker?.addEventListener("change", () => saveState());
  }

  function syncEffectsUi() {
    const l = state.draft_lighting;
    renderModeGrid();
    renderPalette();
    const fb = document.getElementById("fx-bright");
    const fs = document.getElementById("fx-speed");
    fb.value = String(l.brightness); updateRangeFill(fb);
    document.getElementById("fx-bright-val").textContent = `${l.brightness} / 63`;
    fs.value = String(l.speed); updateRangeFill(fs);
    document.getElementById("fx-speed-val").textContent = `${l.speed} / 7`;
    document.getElementById("fx-color-hex").textContent = rgbToHex(activeColorForMode(l));
    document.getElementById("fx-param-summary").textContent = `${l.mode === 0x33 ? "Per-Key" : MODES[l.mode] || "Mode"} · ${l.brightness}`;
    document.querySelectorAll("#fx-dir-seg button").forEach((b) => {
      b.classList.toggle("is-active", Number(b.dataset.dir) === l.direction);
      b.disabled = l.mode === 11 && Number(b.dataset.dir) === 1;
    });
    document.getElementById("fx-dir-note").textContent = l.mode === 11 ? "Swirl requires direction 0" : "Normal / reverse";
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
        const c = colors[k.led] || [30, 34, 42];
        return `<div class="design-preview-key" style="left:${(k.x / MAX_X) * 100}%;top:${(k.y / MAX_Y) * 100}%;width:calc(${(k.w / MAX_X) * 100}% - 1px);height:calc(${(1 / MAX_Y) * 100}% - 1px);background:${rgbToHex(c)}"></div>`;
      }).join("");
      return `<button class="design-card" data-design="${esc(d.id)}">
        <div class="design-preview">${keysHtml}</div>
        <div class="design-card-foot"><strong>${esc(d.name)}</strong><span class="muted-sm">${esc(d.cat)}</span></div>
      </button>`;
    }).join("");

    grid.querySelectorAll(".design-card").forEach((card) => {
      card.addEventListener("click", () => {
        const id = card.dataset.design;
        state.draft_per_key = renderDesign(id);
        state.draft_lighting.mode = 0x33;
        updatePerKeyBoard();
        saveState();
        toast("ok", `Loaded "${DESIGNS.find((x) => x.id === id)?.name}" — press Upload to write`);
      });
    });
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
            <div class="muted-sm mono">${p.kind === "perkey" ? `Per-key (${Object.keys(p.per_key_colors || {}).length} keys)` : `${MODES[p.lighting?.mode] || "Mode"} · brightness ${p.lighting?.brightness ?? 63}`}</div>
          </div>
          <div class="btn-row">
            <button class="om-btn is-sm is-primary" data-apply-preset="${esc(p.id)}">Apply</button>
            <button class="om-btn is-sm is-danger" data-del-preset="${esc(p.id)}">Delete</button>
          </div>
        </div>
      `).join("") || `<div class="muted">No presets yet</div>`;
      list.querySelectorAll("[data-apply-preset]").forEach((b) => b.addEventListener("click", () => applyPresetById(b.dataset.applyPreset)));
      list.querySelectorAll("[data-del-preset]").forEach((b) => b.addEventListener("click", () => {
        state.presets = state.presets.filter((x) => x.id !== b.dataset.delPreset);
        saveState();
        renderPresetsAndRules();
      }));
    }

    const sel = document.getElementById("rule-preset");
    if (sel) {
      sel.innerHTML = state.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
    }
    const rList = document.getElementById("rules-list");
    if (rList) {
      rList.innerHTML = state.app_rules.map((r) => {
        const pn = state.presets.find((p) => p.id === r.preset_id)?.name || "Missing preset";
        return `<div class="list-row">
          <div><strong class="mono">${esc(r.exe_name)}</strong><div class="muted-sm">Switches to ${esc(pn)}</div></div>
          <div class="btn-row">
            <label class="switch-inline"><input type="checkbox" ${r.enabled ? "checked" : ""} data-tog-rule="${esc(r.id)}" /></label>
            <button class="om-btn is-sm is-danger" data-del-rule="${esc(r.id)}">Remove</button>
          </div>
        </div>`;
      }).join("") || `<div class="muted">No auto-switch rules yet.</div>`;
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
  }

  function promptSavePreset(kind) {
    const name = prompt("Preset name:", kind === "perkey" ? "Custom Per-Key" : (MODES[state.draft_lighting.mode] || "Lighting"));
    if (!name || !name.trim()) return;
    const id = "preset-" + Date.now();
    state.presets.push({
      id,
      name: name.trim().slice(0, 40),
      kind,
      lighting: { ...state.draft_lighting },
      per_key_colors: kind === "perkey" ? { ...state.draft_per_key } : {},
    });
    state.active_preset_id = id;
    saveState();
    renderPresetsAndRules();
    toast("ok", `Saved preset "${name.trim()}"`);
  }

  function updateSnapshotUi(snap) {
    hwSnapshot = snap;
    const dot = document.getElementById("sb-dot");
    const link = document.getElementById("sb-link");
    const sbFw = document.getElementById("sb-fw");
    const sbMeta = document.getElementById("sb-meta");
    if (dot) dot.classList.toggle("is-ok", Boolean(snap.connected));
    if (link) link.textContent = snap.connected ? "Connected" : "Disconnected";
    const fwVer = snap.firmware?.version || "–";
    if (sbFw) sbFw.textContent = `FW ${fwVer}`;
    if (sbMeta) sbMeta.textContent = `04D9:A1CD · Guard ${snap.writes_this_hour}/${snap.max_writes_per_hour}`;

    document.getElementById("kpi-mode").textContent = snap.status?.mode_name || "–";
    document.getElementById("kpi-mode-meta").textContent = snap.connected ? (snap.last_message || "Synced over HID") : "Unplugged";
    document.getElementById("kpi-bright").textContent = snap.status ? `${snap.status.brightness} / 63` : "–";
    document.getElementById("kpi-fw").textContent = fwVer;
    document.getElementById("kpi-guard").textContent = `${snap.writes_this_hour} / ${snap.max_writes_per_hour}`;
    const gFill = document.getElementById("kpi-guard-fill");
    if (gFill) {
      const pct = Math.min(100, (snap.writes_this_hour / Math.max(1, snap.max_writes_per_hour)) * 100);
      gFill.style.width = `${pct}%`;
      gFill.style.background = pct >= 85 ? "var(--bad)" : pct >= 55 ? "var(--warn)" : "var(--accent)";
    }
    document.getElementById("kpi-guard-meta").textContent = snap.cooldown_ms > 0
      ? `Cooldown ${(snap.cooldown_ms / 1000).toFixed(1)}s`
      : "Writes/hr · ≥ 2.0 s gap";
    document.getElementById("hero-status-badge").textContent = snap.connected ? `Live · ${snap.status?.mode_name || "Ready"}` : "Offline preview";
    document.getElementById("badge-fw").textContent = snap.connected && snap.firmware ? `04D9:A1CD · FW ${fwVer}` : "04D9:A1CD · TKL";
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
    const wd = document.getElementById("win-delay");
    const ws = document.getElementById("win-speed");
    wd.value = String(winKb.repeat_delay); updateRangeFill(wd);
    document.getElementById("win-delay-val").textContent = DELAY_LABELS[winKb.repeat_delay] || String(winKb.repeat_delay);
    ws.value = String(winKb.repeat_speed); updateRangeFill(ws);
    document.getElementById("win-speed-val").textContent = `${winKb.repeat_speed} / 31`;
  }

  // NKRO Key Tester
  function updateNkroUi() {
    document.getElementById("nkro-held").textContent = String(heldCodes.size);
    document.getElementById("nkro-peak").textContent = String(nkroPeak);
    document.getElementById("nkro-total").textContent = String(nkroTotal);
    const active = document.getElementById("nkro-active-list");
    if (active) {
      active.innerHTML = heldCodes.size
        ? Array.from(heldCodes).map((c) => `<span class="badge is-accent">${esc(c)}</span>`).join("")
        : `<span class="muted">No keys held</span>`;
    }
    if (boards.tester) {
      const heldLeds = new Set(Array.from(heldCodes).map((c) => CODE_TO_LED[c]).filter((v) => v !== undefined));
      const testedLeds = new Set(Array.from(testedCodes).map((c) => CODE_TO_LED[c]).filter((v) => v !== undefined));
      for (const { k, el } of boards.tester) {
        el.classList.toggle("is-held", heldLeds.has(k.led));
        el.classList.toggle("is-tested", testedLeds.has(k.led));
      }
    }
  }

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); toggleCmdPalette(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); document.getElementById("shell").classList.toggle("is-collapsed"); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); triggerApplyGlobal(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "q") { e.preventDefault(); post({ type: "save_and_exit", lighting: state.draft_lighting }); return; }
    if (e.key === "Escape") { document.getElementById("cmd-backdrop").classList.add("hidden"); }

    if (activePage === "tester") {
      if (!heldCodes.has(e.code)) {
        heldCodes.add(e.code);
        testedCodes.add(e.code);
        nkroTotal++;
        nkroPeak = Math.max(nkroPeak, heldCodes.size);
        document.getElementById("nkro-last").textContent = e.key === " " ? "Space" : e.key;
        document.getElementById("nkro-code").textContent = `${e.code} · keyCode ${e.keyCode}`;
        updateNkroUi();
      }
      if (["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
    }
  });
  window.addEventListener("keyup", (e) => {
    if (heldCodes.delete(e.code)) updateNkroUi();
  });

  function triggerApplyGlobal() {
    if (activePage === "perkey" || state.draft_lighting.mode === 0x33) {
      post({ type: "apply_per_key", colors: state.draft_per_key, brightness: state.draft_lighting.brightness, custom_rgb: state.draft_lighting.custom_rgb });
    } else {
      post({ type: "apply_lighting", lighting: state.draft_lighting, force: false });
    }
  }

  // Command Palette
  function toggleCmdPalette() {
    const bd = document.getElementById("cmd-backdrop");
    const inp = document.getElementById("cmd-input");
    const show = bd.classList.contains("hidden");
    bd.classList.toggle("hidden", !show);
    if (show) { inp.value = ""; renderCmdList(""); inp.focus(); }
  }
  function renderCmdList(q) {
    const items = [
      ...Object.entries(PAGE_LABELS).filter(([k]) => k !== "universal").map(([k, v]) => ({ label: `Go to ${v}`, hint: "Page", run: () => switchPage(k) })),
      ...MODES.map((m, i) => ({ label: `Effect: ${m}`, hint: "Preview", run: () => { state.draft_lighting.mode = i; syncEffectsUi(); switchPage("effects"); saveState(); } })),
      ...THEMES.map((t) => ({ label: `Theme: ${t.name}`, hint: "UI", run: () => applyTheme(t.id) })),
      { label: "Apply to keyboard", hint: "Ctrl+S", run: triggerApplyGlobal },
      { label: "Rescan devices", hint: "HID", run: () => { post({ type: "rescan" }); window.__omniKbUniversal.refreshDevices(); } },
    ].filter((it) => it.label.toLowerCase().includes(q.toLowerCase()));
    const list = document.getElementById("cmd-list");
    list.innerHTML = items.map((it, i) => `<button class="cmd-item" data-cmd-i="${i}"><span>${esc(it.label)}</span><span class="muted-sm">${esc(it.hint)}</span></button>`).join("");
    list.querySelectorAll(".cmd-item").forEach((b) => b.addEventListener("click", () => {
      items[Number(b.dataset.cmdI)].run();
      document.getElementById("cmd-backdrop").classList.add("hidden");
    }));
  }

  // Rust IPC receiver
  window.__kbReceive = (msg) => {
    switch (msg.type) {
      case "init":
        state = { ...state, ...(msg.state || {}) };
        if (msg.win_kb) winKb = msg.win_kb;
        if (msg.config_path) document.getElementById("config-path-label").textContent = msg.config_path;
        if (msg.version) document.getElementById("app-version-label").textContent = `v${msg.version} · 17+ brands`;
        applyTheme(state.theme || "cobalt", false);
        document.getElementById("chk-tray-mode").checked = Boolean(state.tray_mode);
        syncEffectsUi();
        updatePerKeyBoard();
        renderPresetsAndRules();
        updateWinKbUi();
        updateSnapshotUi(msg.snapshot);
        setTimeout(() => window.__omniKbUniversal.refreshDevices(), 220);
        break;
      case "tick":
        updateSnapshotUi(msg.snapshot);
        appendLogs(msg.logs);
        for (const ev of msg.events || []) {
          if (ev.kind === "toast") toast(ev.level, ev.message);
        }
        break;
      case "toast":
        toast(msg.level, msg.message);
        break;
      case "auto_switch":
        state.active_preset_id = msg.preset_id;
        renderPresetsAndRules();
        toast("ok", `Auto-switched to ${msg.preset_name}`);
        break;
      case "win_kb":
        winKb = msg.win_kb;
        updateWinKbUi();
        break;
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
        toast("ok", "Backup JSON exported");
        break;
      }
      case "state_replaced":
        state = msg.state;
        applyTheme(state.theme || "cobalt", false);
        syncEffectsUi();
        updatePerKeyBoard();
        renderPresetsAndRules();
        break;
    }
  };

  function wireUi() {
    boards.overview = buildBoard("overview-kb-stage", false);
    boards.effects = buildBoard("effects-kb-stage", false);
    boards.perkey = buildBoard("perkey-kb-stage", true);
    boards.tester = buildBoard("tester-kb-stage", false);

    // Theme dots
    const dots = document.getElementById("theme-dots");
    dots.innerHTML = THEMES.map((t) => `<button class="theme-dot" data-theme="${t.id}" title="${t.name}" style="--dot-color:${t.color}"></button>`).join("");
    dots.querySelectorAll(".theme-dot").forEach((d) => d.addEventListener("click", () => applyTheme(d.dataset.theme)));

    // Nav
    document.querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => switchPage(b.dataset.page)));
    document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => switchPage(b.dataset.goto)));
    document.getElementById("sidebar-toggle").addEventListener("click", () => document.getElementById("shell").classList.toggle("is-collapsed"));
    document.getElementById("btn-open-cmd").addEventListener("click", toggleCmdPalette);
    document.getElementById("cmd-input").addEventListener("input", (e) => renderCmdList(e.target.value));
    document.getElementById("cmd-backdrop").addEventListener("click", (e) => { if (e.target.id === "cmd-backdrop") e.currentTarget.classList.add("hidden"); });

    // Device switcher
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

    // Global actions
    document.getElementById("btn-rescan").addEventListener("click", () => { post({ type: "rescan" }); window.__omniKbUniversal.refreshDevices(); toast("ok", "Rescanning HID devices…"); });
    document.getElementById("btn-apply-global").addEventListener("click", triggerApplyGlobal);
    document.getElementById("btn-save-exit").addEventListener("click", () => post({ type: "save_and_exit", lighting: state.draft_lighting }));

    // Effects
    document.getElementById("fx-bright").addEventListener("input", (e) => { state.draft_lighting.brightness = Number(e.target.value); syncEffectsUi(); });
    document.getElementById("fx-bright").addEventListener("change", saveState);
    document.getElementById("fx-speed").addEventListener("input", (e) => { state.draft_lighting.speed = Number(e.target.value); syncEffectsUi(); });
    document.getElementById("fx-speed").addEventListener("change", saveState);
    document.querySelectorAll("#fx-dir-seg button").forEach((b) => b.addEventListener("click", () => {
      if (b.disabled) return;
      state.draft_lighting.direction = Number(b.dataset.dir);
      syncEffectsUi();
      saveState();
    }));
    document.getElementById("btn-fx-apply").addEventListener("click", () => post({ type: "apply_lighting", lighting: state.draft_lighting, force: false }));
    document.getElementById("btn-fx-off").addEventListener("click", () => {
      post({ type: "apply_lighting", lighting: { mode: 0, brightness: 0, speed: 1, direction: 1, color: 6, custom_rgb: [0, 0, 0] }, force: true });
    });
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
    document.getElementById("btn-pk-fill-all").addEventListener("click", () => {
      for (const k of KEYS) state.draft_per_key[k.led] = pkColor.slice();
      updatePerKeyBoard(); saveState();
    });
    document.getElementById("btn-pk-clear").addEventListener("click", () => {
      state.draft_per_key = {}; updatePerKeyBoard(); saveState();
    });
    document.getElementById("btn-pk-upload").addEventListener("click", () => {
      post({ type: "apply_per_key", colors: state.draft_per_key, brightness: state.draft_lighting.brightness, custom_rgb: state.draft_lighting.custom_rgb });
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
    document.getElementById("btn-refresh-apps").addEventListener("click", () => { post({ type: "list_running_apps" }); toast("ok", "Updated running apps list"); });
    document.getElementById("btn-add-rule").addEventListener("click", () => {
      const exe = document.getElementById("rule-exe").value.trim();
      const pid = document.getElementById("rule-preset").value;
      if (!exe || !pid) { toast("warn", "Enter an executable name and pick a preset"); return; }
      state.app_rules.push({ id: "rule-" + Date.now(), exe_name: exe, preset_id: pid, enabled: true });
      document.getElementById("rule-exe").value = "";
      saveState();
      renderPresetsAndRules();
    });

    // NKRO
    document.getElementById("btn-nkro-reset").addEventListener("click", () => {
      heldCodes.clear(); testedCodes.clear(); nkroPeak = 0; nkroTotal = 0;
      document.getElementById("nkro-last").textContent = "–";
      document.getElementById("nkro-code").textContent = "Press any key";
      updateNkroUi();
    });

    // System & HID
    document.getElementById("win-delay").addEventListener("input", (e) => {
      winKb.repeat_delay = Number(e.target.value);
      updateRangeFill(e.target);
      document.getElementById("win-delay-val").textContent = DELAY_LABELS[winKb.repeat_delay];
    });
    document.getElementById("win-speed").addEventListener("input", (e) => {
      winKb.repeat_speed = Number(e.target.value);
      updateRangeFill(e.target);
      document.getElementById("win-speed-val").textContent = `${winKb.repeat_speed} / 31`;
    });
    document.getElementById("btn-win-kb-apply").addEventListener("click", () => post({ type: "apply_win_kb", win_kb: winKb }));
    document.getElementById("btn-win-kb-reload").addEventListener("click", () => post({ type: "reload_win_kb" }));
    document.getElementById("btn-open-win-kb").addEventListener("click", () => post({ type: "open_win_kb_settings" }));
    document.getElementById("chk-tray-mode").addEventListener("change", (e) => { state.tray_mode = e.target.checked; saveState(); toast("ok", e.target.checked ? "Tray mode enabled" : "Tray mode disabled"); });
    document.getElementById("btn-open-config").addEventListener("click", () => post({ type: "open_config_folder" }));
    document.getElementById("btn-export-json").addEventListener("click", () => post({ type: "export_json" }));
    document.getElementById("btn-import-json").addEventListener("click", () => document.getElementById("import-json-file").click());
    document.getElementById("import-json-file").addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => post({ type: "import_json", json: String(r.result) });
      r.readAsText(f);
    });
    document.getElementById("btn-export-hid").addEventListener("click", () => window.__omniKbUniversal.exportHidDescriptorJson());
    document.getElementById("btn-clear-logs").addEventListener("click", () => {
      post({ type: "clear_logs" });
      document.getElementById("packet-log").innerHTML = `<div class="muted">Log cleared.</div>`;
    });

    window.addEventListener("resize", drawAsciiField);
    drawAsciiField();
    syncPkColorUi();
    requestAnimationFrame(animateBoards);
    post({ type: "ready" });
    post({ type: "list_running_apps" });
  }

  document.addEventListener("DOMContentLoaded", wireUi);
})();
