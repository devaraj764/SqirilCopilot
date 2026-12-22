//! The parts of the desktop shell that need no window: when to restart the core, and where the pairing token lives.

use std::time::Duration;

pub mod frames;
pub mod register;

/// Decides whether to restart a core that stopped, and after how long.
/// A core that ran for a minute counts as healthy, so one crash after a long run starts over at 1 s.
/// Quick repeated failures wait 1, 2, 4, 8, 16 s; after the fifth the shell gives up and says so (None).
pub struct Backoff {
    failures: u32,
}

impl Backoff {
    pub const HEALTHY: Duration = Duration::from_secs(60);
    pub const MAX_FAILURES: u32 = 5;

    pub fn new() -> Self {
        Backoff { failures: 0 }
    }

    /// `ran` is how long the core lived before it stopped.
    pub fn next_delay(&mut self, ran: Duration) -> Option<Duration> {
        if ran >= Self::HEALTHY {
            self.failures = 0;
        }
        self.failures += 1;
        if self.failures > Self::MAX_FAILURES {
            return None;
        }
        Some(Duration::from_secs(1u64 << (self.failures - 1)))
    }
}

impl Default for Backoff {
    fn default() -> Self {
        Self::new()
    }
}

/// 24 random bytes as 48 hex characters: the same shape the core makes for itself.
pub fn new_token() -> Option<String> {
    let mut b = [0u8; 24];
    getrandom::getrandom(&mut b).ok()?;
    Some(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// Whether a window the control panel asks for (an app's own window) is one Sqiril allows: the panel's own address on this computer, path
/// /app/<id> (an app) or /open/<id> (a file opened in an app), where <id> is an app id (lower-case letters, digits and dashes), and nothing else: no other host or port, no sign-in in the address,
/// no other path. Anything else is refused, so a page cannot make the app open an arbitrary address in a window with Sqiril's name on it.
pub fn is_app_window(scheme: &str, host: Option<&str>, port: Option<u16>, user: &str, path: &str, panel_port: u16) -> bool {
    if scheme != "http" || host != Some("127.0.0.1") || port != Some(panel_port) || !user.is_empty() {
        return false;
    }
    let Some(id) = path.strip_prefix("/app/").or_else(|| path.strip_prefix("/open/")) else { return false };
    (1..=40).contains(&id.len())
        && id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !id.starts_with('-')
}

/// The app a shortcut asks for: the id after `--app` in the program's arguments (lower-case letters, digits and dashes, 1 to 40, not starting with a dash,
/// the same shape `is_app_window` allows). `--app` with nothing after it, or with anything else, asks for nothing, so a shortcut file that was edited cannot
/// make the program open anything but the page of an app.
pub fn app_id_arg<S: AsRef<str>>(args: &[S]) -> Option<String> {
    let i = args.iter().position(|a| a.as_ref() == "--app")?;
    let id = args.get(i + 1)?.as_ref();
    ((1..=40).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-') && !id.starts_with('-')).then(|| id.to_string())
}

pub fn valid_token(t: &str) -> bool {
    t.len() >= 32 && t.bytes().all(|c| c.is_ascii_alphanumeric())
}

/// ~/.sqiril-copilot (the same folder the core uses).
pub fn data_dir() -> std::path::PathBuf {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(std::path::PathBuf::from).unwrap_or_default();
    home.join(".sqiril-copilot")
}

/// Where the core listens for the native-messaging host (see packages/core/lib/base/ext-ipc.js, which must agree).
pub fn ipc_path() -> std::path::PathBuf {
    if cfg!(windows) {
        let user = std::env::var("USERNAME").unwrap_or_else(|_| "user".into());
        std::path::PathBuf::from(format!(r"\\.\pipe\sqiril-copilot-ext-{user}"))
    } else {
        data_dir().join("ext.sock")
    }
}

/// The token to prove to the core: the credential store's, else the token file's (a core on the command line uses the file).
pub fn read_token(vault: &dyn Vault) -> Vec<String> {
    let mut v: Vec<String> = vault.get().into_iter().filter(|t| valid_token(t)).collect();
    if let Ok(f) = std::fs::read_to_string(data_dir().join("token")) {
        let f = f.trim().to_string();
        if valid_token(&f) && !v.contains(&f) {
            v.push(f);
        }
    }
    v
}

const SERVICE: &str = "dev.sqiril.copilot";
const USER: &str = "core-token";

/// Where the token is kept. A trait so the logic below can be tested without a real keychain.
pub trait Vault {
    fn get(&self) -> Option<String>;
    fn set(&self, token: &str) -> bool;
}

/// The operating system's credential store (Keychain, Credential Manager, Secret Service).
pub struct OsVault;

impl Vault for OsVault {
    fn get(&self) -> Option<String> {
        keyring::Entry::new(SERVICE, USER).ok()?.get_password().ok()
    }
    fn set(&self, token: &str) -> bool {
        keyring::Entry::new(SERVICE, USER).and_then(|e| e.set_password(token)).is_ok()
    }
}

/// The token the core should run with, and whether it is kept in the vault.
/// Order: a token already in the vault; else the old plaintext file's token (so a paired extension keeps working), moved in;
/// else a new one. When the vault does not work (a Linux session without a secret service), returns None for `vaulted`
/// and the caller leaves the core on its own token file.
pub fn resolve_token(vault: &dyn Vault, file_token: Option<String>) -> Option<String> {
    if let Some(t) = vault.get().filter(|t| valid_token(t)) {
        return Some(t);
    }
    let t = file_token.filter(|t| valid_token(t)).or_else(new_token)?;
    // Write it, then read it back: some stores accept a write and lose it.
    if vault.set(&t) && vault.get().as_deref() == Some(t.as_str()) {
        Some(t)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn only_an_apps_own_page_on_this_computer_may_open_in_a_window() {
        let ok = |s: &str, h: Option<&str>, p: Option<u16>, u: &str, path: &str| is_app_window(s, h, p, u, path, 17871);
        assert!(ok("http", Some("127.0.0.1"), Some(17871), "", "/app/sheets"));
        assert!(ok("http", Some("127.0.0.1"), Some(17871), "", "/app/file-tools"));
        assert!(ok("http", Some("127.0.0.1"), Some(17871), "", "/open/sheets"));
        assert!(!ok("http", Some("127.0.0.1"), Some(17871), "", "/open/sheets/x"));
        assert!(!ok("http", Some("127.0.0.1"), Some(17871), "", "/open/"));
        assert!(!ok("http", Some("127.0.0.1"), Some(17871), "", "/open/Sheets"));
        assert!(!ok("http", Some("127.0.0.1"), Some(17871), "", "/openx/sheets"));
        // another address, port or scheme
        assert!(!ok("https", Some("127.0.0.1"), Some(17871), "", "/app/sheets"));
        assert!(!ok("http", Some("localhost"), Some(17871), "", "/app/sheets"));
        assert!(!ok("http", Some("evil.example"), Some(17871), "", "/app/sheets"));
        assert!(!ok("http", Some("127.0.0.1"), Some(8080), "", "/app/sheets"));
        assert!(!ok("http", Some("127.0.0.1"), None, "", "/app/sheets"));
        assert!(!ok("http", None, Some(17871), "", "/app/sheets"));
        // a sign-in in the address (http://127.0.0.1@evil is a different host, but never take the chance)
        assert!(!ok("http", Some("127.0.0.1"), Some(17871), "user", "/app/sheets"));
        // other paths, and ids that are not app ids
        for bad in ["/", "/files", "/app", "/app/", "/apps/sheets", "/app/sheets/x", "/app/../files", "/app/Sheets", "/app/-x", "/app/a_b", "/app/a%2fb", "/app/a b", "//app/sheets", "/app/sheets?x=1", ""] {
            assert!(!ok("http", Some("127.0.0.1"), Some(17871), "", bad), "{bad}");
        }
        assert!(!ok("http", Some("127.0.0.1"), Some(17871), "", &format!("/app/{}", "a".repeat(41))));
        assert!(ok("http", Some("127.0.0.1"), Some(17871), "", &format!("/app/{}", "a".repeat(40))));
    }

    #[test]
    fn backoff_grows_then_gives_up() {
        let mut b = Backoff::new();
        let q = Duration::from_millis(200);
        let got: Vec<_> = (0..6).map(|_| b.next_delay(q).map(|d| d.as_secs())).collect();
        assert_eq!(got, vec![Some(1), Some(2), Some(4), Some(8), Some(16), None]);
    }

    #[test]
    fn a_long_run_resets_it() {
        let mut b = Backoff::new();
        for _ in 0..4 {
            b.next_delay(Duration::from_secs(1));
        }
        assert_eq!(b.next_delay(Backoff::HEALTHY), Some(Duration::from_secs(1)));
    }

    #[test]
    fn tokens_are_48_hex_and_distinct() {
        let a = new_token().unwrap();
        assert_eq!(a.len(), 48);
        assert!(valid_token(&a));
        assert_ne!(a, new_token().unwrap());
        assert!(!valid_token("short"));
        assert!(!valid_token(&"a b".repeat(20)));
    }

    #[derive(Default)]
    struct Mem {
        v: RefCell<Option<String>>,
        broken: bool,
        lossy: bool,
    }
    impl Vault for Mem {
        fn get(&self) -> Option<String> {
            if self.broken { None } else { self.v.borrow().clone() }
        }
        fn set(&self, t: &str) -> bool {
            if self.broken { return false; }
            if !self.lossy { *self.v.borrow_mut() = Some(t.to_string()); }
            true
        }
    }

    #[test]
    fn the_socket_path_matches_the_core() {
        #[cfg(not(windows))]
        assert!(ipc_path().ends_with(".sqiril-copilot/ext.sock"));
        #[cfg(windows)]
        assert!(ipc_path().to_string_lossy().starts_with(r"\\.\pipe\sqiril-copilot-ext-"));
    }

    #[test]
    fn keeps_the_token_already_in_the_vault() {
        let m = Mem::default();
        let t = new_token().unwrap();
        *m.v.borrow_mut() = Some(t.clone());
        assert_eq!(resolve_token(&m, Some(new_token().unwrap())), Some(t));
    }

    #[test]
    fn moves_the_file_token_into_the_vault() {
        let m = Mem::default();
        let f = new_token().unwrap();
        assert_eq!(resolve_token(&m, Some(f.clone())), Some(f.clone()));
        assert_eq!(m.get(), Some(f));
    }

    #[test]
    fn makes_a_token_when_there_is_none() {
        let m = Mem::default();
        let t = resolve_token(&m, None).unwrap();
        assert_eq!(m.get(), Some(t));
    }

    #[test]
    fn a_broken_or_forgetful_vault_means_no_vaulted_token() {
        assert_eq!(resolve_token(&Mem { broken: true, ..Default::default() }, None), None);
        assert_eq!(resolve_token(&Mem { lossy: true, ..Default::default() }, None), None);
    }

    #[test]
    fn a_shortcut_asks_for_an_app_by_its_id_and_for_nothing_else() {
        assert_eq!(app_id_arg(&["sqiril-copilot", "--app", "sheets"]), Some("sheets".into()));
        assert_eq!(app_id_arg(&["x", "--hidden", "--app", "pdf-notes-2"]), Some("pdf-notes-2".into()));
        for bad in [vec!["x"], vec!["x", "--app"], vec!["x", "--app", ""], vec!["x", "--app", "-x"], vec!["x", "--app", "Sheets"], vec!["x", "--app", "a/b"], vec!["x", "--app", "..%2f"], vec!["x", "--app", "a b"], vec!["x", "--apps", "sheets"]] {
            assert_eq!(app_id_arg(&bad), None, "{bad:?}");
        }
        assert_eq!(app_id_arg(&["x", "--app", &"a".repeat(41)]), None);
        assert_eq!(app_id_arg(&["x", "--app", &"a".repeat(40)]), Some("a".repeat(40)));
    }
}
