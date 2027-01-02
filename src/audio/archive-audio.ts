/**
 * Hybrid ElevenLabs Horror + Procedural Slapstick WebAudio Engine for WARRANTY VOID.
 * - 19 bespoke ElevenLabs horror sound effects preloaded as ArrayBuffers and decoded
 *   into WebAudio AudioBuffers with 3D stereo panning, distance attenuation, and a
 *   dark cavernous archive delay/reverb send bus (zero runtime fetches, zero stalls).
 * - Procedural slapstick broken-weapon foley (rubber chicken, party-horn shotgun,
 *   flag pistol spring boing, metallic flashlight smack, elevator hold music) preserved
 *   for razor-sharp horror-comedy contrast.
 */

import { getSubtitleAtTime, VOICE_LINES, type VoiceChannel, type VoiceLineId, type VoiceLineSpec } from '../story/story-script.ts';
import { REMIX } from '../remix.config.ts';

export interface ActiveVoiceTransmission {
  id: VoiceLineId;
  channel: VoiceChannel;
  speaker: string;
  badge: string;
  title: string;
  subtitle: string;
  progress: number; // 0..1
  level: number; // 0..1 live waveform energy
}

const ELEVENLABS_SFX = {
  ambience: './audio/ambience_archive.mp3',
  rainAmbience: './audio/rain_storm_ambience.mp3',
  radioSquelch: './audio/radio_squelch.mp3',
  tapeClick: './audio/tape_click.mp3',
  shutterKlaxon: './audio/shutter_klaxon.mp3',
  shush1: './audio/librarian_shush_1.mp3',
  shush2: './audio/librarian_shush_2.mp3',
  jumpscare: './audio/monster_jumpscare.mp3',
  breath: './audio/monster_breath_close.mp3',
  stepStalk: './audio/monster_step_stalk.mp3',
  stepSprint: './audio/monster_sprint_chase.mp3',
  spotSting: './audio/horror_sting_spot.mp3',
  neckCrack: './audio/neck_crack.mp3',
  woodScratch: './audio/wood_scratch.mp3',
  creak1: './audio/creak_distant_1.mp3',
  creak2: './audio/creak_distant_2.mp3',
  whisperDark: './audio/whisper_dark.mp3',
  garyExcuse: './audio/gary_excuse_whisper.mp3',
  heartbeat: './audio/heartbeat_terror.mp3',
  lightBuzz: './audio/light_flicker_buzz.mp3',
  shutterGrind: './audio/shutter_grind.mp3',
  gasp: './audio/player_gasp_terror.mp3',
  fuseSpark: './audio/fuse_spark_pickup.mp3',
  blackout: './audio/blackout_power_down.mp3',
  phantomBehind: './audio/phantom_behind_ear.mp3',
  bookSlam: './audio/book_slam_dark.mp3',
  crawlScrape: './audio/monster_crawl_scrape.mp3',
  thunder: './audio/thunder_distant.mp3',
  garyScrape: './audio/gary_scrape_stone.mp3',
  garyJointPop: './audio/gary_joint_pop.mp3',
  garyVanish: './audio/gary_vanish_whoosh.mp3',
  garyAppearSub: './audio/gary_appear_sub.mp3',
  garyWhisperBehind: './audio/gary_whisper_behind.mp3',
  garyDistantClatter: './audio/gary_distant_clatter.mp3',
} as const;

export type SfxKey = keyof typeof ELEVENLABS_SFX;

const MAX_SFX_FETCH_CONCURRENCY = 4;
const MAX_SFX_DECODE_CONCURRENCY = 3;

const LOOPING_BED_KEYS: readonly SfxKey[] = ['ambience', 'rainAmbience', 'heartbeat', 'breath'];
const LOOPING_BED_SET = new Set<SfxKey>(LOOPING_BED_KEYS);
const SHARED_CORE_SFX_KEYS: readonly SfxKey[] = [
  'radioSquelch',
  'tapeClick',
  'thunder',
  'lightBuzz',
  'spotSting',
  'neckCrack',
  'fuseSpark',
  'jumpscare',
  'blackout',
  'shutterGrind',
  'shutterKlaxon',
  'gasp',
];
const LIBRARIAN_SFX_KEYS: readonly SfxKey[] = ['shush1', 'shush2', 'stepStalk', 'stepSprint'];
const GARY_SFX_KEYS: readonly SfxKey[] = [
  'garyJointPop',
  'garyAppearSub',
  'garyVanish',
  'garyScrape',
  'garyExcuse',
  'garyWhisperBehind',
  'garyDistantClatter',
];
const AMBIENT_FOLEY_KEYS: readonly SfxKey[] = [
  'creak1',
  'creak2',
  'woodScratch',
  'whisperDark',
  'phantomBehind',
  'bookSlam',
  'crawlScrape',
];

export class ArchiveAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbInput: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private heartbeatGain: GainNode | null = null;
  private breathGain: GainNode | null = null;
  private breathPanner: StereoPannerNode | null = null;
  private droneGain: GainNode | null = null;
  private radioBus: GainNode | null = null;
  private tapeBus: GainNode | null = null;
  private voiceAnalyser: AnalyserNode | null = null;
  private voiceTimeData: Uint8Array<ArrayBuffer> | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private readonly rawBuffers = new Map<SfxKey, ArrayBuffer>();
  private readonly decodedBuffers = new Map<SfxKey, AudioBuffer>();
  private readonly rawVoiceBuffers = new Map<VoiceLineId, ArrayBuffer>();
  private readonly decodedVoiceBuffers = new Map<VoiceLineId, AudioBuffer>();
  private readonly inflightVoices = new Map<VoiceLineId, Promise<AudioBuffer | null>>();
  private preloadPromise: Promise<void> | null = null;
  private voicePreloadStarted = false;
  private decodingStarted = false;
  private activeDecodeCount = 0;
  private readonly voiceDecodeWaiters: Array<(granted: boolean) => void> = [];
  private activeChapter: 'librarian' | 'gary' = 'librarian';
  private disposeGeneration = 0;

  private activeVoice: {
    id: VoiceLineId;
    spec: VoiceLineSpec;
    elapsed: number;
    duration: number;
    source: AudioBufferSourceNode | null;
    token: number;
  } | null = null;
  private readonly voiceQueue: VoiceLineId[] = [];
  private voiceTokenCounter = 0;

  private muted = false;
  private started = false;
  private ambienceStarted = false;
  private rainStarted = false;
  private heartbeatStarted = false;
  private breathStarted = false;
  private heartbeatFallbackAccum = 0;
  private dreadTimer = 7.5;
  private lastSpotStingAt = -10;
  private lastGaryFreezeAt = -10;
  private lastGaryAmbushAt = -20;
  private lastGaryShiftAt = -10;
  private lastMonsterStepAt = -10;
  private holdMusicInterval: number | null = null;
  private holdStep = 0;

  /** Hints which chapter's SFX should decode first when AudioContext unlocks. */
  setActiveChapter(chapter: 'librarian' | 'gary'): void {
    this.activeChapter = chapter;
  }

  private getPriorityOrderedSfxKeys(): SfxKey[] {
    const primaryChapter = this.activeChapter === 'gary' ? GARY_SFX_KEYS : LIBRARIAN_SFX_KEYS;
    const secondaryChapter = this.activeChapter === 'gary' ? LIBRARIAN_SFX_KEYS : GARY_SFX_KEYS;
    const seen = new Set<SfxKey>();
    const out: SfxKey[] = [];
    const pushList = (list: readonly SfxKey[]) => {
      for (const k of list) {
        if (!seen.has(k)) {
          seen.add(k);
          out.push(k);
        }
      }
    };
    pushList(LOOPING_BED_KEYS);
    pushList(SHARED_CORE_SFX_KEYS);
    pushList(primaryChapter);
    pushList(AMBIENT_FOLEY_KEYS);
    pushList(secondaryChapter);
    // Ensure any newly added ELEVENLABS_SFX key is always included
    for (const k of Object.keys(ELEVENLABS_SFX) as SfxKey[]) {
      if (!seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
    return out;
  }

  /** Pre-fetch ElevenLabs horror MP3s with bounded concurrency (4) in priority order. */
  preloadBuffers(): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    const gen = this.disposeGeneration;
    const orderedKeys = this.getPriorityOrderedSfxKeys();
    let cursor = 0;

    const runWorker = async (): Promise<void> => {
      while (cursor < orderedKeys.length) {
        if (this.disposeGeneration !== gen) return;
        const key = orderedKeys[cursor++];
        if (this.rawBuffers.has(key) || this.decodedBuffers.has(key)) continue;
        try {
          const res = await fetch(ELEVENLABS_SFX[key]);
          if (!res.ok || this.disposeGeneration !== gen) continue;
          const ab = await res.arrayBuffer();
          if (this.disposeGeneration !== gen) return;
          this.rawBuffers.set(key, ab);
          if (this.ctx) {
            this.pumpDecodeQueue();
          }
        } catch {
          // Offline / headless fallback handled cleanly by procedural backup
        }
      }
    };

    const workerCount = Math.min(MAX_SFX_FETCH_CONCURRENCY, orderedKeys.length);
    const workers: Array<Promise<void>> = [];
    for (let i = 0; i < workerCount; i++) {
      workers.push(runWorker());
    }
    this.preloadPromise = Promise.all(workers).then(() => {
      if (this.ctx && this.disposeGeneration === gen) {
        this.pumpDecodeQueue();
      }
    });
    return this.preloadPromise;
  }

  private pickNextRawDecodeKey(): SfxKey | null {
    if (this.rawBuffers.size === 0) return null;
    for (const key of this.getPriorityOrderedSfxKeys()) {
      if (this.rawBuffers.has(key)) return key;
    }
    const first = this.rawBuffers.keys().next();
    return first.done ? null : first.value;
  }

  private acquireVoiceDecodeSlot(ctx: AudioContext, gen: number): Promise<boolean> {
    if (this.ctx !== ctx || this.disposeGeneration !== gen) {
      return Promise.resolve(false);
    }
    if (this.activeDecodeCount < MAX_SFX_DECODE_CONCURRENCY) {
      this.activeDecodeCount += 1;
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      this.voiceDecodeWaiters.push(resolve);
    });
  }

  private releaseDecodeSlot(ctx: AudioContext, gen: number): void {
    this.activeDecodeCount = Math.max(0, this.activeDecodeCount - 1);
    if (this.ctx !== ctx || this.disposeGeneration !== gen) return;
    // Prioritize urgent voice decodes ahead of background SFX decodes (reserving slot synchronously!)
    while (this.activeDecodeCount < MAX_SFX_DECODE_CONCURRENCY && this.voiceDecodeWaiters.length > 0) {
      const next = this.voiceDecodeWaiters.shift();
      if (next) {
        this.activeDecodeCount += 1;
        next(true);
      }
    }
    if (this.rawBuffers.size > 0) {
      this.pumpDecodeQueue();
    } else if (this.activeDecodeCount === 0) {
      this.startLoopingBeds();
    }
  }

  private pumpDecodeQueue(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const gen = this.disposeGeneration;

    while (this.activeDecodeCount < MAX_SFX_DECODE_CONCURRENCY) {
      if (this.voiceDecodeWaiters.length > 0) {
        const nextVoice = this.voiceDecodeWaiters.shift();
        if (nextVoice) {
          this.activeDecodeCount += 1;
          nextVoice(true);
        }
        continue;
      }
      const key = this.pickNextRawDecodeKey();
      if (!key) break;
      const ab = this.rawBuffers.get(key);
      this.rawBuffers.delete(key);
      if (!ab) continue;

      this.decodingStarted = true;
      this.activeDecodeCount += 1;
      void (async () => {
        try {
          // Pass raw ArrayBuffer directly (no .slice(0) copy) and evict immediately from rawBuffers
          const decoded = await ctx.decodeAudioData(ab);
          if (this.ctx === ctx && this.disposeGeneration === gen) {
            this.decodedBuffers.set(key, decoded);
            if (LOOPING_BED_SET.has(key)) {
              this.startLoopingBeds();
            }
          }
        } catch {
          // Ignore malformed audio in headless environments
        } finally {
          this.releaseDecodeSlot(ctx, gen);
        }
      })();
    }
  }

  private decodeAllBuffers(): void {
    this.pumpDecodeQueue();
  }

  private startLoopingBeds(): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;

    const ambBuf = this.decodedBuffers.get('ambience');
    if (ambBuf && !this.ambienceStarted && this.ambienceGain) {
      this.ambienceStarted = true;
      const src = ctx.createBufferSource();
      src.buffer = ambBuf;
      src.loop = true;
      src.connect(this.ambienceGain);
      src.start();
    }

    const rainBuf = this.decodedBuffers.get('rainAmbience');
    if (rainBuf && !this.rainStarted && this.rainGain) {
      this.rainStarted = true;
      const src = ctx.createBufferSource();
      src.buffer = rainBuf;
      src.loop = true;
      src.connect(this.rainGain);
      src.start();
    }

    const hbBuf = this.decodedBuffers.get('heartbeat');
    if (hbBuf && !this.heartbeatStarted && this.heartbeatGain) {
      this.heartbeatStarted = true;
      const src = ctx.createBufferSource();
      src.buffer = hbBuf;
      src.loop = true;
      src.connect(this.heartbeatGain);
      src.start();
    }

    const brBuf = this.decodedBuffers.get('breath');
    if (brBuf && !this.breathStarted && this.breathGain && this.breathPanner) {
      this.breathStarted = true;
      const src = ctx.createBufferSource();
      src.buffer = brBuf;
      src.loop = true;
      src.connect(this.breathGain);
      this.breathGain.connect(this.breathPanner);
      this.breathPanner.connect(this.masterGain);
      src.start();
    }
  }

  ensureStarted(): void {
    if (this.started && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.rawBuffers.size > 0) {
        this.pumpDecodeQueue();
      } else {
        this.startLoopingBeds();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master compressor keeps loud jumpscares punchy & terrifying without harsh digital clipping
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 14;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.14;
    comp.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : REMIX.volume;
    master.connect(comp);
    this.masterGain = master;

    // Dark cavernous archive feedback-delay hall reverb bus!
    const revIn = ctx.createGain();
    revIn.gain.value = 0.34;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2350;
    const d1 = ctx.createDelay(0.6);
    d1.delayTime.value = 0.135;
    const d2 = ctx.createDelay(0.6);
    d2.delayTime.value = 0.225;
    const fb1 = ctx.createGain();
    fb1.gain.value = 0.38;
    const fb2 = ctx.createGain();
    fb2.gain.value = 0.34;
    const panL = ctx.createStereoPanner();
    panL.pan.value = -0.65;
    const panR = ctx.createStereoPanner();
    panR.pan.value = 0.65;

    revIn.connect(lp);
    lp.connect(d1);
    lp.connect(d2);
    d1.connect(fb1);
    fb1.connect(d2);
    d2.connect(fb2);
    fb2.connect(d1);
    d1.connect(panL);
    d2.connect(panR);
    panL.connect(master);
    panR.connect(master);
    this.reverbInput = revIn;

    // Dedicated continuous horror beds (ElevenLabs loops fade in seamlessly once decoded!)
    this.ambienceGain = ctx.createGain();
    this.ambienceGain.gain.value = 0.40;
    this.ambienceGain.connect(master);

    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0.16;
    this.rainGain.connect(master);

    // Voice Analyser for real-time animated comms waveform bars in the HUD!
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.65;
    analyser.connect(master);
    this.voiceAnalyser = analyser;
    this.voiceTimeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));

    // Walkie-Talkie Radio DSP Bus (Mara — crisp bandpass + vocal presence warmth!)
    const radioIn = ctx.createGain();
    radioIn.gain.value = 1.05;
    const radioHp = ctx.createBiquadFilter();
    radioHp.type = 'highpass';
    radioHp.frequency.value = 310;
    const radioLp = ctx.createBiquadFilter();
    radioLp.type = 'lowpass';
    radioLp.frequency.value = 4100;
    const radioPeak = ctx.createBiquadFilter();
    radioPeak.type = 'peaking';
    radioPeak.frequency.value = 1650;
    radioPeak.Q.value = 1.1;
    radioPeak.gain.value = 3.2;
    radioIn.connect(radioHp);
    radioHp.connect(radioLp);
    radioLp.connect(radioPeak);
    radioPeak.connect(analyser);
    this.radioBus = radioIn;

    // Vintage Dictaphone Tape DSP Bus (Archivist Vance — warm analog coloration + hall reverb tail!)
    const tapeIn = ctx.createGain();
    tapeIn.gain.value = 1.05;
    const tapeHp = ctx.createBiquadFilter();
    tapeHp.type = 'highpass';
    tapeHp.frequency.value = 210;
    const tapeLp = ctx.createBiquadFilter();
    tapeLp.type = 'lowpass';
    tapeLp.frequency.value = 4700;
    const tapeWarm = ctx.createBiquadFilter();
    tapeWarm.type = 'peaking';
    tapeWarm.frequency.value = 980;
    tapeWarm.Q.value = 0.9;
    tapeWarm.gain.value = 2.4;
    const tapeRev = ctx.createGain();
    tapeRev.gain.value = 0.18;
    tapeIn.connect(tapeHp);
    tapeHp.connect(tapeLp);
    tapeLp.connect(tapeWarm);
    tapeWarm.connect(analyser);
    tapeWarm.connect(tapeRev);
    tapeRev.connect(revIn);
    this.tapeBus = tapeIn;

    this.heartbeatGain = ctx.createGain();
    this.heartbeatGain.gain.value = 0.0001;
    this.heartbeatGain.connect(master);

    this.breathGain = ctx.createGain();
    this.breathGain.gain.value = 0.0001;
    this.breathPanner = ctx.createStereoPanner();
    this.breathPanner.pan.value = 0;

    // Pre-generate 2s white noise buffer for procedural backups & broken weapons
    const sr = ctx.sampleRate;
    const buf = ctx.createBuffer(1, sr * 2, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;

    // Deep sub-bass dread rumble bed (38 Hz + 57 Hz subtle subterranean tension)
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.04;
    const droneLp = ctx.createBiquadFilter();
    droneLp.type = 'lowpass';
    droneLp.frequency.value = 115;
    droneGain.connect(droneLp);
    droneLp.connect(master);
    this.droneGain = droneGain;

    for (const freq of [38, 57.2]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      osc.connect(droneGain);
      osc.start();
    }

    this.started = true;
    this.decodeAllBuffers();
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : REMIX.volume, this.ctx.currentTime, 0.03);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private panFromRel(relX: number, dist: number): { pan: number; atten: number } {
    const pan = Math.max(-0.92, Math.min(0.92, relX / Math.max(1.8, dist)));
    const atten = Math.max(0.08, 1.0 / (1.0 + dist * dist * 0.032));
    return { pan, atten };
  }

  private playSample(
    key: SfxKey,
    opts: {
      volume?: number;
      rate?: number;
      pan?: number;
      reverbSend?: number;
      offset?: number;
      duration?: number;
      lowpassHz?: number;
    } = {},
  ): boolean {
    if (!this.ctx || !this.masterGain || this.muted) return false;
    const buf = this.decodedBuffers.get(key);
    if (!buf) return false;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1.0;

    let lastNode: AudioNode = src;
    if (opts.lowpassHz && opts.lowpassHz < 18000) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = opts.lowpassHz;
      lastNode.connect(lp);
      lastNode = lp;
    }

    const gain = this.ctx.createGain();
    gain.gain.value = opts.volume ?? 0.7;
    lastNode.connect(gain);

    if (opts.pan !== undefined) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.95, Math.min(0.95, opts.pan));
      gain.connect(panner);
      panner.connect(this.masterGain);
      if (this.reverbInput && (opts.reverbSend ?? 0) > 0.01) {
        const rs = this.ctx.createGain();
        rs.gain.value = opts.reverbSend!;
        panner.connect(rs);
        rs.connect(this.reverbInput);
      }
    } else {
      gain.connect(this.masterGain);
      if (this.reverbInput && (opts.reverbSend ?? 0) > 0.01) {
        const rs = this.ctx.createGain();
        rs.gain.value = opts.reverbSend!;
        gain.connect(rs);
        rs.connect(this.reverbInput);
      }
    }

    const offset = opts.offset ?? 0;
    if (opts.duration !== undefined) {
      src.start(now, offset, opts.duration);
    } else {
      src.start(now, offset);
    }
    return true;
  }

  /** Heavy industrial breaker power-down clunk + eerie descending hum as archive lights die! */
  playBlackoutSurge(): void {
    this.playSample('blackout', { volume: 0.92, reverbSend: 0.55 });
  }

  /** Bone-chilling ghostly whisper brushed directly behind the player's left or right ear! */
  playPhantomBehindEar(relX: number): void {
    const pan = relX >= 0 ? 0.88 : -0.88;
    this.playSample('phantomBehind', { volume: 0.88, pan, rate: 0.92 + Math.random() * 0.14, reverbSend: 0.25 });
  }

  /** Startling heavy leather book slamming down an echoing dark stack aisle! */
  playBookSlam(relX: number, dist: number): void {
    const pan = Math.max(-0.9, Math.min(0.9, relX / Math.max(1.8, dist)));
    const atten = Math.max(0.28, Math.min(1.0, 1.15 - dist * 0.065));
    this.playSample('bookSlam', { volume: 0.86 * atten, pan, rate: 0.90 + Math.random() * 0.16, reverbSend: 0.72 });
  }

  /** Long dry skeletal fingernails scraping down mahogany bookcases in the dark! */
  playCrawlScrape(relX: number, dist: number): void {
    const pan = Math.max(-0.9, Math.min(0.9, relX / Math.max(1.8, dist)));
    const atten = Math.max(0.26, Math.min(1.0, 1.12 - dist * 0.07));
    this.playSample('crawlScrape', { volume: 0.82 * atten, pan, rate: 0.92 + Math.random() * 0.16, reverbSend: 0.60 });
  }

  /** Deep rolling distant midnight thunder outside the gothic north windows! */
  playDistantThunder(): void {
    this.playSample('thunder', { volume: 0.62, rate: 0.88 + Math.random() * 0.14, reverbSend: 0.45, lowpassHz: 1800 });
  }

  /** Pre-fetch priority voice lines cleanly in background (never blocks 3D boot!). */
  preloadVoiceBuffers(): void {
    if (this.voicePreloadStarted) return;
    this.voicePreloadStarted = true;
    const gen = this.disposeGeneration;
    // Prioritize intro briefings first, then remaining story calls & tapes sequentially in small batches
    const ordered: VoiceLineId[] = [
      'mara_intro_librarian',
      'mara_intro_gary',
      'mara_fuse_1',
      'vance_tape_1',
      'mara_fuse_2',
      'vance_tape_2',
      'mara_fuse_3',
      'vance_tape_3',
      'mara_fuse_4',
      'vance_tape_4',
      'mara_shutter_open',
      'mara_escape_epilogue',
      'mara_death_signoff',
      'mara_first_confetti',
      'mara_first_chicken',
      'mara_first_phone',
      'mara_flashlight_smack',
    ];
    let cursor = 0;
    const runWorker = async () => {
      while (cursor < ordered.length) {
        if (this.disposeGeneration !== gen) return;
        const id = ordered[cursor++];
        if (this.rawVoiceBuffers.has(id) || this.decodedVoiceBuffers.has(id)) continue;
        try {
          const res = await fetch(VOICE_LINES[id].url);
          if (!res.ok || this.disposeGeneration !== gen) continue;
          const ab = await res.arrayBuffer();
          if (this.disposeGeneration !== gen) return;
          if (!this.decodedVoiceBuffers.has(id)) {
            this.rawVoiceBuffers.set(id, ab);
          }
        } catch {
          // Non-fatal offline fallback — subtitles still run cleanly!
        }
      }
    };
    void Promise.all([runWorker(), runWorker()]);
  }

  private async ensureVoiceDecoded(id: VoiceLineId): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx) return null;
    const existing = this.decodedVoiceBuffers.get(id);
    if (existing) return existing;
    const pending = this.inflightVoices.get(id);
    if (pending) return pending;

    const gen = this.disposeGeneration;
    const task = (async () => {
      try {
        let raw = this.rawVoiceBuffers.get(id);
        if (raw) {
          this.rawVoiceBuffers.delete(id);
        } else {
          const res = await fetch(VOICE_LINES[id].url);
          if (!res.ok || this.ctx !== ctx || this.disposeGeneration !== gen) return null;
          raw = await res.arrayBuffer();
        }
        const granted = await this.acquireVoiceDecodeSlot(ctx, gen);
        if (!granted) return null;
        let decoded: AudioBuffer;
        try {
          if (this.ctx !== ctx || this.disposeGeneration !== gen) return null;
          // Pass raw ArrayBuffer directly (no .slice(0) copy) and keep rawVoiceBuffers evicted
          decoded = await ctx.decodeAudioData(raw);
        } finally {
          this.releaseDecodeSlot(ctx, gen);
        }
        if (this.ctx !== ctx || this.disposeGeneration !== gen) return null;
        this.decodedVoiceBuffers.set(id, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.inflightVoices.delete(id);
      }
    })();

    this.inflightVoices.set(id, task);
    return task;
  }

  /**
   * Plays an ElevenLabs voiceover through either the Walkie-Talkie Radio DSP bus or Vintage Dictaphone
   * Tape bus, with automatic background ambient ducking & non-overlapping queue management!
   */
  playVoiceLine(id: VoiceLineId, opts: { interrupt?: boolean } = {}): void {
    const spec = VOICE_LINES[id];
    if (!spec) return;

    if (opts.interrupt) {
      this.voiceQueue.length = 0;
      this.stopVoice(false);
    } else if (this.activeVoice) {
      if (this.activeVoice.id === id) return;
      if (!this.voiceQueue.includes(id)) {
        if (this.voiceQueue.length >= 2) this.voiceQueue.shift();
        this.voiceQueue.push(id);
      }
      return;
    }

    this.startVoiceNow(spec);
  }

  private startVoiceNow(spec: VoiceLineSpec): void {
    const token = ++this.voiceTokenCounter;
    this.activeVoice = {
      id: spec.id,
      spec,
      elapsed: 0,
      duration: spec.durationSec,
      source: null,
      token,
    };

    // Authentic radio squelch chirp or mechanical tape deck clunk on open!
    if (spec.channel === 'radio') {
      this.playSample('radioSquelch', { volume: 0.34, rate: 1.02 });
    } else {
      this.playSample('tapeClick', { volume: 0.56, rate: 1.0 });
    }

    if (!this.ctx) return;
    void this.ensureVoiceDecoded(spec.id).then((buf) => {
      if (!buf || !this.ctx || !this.activeVoice || this.activeVoice.token !== token) return;
      const dest = spec.channel === 'radio' ? this.radioBus : this.tapeBus;
      if (!dest) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(dest);
      const offset = Math.min(Math.max(0, this.activeVoice.elapsed), Math.max(0, buf.duration - 0.1));
      this.activeVoice.duration = Math.max(spec.durationSec, buf.duration + 0.15);
      this.activeVoice.source = src;
      src.start(this.ctx.currentTime + 0.08, offset);
    });
  }

  stopVoice(playTailClick = false): void {
    const cur = this.activeVoice;
    if (cur) {
      if (cur.source) {
        try {
          cur.source.stop();
        } catch {
          // Already ended
        }
      }
      if (playTailClick && cur.spec.channel === 'radio') {
        this.playSample('radioSquelch', { volume: 0.24, rate: 0.88 });
      }
      this.activeVoice = null;
    }
  }

  isVoiceActive(): boolean {
    return this.activeVoice !== null;
  }

  getActiveTransmission(): ActiveVoiceTransmission | null {
    const cur = this.activeVoice;
    if (!cur) return null;

    let level = 0;
    if (this.voiceAnalyser && this.voiceTimeData && cur.source && !this.muted) {
      this.voiceAnalyser.getByteTimeDomainData(this.voiceTimeData);
      let sum = 0;
      for (let i = 0; i < this.voiceTimeData.length; i++) {
        const v = (this.voiceTimeData[i] - 128) / 128;
        sum += v * v;
      }
      level = Math.min(1, Math.sqrt(sum / this.voiceTimeData.length) * 4.4);
    } else {
      // Smooth synthetic syllable envelope when muted or awaiting audio unlock
      level = 0.28 + 0.52 * Math.abs(Math.sin(cur.elapsed * 9.5) * Math.cos(cur.elapsed * 4.3));
    }

    return {
      id: cur.id,
      channel: cur.spec.channel,
      speaker: cur.spec.speaker,
      badge: cur.spec.badge,
      title: cur.spec.title,
      subtitle: getSubtitleAtTime(cur.spec, cur.elapsed),
      progress: Math.min(1, cur.elapsed / Math.max(0.5, cur.duration)),
      level,
    };
  }

  /**
   * Drives live spatialized horror beds, rain storm swells, automatic voice ducking,
   * and queued radio/tape transmission playback!
   */
  updateAmbient(
    dt: number,
    danger: number,
    monsterDist: number,
    monsterRelX = 0,
    isPlaying = false,
    nearWindows01 = 0,
    inCutscene = false,
  ): void {
    // Advance active voice transmission timer & drain queue even when muted/headless!
    if (this.activeVoice) {
      this.activeVoice.elapsed += dt;
      if (this.activeVoice.elapsed >= this.activeVoice.duration + 0.35) {
        this.stopVoice(true);
        const nextId = this.voiceQueue.shift();
        if (nextId) {
          this.startVoiceNow(VOICE_LINES[nextId]);
        }
      }
    }

    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const duck = this.activeVoice ? 0.56 : 1.0;

    if (this.droneGain) {
      this.droneGain.gain.setTargetAtTime((0.032 + danger * 0.10) * duck, now, 0.14);
    }
    if (this.ambienceGain) {
      const baseAmb = isPlaying ? 0.36 + danger * 0.20 : inCutscene ? 0.34 : 0.24;
      this.ambienceGain.gain.setTargetAtTime(baseAmb * duck, now, 0.22);
    }
    if (this.rainGain) {
      const baseRain = inCutscene ? 0.24 : isPlaying ? 0.13 + nearWindows01 * 0.16 : 0.18;
      this.rainGain.gain.setTargetAtTime(baseRain * duck, now, 0.25);
    }

    // Proximity ElevenLabs panicked heartbeat loop!
    const hbIntensity = isPlaying && monsterDist < 11.5 ? Math.max(0, Math.min(1, 1 - (monsterDist - 1.5) / 10.0)) : 0;
    if (this.heartbeatGain && this.heartbeatStarted) {
      this.heartbeatGain.gain.setTargetAtTime(hbIntensity > 0.02 ? 0.08 + hbIntensity * 0.68 : 0.0001, now, 0.12);
    } else if (hbIntensity > 0.02) {
      // Fallback procedural heartbeat if buffer hasn't decoded yet
      const period = 0.88 - hbIntensity * 0.50;
      this.heartbeatFallbackAccum += dt;
      if (this.heartbeatFallbackAccum >= period) {
        this.heartbeatFallbackAccum = 0;
        this.playHeartbeatFallback(0.10 + hbIntensity * 0.28);
      }
    }

    // Proximity wet ragged monster breathing right behind your neck!
    if (this.breathGain && this.breathPanner && this.breathStarted) {
      const brIntensity = isPlaying && monsterDist < 7.2 ? Math.max(0, Math.min(1, 1 - (monsterDist - 1.2) / 6.0)) : 0;
      const pan = Math.max(-0.92, Math.min(0.92, monsterRelX / Math.max(1.5, monsterDist)));
      this.breathPanner.pan.setTargetAtTime(pan, now, 0.08);
      this.breathGain.gain.setTargetAtTime(brIntensity > 0.02 ? brIntensity * brIntensity * 0.65 : 0.0001, now, 0.14);
    }

    // Psychological Horror Ambience Director — eerie distant foley in the dark stacks!
    if (isPlaying) {
      this.dreadTimer -= dt;
      if (this.dreadTimer <= 0) {
        this.dreadTimer = 7.5 + Math.random() * 9.5;
        const roll = Math.random();
        const pan = (Math.random() > 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.55);
        if (roll < 0.34) {
          this.playSample('creak1', { volume: 0.26 + Math.random() * 0.14, pan, rate: 0.88 + Math.random() * 0.2, reverbSend: 0.65, lowpassHz: 3800 });
        } else if (roll < 0.60) {
          this.playSample('creak2', { volume: 0.24 + Math.random() * 0.14, pan, rate: 0.86 + Math.random() * 0.2, reverbSend: 0.72, lowpassHz: 3200 });
        } else if (roll < 0.82) {
          this.playSample('woodScratch', { volume: 0.24 + Math.random() * 0.12, pan, rate: 0.90 + Math.random() * 0.18, reverbSend: 0.58, lowpassHz: 4800 });
        } else {
          this.playSample('whisperDark', { volume: 0.22 + Math.random() * 0.14, pan, rate: 0.85 + Math.random() * 0.16, reverbSend: 0.75, lowpassHz: 4200 });
        }
      }
    }
  }

  private playHeartbeatFallback(vol: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [offset, f0, f1, v] of [[0, 68, 34, vol], [0.15, 56, 28, vol * 0.72]]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0, now + offset);
      osc.frequency.exponentialRampToValueAtTime(f1, now + offset + 0.13);
      g.gain.setValueAtTime(0.0001, now + offset);
      g.gain.linearRampToValueAtTime(v, now + offset + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.16);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.18);
    }
  }

  // ==================== ELEVENLABS HORROR EVENTS ====================

  playLibrarianShush(relX: number, dist: number): void {
    const { pan, atten } = this.panFromRel(relX, dist);
    const key: SfxKey = Math.random() < 0.5 ? 'shush1' : 'shush2';
    const vol = Math.min(1.0, 0.92 * Math.max(0.32, atten));
    const lp = dist > 9 ? 4600 : 16000;
    if (this.playSample(key, { volume: vol, pan, rate: 0.94 + Math.random() * 0.12, reverbSend: 0.65, lowpassHz: lp })) {
      return;
    }
    // Procedural fallback if audio not decoded yet
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp1 = this.ctx.createBiquadFilter();
    bp1.type = 'bandpass';
    bp1.frequency.setValueAtTime(2650, now);
    bp1.frequency.linearRampToValueAtTime(2100, now + 0.82);
    bp1.Q.value = 3.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol * 0.7, now + 0.07);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.88);
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = pan;
    src.connect(bp1);
    bp1.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    src.start(now, 0, 0.92);
  }

  /** Sim time restarts at 0 on each shift, so stored sim-time cooldown stamps must be cleared. */
  resetShiftCooldowns(): void {
    this.lastSpotStingAt = -10;
    this.lastGaryFreezeAt = -10;
    this.lastGaryAmbushAt = -20;
    this.lastGaryShiftAt = -10;
    this.lastMonsterStepAt = -10;
  }

  playMonsterStep(relX: number, dist: number, sprinting: boolean, simTime = -1): void {
    if (dist > 17) return;
    if (simTime >= 0) {
      const minGap = sprinting ? 0.42 : 0.62;
      if (simTime - this.lastMonsterStepAt < minGap) return;
      this.lastMonsterStepAt = simTime;
    }
    const { pan, atten } = this.panFromRel(relX, dist);
    const key: SfxKey = sprinting ? 'stepSprint' : 'stepStalk';
    const dur = sprinting ? 0.36 : 0.46;
    const offset = Math.random() * (sprinting ? 1.4 : 0.7);
    const vol = Math.min(0.64, (sprinting ? 0.58 : 0.42) * Math.max(0.12, atten));
    const lp = Math.max(850, 10500 - dist * 520);
    this.playSample(key, {
      volume: vol,
      pan,
      rate: sprinting ? 0.98 + Math.random() * 0.14 : 0.86 + Math.random() * 0.16,
      reverbSend: 0.46,
      offset,
      duration: dur,
      lowpassHz: lp,
    });
  }

  playNeckCrack(relX: number, dist: number): void {
    if (dist > 14) return;
    const { pan, atten } = this.panFromRel(relX, dist);
    this.playSample('neckCrack', {
      volume: Math.min(0.88, 0.78 * Math.max(0.18, atten)),
      pan,
      rate: 0.90 + Math.random() * 0.2,
      reverbSend: 0.42,
    });
  }

  playHorrorSpotSting(dist: number, simTime: number, relX = 0): void {
    if (simTime - this.lastSpotStingAt < 5.0) return;
    this.lastSpotStingAt = simTime;
    const vol = Math.min(0.92, 0.34 + 0.65 / Math.max(1.0, dist * 0.22));
    if (this.playSample('spotSting', { volume: vol, rate: 0.96 + Math.random() * 0.08, reverbSend: 0.45 })) {
      return;
    }
    this.playGaryFreezeSting(dist, simTime, relX);
  }

  playJumpscare(): void {
    if (this.playSample('jumpscare', { volume: 1.0, rate: 0.98, reverbSend: 0.35 })) {
      // Also stack a visceral sub-bass punch right under the ElevenLabs shriek!
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(92, now);
        osc.frequency.exponentialRampToValueAtTime(26, now + 0.55);
        g.gain.setValueAtTime(0.85, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 0.65);
      }
      return;
    }
    this.playGrenadeBlast();
  }

  playGaryExcuseWhisper(relX: number, dist: number): void {
    const { pan, atten } = this.panFromRel(relX, dist);
    this.playSample('garyExcuse', {
      volume: Math.min(0.85, 0.72 * Math.max(0.22, atten)),
      pan,
      rate: 0.92 + Math.random() * 0.12,
      reverbSend: 0.65,
    });
  }

  playLightFlickerBuzz(relX = 0, dist = 2): void {
    const { pan, atten } = this.panFromRel(relX, dist);
    this.playSample('lightBuzz', {
      volume: Math.min(0.62, 0.52 * Math.max(0.2, atten)),
      pan,
      rate: 0.94 + Math.random() * 0.12,
      reverbSend: 0.25,
    });
  }

  playGaryFreezeSting(dist: number, simTime = -1, relX = 0): void {
    // Subtle crisp dry skeletal joint lock when catching Gary on normal glances (strict 3.5s anti-spam cooldown!)
    if (simTime >= 0) {
      if (simTime - this.lastGaryFreezeAt < 3.5) return;
      this.lastGaryFreezeAt = simTime;
    }
    const { pan, atten } = this.panFromRel(relX, dist);
    const vol = Math.min(0.32, 0.28 * Math.max(0.24, atten));
    if (this.playSample('garyJointPop', { volume: vol, pan, rate: 0.90 + Math.random() * 0.18, reverbSend: 0.42 })) {
      return;
    }
    this.playSample('neckCrack', { volume: vol * 0.75, pan, rate: 0.94 + Math.random() * 0.12, reverbSend: 0.35 });
  }

  /** Deep atmospheric sub-bass dread swell ONLY when spinning around to find Gary relocated in a blind spot! */
  playGaryAmbushReveal(relX: number, dist: number, simTime: number): void {
    if (simTime - this.lastGaryAmbushAt < 12.0) {
      this.playGaryFreezeSting(dist, simTime, relX);
      return;
    }
    this.lastGaryAmbushAt = simTime;
    this.lastGaryFreezeAt = simTime;
    const { pan, atten } = this.panFromRel(relX, dist);
    const vol = Math.min(0.64, 0.36 + 0.34 * Math.max(0.2, atten));
    this.playSample('garyAppearSub', {
      volume: vol,
      pan: pan * 0.45,
      rate: 0.95 + Math.random() * 0.10,
      reverbSend: 0.55,
    });
  }

  /** Subtle cold vacuum air-drop hush when Gary vanishes behind your back! */
  playGaryVanish(relX: number, dist: number): void {
    const { pan, atten } = this.panFromRel(relX, dist);
    const vol = Math.min(0.38, 0.36 * Math.max(0.35, atten));
    this.playSample('garyVanish', {
      volume: vol,
      pan,
      rate: 0.92 + Math.random() * 0.14,
      reverbSend: 0.62,
      lowpassHz: 4200,
    });
  }

  /** Restrained, varied unseen skeletal shift foley (bone scrape, distant aisle creak, or behind-ear rasp). */
  playGaryShift(relX: number, dist: number, mode: string, simTime: number): void {
    if (simTime - this.lastGaryShiftAt < 1.15) return;
    this.lastGaryShiftAt = simTime;
    const { pan, atten } = this.panFromRel(relX, dist);
    if (mode === 'whisper') {
      const sidePan = relX >= 0 ? Math.max(0.65, pan) : Math.min(-0.65, pan);
      this.playSample('garyWhisperBehind', {
        volume: Math.min(0.46, 0.44 * Math.max(0.42, atten)),
        pan: sidePan,
        rate: 0.92 + Math.random() * 0.14,
        reverbSend: 0.35,
      });
    } else if (mode === 'clatter') {
      this.playSample('garyDistantClatter', {
        volume: Math.min(0.36, 0.34 * Math.max(0.28, atten)),
        pan,
        rate: 0.88 + Math.random() * 0.20,
        reverbSend: 0.68,
        lowpassHz: Math.max(1200, 7500 - dist * 350),
      });
    } else {
      this.playSample('garyScrape', {
        volume: Math.min(0.34, 0.32 * Math.max(0.24, atten)),
        pan,
        rate: 0.88 + Math.random() * 0.22,
        reverbSend: 0.54,
        lowpassHz: Math.max(1100, 8200 - dist * 380),
      });
    }
  }

  // ==================== PLAYER & BROKEN CONTRACTOR GEAR FOLEY ====================

  playWeaponSwitch(weapon: 'flag_pistol' | 'confetti_shotgun' | 'rubber_chicken' | 'dud_grenade'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    if (weapon === 'rubber_chicken') {
      // Subtle soft rubbery micro-squeak when grabbing the chicken!
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(640, now + 0.055);
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    } else if (weapon === 'confetti_shotgun') {
      // Heavy break-action shotgun breach clack
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.065);
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    } else if (weapon === 'dud_grenade') {
      // Metallic pin-ring clink
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1950, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.05);
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    } else {
      // Crisp revolver holster click
      osc.type = 'square';
      osc.frequency.setValueAtTime(1150, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.035);
      g.gain.setValueAtTime(0.075, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    }
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  playFootstep(sprinting: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = sprinting ? 260 + Math.random() * 75 : 175 + Math.random() * 45;
    bp.Q.value = 1.9;

    const g = this.ctx.createGain();
    const vol = sprinting ? 0.25 : 0.11;
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.11);
  }

  playFlashlightSmack(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1450;
    hp.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.62, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.masterGain);
    if (this.reverbInput) g.connect(this.reverbInput);
    src.start(now, 0, 0.12);

    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.08);
    og.gain.setValueAtTime(0.48, now);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.10);
  }

  playFlashlightDie(): void {
    if (this.playSample('lightBuzz', { volume: 0.68, rate: 0.92, reverbSend: 0.2 })) {
      return;
    }
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.24);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  playFlagPistol(pop: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const click = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(pop ? 1900 : 1200, now);
    click.frequency.exponentialRampToValueAtTime(240, now + 0.035);
    cg.gain.setValueAtTime(0.32, now);
    cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    click.connect(cg);
    cg.connect(this.masterGain);
    if (this.reverbInput) cg.connect(this.reverbInput);
    click.start(now);
    click.stop(now + 0.045);

    if (pop) {
      const sp = this.ctx.createOscillator();
      const sg = this.ctx.createGain();
      sp.type = 'sine';
      sp.frequency.setValueAtTime(210, now + 0.02);
      sp.frequency.exponentialRampToValueAtTime(580, now + 0.09);
      sp.frequency.exponentialRampToValueAtTime(290, now + 0.24);
      sg.gain.setValueAtTime(0.28, now + 0.02);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      sp.connect(sg);
      sg.connect(this.masterGain);
      sp.start(now + 0.02);
      sp.stop(now + 0.30);
    }
  }

  playConfettiShotgun(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(950, now);
    bp.frequency.exponentialRampToValueAtTime(320, now + 0.18);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.65, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.20);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    if (this.reverbInput) ng.connect(this.reverbInput);
    src.start(now, 0, 0.22);

    const horn = this.ctx.createOscillator();
    const horn2 = this.ctx.createOscillator();
    const hg = this.ctx.createGain();
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 1150;
    filt.Q.value = 3.2;

    horn.type = 'sawtooth';
    horn2.type = 'square';
    horn.frequency.setValueAtTime(392, now + 0.04);
    horn.frequency.linearRampToValueAtTime(440, now + 0.18);
    horn.frequency.linearRampToValueAtTime(375, now + 0.44);
    horn2.frequency.setValueAtTime(587, now + 0.04);
    horn2.frequency.linearRampToValueAtTime(620, now + 0.20);

    hg.gain.setValueAtTime(0.0001, now + 0.03);
    hg.gain.linearRampToValueAtTime(0.26, now + 0.07);
    hg.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);

    horn.connect(filt);
    horn2.connect(filt);
    filt.connect(hg);
    hg.connect(this.masterGain);
    horn.start(now + 0.03);
    horn2.start(now + 0.03);
    horn.stop(now + 0.50);
    horn2.stop(now + 0.50);
  }

  playChickenSquawk(relX: number, dist: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const { pan, atten } = this.panFromRel(relX, dist);

    const osc = this.ctx.createOscillator();
    const filt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = pan;

    osc.type = 'sawtooth';
    const base = 540 + Math.random() * 140;
    osc.frequency.setValueAtTime(base * 0.72, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.48, now + 0.08);
    osc.frequency.exponentialRampToValueAtTime(base * 0.85, now + 0.26);

    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(1450, now);
    filt.Q.value = 4.5;

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.48 * atten, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.30);

    osc.connect(filt);
    filt.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    if (this.reverbInput) panner.connect(this.reverbInput);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  playGrenadeClink(relX: number, dist: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const { pan, atten } = this.panFromRel(relX, dist);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = pan;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2400 + Math.random() * 400, now);
    osc.frequency.exponentialRampToValueAtTime(1100, now + 0.05);
    g.gain.setValueAtTime(0.22 * atten, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  playGrenadeTick(relX: number, dist: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const { pan, atten } = this.panFromRel(relX, dist);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = pan;
    osc.type = 'square';
    osc.frequency.value = 1850;
    g.gain.setValueAtTime(0.18 * Math.max(0.15, atten), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    osc.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playGrenadeBlast(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.75);
    og.gain.setValueAtTime(0.85, now);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.88);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2800, now);
    lp.frequency.exponentialRampToValueAtTime(180, now + 0.9);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.75, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(this.masterGain);
    if (this.reverbInput) ng.connect(this.reverbInput);
    src.start(now, 0, 1.0);
  }

  playFuseChime(install: boolean): void {
    // Tactile ElevenLabs heavy ceramic electrical snap & crackle (zero cheerful Mario chime!)
    if (this.playSample('fuseSpark', { volume: install ? 0.78 : 0.62, rate: install ? 0.88 : 1.08, reverbSend: 0.25 })) {
      return;
    }
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = install ? [220, 330] : [392];
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const t0 = now + i * 0.08;
      g.gain.setValueAtTime(0.18, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t0);
      osc.stop(t0 + 0.20);
    });
  }

  playShutterOpen(): void {
    this.playSample('shutterKlaxon', { volume: 0.78, rate: 0.96, reverbSend: 0.55 });
    if (this.playSample('shutterGrind', { volume: 0.85, rate: 0.95, reverbSend: 0.45 })) {
      return;
    }
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(220, now);
    bp.frequency.linearRampToValueAtTime(420, now + 1.4);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0, 1.55);
  }

  playScream(): void {
    if (this.playSample('gasp', { volume: 0.85, rate: 1.0, reverbSend: 0.35 })) {
      return;
    }
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(790, now + 0.12);
    osc.frequency.exponentialRampToValueAtTime(510, now + 0.36);
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.40);
  }

  startHoldMusic(getPhoneRel: () => { relX: number; dist: number }): void {
    this.stopHoldMusic();
    this.holdStep = 0;
    const melody = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880.0, 698.46, 523.25, 659.25, 783.99, 987.77, 880.0, 783.99, 659.25, 587.33];
    this.holdMusicInterval = window.setInterval(() => {
      if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
      const { relX, dist } = getPhoneRel();
      const { pan, atten } = this.panFromRel(relX, dist);
      const now = this.ctx.currentTime;
      const freq = melody[this.holdStep % melody.length];
      this.holdStep++;

      const osc = this.ctx.createOscillator();
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1250;
      bp.Q.value = 1.6;

      const g = this.ctx.createGain();
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;

      osc.type = 'triangle';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.24 * Math.max(0.08, atten), now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

      osc.connect(bp);
      bp.connect(g);
      g.connect(panner);
      panner.connect(this.masterGain);
      if (this.reverbInput) panner.connect(this.reverbInput);
      osc.start(now);
      osc.stop(now + 0.34);
    }, 340);
  }

  stopHoldMusic(): void {
    if (this.holdMusicInterval !== null) {
      window.clearInterval(this.holdMusicInterval);
      this.holdMusicInterval = null;
    }
  }

  dispose(): void {
    this.disposeGeneration += 1;
    this.stopVoice(false);
    this.stopHoldMusic();
    this.voiceQueue.length = 0;
    this.rawBuffers.clear();
    this.decodedBuffers.clear();
    this.rawVoiceBuffers.clear();
    this.decodedVoiceBuffers.clear();
    this.inflightVoices.clear();
    this.noiseBuffer = null;
    this.preloadPromise = null;
    this.voicePreloadStarted = false;
    this.decodingStarted = false;
    this.activeDecodeCount = 0;
    while (this.voiceDecodeWaiters.length > 0) {
      this.voiceDecodeWaiters.shift()?.(false);
    }
    this.started = false;
    this.ambienceStarted = false;
    this.rainStarted = false;
    this.heartbeatStarted = false;
    this.breathStarted = false;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
