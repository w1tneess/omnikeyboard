/* OmniKeyboard Native Win32 WebHID Bridge
 * Adapts Rust's Win32 HID IPC into standard W3C `HIDDevice` objects so
 * @openmouse/keyboard-protocol's 17+ keyboard brand drivers run 100% offline with zero
 * Chromium permission prompts and zero Node.js at runtime.
 */
(() => {
  const pending = new Map();
  let nextReqId = 1;
  const openDevices = new Map();

  function callNative(op, payload = {}) {
    return new Promise((resolve, reject) => {
      const id = nextReqId++;
      pending.set(id, { resolve, reject });
      if (window.ipc && window.ipc.postMessage) {
        window.ipc.postMessage(JSON.stringify({ type: "ghid_call", id, op, ...payload }));
      } else {
        pending.delete(id);
        reject(new Error("Native HID IPC unavailable"));
      }
    });
  }

  window.__nativeHidResolve = (id, ok, result) => {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok) entry.resolve(result);
    else entry.reject(new Error(typeof result === "string" ? result : "HID operation failed"));
  };

  window.__nativeHidInput = (events) => {
    if (!Array.isArray(events)) return;
    for (const ev of events) {
      const dev = openDevices.get(ev.path);
      if (dev) dev._emitInput(ev.reportId, ev.data);
    }
  };

  function toByteArray(source) {
    if (!source) return [];
    if (source instanceof Uint8Array) return Array.from(source);
    if (ArrayBuffer.isView(source)) return Array.from(new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
    if (source instanceof ArrayBuffer) return Array.from(new Uint8Array(source));
    if (Array.isArray(source)) return source;
    return [];
  }

  function makeReports(list) {
    return (list || []).map((r) => ({
      reportId: r.reportId,
      items: [{ reportSize: 8, reportCount: r.byteLen || 0 }],
    }));
  }

  class NativeHidDevice {
    constructor(info) {
      this._path = info.path;
      this._info = info;
      this.vendorId = info.vendorId;
      this.productId = info.productId;
      this.productName = info.productName || info.manufacturer || `HID ${info.vendorId.toString(16).toUpperCase().padStart(4, "0")}:${info.productId.toString(16).toUpperCase().padStart(4, "0")}`;
      this.opened = false;
      this._listeners = new Map();
      this.collections = [{
        usagePage: info.usagePage,
        usage: info.usage,
        inputReports: makeReports(info.inputReports),
        outputReports: makeReports(info.outputReports),
        featureReports: makeReports(info.featureReports),
        children: [],
      }];
    }
    async open() {
      if (this.opened) return;
      await callNative("open", { path: this._path });
      this.opened = true;
      openDevices.set(this._path, this);
    }
    async close() {
      if (!this.opened) return;
      this.opened = false;
      openDevices.delete(this._path);
      try { await callNative("close", { path: this._path }); } catch {}
    }
    async sendFeatureReport(reportId, data) {
      if (!this.opened) await this.open();
      await callNative("send_feature", { path: this._path, reportId, data: toByteArray(data) });
    }
    async receiveFeatureReport(reportId) {
      if (!this.opened) await this.open();
      const bytes = await callNative("receive_feature", { path: this._path, reportId });
      const u8 = new Uint8Array(bytes || []);
      return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    }
    async sendReport(reportId, data) {
      if (!this.opened) await this.open();
      await callNative("send_report", { path: this._path, reportId, data: toByteArray(data) });
    }
    addEventListener(type, listener) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(listener);
    }
    removeEventListener(type, listener) {
      this._listeners.get(type)?.delete(listener);
    }
    _emitInput(reportId, bytes) {
      const set = this._listeners.get("inputreport");
      if (!set || !set.size) return;
      const u8 = new Uint8Array(bytes || []);
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      for (const fn of set) {
        try { fn({ type: "inputreport", device: this, reportId, data: dv }); } catch {}
      }
    }
  }

  function physicalInterfaceKey(dev) {
    const raw = (dev._path || "").toLowerCase();
    const parts = raw.split("#");
    if (parts.length >= 3) {
      const idSeg = parts[1].replace(/&col[0-9a-f]+$/i, "");
      const instSeg = parts[2].replace(/&[0-9a-f]{4}$/i, "");
      return `${idSeg}#${instSeg}`;
    }
    return raw || `${dev.vendorId.toString(16)}:${dev.productId.toString(16)}`;
  }

  async function discoverKeyboards() {
    const rawList = await callNative("list");
    const om = window.OpenMouseKeyboardProtocol;
    const devices = (rawList || []).map((info) => new NativeHidDevice(info));

    const catalog = [];
    const seenGroups = new Map();

    // 1. Verified native Cosmic Byte Firefly (04D9:A1CD)
    const hasFirefly = devices.some((d) => d.vendorId === 0x04d9 && d.productId === 0xa1cd);
    if (hasFirefly) {
      catalog.push({
        id: "native:firefly-a1cd",
        kind: "firefly",
        brand: "Cosmic Byte",
        name: "Cosmic Byte Firefly",
        vendorId: 0x04d9,
        productId: 0xa1cd,
        badge: "Verified",
        subtitle: "04D9:A1CD · Wired TKL",
        device: null,
        score: 999,
      });
    }

    // 2. Match all other HID interfaces against @openmouse/keyboard-protocol (17+ brands)
    for (const dev of devices) {
      if (dev.vendorId === 0x04d9 && dev.productId === 0xa1cd) continue;
      if (!om || typeof om.createSupportedClient !== "function") continue;
      let score = 0;
      try { score = om.clientSupportScore(dev) || 0; } catch { score = 0; }
      if (score <= 0) continue;

      const key = physicalInterfaceKey(dev);
      const vidPid = `${dev.vendorId.toString(16).toUpperCase().padStart(4, "0")}:${dev.productId.toString(16).toUpperCase().padStart(4, "0")}`;
      const prev = seenGroups.get(key);
      if (!prev || score > prev.score) {
        let brand = "OpenMouse";
        try {
          const probe = om.createSupportedClient(dev);
          if (probe) brand = om.deviceBrand(probe) || brand;
        } catch {}
        seenGroups.set(key, {
          id: `om:${key}`,
          kind: "openmouse",
          brand,
          name: dev.productName,
          vendorId: dev.vendorId,
          productId: dev.productId,
          badge: brand,
          subtitle: `${vidPid} · OpenMouse`,
          device: dev,
          score,
        });
      }
    }

    const matched = Array.from(seenGroups.values()).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

    // 3. Generic USB/Bluetooth keyboards (UsagePage 0x01 / Usage 0x06)
    const genericSeen = new Set();
    for (const dev of devices) {
      if (dev.vendorId === 0x04d9 && dev.productId === 0xa1cd) continue;
      const info = dev._info;
      if (info.usagePage !== 0x0001 || info.usage !== 0x0006) continue;
      const gKey = physicalInterfaceKey(dev);
      if (genericSeen.has(gKey) || seenGroups.has(gKey)) continue;
      genericSeen.add(gKey);
      const vidPid = `${dev.vendorId.toString(16).toUpperCase().padStart(4, "0")}:${dev.productId.toString(16).toUpperCase().padStart(4, "0")}`;
      catalog.push({
        id: `generic:${gKey}`,
        kind: "generic",
        brand: info.manufacturer || "Generic HID",
        name: dev.productName,
        vendorId: dev.vendorId,
        productId: dev.productId,
        badge: "Universal",
        subtitle: `${vidPid} · OS`,
        device: dev,
        score: 0,
        interfaces: devices.filter((d) => physicalInterfaceKey(d) === gKey).map((d) => d._info),
      });
    }

    const firefly = catalog.filter((c) => c.kind === "firefly");
    const generic = catalog.filter((c) => c.kind === "generic");
    return [...firefly, ...matched, ...generic];
  }

  window.__omniKbHid = {
    listRaw: () => callNative("list"),
    discoverKeyboards,
    closeAll: () => callNative("close_all"),
    createClient(entry) {
      if (!entry?.device || !window.OpenMouseKeyboardProtocol) return null;
      return window.OpenMouseKeyboardProtocol.createSupportedClient(entry.device);
    },
  };
})();
