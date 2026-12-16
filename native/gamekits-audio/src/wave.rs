// RIFF validation adapted from GameKits b3d6e27fee, native/wgpu-host/src/audio_pcm.rs.
use kira::{Frame,sound::static_sound::StaticSoundData};
pub fn decode(wav:&[u8])->Result<StaticSoundData,String>{
        if wav.get(..4) != Some(b"RIFF") || wav.get(8..12) != Some(b"WAVE") {
            return Err("Expected a RIFF WAVE asset".into());
        }
        let mut format = None;
        let mut data = None;
        let mut offset = 12;
        while let Some(header) = wav.get(offset..offset + 8) {
            let length = u32::from_le_bytes(header[4..8].try_into().unwrap()) as usize;
            let start = offset + 8;
            let body = wav
                .get(start..start + length)
                .ok_or("Truncated WAVE chunk")?;
            match &header[..4] {
                b"fmt " if body.len() >= 16 => {
                    if u16::from_le_bytes(body[..2].try_into().unwrap()) != 1
                        || u16::from_le_bytes(body[14..16].try_into().unwrap()) != 16
                    {
                        return Err("Expected 16-bit PCM WAVE".into());
                    }
                    let channels = u16::from_le_bytes(body[2..4].try_into().unwrap()) as usize;
                    let rate = u32::from_le_bytes(body[4..8].try_into().unwrap());
                    if !(1..=2).contains(&channels) || rate == 0 {
                        return Err("Invalid PCM layout".into());
                    }
                    format = Some((channels, rate));
                }
                b"data" => data = Some(body),
                _ => {}
            }
            offset = start + length + (length % 2);
        }
        let (channels, rate) = format.ok_or("Missing WAVE format")?;
        let data = data.ok_or("Missing WAVE samples")?;
        if data.is_empty() || data.len() % (2 * channels) != 0 {
            return Err("Incomplete PCM frame".into());
        }
let sample=|s:&[u8]|i16::from_le_bytes([s[0],s[1]]) as f32 / 32768.;let frames=data.chunks_exact(channels*2).map(|f|Frame{left:sample(f),right:sample(&f[(channels-1)*2..])}).collect();Ok(StaticSoundData{sample_rate:rate,frames,settings:Default::default(),slice:None})
}
