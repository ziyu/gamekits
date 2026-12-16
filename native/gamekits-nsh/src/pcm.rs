//! Capability and value mapping only. The reusable audio library owns all device and PCM state.
use nsh_core::prelude::*;
use gamekits_audio::device::Device;
#[class]
pub struct PcmOutput { device: Device }
#[class]
impl PcmOutput {
 pub fn new()->Self{Self{device:Default::default()}}
 pub fn unlock(&mut self,sys:System)->Result<(),String>{if !sys.access.allows_audio(){return Err("Audio capability denied".into());}self.device.unlock()}
 pub fn register(&mut self,id:u32,bytes:Vec<u8>)->Result<(),String>{self.device.mixer.lock().unwrap().register(id,&bytes)}
 pub fn release(&mut self,id:u32){self.device.mixer.lock().unwrap().release(id);}
 pub fn start(&mut self,h:u32,id:u32,offset:f64,pitch:f64,looping:bool,level:f64,pan:f64,delay:f64,fade:f64,paused:bool)->Result<u32,String>{self.device.mixer.lock().unwrap().start(h,id,offset,pitch,looping,level,pan,delay,fade,paused)}
 pub fn mix(&mut self,h:u32,level:f64,pan:f64,pitch:f64,looping:bool,fade:f64){self.device.mixer.lock().unwrap().mix(h,level,pan,pitch,looping,fade);}
 pub fn pause(&mut self,h:u32,v:bool){self.device.mixer.lock().unwrap().pause(h,v);}
 pub fn seek(&mut self,h:u32,ms:f64){self.device.mixer.lock().unwrap().seek(h,ms);}
 pub fn stop(&mut self,h:u32,fade:f64){self.device.mixer.lock().unwrap().stop(h,fade);}
 pub fn drain(&mut self)->Vec<u32>{self.device.mixer.lock().unwrap().drain()}
 pub fn suspend(&mut self,v:bool)->Result<(),String>{self.device.suspend(v)}
 pub fn meter(&mut self,reset:bool)->String{self.device.meter(reset)}
}
