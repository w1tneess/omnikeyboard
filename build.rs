// Embeds assets/omnikeyboard.ico as the Windows PE application icon resource (zero external crates).
use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=assets/omnikeyboard.ico");
    if env::var("CARGO_CFG_TARGET_OS").unwrap_or_default() != "windows" {
        return;
    }

    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let ico = manifest_dir.join("assets").join("omnikeyboard.ico");
    if !ico.exists() {
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let rc_path = out_dir.join("app.rc");
    let res_path = out_dir.join("app.res");
    let ico_escaped = ico.display().to_string().replace('\\', "\\\\");
    fs::write(&rc_path, format!("1 ICON \"{}\"\n", ico_escaped)).unwrap();

    let mut rc_bin = PathBuf::from("rc.exe");
    if Command::new(&rc_bin).arg("/?").output().is_err() {
        let kits = PathBuf::from(r"C:\Program Files (x86)\Windows Kits\10\bin");
        if let Ok(entries) = fs::read_dir(kits) {
            let mut best: Option<PathBuf> = None;
            for e in entries.flatten() {
                let cand = e.path().join("x64").join("rc.exe");
                if cand.exists() {
                    best = Some(cand);
                }
            }
            if let Some(b) = best {
                rc_bin = b;
            }
        }
    }

    let status = Command::new(&rc_bin)
        .args(["/nologo", "/fo"])
        .arg(&res_path)
        .arg(&rc_path)
        .status();

    if matches!(status, Ok(s) if s.success()) {
        println!("cargo:rustc-link-arg-bins={}", res_path.display());
    } else {
        println!("cargo:warning=Could not compile app icon resource with rc.exe; continuing without PE icon.");
    }
}
