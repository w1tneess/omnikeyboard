/* OmniKeyboard Universal OpenMouse Keyboard Studio
 * Dynamically loads the offline @openmouse/keyboard-protocol bundle (17+ brands)
 * and renders capability-driven controls for any supported non-Firefly keyboard.
 */
(() => {
  let omLoaded = false;
  let omLoading = null;
  let activeClient = null;
  let activeEntry = null;
  let catalog = [];

  function loadProtocolBundle() {
    if (omLoaded) return Promise.resolve(true);
    if (omLoading) return omLoading;
    omLoading = new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = "./protocol/om-keyboard-protocol.js";
      s.onload = () => { omLoaded = true; resolve(true); };
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
    return omLoading;
  }

  function brandList() {
    const om = window.OpenMouseKeyboardProtocol;
    if (!om || !Array.isArray(om.DEVICE_DRIVERS)) return [];
    const seen = new Set();
    const out = [];
    for (const d of om.DEVICE_DRIVERS) {
      if (!seen.has(d.brand)) { seen.add(d.brand); out.push(d.brand); }
    }
    return out;
  }

  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  }

  async function refreshDevices() {
    const sel = document.getElementById("device-switcher");
    const badge = document.getElementById("device-count-badge");
    const meta = document.getElementById("device-switcher-meta");
    if (!sel) return [];

    await loadProtocolBundle();
    try {
      catalog = await window.__omniKbHid.discoverKeyboards();
    } catch (e) {
      if (meta) meta.textContent = "HID scan failed";
      return [];
    }

    const brandChips = document.getElementById("om-brand-chips");
    if (brandChips) {
      const brands = brandList();
      brandChips.innerHTML = brands.map((b) => `<span class="badge">${esc(b)}</span>`).join("");
    }

    if (badge) badge.textContent = String(catalog.length);
    if (!catalog.length) {
      sel.innerHTML = `<option value="">No keyboards detected</option>`;
      if (meta) meta.textContent = "Plug in a USB keyboard";
      return [];
    }

    const prev = sel.value;
    sel.innerHTML = catalog.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.badge)})</option>`).join("");
    if (catalog.some((c) => c.id === prev)) sel.value = prev;
    else sel.value = catalog[0].id;

    updateSwitcherMeta();
    return catalog;
  }

  function updateSwitcherMeta() {
    const sel = document.getElementById("device-switcher");
    const meta = document.getElementById("device-switcher-meta");
    const entry = catalog.find((c) => c.id === sel?.value);
    if (!meta) return;
    if (!entry) { meta.textContent = "No device selected"; return; }
    meta.textContent = entry.subtitle;
  }

  async function openUniversalDevice(entry) {
    const root = document.getElementById("universal-studio-body");
    const titleEl = document.getElementById("uni-title");
    const metaEl = document.getElementById("uni-meta");
    if (!root) return;

    if (activeClient && typeof activeClient.close === "function") {
      try { await activeClient.close(); } catch {}
    }
    activeClient = null;
    activeEntry = entry;

    if (titleEl) titleEl.textContent = entry.name;
    if (metaEl) metaEl.textContent = `${entry.brand} · ${entry.subtitle}`;

    if (entry.kind !== "openmouse") {
      root.innerHTML = `
        <div class="panel">
          <div class="panel-head"><h3>Universal OS keyboard</h3><span class="badge">Read-only HID</span></div>
          <p class="muted">No vendor protocol driver matched this keyboard yet. Use <strong>Key tester &amp; NKRO</strong> and <strong>Windows &amp; HID</strong> to test rollover, adjust repeat timing, or export its raw HID descriptor JSON.</p>
        </div>`;
      return;
    }

    root.innerHTML = `<div class="panel"><p class="muted">Reading keyboard status over native Win32 WebHID...</p></div>`;
    try {
      const client = window.__omniKbHid.createClient(entry);
      if (!client) throw new Error("Driver could not be initialized");
      await client.open();
      activeClient = client;
      const status = typeof client.readStatus === "function" ? await client.readStatus() : null;
      renderUniversalControls(root, client, status);
    } catch (err) {
      root.innerHTML = `<div class="panel"><div class="panel-head"><h3>Could not read device</h3><span class="badge is-warn">Error</span></div><p class="muted mono">${esc(err?.message || err)}</p></div>`;
    }
  }

  function renderUniversalControls(root, client, status) {
    if (!status) {
      root.innerHTML = `<div class="panel"><p class="muted">Connected, but this driver did not expose a status snapshot.</p></div>`;
      return;
    }
    const fw = Array.isArray(status.firmware) && status.firmware.length ? status.firmware.join(" · ") : (status.firmwareVersion || "–");
    const batt = status.battery && typeof status.battery.percent === "number" ? `${status.battery.percent}%` : "–";
    const profileCount = Number.isInteger(status.profileCount) ? status.profileCount : 0;
    const activeProfile = Number.isInteger(status.activeProfile) ? status.activeProfile : 0;
    const br = status.brightness;
    const effects = Array.isArray(status.lightingEffects) ? status.lightingEffects : [];

    root.innerHTML = `
      <div class="kpi-grid">
        <div class="panel kpi"><span class="kpi-label">Connection</span><strong class="kpi-val">${esc(status.connectionType || "Wired")}</strong></div>
        <div class="panel kpi"><span class="kpi-label">Firmware</span><strong class="kpi-val mono">${esc(fw)}</strong></div>
        <div class="panel kpi"><span class="kpi-label">Layout</span><strong class="kpi-val">${esc(status.layout || "–")}</strong></div>
        <div class="panel kpi"><span class="kpi-label">Battery</span><strong class="kpi-val mono">${esc(batt)}</strong></div>
      </div>
      <div class="grid-2" style="margin-top:16px">
        ${profileCount > 0 ? `
        <div class="panel">
          <div class="panel-head"><h3>Onboard profiles</h3><span class="badge is-accent mono">${activeProfile + 1} / ${profileCount}</span></div>
          <div class="btn-row" id="uni-profiles">
            ${Array.from({ length: profileCount }, (_, i) => {
              const nm = (status.profileNames && status.profileNames[i]) || `Profile ${i + 1}`;
              return `<button class="om-btn ${i === activeProfile ? "is-primary" : ""}" data-uni-prof="${i}">${esc(nm)}</button>`;
            }).join("")}
          </div>
        </div>` : ""}
        ${br ? `
        <div class="panel">
          <div class="panel-head"><h3>Brightness</h3><span class="badge mono" id="uni-br-val">${br.value} / ${br.max}</span></div>
          <input type="range" id="uni-br-range" min="${br.min}" max="${br.max}" value="${br.value}" class="om-range" />
          <div style="margin-top:12px"><button class="om-btn is-sm is-primary" id="uni-br-apply">Apply brightness</button></div>
        </div>` : ""}
        ${effects.length ? `
        <div class="panel">
          <div class="panel-head"><h3>Lighting effect</h3><span class="badge">${effects.length} modes</span></div>
          <div class="chip-grid" id="uni-effects">
            ${effects.map((ef) => `<button class="mode-chip ${String(status.lightingEffect) === String(ef.id) ? "is-active" : ""}" data-uni-eff="${esc(ef.id)}">${esc(ef.label)}</button>`).join("")}
          </div>
        </div>` : ""}
      </div>
    `;

    root.querySelectorAll("[data-uni-prof]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const slot = Number(btn.dataset.uniProf);
        try {
          await client.setActiveProfile(slot);
          const next = await client.readStatus();
          renderUniversalControls(root, client, next);
          window.__kbToast?.("ok", `Switched to profile ${slot + 1}`);
        } catch (e) { window.__kbToast?.("bad", String(e?.message || e)); }
      });
    });

    const brRange = root.querySelector("#uni-br-range");
    const brVal = root.querySelector("#uni-br-val");
    if (brRange && brVal) {
      brRange.addEventListener("input", () => { brVal.textContent = `${brRange.value} / ${br.max}`; });
      root.querySelector("#uni-br-apply")?.addEventListener("click", async () => {
        try {
          await client.setBrightness(Number(brRange.value));
          window.__kbToast?.("ok", `Brightness set to ${brRange.value}`);
        } catch (e) { window.__kbToast?.("bad", String(e?.message || e)); }
      });
    }

    root.querySelectorAll("[data-uni-eff]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await client.setLightingEffect(btn.dataset.uniEff);
          const next = await client.readStatus();
          renderUniversalControls(root, client, next);
          window.__kbToast?.("ok", `Effect set to ${btn.textContent}`);
        } catch (e) { window.__kbToast?.("bad", String(e?.message || e)); }
      });
    });
  }

  async function exportHidDescriptorJson() {
    try {
      const list = await window.__omniKbHid.listRaw();
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), devices: list }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "omnikeyboard-hid-descriptors.json";
      a.click();
      URL.revokeObjectURL(url);
      window.__kbToast?.("ok", `Exported ${list.length} HID collections`);
    } catch (e) {
      window.__kbToast?.("bad", String(e?.message || e));
    }
  }

  window.__omniKbUniversal = {
    refreshDevices,
    updateSwitcherMeta,
    openUniversalDevice,
    exportHidDescriptorJson,
    getCatalog: () => catalog,
    loadProtocolBundle,
  };
})();
