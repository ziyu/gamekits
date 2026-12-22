//! An immutable Detour mesh and its projection query, owned by one QuickJS object.
use nsh_core::prelude::*;
use std::{ffi::c_void, ptr::NonNull};

const RECORD_BYTES: usize = 16;

unsafe extern "C" {
    fn gamekits_detour_open(data: *const u8, size: usize) -> *mut c_void;
    fn gamekits_detour_close(projection: *mut c_void);
    fn gamekits_detour_project(
        projection: *const c_void,
        extents: *const f32,
        include_flags: u16,
        records: *mut u8,
        count: usize,
    );
}

/// Batch projection against the adapter's serialized MSET mesh.
#[class]
pub struct DetourProjection {
    mesh: NonNull<c_void>,
    extents: [f32; 3],
}

#[class]
impl DetourProjection {
    pub fn new(data: Vec<u8>, x: f64, y: f64, z: f64) -> Result<Self, String> {
        let extents = [x as f32, y as f32, z as f32];
        if extents
            .iter()
            .any(|extent| !extent.is_finite() || *extent < 0.0)
        {
            return Err("Detour projection extents must be finite and nonnegative".into());
        }
        // The importer copies tile bytes before returning. It never retains this packet.
        let mesh = NonNull::new(unsafe { gamekits_detour_open(data.as_ptr(), data.len()) })
            .ok_or("Detour could not import the Recast MSET artifact")?;
        Ok(Self { mesh, extents })
    }

    /// Replaces each float32 xyz record in the copied packet with xyz and uint32 poly ref.
    pub fn project(&self, mut records: Vec<u8>, include_flags: u32) -> Result<Vec<u8>, String> {
        let flags = u16::try_from(include_flags).map_err(|_| "Invalid Detour include flags")?;
        if !records.len().is_multiple_of(RECORD_BYTES) {
            return Err("Invalid Detour projection packet size".into());
        }
        let count = records.len() / RECORD_BYTES;
        // The mesh owns its query. The packet is writable, with one whole record per point.
        unsafe {
            gamekits_detour_project(
                self.mesh.as_ptr(),
                self.extents.as_ptr(),
                flags,
                records.as_mut_ptr(),
                count,
            );
        }
        Ok(records)
    }
}

impl Drop for DetourProjection {
    fn drop(&mut self) {
        // NSH releases the Rust value on explicit dispose or VM teardown.
        unsafe { gamekits_detour_close(self.mesh.as_ptr()) };
    }
}
