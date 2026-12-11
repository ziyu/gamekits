//! Host-independent Kira playback. The output callback supplies interleaved samples;
//! this library never creates an application window, JS VM, game loop, or storage.
mod wave;
#[cfg(all(feature="device",not(target_arch="wasm32")))] pub mod device;
use std::{collections::BTreeMap,convert::Infallible,time::Duration};
use kira::{AudioManager,AudioManagerSettings,Decibels,Tween,backend::{Backend,Renderer},sound::{PlaybackState,static_sound::{StaticSoundData,StaticSoundHandle}}};
struct Callback(Option<Renderer>);
impl Backend for Callback {type Settings=u32;type Error=Infallible;fn setup(rate:u32,_:usize)->Result<(Self,u32),Infallible>{Ok((Self(None),rate))}fn start(&mut self,r:Renderer)->Result<(),Infallible>{self.0=Some(r);Ok(())}}
struct Track {handle:StaticSoundHandle,looping:bool,last:f64,paused:bool}
#[derive(Default)] pub struct Mixer {engine:Option<AudioManager<Callback>>,assets:BTreeMap<u32,StaticSoundData>,tracks:BTreeMap<u32,Track>,rate:u32,frames:u64,callbacks:u64,wraps:u64,peak:[f32;2],error:Option<String>}
fn tween(ms:f64)->Tween{Tween{duration:Duration::from_secs_f64(ms.max(0.)/1000.),..Default::default()}}
fn gain(v:f64)->Decibels{if v<=0.001{Decibels::SILENCE}else{Decibels((20.*v.log10()) as f32)}}
impl Mixer {
 pub fn configure(&mut self,rate:u32){self.rate=rate;self.engine=Some(AudioManager::<Callback>::new(AudioManagerSettings{backend_settings:rate,..Default::default()}).unwrap());}
 pub fn render(&mut self,out:&mut[f32],channels:usize){let Some(renderer)=self.engine.as_mut().and_then(|m|m.backend_mut().0.as_mut()) else{out.fill(0.);return;};renderer.on_start_processing();renderer.process(out,channels as u16);self.frames+=(out.len()/channels) as u64;self.callbacks+=1;for f in out.chunks_exact_mut(channels){for (i,x) in f.iter_mut().enumerate().take(2){*x=x.clamp(-1.,1.);self.peak[i]=self.peak[i].max(x.abs());}}for t in self.tracks.values_mut(){let p=t.handle.position();if t.looping&&p+0.05<t.last{self.wraps+=1;}t.last=p;}}
 pub fn register(&mut self,id:u32,bytes:&[u8])->Result<(),String>{self.assets.insert(id,wave::decode(bytes)?);Ok(())}
 pub fn release(&mut self,id:u32){self.assets.remove(&id);}
 pub fn start(&mut self,h:u32,id:u32,offset:f64,pitch:f64,looping:bool,level:f64,pan:f64,delay:f64,fade:f64,paused:bool)->Result<u32,String>{if self.tracks.contains_key(&h)||self.tracks.len()>=64{return Err("Invalid or excess track".into());}let mut sound=self.assets.get(&id).ok_or("Missing prepared PCM")?.start_position(offset/1000.).volume(gain(level)).panning(pan as f32).playback_rate(pitch).start_time(Duration::from_secs_f64(delay.max(0.)/1000.));if fade>0.{sound=sound.fade_in_tween(tween(fade));}if looping{sound=sound.loop_region(..);}let mut handle=self.engine.as_mut().ok_or("Output locked")?.play(sound).map_err(|e|e.to_string())?;if paused{handle.pause(tween(0.));}self.tracks.insert(h,Track{handle,paused,looping,last:offset/1000.});Ok(h)}
 pub fn mix(&mut self,id:u32,level:f64,pan:f64,pitch:f64,looping:bool,fade:f64){if let Some(t)=self.tracks.get_mut(&id){t.handle.set_volume(gain(level),tween(fade));t.handle.set_panning(pan as f32,tween(fade));t.handle.set_playback_rate(pitch,tween(0.));if looping!=t.looping{if looping{t.handle.set_loop_region(..);}else{t.handle.set_loop_region(None);}t.looping=looping;}}}
 pub fn pause(&mut self,id:u32,value:bool){if let Some(t)=self.tracks.get_mut(&id){if value==t.paused{return;}t.paused=value;if value{t.handle.pause(tween(0.));}else{t.handle.resume(tween(0.));}}}
 pub fn seek(&mut self,id:u32,ms:f64){if let Some(t)=self.tracks.get_mut(&id){t.last=ms/1000.;t.handle.seek_to(t.last);}}
 pub fn stop(&mut self,id:u32,fade:f64){if let Some(t)=self.tracks.get_mut(&id){t.handle.stop(tween(if t.paused{0.}else{fade}));}}
 pub fn drain(&mut self)->Vec<u32>{let mut ended=Vec::new();self.tracks.retain(|id,t|{let live=t.handle.state()!=PlaybackState::Stopped;if !live{ended.push(*id);}live});ended}
 pub fn meter(&mut self,reset:bool)->serde_json::Value{let v=serde_json::json!({"engine":"kira/0.12.6","frames":self.frames,"callbacks":self.callbacks,"sampleRate":self.rate,"peak":self.peak,"wraps":self.wraps,"registered":self.assets.len(),"tracks":self.tracks.len(),"error":self.error});if reset{self.peak=[0.;2];}v}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pcm_wav(rate: u32, frames: usize, hz: f32) -> Vec<u8> {
        let data_len = (frames * 2) as u32;
        let mut out = Vec::with_capacity(44 + data_len as usize);
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + data_len).to_le_bytes());
        out.extend_from_slice(b"WAVE");
        out.extend_from_slice(b"fmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&rate.to_le_bytes());
        out.extend_from_slice(&(rate * 2).to_le_bytes());
        out.extend_from_slice(&2u16.to_le_bytes());
        out.extend_from_slice(&16u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&data_len.to_le_bytes());
        for i in 0..frames {
            let t = i as f32 / rate as f32;
            let sample = ((t * hz * std::f32::consts::TAU).sin() * 0.5 * 32767.0) as i16;
            out.extend_from_slice(&sample.to_le_bytes());
        }
        out
    }

    fn pump(mixer: &mut Mixer, blocks: usize) {
        let mut buf = [0.0f32; 512];
        for _ in 0..blocks {
            mixer.render(&mut buf, 2);
        }
    }

    #[test]
    fn rejects_invalid_and_truncated_wave() {
        let mut mixer = Mixer::default();
        assert!(mixer.register(1, b"not-a-wav").is_err());
        let valid = pcm_wav(32_000, 320, 440.0);
        assert!(mixer.register(2, &valid[..valid.len() - 7]).is_err());
        assert!(mixer.register(3, &valid).is_ok());
    }

    #[test]
    fn offline_render_verifies_loop_pause_pan_volume_and_mute() {
        let mut mixer = Mixer::default();
        mixer.configure(48_000);
        mixer.register(1, &pcm_wav(48_000, 4_800, 440.0)).unwrap();
        mixer
            .start(1, 1, 80.0, 1.0, true, 0.4, 0.0, 0.0, 0.0, false)
            .unwrap();
        pump(&mut mixer, 12);
        let m_loop = mixer.meter(true);
        assert!(m_loop["wraps"].as_u64().unwrap() >= 1);
        assert!(m_loop["peak"][0].as_f64().unwrap() > 0.1);

        mixer.pause(1, true);
        pump(&mut mixer, 4);
        mixer.meter(true);
        pump(&mut mixer, 4);
        let m_pause = mixer.meter(true);
        assert_eq!(m_pause["peak"][0].as_f64().unwrap(), 0.0);
        assert_eq!(m_pause["peak"][1].as_f64().unwrap(), 0.0);

        mixer.pause(1, false);
        mixer.mix(1, 0.4, -0.8, 1.0, true, 0.0);
        pump(&mut mixer, 4);
        mixer.meter(true);
        pump(&mut mixer, 8);
        let m_left = mixer.meter(true);
        let ll = m_left["peak"][0].as_f64().unwrap();
        let lr = m_left["peak"][1].as_f64().unwrap();
        assert!(ll > lr && lr > 0.0, "left pan failed: [{ll}, {lr}]");

        mixer.mix(1, 0.4, 0.8, 1.0, true, 0.0);
        pump(&mut mixer, 4);
        mixer.meter(true);
        pump(&mut mixer, 8);
        let m_right = mixer.meter(true);
        let rl = m_right["peak"][0].as_f64().unwrap();
        let rr = m_right["peak"][1].as_f64().unwrap();
        assert!(rr > rl && rl > 0.0, "right pan failed: [{rl}, {rr}]");

        mixer.mix(1, 0.2, 0.8, 1.0, true, 0.0);
        pump(&mut mixer, 4);
        mixer.meter(true);
        pump(&mut mixer, 8);
        let m_vol = mixer.meter(true);
        let vr = m_vol["peak"][1].as_f64().unwrap();
        assert!(vr > 0.01 && vr < rr * 0.6, "volume attenuation failed: {vr} vs {rr}");
        mixer.mix(1, 0.0, 0.8, 1.0, true, 0.0);
        pump(&mut mixer, 8);
        mixer.meter(true);
        pump(&mut mixer, 4);
        let m_mute = mixer.meter(true);
        assert_eq!(m_mute["peak"][0].as_f64().unwrap(), 0.0);
        assert_eq!(m_mute["peak"][1].as_f64().unwrap(), 0.0);
    }
}
