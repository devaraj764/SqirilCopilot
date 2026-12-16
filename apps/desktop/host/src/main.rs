// Chrome starts this program when the Sqiril extension calls chrome.runtime.connectNative("dev.sqiril.copilot"), and only for
// that extension (the host manifest lists its ID). It carries messages in both directions between Chrome (stdin/stdout, 4-byte
// length + JSON) and the core (a local socket, one JSON message per line), after proving the pairing token to the core.
// Nothing else may be printed on stdout: Chrome reads it as frames.
#![cfg_attr(windows, windows_subsystem = "console")]

use std::io::{BufRead, BufReader, Write};
use std::process::exit;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use interprocess::local_socket::{prelude::*, GenericFilePath, Stream};
use sqiril_native::{frames, ipc_path, read_token, OsVault};

static CHUNK_ID: AtomicU64 = AtomicU64::new(1);

/// A message for the extension that is ours, not the core's: it says why there is no link.
fn tell_chrome(json: &str) {
    let mut out = std::io::stdout().lock();
    for f in frames::to_chrome(json, CHUNK_ID.fetch_add(1, Ordering::SeqCst)) {
        if frames::write_frame(&mut out, &f).is_err() {
            exit(0);
        }
    }
}

fn fail(error: &str) -> ! {
    tell_chrome(&serde_json::json!({ "type": "host-error", "error": error }).to_string());
    exit(1);
}

fn connect() -> Option<Stream> {
    let name = ipc_path().to_fs_name::<GenericFilePath>().ok()?;
    // The app may be starting at the same time as the browser: try for about three seconds.
    for _ in 0..6 {
        if let Ok(s) = Stream::connect(name.clone()) {
            return Some(s);
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    None
}

fn main() {
    let tokens = read_token(&OsVault);
    if tokens.is_empty() {
        fail("The Sqiril app has not run on this computer yet (no pairing token).");
    }
    // Prove a token. The credential store's is tried first; the token file's is the fallback for a core started from a terminal.
    // A core that says "denied" closes the connection, so each token gets a new one.
    let mut linked = None;
    for t in &tokens {
        let Some(stream) = connect() else {
            fail("The Sqiril app is not running.");
        };
        #[allow(deprecated)] // the halves read and write at the same time, which is what the relay needs
        let (recv, mut send) = stream.split();
        let mut recv = BufReader::new(recv);
        let hello = serde_json::json!({ "hello": "sqiril-host", "token": t }).to_string();
        if send.write_all(format!("{hello}\n").as_bytes()).is_err() {
            fail("The Sqiril app closed the connection.");
        }
        let mut line = String::new();
        if recv.read_line(&mut line).is_ok() && line.contains("hello-ok") {
            linked = Some((recv, send));
            break;
        }
    }
    let Some((mut recv, mut send)) = linked else {
        fail("The Sqiril app did not accept the pairing token.");
    };
    tell_chrome("{\"type\":\"ready\"}");

    // Chrome -> core. When Chrome closes its end (the extension reloads or the browser quits), the host is done.
    std::thread::spawn(move || {
        let mut stdin = std::io::stdin().lock();
        loop {
            match frames::read_frame(&mut stdin) {
                Ok(Some(body)) => {
                    // Re-encode so the line is one compact JSON text, whatever Chrome sent.
                    let Ok(v) = serde_json::from_slice::<serde_json::Value>(&body) else { continue };
                    if send.write_all(format!("{v}\n").as_bytes()).is_err() {
                        exit(0);
                    }
                }
                _ => exit(0),
            }
        }
    });

    // Core -> Chrome. When the core goes away, exit: the extension sees the port close and reconnects.
    let mut line = String::new();
    loop {
        line.clear();
        match recv.read_line(&mut line) {
            Ok(0) | Err(_) => exit(0),
            Ok(_) => {
                let t = line.trim_end();
                if !t.is_empty() {
                    tell_chrome(t);
                }
            }
        }
    }
}
