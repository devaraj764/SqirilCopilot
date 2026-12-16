//! Telling Chrome (and the browsers built on it) where the native-messaging host is.
//! Chrome starts the host only for the extension IDs listed in the host's manifest, so a web page or another program cannot.

use std::io;
use std::path::{Path, PathBuf};

/// The host's name: the extension asks for it in chrome.runtime.connectNative.
pub const HOST_NAME: &str = "dev.sqiril.copilot";
/// The extension's ID, fixed by the `key` in apps/extension/manifest.json.
pub const EXTENSION_ID: &str = "djaeaiilohfeoeebginkgioehmocfdkg";

pub fn host_manifest(host_path: &Path) -> String {
    serde_json::to_string_pretty(&serde_json::json!({
        "name": HOST_NAME,
        "description": "Connects the Sqiril Copilot Chrome extension to the Sqiril app",
        "path": host_path,
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
    }))
    .unwrap()
}

/// (browser's profile folder, the folder it reads native-messaging manifests from), for the browsers that exist on this machine.
#[cfg(not(windows))]
pub fn manifest_dirs(home: &Path) -> Vec<PathBuf> {
    let roots: &[&str] = if cfg!(target_os = "macos") {
        &[
            "Library/Application Support/Google/Chrome",
            "Library/Application Support/Chromium",
            "Library/Application Support/BraveSoftware/Brave-Browser",
            "Library/Application Support/Microsoft Edge",
        ]
    } else {
        &[".config/google-chrome", ".config/google-chrome-beta", ".config/chromium", ".config/BraveSoftware/Brave-Browser", ".config/microsoft-edge"]
    };
    roots.iter().map(|r| home.join(r)).filter(|p| p.is_dir()).map(|p| p.join("NativeMessagingHosts")).collect()
}

/// Copies the host to a stable place (~/.sqiril-copilot/bin: an AppImage or an installer folder can move or change between
/// runs) and registers that copy. Safe to run at every start. Returns the browsers' manifest paths it wrote.
pub fn install_host(host_src: &Path, data_dir: &Path, home: &Path) -> io::Result<Vec<PathBuf>> {
    let bin = data_dir.join("bin");
    std::fs::create_dir_all(&bin)?;
    let name = if cfg!(windows) { "sqiril-host.exe" } else { "sqiril-host" };
    let dest = bin.join(name);
    let same = std::fs::metadata(&dest).ok().zip(std::fs::metadata(host_src).ok()).map(|(a, b)| a.len() == b.len()).unwrap_or(false)
        && std::fs::read(&dest).ok() == std::fs::read(host_src).ok();
    if !same {
        // Write beside it and rename: a browser that has the old host running keeps working, and a half-copied file is never used.
        let tmp = bin.join(format!("{name}.new"));
        std::fs::copy(host_src, &tmp)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))?;
        }
        std::fs::rename(&tmp, &dest)?;
    }
    let manifest = host_manifest(&dest);
    let mut written = Vec::new();
    #[cfg(not(windows))]
    for dir in manifest_dirs(home) {
        std::fs::create_dir_all(&dir)?;
        let f = dir.join(format!("{HOST_NAME}.json"));
        if std::fs::read_to_string(&f).ok().as_deref() != Some(manifest.as_str()) {
            std::fs::write(&f, &manifest)?;
        }
        written.push(f);
    }
    #[cfg(windows)]
    {
        let _ = home;
        // Windows finds the manifest through the registry: one key per browser, whose default value is the manifest's path.
        let f = data_dir.join(format!("{HOST_NAME}.json"));
        std::fs::write(&f, &manifest)?;
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        for browser in [r"Software\Google\Chrome", r"Software\Chromium", r"Software\BraveSoftware\Brave-Browser", r"Software\Microsoft\Edge"] {
            let (key, _) = hkcu.create_subkey(format!(r"{browser}\NativeMessagingHosts\{HOST_NAME}"))?;
            key.set_value("", &f.to_string_lossy().to_string())?;
        }
        written.push(f);
    }
    Ok(written)
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sqiril-reg-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn manifest_names_only_our_extension() {
        let m: serde_json::Value = serde_json::from_str(&host_manifest(Path::new("/x/sqiril-host"))).unwrap();
        assert_eq!(m["name"], "dev.sqiril.copilot");
        assert_eq!(m["type"], "stdio");
        assert_eq!(m["allowed_origins"], serde_json::json!(["chrome-extension://djaeaiilohfeoeebginkgioehmocfdkg/"]));
    }

    #[test]
    fn registers_only_browsers_that_exist_and_is_repeatable() {
        let home = scratch("home");
        let data = home.join(".sqiril-copilot");
        let src = home.join("host-src");
        std::fs::write(&src, b"binary").unwrap();
        let chrome = if cfg!(target_os = "macos") { home.join("Library/Application Support/Google/Chrome") } else { home.join(".config/google-chrome") };
        std::fs::create_dir_all(&chrome).unwrap();

        let out = install_host(&src, &data, &home).unwrap();
        assert_eq!(out.len(), 1, "only the browser that exists");
        let m: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&out[0]).unwrap()).unwrap();
        let dest = PathBuf::from(m["path"].as_str().unwrap());
        assert_eq!(dest, data.join("bin/sqiril-host"));
        assert_eq!(std::fs::read(&dest).unwrap(), b"binary");

        // a new version of the host replaces the copy; a repeat with the same one changes nothing
        std::fs::write(&src, b"binary v2").unwrap();
        install_host(&src, &data, &home).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"binary v2");
        install_host(&src, &data, &home).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&dest).unwrap().permissions().mode() & 0o777, 0o755);
        }
    }

    #[test]
    fn no_browser_means_nothing_is_written() {
        let home = scratch("none");
        let src = home.join("h");
        std::fs::write(&src, b"b").unwrap();
        assert!(install_host(&src, &home.join(".sqiril-copilot"), &home).unwrap().is_empty());
    }
}
