/* OmniKeyboard TKL Layout, Firefly V5 LED Index Map, and 36 Per-Key Designs.
 * Layout coordinates & LED indices match Cosmic Byte CB-GK-16 Firefly V5 (July 23) HWDef.bin.
 */
(() => {
  const ROWS = [
    [["Esc", 1], null, ["F1", 1], ["F2", 1], ["F3", 1], ["F4", 1], [null, 0.5],
     ["F5", 1], ["F6", 1], ["F7", 1], ["F8", 1], [null, 0.5], ["F9", 1], ["F10", 1],
     ["F11", 1], ["F12", 1], [null, 0.25], ["Prt", 1], ["Scr", 1], ["Pau", 1]],
    [["`", 1], ["1", 1], ["2", 1], ["3", 1], ["4", 1], ["5", 1], ["6", 1], ["7", 1],
     ["8", 1], ["9", 1], ["0", 1], ["-", 1], ["=", 1], ["Back", 2], [null, 0.25],
     ["Ins", 1], ["Hom", 1], ["PgU", 1]],
    [["Tab", 1.5], ["Q", 1], ["W", 1], ["E", 1], ["R", 1], ["T", 1], ["Y", 1], ["U", 1],
     ["I", 1], ["O", 1], ["P", 1], ["[", 1], ["]", 1], ["\\", 1.5], [null, 0.25],
     ["Del", 1], ["End", 1], ["PgD", 1]],
    [["Caps", 1.75], ["A", 1], ["S", 1], ["D", 1], ["F", 1], ["G", 1], ["H", 1], ["J", 1],
     ["K", 1], ["L", 1], [";", 1], ["'", 1], ["Enter", 2.25]],
    [["Shift", 2.25], ["Z", 1], ["X", 1], ["C", 1], ["V", 1], ["B", 1], ["N", 1], ["M", 1],
     [",", 1], [".", 1], ["/", 1], ["Shift", 2.75], [null, 1.25], ["▲", 1]],
    [["Ctrl", 1.25], ["Win", 1.25], ["Alt", 1.25], ["Space", 6.25], ["Alt", 1.25],
     ["Fn", 1.25], ["App", 1.25], ["Ctrl", 1.25], [null, 0.25], ["◄", 1], ["▼", 1], ["►", 1]],
  ];

  const SINGLE_LED = {
    Esc: 0, F1: 1, F2: 2, F3: 3, F4: 4, F5: 5, F6: 6, F7: 7, F8: 8,
    F9: 9, F10: 10, F11: 11, F12: 12, Prt: 13, Scr: 14, Pau: 15,
    "`": 16, "1": 17, "2": 18, "3": 19, "4": 20, "5": 21, "6": 22, "7": 23, "8": 24,
    "9": 25, "0": 26, "-": 27, "=": 28, Back: 29, Ins: 30, Hom: 31, PgU: 62,
    Tab: 32, Q: 33, W: 34, E: 35, R: 36, T: 37, Y: 38, U: 39, I: 40,
    O: 41, P: 42, "[": 43, "]": 44, "\\": 45, Del: 46, End: 47, PgD: 63,
    Caps: 48, A: 49, S: 50, D: 51, F: 52, G: 53, H: 54, J: 55, K: 56,
    L: 57, ";": 58, "'": 59, Enter: 60,
    Z: 65, X: 66, C: 67, V: 68, B: 69, N: 70, M: 71, ",": 72, ".": 73,
    "/": 74, "▲": 78,
    Win: 81, Space: 85, Fn: 89, App: 90, "◄": 94, "▼": 95, "►": 79,
  };
  const PAIRED_LED = { Shift: [64, 75], Ctrl: [80, 91], Alt: [82, 88] };

  // Browser KeyboardEvent.code -> Firefly LED index (for live NKRO key tester)
  const CODE_TO_LED = {
    Escape: 0, F1: 1, F2: 2, F3: 3, F4: 4, F5: 5, F6: 6, F7: 7, F8: 8, F9: 9, F10: 10, F11: 11, F12: 12,
    PrintScreen: 13, ScrollLock: 14, Pause: 15,
    Backquote: 16, Digit1: 17, Digit2: 18, Digit3: 19, Digit4: 20, Digit5: 21, Digit6: 22, Digit7: 23,
    Digit8: 24, Digit9: 25, Digit0: 26, Minus: 27, Equal: 28, Backspace: 29, Insert: 30, Home: 31, PageUp: 62,
    Tab: 32, KeyQ: 33, KeyW: 34, KeyE: 35, KeyR: 36, KeyT: 37, KeyY: 38, KeyU: 39, KeyI: 40, KeyO: 41,
    KeyP: 42, BracketLeft: 43, BracketRight: 44, Backslash: 45, Delete: 46, End: 47, PageDown: 63,
    CapsLock: 48, KeyA: 49, KeyS: 50, KeyD: 51, KeyF: 52, KeyG: 53, KeyH: 54, KeyJ: 55, KeyK: 56, KeyL: 57,
    Semicolon: 58, Quote: 59, Enter: 60,
    ShiftLeft: 64, KeyZ: 65, KeyX: 66, KeyC: 67, KeyV: 68, KeyB: 69, KeyN: 70, KeyM: 71,
    Comma: 72, Period: 73, Slash: 74, ShiftRight: 75, ArrowUp: 78,
    ControlLeft: 80, MetaLeft: 81, AltLeft: 82, Space: 85, AltRight: 88, ContextMenu: 90, ControlRight: 91,
    ArrowLeft: 94, ArrowDown: 95, ArrowRight: 79,
  };

  function buildKeys() {
    const out = [];
    const seen = {};
    ROWS.forEach((row, r) => {
      let x = 0;
      const y = r + (r >= 1 ? 0.38 : 0);
      row.forEach((item) => {
        if (item === null) { x += 1; return; }
        const [label, w] = item;
        if (label === null) { x += w; return; }
        let led;
        if (PAIRED_LED[label]) {
          const n = seen[label] || 0;
          seen[label] = n + 1;
          led = PAIRED_LED[label][n];
        } else {
          led = SINGLE_LED[label];
        }
        out.push({ label, row: r, x, y, w, cx: x + w / 2, cy: y + 0.5, led });
        x += w;
      });
    });
    return out;
  }

  const KEYS = buildKeys();
  const MAX_X = 18.25;
  const MAX_Y = 6.38;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => {
    const k = clamp(t, 0, 1);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  };
  const roundRgb = (c) => [clamp(Math.round(c[0]), 0, 255), clamp(Math.round(c[1]), 0, 255), clamp(Math.round(c[2]), 0, 255)];
  const grad = (stops, t) => {
    const k = clamp(t, 0, 1);
    for (let i = 0; i < stops.length - 1; i++) {
      const [p0, c0] = stops[i], [p1, c1] = stops[i + 1];
      if (k <= p1) return lerp(c0, c1, (k - p0) / (p1 - p0 || 1));
    }
    return stops[stops.length - 1][1];
  };
  const hsv = (h, s = 1, v = 1) => {
    const hh = (((h % 1) + 1) % 1) * 6;
    const i = Math.floor(hh), f = hh - i;
    const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    const m = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
    return [m[0] * 255, m[1] * 255, m[2] * 255];
  };

  const HEART = { 1: new Set(["3", "4", "7", "8"]), 2: new Set(["W", "E", "R", "T", "Y", "U", "I"]), 3: new Set(["D", "F", "G", "H", "J"]), 4: new Set(["V", "B"]), 5: new Set(["Space"]) };
  const GAMING = new Set(["W", "A", "S", "D", "Shift", "Ctrl", "Space", "Q", "E", "R", "F", "1", "2", "3", "4", "Tab", "▲", "◄", "▼", "►"]);
  const ARROWS = new Set(["▲", "◄", "▼", "►"]);
  const NAV = new Set(["Ins", "Hom", "PgU", "Del", "End", "PgD", "Prt", "Scr", "Pau"]);
  const MODS = new Set(["Shift", "Ctrl", "Alt", "Win", "Fn", "App", "Tab", "Caps", "Enter", "Back", "Esc", "Space"]);
  const LETTERS = new Set("QWERTYUIOPASDFGHJKLZXCVBNM".split(""));
  const DIGITS = new Set("1234567890".split(""));
  const VIM = new Set(["H", "J", "K", "L", "Esc", "I", "V", ":", ";"]);

  const DESIGNS = [
    { id: "emerald-pulse", name: "Emerald Pulse", cat: "Studio", fn: (x, y) => grad([[0, [20, 60, 44]], [0.5, [93, 222, 137]], [1, [24, 150, 180]]], x / MAX_X * 0.7 + (1 - y / MAX_Y) * 0.3) },
    { id: "synthwave", name: "Synthwave", cat: "Neon", fn: (x, y) => grad([[0, [255, 0, 120]], [0.5, [140, 0, 255]], [1, [0, 220, 255]]], x / MAX_X * 0.65 + (1 - y / MAX_Y) * 0.35) },
    { id: "sunset", name: "Sunset", cat: "Nature", fn: (x, y) => grad([[0, [90, 0, 200]], [0.35, [255, 0, 140]], [0.7, [255, 80, 0]], [1, [255, 190, 0]]], y / MAX_Y) },
    { id: "aurora", name: "Aurora", cat: "Nature", fn: (x, y) => { const b = 0.5 + 0.5 * Math.sin(x * 0.55 + y * 0.9); const c = grad([[0, [0, 255, 120]], [0.5, [0, 170, 255]], [1, [170, 0, 255]]], b); const f = 0.35 + 0.65 * (1 - y / MAX_Y); return [c[0] * f, c[1] * f, c[2] * f]; } },
    { id: "fire", name: "Fire", cat: "Nature", fn: (x, y) => grad([[0, [255, 230, 120]], [0.35, [255, 140, 0]], [0.75, [255, 20, 0]], [1, [90, 0, 0]]], 1 - y / MAX_Y + 0.12 * Math.sin(x * 1.7)) },
    { id: "ocean", name: "Ocean", cat: "Nature", fn: (x, y) => grad([[0, [180, 255, 255]], [0.3, [0, 220, 255]], [0.65, [0, 90, 255]], [1, [0, 10, 90]]], y / MAX_Y + 0.08 * Math.sin(x * 1.1)) },
    { id: "rainbow", name: "Rainbow", cat: "Neon", fn: (x, y) => hsv(x / 20 + y / 30) },
    { id: "cyberpunk", name: "Cyberpunk", cat: "Neon", fn: (x, y, r, l) => LETTERS.has(l) ? [255, 230, 0] : (MODS.has(l) || ARROWS.has(l)) ? [0, 240, 255] : [200, 0, 120] },
    { id: "vaporwave", name: "Vaporwave", cat: "Neon", fn: (x, y, r) => [[255, 110, 200], [200, 120, 255], [120, 180, 255], [100, 255, 200], [255, 180, 120], [255, 110, 200]][r % 6] },
    { id: "matrix", name: "Matrix", cat: "Neon", fn: (x, y) => { const v = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(x * 2.3 + y * 0.7) * Math.cos(x * 0.9)); return [0, 255 * v, 40 * v]; } },
    { id: "galaxy", name: "Galaxy", cat: "Space", fn: (x, y) => { const d = Math.hypot((x - 9) / 9, (y - 3) / 3); return grad([[0, [255, 210, 255]], [0.28, [180, 60, 255]], [0.62, [50, 20, 150]], [1, [8, 4, 34]]], d); } },
    { id: "love-night", name: "Love Night", cat: "Heart", fn: (x, y, r, l) => HEART[r]?.has(l) ? [255, 0, 160] : (r === 0 && ["F1", "F4", "F7", "F10", "Pau"].includes(l) ? [200, 200, 255] : grad([[0, [10, 0, 60]], [1, [40, 0, 120]]], y / MAX_Y)) },
    { id: "love-white", name: "Love White", cat: "Heart", fn: (x, y, r, l) => HEART[r]?.has(l) ? [255, 0, 160] : [255, 255, 255] },
    { id: "love-inv", name: "Love Inverse", cat: "Heart", fn: (x, y, r, l) => HEART[r]?.has(l) ? [255, 255, 255] : [255, 0, 160] },
    { id: "gamer", name: "FPS Gamer", cat: "Gaming", fn: (x, y, r, l) => GAMING.has(l) ? [255, 24, 48] : (r === 0 ? [0, 185, 255] : [36, 0, 88]) },
    { id: "wasd-ice", name: "WASD Ice", cat: "Gaming", fn: (x, y, r, l) => ["W", "A", "S", "D"].includes(l) ? [103, 216, 255] : ARROWS.has(l) ? [93, 222, 137] : (DIGITS.has(l) ? [242, 184, 75] : [28, 34, 48]) },
    { id: "vim-pro", name: "Vim Pro", cat: "Coding", fn: (x, y, r, l) => VIM.has(l) ? [93, 222, 137] : MODS.has(l) ? [103, 216, 255] : NAV.has(l) ? [242, 184, 75] : [30, 38, 48] },
    { id: "pink-purple", name: "Pink Purple", cat: "Neon", fn: (x) => grad([[0, [255, 0, 160]], [1, [120, 0, 255]]], x / MAX_X) },
    { id: "arctic", name: "Arctic", cat: "Nature", fn: (x, y) => grad([[0, [230, 248, 255]], [0.5, [100, 200, 255]], [1, [20, 90, 190]]], x / MAX_X * 0.5 + y / MAX_Y * 0.5) },
    { id: "sakura", name: "Sakura", cat: "Nature", fn: (x, y, r) => grad([[0, [255, 210, 230]], [0.5, [255, 130, 180]], [1, [160, 50, 120]]], y / MAX_Y + 0.1 * Math.sin(x * 1.4)) },
    { id: "forest", name: "Forest", cat: "Nature", fn: (x, y) => grad([[0, [130, 255, 120]], [0.5, [20, 160, 75]], [1, [10, 55, 35]]], y / MAX_Y) },
    { id: "lava", name: "Lava", cat: "Nature", fn: (x, y) => { const k = 0.5 + 0.5 * Math.sin(x * 0.9 + Math.cos(y * 1.4)); return grad([[0, [60, 0, 0]], [0.5, [220, 35, 0]], [1, [255, 195, 20]]], k); } },
    { id: "amber-gold", name: "Amber Gold", cat: "Studio", fn: (x, y) => grad([[0, [255, 224, 130]], [0.5, [242, 184, 75]], [1, [120, 62, 10]]], x / MAX_X * 0.4 + y / MAX_Y * 0.6) },
    { id: "midnight", name: "Midnight", cat: "Studio", fn: (x, y, r, l) => MODS.has(l) ? [103, 140, 255] : [18, 28, 70] },
    { id: "blueprint", name: "Blueprint", cat: "Coding", fn: (x, y, r, l) => (LETTERS.has(l) || DIGITS.has(l)) ? [210, 240, 255] : (MODS.has(l) ? [30, 140, 255] : [0, 60, 160]) },
    { id: "pastel", name: "Pastel", cat: "Neon", fn: (x, y) => hsv(x / 20 + y / 16, 0.42, 1) },
    { id: "cotton-candy", name: "Cotton Candy", cat: "Neon", fn: (x) => grad([[0, [255, 120, 220]], [0.5, [200, 180, 255]], [1, [100, 230, 255]]], x / MAX_X) },
    { id: "toxic", name: "Toxic", cat: "Neon", fn: (x, y) => grad([[0, [180, 255, 0]], [0.55, [40, 220, 60]], [1, [110, 0, 180]]], x / MAX_X) },
    { id: "coral", name: "Coral Reef", cat: "Nature", fn: (x, y) => grad([[0, [255, 120, 95]], [0.5, [255, 175, 120]], [1, [0, 195, 195]]], x / MAX_X) },
    { id: "copper", name: "Copper", cat: "Studio", fn: (x, y) => grad([[0, [255, 170, 120]], [0.5, [195, 95, 50]], [1, [50, 35, 30]]], y / MAX_Y) },
    { id: "twilight", name: "Twilight", cat: "Space", fn: (x, y) => grad([[0, [25, 10, 75]], [0.45, [120, 40, 150]], [0.8, [255, 95, 120]], [1, [255, 195, 110]]], y / MAX_Y) },
    { id: "storm", name: "Storm", cat: "Space", fn: (x, y, r, l) => ["F5", "G", "H", "V", "Space"].includes(l) ? [220, 240, 255] : grad([[0, [40, 55, 95]], [1, [16, 22, 42]]], y / MAX_Y) },
    { id: "india", name: "Tricolor", cat: "Flag", fn: (x, y, r, l) => r <= 1 ? [255, 115, 0] : (r <= 3 ? (["G", "H", "J", "T", "Y"].includes(l) ? [0, 60, 255] : [255, 255, 255]) : [0, 175, 55]) },
    { id: "police", name: "Police", cat: "Gaming", fn: (x) => x < MAX_X / 2 ? [255, 10, 20] : [10, 90, 255] },
    { id: "retro", name: "Retro 80s", cat: "Neon", fn: (x, y, r, l) => r === 0 ? [255, 180, 0] : (MODS.has(l) ? [255, 40, 140] : [45, 220, 240]) },
    { id: "mono-glow", name: "Clean Mono", cat: "Studio", fn: (x, y, r, l) => MODS.has(l) ? [160, 175, 195] : [240, 244, 248] },
  ];

  function renderDesign(designId) {
    const d = DESIGNS.find((x) => x.id === designId);
    if (!d) return {};
    const out = {};
    for (const k of KEYS) {
      if (typeof k.led !== "number") continue;
      out[k.led] = roundRgb(d.fn(k.cx, k.cy, k.row, k.label));
    }
    return out;
  }

  window.__kbLayout = {
    KEYS,
    MAX_X,
    MAX_Y,
    CODE_TO_LED,
    DESIGNS,
    renderDesign,
  };
})();
