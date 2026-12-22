use crate::Mixer;use std::sync::{Arc,Mutex};use cpal::traits::{DeviceTrait,HostTrait,StreamTrait};
#[derive(Default)] pub struct Device {pub mixer:Arc<Mutex<Mixer>>,stream:Option<cpal::Stream>,device:String,channels:usize}
impl Device{ pub fn unlock(&mut self)->Result<(),String>{
        if self.stream.is_some() {
            return Ok(());
        }
        let device = cpal::default_host()
            .default_output_device()
            .ok_or("No default output device")?;
        let cfg = device.default_output_config().map_err(|e| e.to_string())?;
        let channels = cfg.channels() as usize;
        let rate = cfg.sample_rate().0;
        if channels < 2 || cfg.sample_format() != cpal::SampleFormat::F32 {
            return Err(format!("Unsupported device layout: {cfg:?}"));
        }
        self.mixer.lock().unwrap().configure(rate);
        let mixer = self.mixer.clone();
        let errors = self.mixer.clone();
        let stream = device
            .build_output_stream(
                &cfg.config(),
                move |out: &mut [f32], _| {
                    if let Ok(mut m) = mixer.try_lock() {
                        m.render(out, channels);
                    } else {
                        out.fill(0.);
                    }
                },
                move |e| {
                    if let Ok(mut m) = errors.lock() {
                        m.error = Some(e.to_string());
                    }
                },
                None,
            )
            .map_err(|e| e.to_string())?;
        stream.play().map_err(|e| e.to_string())?;
        self.device = device.name().map_err(|e| e.to_string())?;
        self.channels = channels;
        self.stream = Some(stream);
        Ok(())
    }
    pub fn suspend(&mut self, value: bool) -> Result<(), String> {
        if let Some(s) = &self.stream {
            if value {s.pause().map_err(|e|e.to_string())?;}else{s.play().map_err(|e|e.to_string())?;}
        }
        Ok(())
    }
pub fn meter(&mut self,reset:bool)->String{let mut v=self.mixer.lock().unwrap().meter(reset);v["device"]=self.device.clone().into();v["channels"]=self.channels.into();v.to_string()}
}
