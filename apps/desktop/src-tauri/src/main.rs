// Sqiril Copilot desktop shell. It does three things:
//   1. makes sure the core is running (reuses one that already answers, otherwise starts the bundled Node with the bundled core),
//   2. asks the core for a one-time sign-in code with the private token (the same way `sqiril-copilot` does) and opens the control panel,
//   3. keeps the core alive in the tray when the window is closed (restarting it if it crashes), and stops it on Quit if this app started it,
//   4. checks for a newer version (signed updates from GitHub Releases) and installs it when the user agrees,
//   5. keeps the pairing token in the operating system's credential store and opens the panel from a global hotkey (Ctrl+Shift+Space).
// The control panel page may only show notifications and switch start-at-login (see capabilities/default.json); starting the core and updating stay in Rust.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use sqiril_native::{app_id_arg, is_app_window, resolve_token, valid_token, Backoff, OsVault};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tauri_plugin_updater::UpdaterExt;

const PORT: u16 = 17871;

const TRAY: &str = "sqiril-tray";
const MAX_LOG: u64 = 2 * 1024 * 1024;

struct Core {
    child: Mutex<Option<CommandChild>>,
    /// Set on Quit and before an update, so the supervisor does not restart the core it is told to stop.
    stopping: AtomicBool,
    /// The token held in the credential store (None when the store does not work; the core then uses its token file).
    token: Mutex<Option<String>>,
}

fn data_dir() -> PathBuf {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default();
    home.join(".sqiril-copilot")
}

/// One plain HTTP/1.1 request to the core on 127.0.0.1 (no HTTP crate needed for three small calls).
fn http(method: &str, path: &str, token: Option<&str>) -> Option<(u16, String)> {
    let addr: SocketAddr = ([127, 0, 0, 1], PORT).into();
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(800)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    let auth = token.map(|t| format!("Authorization: Bearer {t}\r\n")).unwrap_or_default();
    let req = format!("{method} {path} HTTP/1.0\r\nHost: 127.0.0.1:{PORT}\r\n{auth}Content-Length: 0\r\nConnection: close\r\n\r\n");
    s.write_all(req.as_bytes()).ok()?;
    let mut raw = String::new();
    s.read_to_string(&mut raw).ok()?;
    let status = raw.split_whitespace().nth(1)?.parse().ok()?;
    let body = raw.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
    Some((status, body))
}

/// Does something answer on the core's port? Any HTTP answer counts (an unsigned request gets 401).
fn core_up() -> bool {
    http("GET", "/", None).is_some()
}

fn file_token() -> Option<String> {
    std::fs::read_to_string(data_dir().join("token")).ok().map(|t| t.trim().to_string()).filter(|t| valid_token(t))
}

/// The tokens that might open the running core: the one in the credential store, then the token file
/// (a core started from the command line, or by an older version, still uses the file).
fn tokens(app: &AppHandle) -> Vec<String> {
    let mut v: Vec<String> = app.state::<Core>().token.lock().unwrap().iter().cloned().collect();
    if let Some(f) = file_token() {
        if !v.contains(&f) {
            v.push(f);
        }
    }
    v
}

type Events = tauri::async_runtime::Receiver<CommandEvent>;

fn start_core(app: &AppHandle) -> Result<(Events, CommandChild), String> {
    let root = app.path().resource_dir().map_err(|e| e.to_string())?.join("app");
    let script = root.join("packages").join("cli").join("bin").join("sqiril-copilot.js");
    let mut cmd = app
        .shell()
        .sidecar("sqiril-node")
        .map_err(|e| e.to_string())?
        .args([script.to_string_lossy().as_ref(), "--no-open", "--port", &PORT.to_string()])
        .env("SQIRIL_BACKGROUND", "1");
    // Where this program is, so the core can make shortcuts to an app's window that start it (see packages/core/lib/sites/app-shortcuts.js).
    if let Ok(exe) = std::env::current_exe() {
        cmd = cmd.env("SQIRIL_DESKTOP_EXE", exe.to_string_lossy().to_string());
    }
    if let Some(t) = app.state::<Core>().token.lock().unwrap().as_ref() {
        cmd = cmd.env("SQIRIL_TOKEN", t);
    }
    cmd.spawn().map_err(|e| e.to_string())
}

/// Opens core.log for appending; a log past 2 MB is moved to core.log.1 first, so it cannot grow without end.
fn open_log() -> Option<std::fs::File> {
    let dir = data_dir();
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join("core.log");
    if std::fs::metadata(&path).map(|m| m.len() > MAX_LOG).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join("core.log.1"));
    }
    OpenOptions::new().create(true).append(true).open(path).ok()
}

fn note(app: &AppHandle, text: &str) {
    if let Some(t) = app.tray_by_id(TRAY) {
        let _ = t.set_tooltip(Some(text));
    }
}

/// Keeps a core running for as long as the app does: starts ours when none answers, writes its output to core.log,
/// and starts it again if it exits (waiting 1, 2, 4, 8, 16 s between quick failures, then giving up and saying so).
fn supervise(app: AppHandle) {
    std::thread::spawn(move || {
        let mut backoff = Backoff::new();
        loop {
            if app.state::<Core>().stopping.load(Ordering::SeqCst) {
                return;
            }
            // A core that someone else started (the command line, the login service) is theirs: only watch it.
            // A dev build (`npm run app:dev`) never starts the bundled core either: that is a staged copy of the code from the last
            // `app:stage`, so it would win the port and run old code. The dev script starts the core from source.
            if cfg!(debug_assertions) || core_up() {
                std::thread::sleep(Duration::from_secs(5));
                continue;
            }
            let began = Instant::now();
            let mut log = open_log();
            match start_core(&app) {
                Ok((mut rx, child)) => {
                    *app.state::<Core>().child.lock().unwrap() = Some(child);
                    note(&app, "Sqiril Copilot");
                    // The token now lives in the credential store: the old plaintext copy is no longer read by this core.
                    if app.state::<Core>().token.lock().unwrap().is_some() {
                        let _ = std::fs::remove_file(data_dir().join("token"));
                    }
                    while let Some(ev) = rx.blocking_recv() {
                        match ev {
                            CommandEvent::Stdout(b) | CommandEvent::Stderr(b) => {
                                if let Some(f) = log.as_mut() {
                                    let _ = f.write_all(&b);
                                    if !b.ends_with(b"\n") {
                                        let _ = f.write_all(b"\n");
                                    }
                                }
                            }
                            CommandEvent::Error(e) => {
                                if let Some(f) = log.as_mut() {
                                    let _ = writeln!(f, "[shell] {e}");
                                }
                            }
                            CommandEvent::Terminated(p) => {
                                if let Some(f) = log.as_mut() {
                                    let _ = writeln!(f, "[shell] the core exited (code {:?})", p.code);
                                }
                                break;
                            }
                            _ => {}
                        }
                    }
                    app.state::<Core>().child.lock().unwrap().take();
                }
                Err(e) => {
                    if let Some(f) = log.as_mut() {
                        let _ = writeln!(f, "[shell] the core could not start: {e}");
                    }
                }
            }
            if app.state::<Core>().stopping.load(Ordering::SeqCst) {
                return;
            }
            match backoff.next_delay(began.elapsed()) {
                Some(d) => {
                    note(&app, "Sqiril Copilot: the core stopped, restarting");
                    std::thread::sleep(d);
                }
                None => {
                    note(&app, "Sqiril Copilot: the core keeps stopping (see core.log)");
                    app.dialog()
                        .message(format!("The Sqiril core keeps stopping. Its log is {}.\nQuit and open the app again to retry.", data_dir().join("core.log").display()))
                        .title("Sqiril Copilot")
                        .blocking_show();
                    return;
                }
            }
        }
    });
}

/// The control panel only opens for a client holding a one-time code; the token file is readable only by this user.
fn panel_url(app: &AppHandle) -> Option<String> {
    let mut found = None;
    for t in tokens(app) {
        if let Some((200, body)) = http("POST", "/launch", Some(&t)) {
            found = Some(body);
            break;
        }
    }
    let body = found?;
    // Take the JSON object out of the body, whatever framing the reply used.
    let json = &body[body.find('{')?..=body.rfind('}')?];
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let code = v.get("code")?.as_str()?.to_string();
    // The panel itself decides whether to show the first-run setup (its "onboarded" setting).
    Some(format!("http://127.0.0.1:{PORT}/?code={code}"))
}

fn show_panel(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    // The core may still be starting (the first start after an install can be slow while the system checks the new files): wait up to 40 seconds.
    note(app, "Sqiril Copilot: starting…");
    let mut url = None;
    for _ in 0..160 {
        url = panel_url(app);
        if url.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    note(app, "Sqiril Copilot");
    let Some(url) = url else {
        // Say so. A desktop app has no terminal, so a line on stderr would never be seen and nothing would open.
        let log = data_dir().join("core.log");
        eprintln!("The core did not start; see {}", log.display());
        app.dialog()
            .message(format!(
                "Sqiril Copilot's background program did not start.\n\nIts log is at:\n{}\n\n{}\n\nQuit Sqiril Copilot from its tray icon and open it again. If it keeps happening, send that log file along with your report.",
                log.display(),
                log_tail(&log)
            ))
            .title("Sqiril Copilot could not start")
            .blocking_show();
        return;
    };
    let opener = app.clone();
    let built = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse().unwrap()))
        .title("Sqiril Copilot")
        .inner_size(1200.0, 800.0)
        .min_inner_size(900.0, 600.0)
        // An app's editor opens in a window of its own (the panel asks with window.open). Only the panel's /app/<id> page is allowed; anything else is refused.
        .on_new_window(move |url, features| open_app_window(&opener, url, features))
        .build();
    // The usual cause on Windows is a missing or broken WebView2 (Microsoft's web view that the window is made of). Say so instead of showing nothing.
    if let Err(e) = built {
        eprintln!("The window could not be opened: {e}");
        app.dialog()
            .message(format!(
                "Sqiril Copilot is running, but its window could not be opened.\n\n{e}\n\nOn Windows this usually means Microsoft's WebView2 is missing or damaged. Installing or repairing it from microsoft.com/edge/webview2 and opening Sqiril Copilot again fixes it."
            ))
            .title("Sqiril Copilot could not open its window")
            .blocking_show();
    }
}

/// The last lines of the core's log, short enough for a dialog, or a note that there is no log yet.
fn log_tail(path: &std::path::Path) -> String {
    match std::fs::read_to_string(path) {
        Ok(t) => {
            let lines: Vec<&str> = t.lines().filter(|l| !l.trim().is_empty()).collect();
            let from = lines.len().saturating_sub(6);
            let tail = lines[from..].join("\n");
            let cut = tail.char_indices().rev().nth(600).map(|(i, _)| i).unwrap_or(0);
            format!("Its last lines:\n{}", &tail[cut..])
        }
        Err(_) => "There is no log yet, so the program never ran.".to_string(),
    }
}

/// A window the panel asked for: allowed only for /app/<id> on the panel's own address (see `is_app_window`), and kept to that address once open.
fn open_app_window(app: &AppHandle, url: Url, features: tauri::webview::NewWindowFeatures) -> NewWindowResponse<tauri::Wry> {
    if !is_app_window(url.scheme(), url.host_str(), url.port(), url.username(), url.path(), PORT) {
        return NewWindowResponse::Deny;
    }
    // One window per app and file: asking again for the same page brings the window forward instead of making a second.
    let label = app_window_label(url.as_str());
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.show();
        let _ = w.set_focus();
        return NewWindowResponse::Deny;
    }
    match app_window_builder(app, &label, WebviewUrl::External("about:blank".parse().unwrap())).window_features(features).build() {
        Ok(window) => NewWindowResponse::Create { window },
        Err(e) => {
            eprintln!("could not open the app window: {e}");
            NewWindowResponse::Deny
        }
    }
}

/// The window an app opens in: the app's page and the Copilot beside it, kept to the panel's own address.
fn app_window_builder<'a>(app: &'a AppHandle, label: &str, url: WebviewUrl) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let first_party = move |u: &Url| u.as_str() == "about:blank" || (u.scheme() == "http" && u.host_str() == Some("127.0.0.1") && u.port() == Some(PORT));
    WebviewWindowBuilder::new(app, label.to_string(), url)
        .title("Sqiril Copilot")
        .inner_size(1280.0, 860.0)
        .min_inner_size(700.0, 500.0)
        .on_document_title_changed(|w, title| {
            let _ = w.set_title(&title);
        })
        .on_navigation(first_party)
}

/// One window per app and file: the label comes from the address.
fn app_window_label(url: &str) -> String {
    let key: String = url.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3)).to_string();
    format!("app-{key}")
}

/// A shortcut asked for an app (`--app <id>`): open that app's window straight away, starting nothing else on screen. The core may still be starting, so wait for it
/// like show_panel does; an app that is not installed shows the page's own "that app is not installed" message.
fn open_app_by_id(app: &AppHandle, id: &str) {
    let label = app_window_label(&format!("http://127.0.0.1:{PORT}/app/{id}"));
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    note(app, "Sqiril Copilot: starting…");
    let mut url = None;
    for _ in 0..160 {
        url = panel_url(app);
        if url.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    note(app, "Sqiril Copilot");
    // panel_url is http://127.0.0.1:<port>/?code=<one-time code>: the same code opens the app's page.
    let Some(code) = url.as_deref().and_then(|u| u.split("code=").nth(1)).filter(|c| !c.is_empty() && c.bytes().all(|b| b.is_ascii_alphanumeric())) else {
        show_panel(app); // the core did not answer: show_panel says why
        return;
    };
    let target = format!("http://127.0.0.1:{PORT}/app/{id}?code={code}");
    if let Err(e) = app_window_builder(app, &label, WebviewUrl::External(target.parse().unwrap())).build() {
        eprintln!("could not open the app window: {e}");
        show_panel(app);
    }
}

/// What a start of the program asks for: an app's window (a shortcut), or the control panel.
fn open_for(app: &AppHandle, args: &[String]) {
    match app_id_arg(args) {
        Some(id) => open_app_by_id(app, &id),
        None => show_panel(app),
    }
}

fn stop_core(app: &AppHandle) {
    app.state::<Core>().stopping.store(true, Ordering::SeqCst);
    if let Some(child) = app.state::<Core>().child.lock().unwrap().take() {
        let _ = child.kill();
    }
}

/// Looks for a newer version. `manual` (from the tray) also says "you are up to date" and reports errors; the check at start stays quiet.
fn check_for_update(app: AppHandle, manual: bool) {
    std::thread::spawn(move || {
        let say = |title: &str, msg: String| {
            app.dialog().message(msg).title(title).blocking_show();
        };
        let update = match app.updater() {
            Ok(u) => tauri::async_runtime::block_on(u.check()),
            Err(e) => Err(e),
        };
        match update {
            Ok(Some(u)) => {
                let wants = app
                    .dialog()
                    .message(format!("Sqiril Copilot {} is available (you have {}). Install it now? The app restarts.", u.version, u.current_version))
                    .title("Update available")
                    .buttons(MessageDialogButtons::OkCancelCustom("Install and restart".into(), "Later".into()))
                    .blocking_show();
                if !wants {
                    return;
                }
                match tauri::async_runtime::block_on(u.download(|_, _| {}, || {})) {
                    Ok(bytes) => {
                        // The installer replaces files the core is using (the Node runtime on Windows), so stop it first.
                        stop_core(&app);
                        match u.install(bytes) {
                            Ok(()) => app.restart(),
                            Err(e) => {
                                // The core was stopped for the installer: bring it back.
                                app.state::<Core>().stopping.store(false, Ordering::SeqCst);
                                supervise(app.clone());
                                say("Update failed", format!("The update could not be installed: {e}"))
                            }
                        }
                    }
                    Err(e) => say("Update failed", format!("The update could not be downloaded: {e}")),
                }
            }
            Ok(None) if manual => say("Up to date", "You have the newest version of Sqiril Copilot.".into()),
            Err(e) if manual => say("Update check failed", format!("Could not check for updates: {e}")),
            _ => {}
        }
    });
}

/// Tells Chrome (and Edge, Brave, Chromium) where the native-messaging host is, so the extension needs no token or pairing.
/// The host is bundled next to this program; it is copied to ~/.sqiril-copilot/bin first (see sqiril_native::register).
fn register_host() {
    std::thread::spawn(|| {
        let name = if cfg!(windows) { "sqiril-host.exe" } else { "sqiril-host" };
        let Some(src) = std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.join(name))).filter(|p| p.exists()) else { return };
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default();
        if let Err(e) = sqiril_native::register::install_host(&src, &data_dir(), &home) {
            eprintln!("The native-messaging host could not be registered: {e}");
        }
    });
}

/// The global hotkey: bring the panel up from anywhere and put the cursor in the message box.
fn quick_prompt(app: &AppHandle) {
    let h = app.clone();
    std::thread::spawn(move || {
        show_panel(&h);
        if let Some(w) = h.get_webview_window("main") {
            let _ = w.eval("window.dispatchEvent(new Event('sqiril:focus-input'))");
        }
    });
}

fn main() {
    let app = tauri::Builder::default()
        // A second launch (a click on the icon, a deep link) shows the window of the one that runs.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let h = app.clone();
            std::thread::spawn(move || open_for(&h, &args));
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        quick_prompt(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Start at login launches the app hidden, in the tray; the core is up and the window opens from the tray.
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .manage(Core { child: Mutex::new(None), stopping: AtomicBool::new(false), token: Mutex::new(None) })
        .setup(|app| {
            let handle = app.handle().clone();
            // The token lives in the credential store; a token file from an older version is moved in. When the store does
            // not work the core keeps using its own file, as before.
            *app.state::<Core>().token.lock().unwrap() = resolve_token(&OsVault, file_token());
            // Reuse a core that already runs (started by the command line or at login); otherwise the supervisor starts
            // our own and starts it again if it stops.
            supervise(handle.clone());
            register_host();
            let open = MenuItem::with_id(app, "open", "Open Sqiril Copilot", true, None::<&str>)?;
            let upd = MenuItem::with_id(app, "update", "Check for updates", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &upd, &quit])?;
            TrayIconBuilder::with_id(TRAY)
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => {
                        let h = app.clone();
                        std::thread::spawn(move || show_panel(&h));
                    }
                    "update" => check_for_update(app.clone(), true),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            // Ctrl+Shift+Space. If another program has it, the app still works; only the hotkey is missing.
            if let Err(e) = app.global_shortcut().register(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space)) {
                eprintln!("The hotkey could not be set: {e}");
            }
            check_for_update(handle.clone(), false);
            // A shortcut starts the program as `--app <id>`: that app's window opens, and the control panel stays in the tray. Start at login (`--hidden`) opens nothing.
            let args: Vec<String> = std::env::args().collect();
            if app_id_arg(&args).is_some() || !args.iter().any(|a| a == "--hidden") {
                std::thread::spawn(move || open_for(&handle, &args));
            }
            Ok(())
        })
        // Closing the window hides it; the core keeps working (reminders, watchers) until Quit.
        // (an app's own window is a different thing: closing it closes it)
        .on_window_event(|w, e| {
            if let WindowEvent::CloseRequested { api, .. } = e {
                if w.label() == "main" {
                    api.prevent_close();
                    let _ = w.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("could not build the app");

    app.run(|app, e| {
        if let RunEvent::Exit = e {
            stop_core(app);
        }
    });
}
