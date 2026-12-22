//! Persistent JSON configuration for OmniKeyboard (`%APPDATA%\omnikeyboard\state.json`).

use crate::protocol::{FireflyLighting, MODE_USER_DEFINE_1};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LightingPreset {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub kind: String, // "mode" | "perkey"
    #[serde(default)]
    pub lighting: FireflyLighting,
    #[serde(default)]
    pub per_key_colors: BTreeMap<u8, [u8; 3]>,
}

impl LightingPreset {
    pub fn normalized(&self) -> Self {
        let mut p = self.clone();
        p.name = p.name.trim().chars().take(40).collect();
        if p.name.is_empty() {
            p.name = "Preset".to_string();
        }
        p.lighting = p.lighting.normalized();
        if p.kind != "perkey" {
            p.kind = "mode".to_string();
        }
        p.per_key_colors.retain(|&k, _| k < 128);
        p
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSwitchRule {
    pub id: String,
    pub exe_name: String,
    pub preset_id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

fn default_theme() -> String {
    "emerald".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppState {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub tray_mode: bool,
    #[serde(default)]
    pub auto_switch_enabled: bool,
    #[serde(default)]
    pub last_custom_rgb: [u8; 3],
    #[serde(default)]
    pub active_preset_id: Option<String>,
    #[serde(default)]
    pub draft_lighting: FireflyLighting,
    #[serde(default)]
    pub draft_per_key: BTreeMap<u8, [u8; 3]>,
    #[serde(default)]
    pub presets: Vec<LightingPreset>,
    #[serde(default)]
    pub app_rules: Vec<AppSwitchRule>,
}

impl Default for AppState {
    fn default() -> Self {
        let mut wasd = BTreeMap::new();
        for &idx in &[34u8, 49, 50, 51, 64, 80, 85, 33, 35, 36, 52, 17, 18, 19, 20, 32, 78, 79, 94, 95] {
            wasd.insert(idx, [255, 68, 68]);
        }
        for &idx in &[1u8, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] {
            wasd.insert(idx, [64, 210, 255]);
        }

        let presets = vec![
            LightingPreset {
                id: "emerald-wave".into(),
                name: "Emerald Wave".into(),
                kind: "mode".into(),
                lighting: FireflyLighting {
                    mode: 6,
                    brightness: 63,
                    speed: 4,
                    direction: 1,
                    color: 4,
                    custom_rgb: [93, 222, 137],
                },
                per_key_colors: BTreeMap::new(),
            },
            LightingPreset {
                id: "stealth-white".into(),
                name: "Clean White".into(),
                kind: "mode".into(),
                lighting: FireflyLighting {
                    mode: 0,
                    brightness: 42,
                    speed: 1,
                    direction: 1,
                    color: 6,
                    custom_rgb: [235, 240, 250],
                },
                per_key_colors: BTreeMap::new(),
            },
            LightingPreset {
                id: "neon-ripple".into(),
                name: "Reactive Ripple".into(),
                kind: "mode".into(),
                lighting: FireflyLighting {
                    mode: 9,
                    brightness: 63,
                    speed: 5,
                    direction: 1,
                    color: 6,
                    custom_rgb: [103, 216, 255],
                },
                per_key_colors: BTreeMap::new(),
            },
            LightingPreset {
                id: "fps-wasd".into(),
                name: "FPS Gaming".into(),
                kind: "perkey".into(),
                lighting: FireflyLighting {
                    mode: MODE_USER_DEFINE_1,
                    brightness: 63,
                    speed: 1,
                    direction: 1,
                    color: 6,
                    custom_rgb: [255, 68, 68],
                },
                per_key_colors: wasd,
            },
            LightingPreset {
                id: "lights-out".into(),
                name: "Lights Off".into(),
                kind: "mode".into(),
                lighting: FireflyLighting {
                    mode: 0,
                    brightness: 0,
                    speed: 1,
                    direction: 1,
                    color: 6,
                    custom_rgb: [0, 0, 0],
                },
                per_key_colors: BTreeMap::new(),
            },
        ];

        Self {
            theme: "emerald".into(),
            tray_mode: false,
            auto_switch_enabled: false,
            last_custom_rgb: [93, 222, 137],
            active_preset_id: Some("emerald-wave".into()),
            draft_lighting: FireflyLighting::default(),
            draft_per_key: BTreeMap::new(),
            presets,
            app_rules: Vec::new(),
        }
    }
}

impl AppState {
    pub fn normalized(&self) -> Self {
        let mut s = self.clone();
        let valid_themes = ["emerald", "ice", "amber", "violet", "crimson", "mono"];
        if !valid_themes.contains(&s.theme.as_str()) {
            s.theme = "emerald".into();
        }
        s.draft_lighting = s.draft_lighting.normalized();
        s.draft_per_key.retain(|&k, _| k < 128);
        s.presets = s.presets.iter().take(40).map(|p| p.normalized()).collect();
        s.app_rules.retain(|r| !r.exe_name.trim().is_empty() && !r.preset_id.trim().is_empty());
        s
    }
}

pub fn app_state_path() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("omnikeyboard").join("state.json")
}

pub fn load_state() -> AppState {
    let path = app_state_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return AppState::default();
    };
    serde_json::from_str::<AppState>(&raw)
        .map(|s| s.normalized())
        .unwrap_or_default()
}

pub fn save_state(state: &AppState) -> Result<(), String> {
    let path = app_state_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create config dir failed: {e}"))?;
    }
    let normalized = state.normalized();
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("Serialize state failed: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Write state failed: {e}"))
}

pub fn export_state_json(state: &AppState) -> Result<String, String> {
    serde_json::to_string_pretty(&state.normalized())
        .map_err(|e| format!("Export JSON failed: {e}"))
}

pub fn import_state_json(raw: &str) -> Result<AppState, String> {
    let parsed: AppState =
        serde_json::from_str(raw).map_err(|e| format!("Invalid backup JSON: {e}"))?;
    Ok(parsed.normalized())
}
