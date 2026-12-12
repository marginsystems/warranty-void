/**
 * 100% Procedural MIT WebAudio Horror + Slapstick Sound Engine for WARRANTY VOID.
 * Zero external copyrighted audio files — every sound is synthesized live:
 *  - Moody sub-bass archive room drone & wooden floorboards creaks
 *  - Accelerating proximity heartbeat ("lub-dub")
 *  - Formant-filtered chilling Librarian "SHHHHHHHH!"
 *  - Squeaky pitch-enveloped rubber chicken squawk on every bounce!
 *  - Festive brass party-horn + punchy pop for Confetti Shotgun!
 *  - Mechanical revolver click + springy "BOING!" for Flag Pistol!
 *  - Harsh metallic contractor slap for Flashlight Smack!
 *  - Tinny lo-fi Bossa Nova / Elevator Hold Music synth loop from Reception Desk Phone!
 *  - Ominous Dud Grenade tick & concussive flashbang boom!
 */
export class ArchiveAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private started = false;
  private heartbeatAccum = 0;
  private holdMusicInterval: number | null = null;
  private holdStep = 0;

  ensureStarted(): void {
    if (this.started && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.72;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Pre-generate 2s white noise buffer for shush, confetti pop, footsteps & blast
    const sr = ctx.sampleRate;
    const buf = ctx.createBuffer(1, sr * 2, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;

    // Subtle atmospheric archive sub-bass room tone (54 Hz + 81 Hz filtered hum)
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.055;
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 140;
    droneGain.connect(lpf);
    lpf.connect(master);
    this.droneGain = droneGain;

    for (const freq of [52, 78.5]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      osc.connect(droneGain);
      osc.start();
    }

    this.started = true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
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
    const pan = Math.max(-0.9, Math.min(0.9, relX / Math.max(2.0, dist)));
    const atten = Math.max(0.06, 1.0 / (1.0 + dist * dist * 0.045));
    return { pan, atten };
  }

  updateAmbient(dt: number, danger: number, monsterDist: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;

    if (this.droneGain) {
      this.droneGain.gain.setTargetAtTime(0.045 + danger * 0.075, this.ctx.currentTime, 0.15);
    }

    // Accelerating proximity heartbeat ("lub-dub") when monster is within 10m!
    if (monsterDist < 10.5) {
      const intensity = Math.max(0, Math.min(1, 1 - (monsterDist - 1.5) / 9.0));
      const period = 0.92 - intensity * 0.54; // 65 BPM -> 158 BPM
      this.heartbeatAccum += dt;
      if (this.heartbeatAccum >= period) {
        this.heartbeatAccum = 0;
        this.playHeartbeat(0.08 + intensity * 0.28);
      }
    } else {
      this.heartbeatAccum = 0;
    }
  }

  private playHeartbeat(vol: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [offset, f0, f1, v] of [[0, 68, 36, vol], [0.16, 58, 30, vol * 0.72]]) {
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

  playFootstep(sprinting: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = sprinting ? 290 + Math.random() * 80 : 185 + Math.random() * 55;
    bp.Q.value = 1.8;

    const g = this.ctx.createGain();
    const vol = sprinting ? 0.24 : 0.10;
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.10);
  }

  playFlashlightSmack(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    // Harsh metallic slap + hollow plastic rattle!
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1450;
    hp.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.55, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0, 0.12);

    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.08);
    og.gain.setValueAtTime(0.45, now);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.10);
  }

  playFlashlightDie(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.24);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  playFlagPistol(pop: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    // Crisp metallic click
    const click = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(pop ? 1900 : 1200, now);
    click.frequency.exponentialRampToValueAtTime(240, now + 0.035);
    cg.gain.setValueAtTime(0.32, now);
    cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    click.connect(cg);
    cg.connect(this.masterGain);
    click.start(now);
    click.stop(now + 0.045);

    if (pop) {
      // Comedic bouncy spring BOING!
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

    // Punchy festive POP!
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
    src.start(now, 0, 0.22);

    // Classic pathetic celebratory party-horn "PFFFRRRT-TOOOOT!"
    const horn = this.ctx.createOscillator();
    const horn2 = this.ctx.createOscillator();
    const hg = this.ctx.createGain();
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 1150;
    filt.Q.value = 3.2;

    horn.type = 'sawtooth';
    horn2.type = 'square';
    horn.frequency.setValueAtTime(392, now + 0.04); // G4
    horn.frequency.linearRampToValueAtTime(440, now + 0.18); // A4
    horn.frequency.linearRampToValueAtTime(375, now + 0.44);
    horn2.frequency.setValueAtTime(587, now + 0.04); // D5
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
    g.gain.linearRampToValueAtTime(0.45 * atten, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.30);

    osc.connect(filt);
    filt.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  playLibrarianShush(relX: number, dist: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const { pan, atten } = this.panFromRel(relX, dist);

    // Chilling formant-filtered white noise "SHHHHHHHHHH!"
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp1 = this.ctx.createBiquadFilter();
    bp1.type = 'bandpass';
    bp1.frequency.setValueAtTime(2750, now);
    bp1.frequency.linearRampToValueAtTime(2250, now + 0.82);
    bp1.Q.value = 3.6;

    const bp2 = this.ctx.createBiquadFilter();
    bp2.type = 'peaking';
    bp2.frequency.value = 4200;
    bp2.gain.value = 8;

    const g = this.ctx.createGain();
    const vol = Math.min(0.85, 0.75 * Math.max(0.28, atten));
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.07);
    g.gain.setValueAtTime(vol * 0.88, now + 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.88);

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = pan;

    src.connect(bp1);
    bp1.connect(bp2);
    bp2.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    src.start(now, 0, 0.92);
  }

  playGaryFreezeSting(dist: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const vol = Math.min(0.32, 0.08 + 0.25 / Math.max(1, dist * 0.25));
    // Tense discordant string stinger!
    for (const f of [220, 233.08, 466.16]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      g.gain.setValueAtTime(vol * 0.35, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.35);
    }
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
    // Huge concussive bass thump + flashbang tinnitus ring!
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
    src.start(now, 0, 1.0);
  }

  playFuseChime(install: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = install ? [330, 440, 659.25] : [523.25, 659.25];
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const t0 = now + i * 0.075;
      g.gain.setValueAtTime(0.24, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
  }

  playShutterOpen(): void {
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
    // Cheesy tinny lo-fi Bossa Nova / Elevator Hold-Music melody!
    const melody = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880.0, 698.46, 523.25, 659.25, 783.99, 987.77, 880.0, 783.99, 659.25, 587.33];
    this.holdMusicInterval = window.setInterval(() => {
      if (!this.ctx || !this.masterGain || this.muted) return;
      const { relX, dist } = getPhoneRel();
      const { pan, atten } = this.panFromRel(relX, dist);
      const now = this.ctx.currentTime;
      const freq = melody[this.holdStep % melody.length];
      this.holdStep++;

      const osc = this.ctx.createOscillator();
      // Telephone bandpass filter (300Hz..2600Hz) for hilarious tinny speakerphone vibe!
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
    this.stopHoldMusic();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
