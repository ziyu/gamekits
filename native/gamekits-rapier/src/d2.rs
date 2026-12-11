const CHECKPOINT: &[u8; 8] = b"GKR0352\x02";
use rapier2d::parry::query::ShapeCastOptions;
use rapier2d::prelude::*;
fn vecn(v: [f32; 3]) -> Vector {
    Vector::new(v[0], v[1])
}
fn xyz(v: Vector) -> [f32; 3] {
    [v.x, v.y, 0.]
}
fn rotation(q: [f32; 4]) -> Rotation {
    Rotation::new(q[2])
}
fn quat(q: &Rotation) -> [f32; 4] {
    [0., 0., q.angle(), 1.]
}
fn angular(v: [f32; 3]) -> f32 {
    v[2]
}
fn spin(v: f32) -> [f32; 3] {
    [0., 0., v]
}
fn box_shape(s: [f32; 3]) -> SharedShape {
    SharedShape::cuboid(s[0] / 2., s[1] / 2.)
}
include!("solver.inc.rs");
include!("query.inc.rs");
