use crate::wire::{Reader, floats};
use bincode::Options;
use std::{
    collections::HashMap,
    sync::mpsc::{self, Receiver},
    time::Instant,
};

pub(super) struct World {
    w: PhysicsWorld,
    bodies: HashMap<u32, RigidBodyHandle>,
    colliders: HashMap<u32, ColliderHandle>,
    events: ChannelEventCollector,
    rx: Receiver<CollisionEvent>,
}
fn groups(m: u32, f: u32) -> InteractionGroups {
    InteractionGroups::new(
        Group::from_bits_truncate(m),
        Group::from_bits_truncate(f),
        InteractionTestMode::And,
    )
}
fn rule(i: u32) -> Result<CoefficientCombineRule, String> {
    Ok(match i {
        0 => CoefficientCombineRule::Average,
        1 => CoefficientCombineRule::Min,
        2 => CoefficientCombineRule::Multiply,
        3 => CoefficientCombineRule::Max,
        _ => return Err("bad material combine rule".into()),
    })
}
impl World {
    pub(super) fn new(g: [f32; 3]) -> Self {
        let (tx, rx) = mpsc::channel();
        let (force, _) = mpsc::channel();
        Self {
            w: PhysicsWorld {
                gravity: vecn(g),
                ..Default::default()
            },
            bodies: HashMap::new(),
            colliders: HashMap::new(),
            events: ChannelEventCollector::new(tx, force),
            rx,
        }
    }
    fn commands(&mut self, bytes: &[u8]) -> Result<(), String> {
        let mut r = Reader(bytes);
        while !r.0.is_empty() {
            let op = r.id()?;
            let id = r.id()?;
            match op {
                1 => {
                    let kind = r.id()?;
                    if self.bodies.contains_key(&id) {
                        return Err("duplicate body slot".into());
                    }
                    let mut desc = match kind {
                        0 => RigidBodyBuilder::fixed(),
                        1 => RigidBodyBuilder::dynamic(),
                        2 => RigidBodyBuilder::kinematic_position_based(),
                        _ => return Err("bad body kind".into()),
                    };
                    let pos = vecn(r.array()?);
                    let rot = rotation(r.array()?);
                    let vel = vecn(r.array()?);
                    let av = angular(r.array()?);
                    desc = desc
                        .pose(Pose::from_parts(pos, rot))
                        .linvel(vel)
                        .angvel(av)
                        .gravity_scale(r.scalar()?)
                        .linear_damping(r.scalar()?)
                        .angular_damping(r.scalar()?)
                        .ccd_enabled(r.id()? != 0)
                        .locked_axes(
                            LockedAxes::from_bits(r.id()? as u8).ok_or("invalid axis mask")?,
                        )
                        .user_data(id as u128);
                    self.bodies.insert(id, self.w.insert_body(desc));
                }
                2 => {
                    let parent = r.id()?;
                    let mut desc = ColliderBuilder::new(read_shape(&mut r)?);
                    let sensor = r.id()? != 0;
                    let g = groups(r.id()?, r.id()?);
                    let pos = vecn(r.array()?);
                    let rot = rotation(r.array()?);
                    desc = desc
                        .sensor(sensor)
                        .collision_groups(g)
                        .position(Pose::from_parts(pos, rot))
                        .friction(r.scalar()?)
                        .restitution(r.scalar()?)
                        .density(r.scalar()?)
                        .friction_combine_rule(rule(r.id()?)?)
                        .restitution_combine_rule(rule(r.id()?)?)
                        .active_events(ActiveEvents::COLLISION_EVENTS)
                        .active_collision_types(ActiveCollisionTypes::all())
                        .user_data(id as u128);
                    let body = if parent == 0 {
                        None
                    } else {
                        Some(*self.bodies.get(&parent).ok_or("missing parent")?)
                    };
                    self.colliders
                        .insert(id, self.w.insert_collider(desc, body));
                }
                3 => {
                    if let Some(h) = self.bodies.remove(&id) {
                        for ch in self.w.bodies[h].colliders() {
                            self.colliders
                                .remove(&(self.w.colliders[*ch].user_data as u32));
                        }
                        self.w.remove_body(h);
                    }
                }
                4 => {
                    if let Some(h) = self.colliders.remove(&id) {
                        self.w.remove_collider(h);
                    }
                }
                5..=13 => {
                    let h = *self.bodies.get(&id).ok_or("missing body slot")?;
                    let b = &mut self.w.bodies[h];
                    match op {
                        5 => {
                            let p = vecn(r.array()?);
                            if r.id()? != 0 && b.is_kinematic() {
                                b.set_next_kinematic_translation(p)
                            } else {
                                b.set_translation(p, true)
                            }
                        }
                        6 => {
                            let q = rotation(r.array()?);
                            if r.id()? != 0 && b.is_kinematic() {
                                b.set_next_kinematic_rotation(q)
                            } else {
                                b.set_rotation(q, true)
                            }
                        }
                        7 => b.set_linvel(vecn(r.array()?), true),
                        8 => b.set_angvel(angular(r.array()?), true),
                        9 => b.set_gravity_scale(r.scalar()?, true),
                        10 => {
                            if r.id()? != 0 {
                                b.sleep()
                            } else {
                                b.wake_up(true)
                            }
                        }
                        11 => b.apply_impulse(vecn(r.array()?), r.id()? != 0),
                        12 => b.apply_impulse_at_point(
                            vecn(r.array()?),
                            vecn(r.array()?),
                            r.id()? != 0,
                        ),
                        13 => b.apply_torque_impulse(angular(r.array()?), r.id()? != 0),
                        _ => unreachable!(),
                    }
                }
                14..=17 => {
                    let h = *self.colliders.get(&id).ok_or("missing collider slot")?;
                    let c = &mut self.w.colliders[h];
                    match op {
                        14 => c.set_enabled(r.id()? != 0),
                        15 => c.set_sensor(r.id()? != 0),
                        16 => c.set_collision_groups(groups(r.id()?, r.id()?)),
                        17 => {
                            let p = Pose::from_parts(vecn(r.array()?), rotation(r.array()?));
                            if c.parent().is_some() {
                                c.set_position_wrt_parent(p)
                            }
                        }
                        _ => unreachable!(),
                    }
                }
                _ => return Err(format!("unknown Rapier command {op}")),
            }
        }
        Ok(())
    }
}
impl crate::Solver for World {
    fn advance(&mut self, dt: Option<f64>, commands: &[u8]) -> Result<Vec<u8>, String> {
        self.commands(commands)?;
        let start = Instant::now();
        if let Some(ms) = dt {
            if !ms.is_finite() || ms < 0. {
                return Err("invalid timestep".into());
            }
            self.w.integration_parameters.dt = (ms / 1000.) as f32;
            self.w.step_with_events(&(), &self.events);
        }
        let solver_ms = start.elapsed().as_secs_f32() * 1000.;
        // Header, 15-word body rows, then 3-word contact rows in solver emission order.
        let mut out = Vec::with_capacity(12 + self.w.bodies.len() * 60);
        floats(&mut out, [1., self.w.bodies.len() as f32, solver_ms]);
        for (_, b) in self.w.bodies.iter() {
            floats(&mut out, [b.user_data as f32]);
            floats(&mut out, xyz(b.translation()));
            floats(&mut out, xyz(b.linvel()));
            floats(&mut out, quat(b.rotation()));
            floats(&mut out, spin(b.angvel()));
            floats(&mut out, [u32::from(b.is_sleeping()) as f32]);
        }
        for e in self.rx.try_iter() {
            if let (Some(a), Some(b)) = (
                self.w.colliders.get(e.collider1()),
                self.w.colliders.get(e.collider2()),
            ) {
                floats(
                    &mut out,
                    [
                        a.user_data as f32,
                        b.user_data as f32,
                        u32::from(e.started()) as f32,
                    ],
                );
            }
        }
        Ok(out)
    }
    fn query(&self, packet: &[u8]) -> Result<Vec<u8>, String> {
        self.spatial(packet)
    }
    fn checkpoint(&self, metadata: &str) -> Result<Vec<u8>, String> {
        let length = u32::try_from(metadata.len()).map_err(|_| "metadata too large")?;
        let mut out = Vec::from(CHECKPOINT.as_slice());
        out.extend_from_slice(&length.to_le_bytes());
        out.extend_from_slice(metadata.as_bytes());
        bincode::serialize_into(&mut out, &self.w).map_err(|e| e.to_string())?;
        let crc = crc32fast::hash(&out);
        out.extend_from_slice(&crc.to_le_bytes());
        Ok(out)
    }
    fn restore(&mut self, bytes: &[u8]) -> Result<(), String> {
        let (data, crc) = bytes
            .split_last_chunk::<4>()
            .ok_or("truncated checkpoint")?;
        if crc32fast::hash(data) != u32::from_le_bytes(*crc) {
            return Err("checkpoint integrity mismatch".into());
        }
        let data = data
            .strip_prefix(CHECKPOINT.as_slice())
            .ok_or("wrong native checkpoint dimension or version")?;
        let (size, tail) = data
            .split_first_chunk::<4>()
            .ok_or("missing checkpoint metadata")?;
        let bytes = tail
            .get(u32::from_le_bytes(*size) as usize..)
            .ok_or("bad checkpoint metadata length")?;
        let w: PhysicsWorld = bincode::DefaultOptions::new()
            .with_fixint_encoding()
            .with_limit(64 << 20)
            .reject_trailing_bytes()
            .deserialize(bytes)
            .map_err(|e| e.to_string())?;
        self.bodies = w
            .bodies
            .iter()
            .map(|(h, b)| (b.user_data as u32, h))
            .collect();
        self.colliders = w
            .colliders
            .iter()
            .map(|(h, c)| (c.user_data as u32, h))
            .collect();
        self.w = w;
        Ok(())
    }
    fn counts(&self) -> [u32; 2] {
        [self.w.bodies.len() as u32, self.w.colliders.len() as u32]
    }
}
