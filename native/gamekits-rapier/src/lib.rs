//! f32 single-threaded Rapier. The caller owns the clock and stable application ids.
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};

#[cfg(feature = "2d")]
mod d2;
#[cfg(feature = "3d")]
mod d3;
mod wire;

pub trait Solver {
    fn advance(&mut self, dt_ms: Option<f64>, commands: &[u8]) -> Result<Vec<u8>, String>;
    fn query(&self, packet: &[u8]) -> Result<Vec<u8>, String>;
    fn checkpoint(&self, metadata: &str) -> Result<Vec<u8>, String>;
    fn restore(&mut self, bytes: &[u8]) -> Result<(), String>;
    fn counts(&self) -> [u32; 2];
}

static WORLDS: AtomicU32 = AtomicU32::new(0);
static BODIES: AtomicU32 = AtomicU32::new(0);
static COLLIDERS: AtomicU32 = AtomicU32::new(0);

pub fn live_counts() -> Vec<u32> {
    vec![
        WORLDS.load(Relaxed),
        BODIES.load(Relaxed),
        COLLIDERS.load(Relaxed),
    ]
}

pub struct Scene(Box<dyn Solver>);
impl Scene {
    pub fn new(dim: u32, gravity: [f32; 3]) -> Result<Self, String> {
        let engine: Box<dyn Solver> = match dim {
            #[cfg(feature = "2d")]
            2 => Box::new(d2::World::new(gravity)),
            #[cfg(feature = "3d")]
            3 => Box::new(d3::World::new(gravity)),
            _ => return Err("Rapier dimension unavailable in this build".into()),
        };
        WORLDS.fetch_add(1, Relaxed);
        Ok(Self(engine))
    }
    pub fn advance(&mut self, dt: Option<f64>, commands: &[u8]) -> Result<Vec<u8>, String> {
        let before = self.0.counts();
        let result = self.0.advance(dt, commands);
        account(before, self.0.counts());
        result
    }
    pub fn restore(&mut self, bytes: &[u8]) -> Result<(), String> {
        let before = self.0.counts();
        self.0.restore(bytes)?;
        account(before, self.0.counts());
        Ok(())
    }
    pub fn solver(&self) -> &dyn Solver {
        &*self.0
    }
}
fn account(old: [u32; 2], new: [u32; 2]) {
    if old[0] != new[0] {
        BODIES.fetch_add(new[0].wrapping_sub(old[0]), Relaxed);
    }
    if old[1] != new[1] {
        COLLIDERS.fetch_add(new[1].wrapping_sub(old[1]), Relaxed);
    }
}
impl Drop for Scene {
    fn drop(&mut self) {
        account(self.0.counts(), [0, 0]);
        WORLDS.fetch_sub(1, Relaxed);
    }
}
