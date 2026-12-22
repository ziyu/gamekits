use nsh_core::prelude::*;
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
};

/// Commits a temporary file written through NSH's capability-checked fs/promises.
#[module]
pub struct SlotFiles;
#[module]
impl SlotFiles {
    pub fn replace(source: String, target: String, sys: System) -> Result<(), String> {
        let dir = sys
            .data_dir
            .as_deref()
            .ok_or("No application data directory")?;
        let resolve = |name: &str| -> Result<PathBuf, String> {
            sys.access
                .authorize_file_with_paths(Path::new(name), dir, &sys.paths, true)
                .map_err(|e| format!("File authorization: {e:?}"))
        };
        let tmp = resolve(&source)?;
        let dst = resolve(&target)?;
        let leaf = dst
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("Invalid slot")?;
        let tmp_leaf = tmp
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("Invalid temporary slot")?;
        if tmp.parent() != dst.parent()
            || !leaf.ends_with(".slot")
            || !tmp_leaf.starts_with(&format!("{leaf}."))
            || !tmp_leaf.ends_with(".tmp")
        {
            return Err("Invalid sibling slot replacement".into());
        }
        let commit = || -> std::io::Result<()> {
            let parent = File::open(dst.parent().unwrap())?;
            File::open(&tmp)?.sync_all()?;
            fs::rename(tmp, dst)?;
            parent.sync_all()
        };
        commit().map_err(|e| e.to_string())
    }
}
