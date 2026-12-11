use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const SLOT_EXTENSION: &str = ".gksave.json";
const MAX_SLOT_ID_LEN: usize = 64;
static TMP_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiskSlotRecord {
    format: String,
    slot_id: String,
    metadata: Value,
    data_base64: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSaveSlotEntry {
    pub slot_id: String,
    pub metadata_json: String,
    pub bytes: usize,
}

pub struct NativeSaveStore {
    root_dir: PathBuf,
}

impl NativeSaveStore {
    pub fn new(root_dir: PathBuf) -> Self {
        Self { root_dir }
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub fn validate_slot_id(slot_id: &str) -> Result<(), String> {
        if slot_id.is_empty() || slot_id.len() > MAX_SLOT_ID_LEN {
            return Err(format!(
                "Invalid save slot id '{slot_id}': length must be 1..={MAX_SLOT_ID_LEN}"
            ));
        }
        if slot_id == "." || slot_id == ".." {
            return Err(format!("Invalid save slot id '{slot_id}'"));
        }
        if !slot_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        {
            return Err(format!(
                "Invalid save slot id '{slot_id}': only [A-Za-z0-9._-] allowed"
            ));
        }
        Ok(())
    }

    fn slot_file_path(&self, slot_id: &str) -> Result<PathBuf, String> {
        Self::validate_slot_id(slot_id)?;
        Ok(self.root_dir.join(format!("{slot_id}{SLOT_EXTENSION}")))
    }

    pub fn list(&self) -> Result<Vec<NativeSaveSlotEntry>, String> {
        if !self.root_dir.exists() {
            return Ok(Vec::new());
        }
        let entries = fs::read_dir(&self.root_dir).map_err(|e| {
            format!(
                "Failed to list save directory '{}': {e}",
                self.root_dir.display()
            )
        })?;

        let mut results = Vec::new();
        for entry in entries {
            let entry = match entry {
                Ok(e) => e,
                Err(_) => continue,
            };
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !file_name.ends_with(SLOT_EXTENSION) {
                continue;
            }
            let slot_id = &file_name[..file_name.len() - SLOT_EXTENSION.len()];
            if Self::validate_slot_id(slot_id).is_err() {
                continue;
            }
            let raw = match fs::read_to_string(&path) {
                Ok(s) => s,
                Err(_) => continue,
            };
            let record: DiskSlotRecord = match serde_json::from_str(&raw) {
                Ok(r) => r,
                Err(_) => continue,
            };
            if record.format != "gamekits.wgpu.slot.v1" || record.slot_id != slot_id {
                continue;
            }
            let decoded_len = decode_base64(&record.data_base64).map(|b| b.len()).unwrap_or(0);
            let metadata_json = serde_json::to_string(&record.metadata).unwrap_or_else(|_| "{}".to_string());
            results.push(NativeSaveSlotEntry {
                slot_id: slot_id.to_string(),
                metadata_json,
                bytes: decoded_len,
            });
        }
        results.sort_by(|a, b| a.slot_id.cmp(&b.slot_id));
        Ok(results)
    }

    pub fn read(&self, slot_id: &str) -> Result<Option<Vec<u8>>, String> {
        let path = self.slot_file_path(slot_id)?;
        if !path.exists() {
            return Ok(None);
        }
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read save slot '{slot_id}': {e}"))?;
        let record: DiskSlotRecord = serde_json::from_str(&raw)
            .map_err(|e| format!("Corrupted save slot '{slot_id}': {e}"))?;
        if record.format != "gamekits.wgpu.slot.v1" || record.slot_id != slot_id {
            return Err(format!("Invalid save record header for slot '{slot_id}'"));
        }
        let bytes = decode_base64(&record.data_base64)
            .map_err(|e| format!("Invalid base64 payload for slot '{slot_id}': {e}"))?;
        Ok(Some(bytes))
    }

    /// Writes payload + metadata atomically via sibling temp file + fsync + rename.
    pub fn write(&self, slot_id: &str, data: &[u8], metadata_json: &str) -> Result<(), String> {
        let target = self.slot_file_path(slot_id)?;
        fs::create_dir_all(&self.root_dir).map_err(|e| {
            format!(
                "Failed to create save directory '{}': {e}",
                self.root_dir.display()
            )
        })?;

        let metadata: Value = serde_json::from_str(metadata_json)
            .map_err(|e| format!("Invalid save metadata JSON for '{slot_id}': {e}"))?;

        let record = DiskSlotRecord {
            format: "gamekits.wgpu.slot.v1".to_string(),
            slot_id: slot_id.to_string(),
            metadata,
            data_base64: encode_base64(data),
        };
        let encoded = serde_json::to_vec_pretty(&record)
            .map_err(|e| format!("Failed to serialize save slot '{slot_id}': {e}"))?;

        let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp_name = format!(".{slot_id}.tmp.{}.{seq}", std::process::id());
        let tmp_path = self.root_dir.join(tmp_name);

        let write_result = (|| -> std::io::Result<()> {
            let mut file = File::create(&tmp_path)?;
            file.write_all(&encoded)?;
            file.sync_all()?;
            fs::rename(&tmp_path, &target)?;
            Ok(())
        })();

        if let Err(err) = write_result {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed atomic save write for '{slot_id}': {err}"));
        }
        Ok(())
    }

    pub fn delete(&self, slot_id: &str) -> Result<bool, String> {
        let path = self.slot_file_path(slot_id)?;
        if !path.exists() {
            return Ok(false);
        }
        fs::remove_file(&path)
            .map_err(|e| format!("Failed to delete save slot '{slot_id}': {e}"))?;
        Ok(true)
    }
}

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn encode_base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(B64_TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(B64_TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(B64_TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let bytes: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if bytes.len() % 4 != 0 {
        return Err("base64 length must be multiple of 4".to_string());
    }
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for chunk in bytes.chunks_exact(4) {
        let v0 = b64_val(chunk[0])?;
        let v1 = b64_val(chunk[1])?;
        let pad2 = chunk[2] == b'=';
        let pad3 = chunk[3] == b'=';
        let v2 = if pad2 { 0 } else { b64_val(chunk[2])? };
        let v3 = if pad3 { 0 } else { b64_val(chunk[3])? };

        out.push((v0 << 2) | (v1 >> 4));
        if !pad2 {
            out.push((v1 << 4) | (v2 >> 2));
        }
        if !pad3 {
            out.push((v2 << 6) | v3);
        }
    }
    Ok(out)
}

fn b64_val(b: u8) -> Result<u8, String> {
    match b {
        b'A'..=b'Z' => Ok(b - b'A'),
        b'a'..=b'z' => Ok(b - b'a' + 26),
        b'0'..=b'9' => Ok(b - b'0' + 52),
        b'+' => Ok(62),
        b'/' => Ok(63),
        _ => Err(format!("invalid base64 byte: {b}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal_and_illegal_slot_keys() {
        for bad in ["", ".", "..", "../evil", "a/b", "a\\b", "slot with space", "slot\0null"] {
            assert!(
                NativeSaveStore::validate_slot_id(bad).is_err(),
                "slot '{bad}' must be rejected"
            );
        }
        for good in ["slot-1", "autosave_01", "v1.2.3-hero"] {
            assert!(
                NativeSaveStore::validate_slot_id(good).is_ok(),
                "slot '{good}' should be allowed"
            );
        }
    }

    #[test]
    fn atomic_write_read_list_and_delete_roundtrip() {
        let dir = std::env::temp_dir().join(format!(
            "gamekits-wgpu-save-unit-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let store = NativeSaveStore::new(dir.clone());

        assert!(store.list().unwrap().is_empty());
        assert!(store.read("slot-1").unwrap().is_none());

        let payload = br#"{"format":"gamekits.save","version":"1.0.0","entities":5000}"#;
        store
            .write("slot-1", payload, r#"{"id":"slot-1","label":"Hero Run"}"#)
            .expect("atomic write should succeed");

        let read_back = store.read("slot-1").unwrap().expect("slot should exist");
        assert_eq!(read_back, payload);

        let list = store.list().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].slot_id, "slot-1");
        assert_eq!(list[0].bytes, payload.len());

        // Overwrite atomically and verify no leftover temp files.
        let payload2 = br#"{"updated":true}"#;
        store
            .write("slot-1", payload2, r#"{"id":"slot-1","label":"Updated"}"#)
            .expect("overwrite should succeed");
        assert_eq!(store.read("slot-1").unwrap().unwrap(), payload2);

        let file_count = fs::read_dir(&dir).unwrap().count();
        assert_eq!(file_count, 1, "no orphan .tmp files should remain");

        assert!(store.delete("slot-1").unwrap());
        assert!(!store.delete("slot-1").unwrap());
        assert!(store.list().unwrap().is_empty());

        store.write(".autosave", payload, "{}").unwrap();
        let reopened = NativeSaveStore::new(dir.clone());
        let slots = reopened.list().unwrap();
        assert_eq!(slots.len(), 1);
        assert_eq!(slots[0].slot_id, ".autosave");
        assert_eq!(reopened.read(".autosave").unwrap().unwrap(), payload);

        let _ = fs::remove_dir_all(&dir);
    }
}
