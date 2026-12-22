const CHECKPOINT: &[u8; 8] = b"GKR0353\x02";
use rapier3d::parry::query::ShapeCastOptions;
use rapier3d::prelude::*;
fn vecn(v: [f32; 3]) -> Vector {
    Vector::new(v[0], v[1], v[2])
}
fn xyz(v: Vector) -> [f32; 3] {
    [v.x, v.y, v.z]
}
fn rotation(q: [f32; 4]) -> Rotation {
    Rotation::from_xyzw(q[0], q[1], q[2], q[3])
}
fn quat(q: &Rotation) -> [f32; 4] {
    [q.x, q.y, q.z, q.w]
}
fn angular(v: [f32; 3]) -> Vector {
    vecn(v)
}
fn spin(v: Vector) -> [f32; 3] {
    xyz(v)
}
fn box_shape(s: [f32; 3]) -> SharedShape {
    SharedShape::cuboid(s[0] / 2., s[1] / 2., s[2] / 2.)
}
include!("solver.inc.rs");
include!("query.inc.rs");
