//! Chrome's native-messaging framing (a 4-byte little-endian length, then JSON), and splitting of messages Chrome would refuse.

use std::io::{self, Read, Write};

/// Chrome refuses a message from a native host larger than 1 MiB. Stay well under it.
pub const MAX_TO_CHROME: usize = 900 * 1024;
/// Messages from Chrome to the host may be up to 64 MiB; refuse anything larger than that rather than allocate it.
pub const MAX_FROM_CHROME: usize = 64 * 1024 * 1024;

/// One frame, or None when the stream ended cleanly between frames.
pub fn read_frame<R: Read>(r: &mut R) -> io::Result<Option<Vec<u8>>> {
    let mut len = [0u8; 4];
    match r.read_exact(&mut len) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let n = u32::from_le_bytes(len) as usize;
    if n > MAX_FROM_CHROME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut buf = vec![0u8; n];
    r.read_exact(&mut buf)?;
    Ok(Some(buf))
}

pub fn write_frame<W: Write>(w: &mut W, body: &[u8]) -> io::Result<()> {
    w.write_all(&(body.len() as u32).to_le_bytes())?;
    w.write_all(body)?;
    w.flush()
}

/// The frames to send to Chrome for one JSON message. A message that fits goes as it is. A larger one is cut into pieces,
/// each a small JSON object `{"sqirilChunk":{"id":N,"i":k,"n":total,"d":"<part of the text>"}}`, which the extension joins
/// and parses again. Cuts fall on character boundaries, and a piece is shortened until its encoded frame fits.
pub fn to_chrome(json: &str, id: u64) -> Vec<Vec<u8>> {
    if json.len() <= MAX_TO_CHROME {
        return vec![json.as_bytes().to_vec()];
    }
    let mut parts: Vec<String> = Vec::new();
    let mut rest = json;
    let mut take = MAX_TO_CHROME / 2;
    while !rest.is_empty() {
        let mut end = take.min(rest.len());
        while !rest.is_char_boundary(end) {
            end -= 1;
        }
        let piece = &rest[..end];
        if serde_json::to_string(piece).map(|s| s.len()).unwrap_or(usize::MAX) + 64 > MAX_TO_CHROME && take > 1024 {
            take /= 2; // escaping made the piece too big: try a shorter one
            continue;
        }
        parts.push(piece.to_string());
        rest = &rest[end..];
    }
    let n = parts.len();
    parts
        .into_iter()
        .enumerate()
        .map(|(i, d)| serde_json::json!({ "sqirilChunk": { "id": id, "i": i, "n": n, "d": d } }).to_string().into_bytes())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_round_trip_and_end_cleanly() {
        let mut buf = Vec::new();
        write_frame(&mut buf, b"{\"a\":1}").unwrap();
        write_frame(&mut buf, b"{}").unwrap();
        let mut r = &buf[..];
        assert_eq!(read_frame(&mut r).unwrap().unwrap(), b"{\"a\":1}");
        assert_eq!(read_frame(&mut r).unwrap().unwrap(), b"{}");
        assert!(read_frame(&mut r).unwrap().is_none());
    }

    #[test]
    fn a_huge_length_is_refused_without_allocating() {
        let mut r = &(u32::MAX).to_le_bytes()[..];
        assert!(read_frame(&mut r).is_err());
    }

    #[test]
    fn small_messages_go_whole() {
        let v = to_chrome("{\"x\":1}", 1);
        assert_eq!(v, vec![b"{\"x\":1}".to_vec()]);
    }

    #[test]
    fn big_messages_are_split_and_join_back_exactly() {
        // multi-byte characters and quotes, which grow when escaped
        let text: String = "é\"\\日本\n".repeat(400_000);
        let json = serde_json::json!({ "id": 7, "result": text }).to_string();
        let frames = to_chrome(&json, 9);
        assert!(frames.len() > 1);
        let mut joined = String::new();
        for (k, f) in frames.iter().enumerate() {
            assert!(f.len() <= MAX_TO_CHROME, "frame {k} is {} bytes", f.len());
            let v: serde_json::Value = serde_json::from_slice(f).unwrap();
            let c = &v["sqirilChunk"];
            assert_eq!(c["id"], 9);
            assert_eq!(c["i"], k);
            assert_eq!(c["n"], frames.len());
            joined.push_str(c["d"].as_str().unwrap());
        }
        assert_eq!(joined, json);
    }
}
