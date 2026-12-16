// Included in both dimension modules: shape and witness units match rapier.js, not a surface renderer.
fn read_shape(r: &mut Reader<'_>) -> Result<SharedShape, String> {
    let kind = r.id()?;
    if kind <= 2 {
        let s = r.array::<3>()?;
        if s.iter().any(|v| *v < 0.) {
            return Err("negative collider dimension".into());
        }
        return Ok(match kind {
            0 => SharedShape::ball(s[0]),
            1 => box_shape(s),
            _ => SharedShape::capsule_y(s[1] * 0.5, s[0]),
        });
    }
    if kind != 3 && kind != 4 {
        return Err("unsupported shape".into());
    }
    let count = r.id()? as usize;
    if count < 2 || count > r.0.len() / 12 {
        return Err("invalid point count".into());
    }
    let points = (0..count)
        .map(|_| r.array().map(vecn))
        .collect::<Result<Vec<_>, _>>()?;
    if kind == 3 {
        SharedShape::convex_hull(&points).ok_or_else(|| "invalid convex hull".into())
    } else {
        Ok(SharedShape::polyline(points, None))
    }
}
impl World {
    fn spatial(&self, packet: &[u8]) -> Result<Vec<u8>, String> {
        let mut r = Reader(packet);
        let op = r.id()?;
        let limit = r.id()? as usize;
        let trigger = r.id()?;
        let g = groups(r.id()?, r.id()?);
        // Four tagged lists. A missing include means unrestricted; an empty include matches nothing.
        let allow_b = r.list()?;
        let deny_b = r.list()?;
        let allow_c = r.list()?;
        let deny_c = r.list()?;
        let allowed = |_: ColliderHandle, c: &Collider| {
            let id = c.user_data as u32;
            let parent = c
                .parent()
                .map(|p| self.w.bodies[p].user_data as u32)
                .unwrap_or(0);
            c.is_enabled()
                && allow_b.contains_or(parent, true)
                && !deny_b.contains_or(parent, false)
                && allow_c.contains_or(id, true)
                && !deny_c.contains_or(id, false)
        };
        let mut filter = QueryFilter::default().predicate(&allowed);
        if op != 3 {
            filter = filter.groups(g);
        }
        if trigger == 1 {
            filter = filter.exclude_sensors();
        } else if trigger == 2 {
            filter = filter.exclude_solids();
        }
        let pipeline = self.w.query_pipeline_with_filter(filter);
        let mut out = Vec::new();
        match op {
            0 | 1 => {
                let o = vecn(r.array()?);
                let v = vecn(r.array()?);
                let max = r.distance()?;
                let solid = r.id()? != 0;
                let ray = Ray::new(o, v);
                let mut record = |c: &Collider, t: f32, n: Vector| {
                    floats(&mut out, [c.user_data as f32, t]);
                    floats(&mut out, xyz(n));
                };
                if op == 0 {
                    for (_, c, hit) in pipeline.intersect_ray(ray, max, solid).take(limit) {
                        record(c, hit.time_of_impact, hit.normal);
                    }
                } else if let Some((h, hit)) = pipeline.cast_ray_and_get_normal(&ray, max, solid) {
                    record(&self.w.colliders[h], hit.time_of_impact, hit.normal);
                }
            }
            2 => {
                for (_, c) in pipeline.intersect_point(vecn(r.array()?)).take(limit) {
                    floats(&mut out, [c.user_data as f32]);
                }
            }
            3 => {
                let center = vecn(r.array()?);
                let half = vecn(r.array()?);
                for (_, c) in pipeline
                    .intersect_aabb_conservative(Aabb::new(center - half, center + half))
                    .take(limit)
                {
                    floats(&mut out, [c.user_data as f32]);
                }
            }
            4 | 5 => {
                let pos = Pose::from_parts(vecn(r.array()?), rotation(r.array()?));
                let shape = read_shape(&mut r)?;
                if op == 4 {
                    for (_, c) in pipeline.intersect_shape(pos, &*shape).take(limit) {
                        floats(&mut out, [c.user_data as f32]);
                    }
                } else {
                    let v = vecn(r.array()?);
                    let options = ShapeCastOptions {
                        max_time_of_impact: r.distance()?,
                        target_distance: r.scalar()?,
                        stop_at_penetration: r.id()? != 0,
                        compute_impact_geometry_on_penetration: true,
                    };
                    if let Some((h, hit)) = pipeline.cast_shape(&pos, v, &*shape, options) {
                        floats(
                            &mut out,
                            [self.w.colliders[h].user_data as f32, hit.time_of_impact],
                        );
                        floats(&mut out, xyz(hit.witness1));
                        floats(&mut out, xyz(hit.normal1));
                    }
                }
            }
            _ => return Err("unknown spatial query".into()),
        }
        if !r.0.is_empty() {
            return Err("trailing query data".into());
        }
        Ok(out)
    }
}
