//! Synchronous VM-owned solver: constructing/disposing this class never opens a surface.
use gamekits_rapier::Scene;
use nsh_core::prelude::*;

/// A Rapier world owned by one QuickJS object. `dispose()` drops it immediately.
#[class]
pub struct RapierScene {
    scene: Scene,
}

#[class]
impl RapierScene {
    /// Creates a 2D or 3D world with the supplied gravity.
    pub fn new(dimension: u32, x: f64, y: f64, z: f64) -> Result<Self, String> {
        Ok(Self {
            scene: Scene::new(dimension, [x as f32, y as f32, z as f32])?,
        })
    }
    /// Apply the ordered command batch and optionally step; returns a packed state/contact batch.
    pub fn advance(&mut self, commands: Vec<u8>, ms: Option<f64>) -> Result<Vec<u8>, String> {
        self.scene.advance(ms, &commands)
    }
    /// All native ray intersections after membership filtering, with distance and normal.
    pub fn ray(
        &self,
        x: f64,
        y: f64,
        z: f64,
        dx: f64,
        dy: f64,
        dz: f64,
        max: f64,
        solid: bool,
        category: u32,
        mask: u32,
    ) -> Vec<u8> {
        self.scene.solver().ray(
            [x as f32, y as f32, z as f32],
            [dx as f32, dy as f32, dz as f32],
            max as f32,
            solid,
            [category, mask],
        )
    }
    /// Backend-private binary snapshot including contact caches and island state.
    pub fn capture(&self) -> Result<Vec<u8>, String> {
        self.scene.solver().checkpoint()
    }
    /// Restore a checkpoint of this backend and dimension.
    pub fn restore(&mut self, bytes: Vec<u8>) -> Result<(), String> {
        self.scene.restore(&bytes)
    }
    /// Counts process-local live worlds, bodies and colliders (in that order).
    pub fn counts() -> Vec<u32> {
        gamekits_rapier::live_counts()
    }
}
