//! Command and result lanes are little-endian 32-bit words. Integers in a command
//! occupy an f32 lane, with values restricted to exactly representable nonnegative ids.
pub struct Reader<'a>(pub &'a [u8]);
impl Reader<'_> {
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
