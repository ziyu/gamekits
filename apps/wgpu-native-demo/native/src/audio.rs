use std::collections::HashMap;
use std::f32::consts::TAU;
use std::sync::{Arc, Mutex};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SynthKind {
    BgmPad,
    FootstepLeft,
    FootstepRight,
    UiClick,
    ActionSalute,
    Tone,
}

impl SynthKind {
    fn from_identifiers(category: &str, source_id: &str, clip_id: &str) -> Self {
        let lower = format!("{category}:{source_id}:{clip_id}").to_ascii_lowercase();
        if category.eq_ignore_ascii_case("music") || lower.contains("bgm") || lower.contains("ambient")
        {
            SynthKind::BgmPad
        } else if lower.contains("footstep_left") || lower.contains("step_left") {
            SynthKind::FootstepLeft
        } else if lower.contains("footstep_right") || lower.contains("step_right") {
            SynthKind::FootstepRight
        } else if lower.contains("footstep") {
            SynthKind::FootstepLeft
        } else if lower.contains("salute") || lower.contains("action") {
            SynthKind::ActionSalute
        } else if lower.contains("ui") || lower.contains("click") {
            SynthKind::UiClick
        } else {
            SynthKind::Tone
        }
    }

    fn default_duration_sec(self) -> f32 {
        match self {
            SynthKind::BgmPad => 16.0,
            SynthKind::FootstepLeft | SynthKind::FootstepRight => 0.16,
            SynthKind::UiClick => 0.09,
            SynthKind::ActionSalute => 0.36,
            SynthKind::Tone => 0.18,
        }
    }
}

struct VoiceState {
    instance_id: String,
    bus_id: String,
    synth: SynthKind,
    elapsed_sec: f32,
    duration_sec: f32,
    gain: f32,
    pan: f32,
    pitch: f32,
    looping: bool,
    paused: bool,
    fade_out_remaining: Option<f32>,
    fade_out_total: f32,
    phase_a: f32,
    phase_b: f32,
    phase_c: f32,
}

#[derive(Clone, Debug, Default)]
struct BusMixState {
    effective_volume: f32,
    effective_muted: bool,
    effective_paused: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioBackendEventRecord {
    #[serde(rename = "type")]
    pub event_type: String,
    pub instance_id: String,
    pub reason: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTelemetryStats {
    pub mode: String,
    pub unlocked: bool,
    pub suspended: bool,
    pub active_voices: usize,
    pub events_started: u64,
    pub sfx_started: u64,
    pub music_started: u64,
    pub completed_events: u64,
    pub virtual_samples_rendered: u64,
    pub peak_level: f32,
}

#[derive(Default)]
struct MixerCore {
    mode: String,
    unlocked: bool,
    suspended: bool,
    buses: HashMap<String, BusMixState>,
    voices: Vec<VoiceState>,
    pending_events: Vec<AudioBackendEventRecord>,
    events_started: u64,
    sfx_started: u64,
    music_started: u64,
    completed_events: u64,
    virtual_samples_rendered: u64,
    peak_level: f32,
    disposed: bool,
}

impl MixerCore {
    fn new(mode: &str) -> Self {
        let mut buses = HashMap::new();
        buses.insert(
            "master".to_string(),
            BusMixState {
                effective_volume: 1.0,
                effective_muted: false,
                effective_paused: false,
            },
        );
        Self {
            mode: mode.to_string(),
            unlocked: true,
            suspended: false,
            buses,
            ..Default::default()
        }
    }

    fn bus_gain_and_pause(&self, bus_id: &str) -> (f32, bool) {
        if let Some(bus) = self.buses.get(bus_id) {
            let g = if bus.effective_muted {
                0.0
            } else {
                bus.effective_volume.clamp(0.0, 2.0)
            };
            return (g, bus.effective_paused);
        }
        if let Some(master) = self.buses.get("master") {
            let g = if master.effective_muted {
                0.0
            } else {
                master.effective_volume.clamp(0.0, 2.0)
            };
            return (g, master.effective_paused);
        }
        (1.0, false)
    }

    fn render_stereo_frame(&mut self, dt: f32) -> (f32, f32) {
        if self.disposed || self.suspended || !self.unlocked {
            return (0.0, 0.0);
        }

        let mut left = 0.0f32;
        let mut right = 0.0f32;
        let mut finished: Vec<(String, &'static str)> = Vec::new();

        for idx in 0..self.voices.len() {
            let (bus_gain, bus_paused) = self.bus_gain_and_pause(&self.voices[idx].bus_id);
            let v = &mut self.voices[idx];
            if v.paused || bus_paused {
                continue;
            }

            let mut env_fade = 1.0f32;
            if let Some(rem) = &mut v.fade_out_remaining {
                *rem -= dt;
                if *rem <= 0.0 {
                    finished.push((v.instance_id.clone(), "stopped"));
                    continue;
                }
                env_fade = (*rem / v.fade_out_total.max(0.001)).clamp(0.0, 1.0);
            }

            let sample = synthesize_voice_sample(v, dt);
            v.elapsed_sec += dt * v.pitch.max(0.1);

            if !v.looping && v.elapsed_sec >= v.duration_sec {
                finished.push((v.instance_id.clone(), "completed"));
                continue;
            }
            if v.looping && v.elapsed_sec >= v.duration_sec {
                v.elapsed_sec %= v.duration_sec.max(0.01);
            }

            let amp = (v.gain * bus_gain * env_fade).clamp(0.0, 1.5);
            let pan = v.pan.clamp(-1.0, 1.0);
            let l_gain = ((1.0 - pan) * 0.5).sqrt();
            let r_gain = ((1.0 + pan) * 0.5).sqrt();
            left += sample * amp * l_gain;
            right += sample * amp * r_gain;
        }

        if !finished.is_empty() {
            for (id, reason) in finished {
                self.voices.retain(|v| v.instance_id != id);
                if reason == "completed" {
                    self.completed_events += 1;
                }
                self.pending_events.push(AudioBackendEventRecord {
                    event_type: "ended".to_string(),
                    instance_id: id,
                    reason: reason.to_string(),
                });
            }
        }

        // Gentle soft clipper to keep output clean and distortion-free.
        let out_l = (left * 0.85).tanh();
        let out_r = (right * 0.85).tanh();
        let peak = out_l.abs().max(out_r.abs());
        self.peak_level = self.peak_level * 0.995 + peak * 0.005;
        (out_l, out_r)
    }

    fn advance_virtual(&mut self, dt_sec: f32) {
        let sample_rate = 24_000.0f32;
        let frames = ((dt_sec.clamp(0.0, 0.1)) * sample_rate).round() as usize;
        let step = 1.0 / sample_rate;
        for _ in 0..frames {
            let _ = self.render_stereo_frame(step);
        }
        self.virtual_samples_rendered += frames as u64;
    }

    fn stats(&self) -> AudioTelemetryStats {
        AudioTelemetryStats {
            mode: self.mode.clone(),
            unlocked: self.unlocked,
            suspended: self.suspended,
            active_voices: self.voices.len(),
            events_started: self.events_started,
            sfx_started: self.sfx_started,
            music_started: self.music_started,
            completed_events: self.completed_events,
            virtual_samples_rendered: self.virtual_samples_rendered,
            peak_level: (self.peak_level * 1000.0).round() / 1000.0,
        }
    }
}

fn synthesize_voice_sample(v: &mut VoiceState, dt: f32) -> f32 {
    let pitch = v.pitch.clamp(0.25, 4.0);
    match v.synth {
        SynthKind::BgmPad => {
            // Warm, low-volume ambient sci-fi fifth chord pad (A2 + E3 + B3) with gentle LFO.
            let f1 = 110.0 * pitch;
            let f2 = 164.81 * pitch;
            let f3 = 246.94 * pitch;
            v.phase_a = (v.phase_a + dt * f1 * TAU) % TAU;
            v.phase_b = (v.phase_b + dt * f2 * TAU) % TAU;
            v.phase_c = (v.phase_c + dt * f3 * TAU) % TAU;
            let lfo = 0.72 + 0.28 * (v.elapsed_sec * 0.45 * TAU).sin();
            let fade_in = (v.elapsed_sec / 0.35).clamp(0.0, 1.0);
            let raw = 0.50 * v.phase_a.sin() + 0.32 * v.phase_b.sin() + 0.18 * v.phase_c.sin();
            raw * 0.22 * lfo * fade_in
        }
        SynthKind::FootstepLeft | SynthKind::FootstepRight => {
            // Punchy mechanical footstep thump + crisp metallic transient.
            let progress = (v.elapsed_sec / v.duration_sec.max(0.01)).clamp(0.0, 1.0);
            let base_freq = if v.synth == SynthKind::FootstepLeft {
                118.0
            } else {
                104.0
            };
            let sweep_freq = (base_freq * (1.0 - 0.62 * progress) + 38.0) * pitch;
            v.phase_a = (v.phase_a + dt * sweep_freq * TAU) % TAU;
            v.phase_b = (v.phase_b + dt * (420.0 * pitch) * TAU) % TAU;
            let body_env = (-progress * 6.5).exp();
            let click_env = (-progress * 26.0).exp();
            (v.phase_a.sin() * 0.72 * body_env + v.phase_b.sin() * 0.24 * click_env) * 0.65
        }
        SynthKind::UiClick => {
            // Crisp clean dual-tone HUD click chime.
            let progress = (v.elapsed_sec / v.duration_sec.max(0.01)).clamp(0.0, 1.0);
            let freq = (if progress < 0.4 { 880.0 } else { 1318.5 }) * pitch;
            v.phase_a = (v.phase_a + dt * freq * TAU) % TAU;
            let env = (-progress * 9.0).exp();
            v.phase_a.sin() * 0.45 * env
        }
        SynthKind::ActionSalute => {
            // Rising servo harmonic chime for hero action trigger.
            let progress = (v.elapsed_sec / v.duration_sec.max(0.01)).clamp(0.0, 1.0);
            let freq = (330.0 + 440.0 * progress) * pitch;
            v.phase_a = (v.phase_a + dt * freq * TAU) % TAU;
            v.phase_b = (v.phase_b + dt * (freq * 1.5) * TAU) % TAU;
            let env = (progress * 10.0).min(1.0) * (-progress * 3.8).exp();
            (v.phase_a.sin() * 0.6 + v.phase_b.sin() * 0.4) * 0.5 * env
        }
        SynthKind::Tone => {
            let progress = (v.elapsed_sec / v.duration_sec.max(0.01)).clamp(0.0, 1.0);
            v.phase_a = (v.phase_a + dt * 440.0 * pitch * TAU) % TAU;
            let env = (-progress * 6.0).exp();
            v.phase_a.sin() * 0.35 * env
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum AudioCommand {
    Start {
        #[serde(rename = "instanceId")]
        instance_id: String,
        #[serde(default)]
        category: String,
        #[serde(rename = "sourceId", default)]
        source_id: String,
        #[serde(rename = "clipId", default)]
        clip_id: String,
        #[serde(rename = "busId", default)]
        bus_id: String,
        #[serde(default = "default_one")]
        volume: f32,
        #[serde(default)]
        pan: f32,
        #[serde(default = "default_one")]
        pitch: f32,
        #[serde(rename = "loop", default)]
        looping: bool,
        #[serde(default)]
        paused: bool,
        #[serde(rename = "positionMs", default)]
        position_ms: f32,
    },
    Stop {
        #[serde(rename = "instanceIds")]
        instance_ids: Vec<String>,
        #[serde(rename = "fadeMs", default)]
        fade_ms: f32,
    },
    Pause {
        #[serde(rename = "instanceIds")]
        instance_ids: Vec<String>,
    },
    Resume {
        #[serde(rename = "instanceIds")]
        instance_ids: Vec<String>,
    },
    Seek {
        #[serde(rename = "instanceId")]
        instance_id: String,
        #[serde(rename = "positionMs")]
        position_ms: f32,
    },
    UpdateInstances {
        updates: Vec<AudioInstanceUpdate>,
    },
    SetBuses {
        buses: Vec<AudioBusPayload>,
    },
    Unlock,
    Suspend,
    ResumeOutput,
    Dispose,
}

fn default_one() -> f32 {
    1.0
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AudioInstanceUpdate {
    instance_id: String,
    volume: f32,
    #[serde(default)]
    pan: f32,
    #[serde(default = "default_one")]
    pitch: f32,
    #[serde(rename = "loop", default)]
    looping: bool,
    #[serde(default)]
    paused: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AudioBusPayload {
    id: String,
    effective_volume: f32,
    effective_muted: bool,
    effective_paused: bool,
}

pub struct NativeAudioHost {
    core: Arc<Mutex<MixerCore>>,
    _stream: Option<cpal::Stream>,
    virtual_mode: bool,
}

impl NativeAudioHost {
    pub fn new(headless: bool) -> Self {
        if headless {
            return Self {
                core: Arc::new(Mutex::new(MixerCore::new("headless-virtual"))),
                _stream: None,
                virtual_mode: true,
            };
        }

        let core = Arc::new(Mutex::new(MixerCore::new("native-cpal")));
        match try_start_cpal_stream(Arc::clone(&core)) {
            Ok(stream) => Self {
                core,
                _stream: Some(stream),
                virtual_mode: false,
            },
            Err(err) => {
                eprintln!("[audio] Falling back to headless-virtual mixer ({err})");
                if let Ok(mut guard) = core.lock() {
                    guard.mode = "headless-virtual".to_string();
                }
                Self {
                    core,
                    _stream: None,
                    virtual_mode: true,
                }
            }
        }
    }

    pub fn advance_virtual(&self, dt_sec: f32) {
        if !self.virtual_mode {
            return;
        }
        if let Ok(mut guard) = self.core.lock() {
            guard.advance_virtual(dt_sec);
        }
    }

    pub fn handle_command_json(&self, command_json: &str) -> Result<bool, String> {
        let cmd: AudioCommand = serde_json::from_str(command_json)
            .map_err(|e| format!("Invalid audio command JSON: {e}"))?;
        let mut guard = self
            .core
            .lock()
            .map_err(|_| "Audio mixer lock poisoned".to_string())?;

        match cmd {
            AudioCommand::Start {
                instance_id,
                category,
                source_id,
                clip_id,
                bus_id,
                volume,
                pan,
                pitch,
                looping,
                paused,
                position_ms,
            } => {
                guard.voices.retain(|v| v.instance_id != instance_id);
                let synth = SynthKind::from_identifiers(&category, &source_id, &clip_id);
                guard.events_started += 1;
                if category.eq_ignore_ascii_case("music") {
                    guard.music_started += 1;
                } else {
                    guard.sfx_started += 1;
                }
                guard.voices.push(VoiceState {
                    instance_id,
                    bus_id: if bus_id.is_empty() {
                        "master".to_string()
                    } else {
                        bus_id
                    },
                    synth,
                    elapsed_sec: (position_ms / 1000.0).max(0.0),
                    duration_sec: synth.default_duration_sec(),
                    gain: volume.clamp(0.0, 2.0),
                    pan: pan.clamp(-1.0, 1.0),
                    pitch: pitch.clamp(0.25, 4.0),
                    looping,
                    paused,
                    fade_out_remaining: None,
                    fade_out_total: 0.0,
                    phase_a: 0.0,
                    phase_b: 0.0,
                    phase_c: 0.0,
                });
                Ok(true)
            }
            AudioCommand::Stop {
                instance_ids,
                fade_ms,
            } => {
                if fade_ms > 5.0 {
                    let fade_sec = fade_ms / 1000.0;
                    for id in &instance_ids {
                        if let Some(v) = guard.voices.iter_mut().find(|v| &v.instance_id == id) {
                            v.fade_out_remaining = Some(fade_sec);
                            v.fade_out_total = fade_sec;
                        }
                    }
                } else {
                    for id in instance_ids {
                        let before = guard.voices.len();
                        guard.voices.retain(|v| v.instance_id != id);
                        if guard.voices.len() < before {
                            guard.pending_events.push(AudioBackendEventRecord {
                                event_type: "ended".to_string(),
                                instance_id: id,
                                reason: "stopped".to_string(),
                            });
                        }
                    }
                }
                Ok(true)
            }
            AudioCommand::Pause { instance_ids } => {
                for id in &instance_ids {
                    if let Some(v) = guard.voices.iter_mut().find(|v| &v.instance_id == id) {
                        v.paused = true;
                    }
                }
                Ok(true)
            }
            AudioCommand::Resume { instance_ids } => {
                for id in &instance_ids {
                    if let Some(v) = guard.voices.iter_mut().find(|v| &v.instance_id == id) {
                        v.paused = false;
                    }
                }
                Ok(true)
            }
            AudioCommand::Seek {
                instance_id,
                position_ms,
            } => {
                if let Some(v) = guard
                    .voices
                    .iter_mut()
                    .find(|v| v.instance_id == instance_id)
                {
                    v.elapsed_sec = (position_ms / 1000.0).max(0.0);
                    Ok(true)
                } else {
                    Ok(false)
                }
            }
            AudioCommand::UpdateInstances { updates } => {
                for upd in updates {
                    if let Some(v) = guard
                        .voices
                        .iter_mut()
                        .find(|v| v.instance_id == upd.instance_id)
                    {
                        v.gain = upd.volume.clamp(0.0, 2.0);
                        v.pan = upd.pan.clamp(-1.0, 1.0);
                        v.pitch = upd.pitch.clamp(0.25, 4.0);
                        v.looping = upd.looping;
                        v.paused = upd.paused;
                    }
                }
                Ok(true)
            }
            AudioCommand::SetBuses { buses } => {
                guard.buses.clear();
                for bus in buses {
                    guard.buses.insert(
                        bus.id,
                        BusMixState {
                            effective_volume: bus.effective_volume,
                            effective_muted: bus.effective_muted,
                            effective_paused: bus.effective_paused,
                        },
                    );
                }
                Ok(true)
            }
            AudioCommand::Unlock => {
                guard.unlocked = true;
                Ok(true)
            }
            AudioCommand::Suspend => {
                guard.suspended = true;
                Ok(true)
            }
            AudioCommand::ResumeOutput => {
                guard.suspended = false;
                Ok(true)
            }
            AudioCommand::Dispose => {
                guard.voices.clear();
                guard.pending_events.clear();
                guard.disposed = true;
                Ok(true)
            }
        }
    }

    pub fn drain_events(&self) -> Vec<AudioBackendEventRecord> {
        if let Ok(mut guard) = self.core.lock() {
            std::mem::take(&mut guard.pending_events)
        } else {
            Vec::new()
        }
    }

    pub fn stats(&self) -> AudioTelemetryStats {
        if let Ok(guard) = self.core.lock() {
            guard.stats()
        } else {
            AudioTelemetryStats::default()
        }
    }
}

fn try_start_cpal_stream(core: Arc<Mutex<MixerCore>>) -> Result<cpal::Stream, String> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| "no default audio output device".to_string())?;
    let supported_config = device
        .default_output_config()
        .map_err(|e| format!("default_output_config failed: {e}"))?;
    let sample_rate = supported_config.sample_rate().0 as f32;
    let channels = supported_config.channels() as usize;
    let stream_config: cpal::StreamConfig = supported_config.config();

    let err_fn = |err| {
        eprintln!("[audio] cpal stream error: {err}");
    };

    let stream = match supported_config.sample_format() {
        cpal::SampleFormat::F32 => device
            .build_output_stream(
                &stream_config,
                move |data: &mut [f32], _| {
                    fill_audio_buffer_f32(&core, data, channels, sample_rate);
                },
                err_fn,
                None,
            )
            .map_err(|e| format!("build_output_stream(f32) failed: {e}"))?,
        cpal::SampleFormat::I16 => device
            .build_output_stream(
                &stream_config,
                move |data: &mut [i16], _| {
                    fill_audio_buffer_i16(&core, data, channels, sample_rate);
                },
                err_fn,
                None,
            )
            .map_err(|e| format!("build_output_stream(i16) failed: {e}"))?,
        other => return Err(format!("unsupported sample format: {other:?}")),
    };

    stream
        .play()
        .map_err(|e| format!("cpal stream play failed: {e}"))?;
    Ok(stream)
}

fn fill_audio_buffer_f32(
    core: &Arc<Mutex<MixerCore>>,
    data: &mut [f32],
    channels: usize,
    sample_rate: f32,
) {
    let dt = 1.0 / sample_rate.max(8_000.0);
    let Ok(mut guard) = core.try_lock() else {
        data.fill(0.0);
        return;
    };
    let ch = channels.max(1);
    for frame in data.chunks_mut(ch) {
        let (l, r) = guard.render_stereo_frame(dt);
        if ch == 1 {
            frame[0] = (l + r) * 0.5;
        } else {
            frame[0] = l;
            frame[1] = r;
            for extra in &mut frame[2..] {
                *extra = 0.0;
            }
        }
    }
}

fn fill_audio_buffer_i16(
    core: &Arc<Mutex<MixerCore>>,
    data: &mut [i16],
    channels: usize,
    sample_rate: f32,
) {
    let dt = 1.0 / sample_rate.max(8_000.0);
    let Ok(mut guard) = core.try_lock() else {
        data.fill(0);
        return;
    };
    let ch = channels.max(1);
    for frame in data.chunks_mut(ch) {
        let (l, r) = guard.render_stereo_frame(dt);
        let li = (l.clamp(-1.0, 1.0) * (i16::MAX as f32)) as i16;
        let ri = (r.clamp(-1.0, 1.0) * (i16::MAX as f32)) as i16;
        if ch == 1 {
            frame[0] = (((l + r) * 0.5).clamp(-1.0, 1.0) * (i16::MAX as f32)) as i16;
        } else {
            frame[0] = li;
            frame[1] = ri;
            for extra in &mut frame[2..] {
                *extra = 0;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headless_virtual_mixer_tracks_voices_and_emits_completion() {
        let host = NativeAudioHost::new(true);
        assert_eq!(host.stats().mode, "headless-virtual");

        host.handle_command_json(
            r#"{"type":"start","instanceId":"sfx-1","category":"sfx","sourceId":"sfx.footstep","clipId":"footstep_left","busId":"sfx","volume":0.8,"pan":-0.25,"pitch":1.0,"loop":false}"#,
        )
        .expect("start should succeed");

        let s1 = host.stats();
        assert_eq!(s1.events_started, 1);
        assert_eq!(s1.sfx_started, 1);
        assert_eq!(s1.active_voices, 1);

        // Advance 250ms (> 160ms footstep duration) so the one-shot voice completes.
        host.advance_virtual(0.1);
        host.advance_virtual(0.1);
        host.advance_virtual(0.1);

        let s2 = host.stats();
        assert_eq!(s2.active_voices, 0);
        assert_eq!(s2.completed_events, 1);
        assert!(s2.virtual_samples_rendered > 0);

        let events = host.drain_events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].instance_id, "sfx-1");
        assert_eq!(events[0].reason, "completed");
    }
}
