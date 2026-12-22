//! Command and result lanes are little-endian 32-bit words. Integers in a command
//! occupy an f32 lane, with values restricted to exactly representable nonnegative ids.
pub struct Reader<'a>(pub &'a [u8]);
pub struct SlotList<'a>(Option<&'a [u8]>);
impl SlotList<'_> {
    pub fn contains_or(&self, slot: u32, absent: bool) -> bool {
        self.0.map_or(absent, |bytes| {
            bytes
                .chunks_exact(4)
                .any(|w| w == (slot as f32).to_le_bytes())
        })
    }
}
impl<'a> Reader<'a> {
    pub fn list(&mut self) -> Result<SlotList<'a>, String> {
        let n = self.scalar()?;
        if n == -1. {
            return Ok(SlotList(None));
        }
        if n < 0. || n.fract() != 0. || n > 16777215. {
            return Err("invalid slot list".into());
        }
        let (slots, tail) = self
            .0
            .split_at_checked(n as usize * 4)
            .ok_or("truncated slot list")?;
        self.0 = tail;
        Ok(SlotList(Some(slots)))
    }
    pub fn distance(&mut self) -> Result<f32, String> {
        let (v, tail) = self
            .0
            .split_first_chunk::<4>()
            .ok_or("truncated distance")?;
        self.0 = tail;
        let d = f32::from_le_bytes(*v);
        if d.is_nan() || d < 0. {
            return Err("invalid distance".into());
        }
        Ok(d)
    }
    pub fn scalar(&mut self) -> Result<f32, String> {
        let (v, tail) = self.0.split_first_chunk::<4>().ok_or("truncated command")?;
        self.0 = tail;
        let x = f32::from_le_bytes(*v);
        if !x.is_finite() {
            return Err("non-finite command".into());
        }
        Ok(x)
    }
    pub fn id(&mut self) -> Result<u32, String> {
        let x = self.scalar()?;
        if !(0.0..=16_777_215.0).contains(&x) || x.fract() != 0.0 {
            return Err("invalid slot".into());
        }
        Ok(x as u32)
    }
    pub fn array<const N: usize>(&mut self) -> Result<[f32; N], String> {
        let mut v = [0.; N];
        for x in &mut v {
            *x = self.scalar()?;
        }
        Ok(v)
    }
}
pub fn floats<const N: usize>(out: &mut Vec<u8>, v: [f32; N]) {
    for x in v {
        out.extend_from_slice(&x.to_le_bytes());
    }
}
