import type { ActiveVoiceTransmission } from '../audio/archive-audio.ts';
import type { CutsceneFrameOutput } from '../render/cutscene-director.ts';
import { openOnArcade } from '../game/owa-bridge.ts';
import { REMIX } from '../remix.config.ts';
import type { InteractPrompt, WarrantyVoidSim } from '../sim/game-sim.ts';
import type { MonsterKind, WeaponId } from '../sim/types.ts';
import { EVIDENCE_TAPE_META, type VoiceLineId } from '../story/story-script.ts';

const WEAPON_META: Record<WeaponId, { slot: string; name: string; tag: string }> = {
  flag_pistol: {
    slot: '1',
    name: REMIX.weapons.flagPistolName,
    tag: REMIX.weapons.flagPistolText,
  },
  confetti_shotgun: {
    slot: '2',
    name: REMIX.weapons.confettiName,
    tag: REMIX.weapons.confettiText,
  },
  rubber_chicken: {
    slot: '3',
    name: REMIX.weapons.chickenName,
    tag: REMIX.weapons.chickenText,
  },
  dud_grenade: {
    slot: '4',
    name: REMIX.weapons.grenadeName,
    tag: REMIX.weapons.grenadeText,
  },
};

export interface HudCallbacks {
  onStartShift: (kind: MonsterKind, withIntro: boolean) => void;
  onResume: () => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onReturnTitle: () => void;
  onPlayOtherChapter: (nextKind: MonsterKind) => void;
  onSkipCutscene: () => void;
  onReplayTape: (voiceId: VoiceLineId) => void;
}

export class ContractorHud {
  readonly root: HTMLDivElement;

  private readonly hudEl: HTMLDivElement;
  private readonly fusePipsEl: HTMLDivElement;
  private readonly fuseTextEl: HTMLSpanElement;
  private readonly scoreTextEl: HTMLSpanElement;
  private readonly shiftLabelEl: HTMLSpanElement;
  private readonly objectiveHintEl: HTMLDivElement;
  private readonly mutePillEl: HTMLDivElement;

  private readonly interactEl: HTMLDivElement;
  private readonly captionEl: HTMLDivElement;
  private readonly bonusToastEl: HTMLDivElement;

  private readonly batteryPctEl: HTMLSpanElement;
  private readonly batteryFillEl: HTMLDivElement;
  private readonly smackAlertEl: HTMLDivElement;
  private readonly composureLabelEl: HTMLSpanElement;
  private readonly composurePctEl: HTMLSpanElement;
  private readonly composureFillEl: HTMLDivElement;
  private readonly noiseStateEl: HTMLSpanElement;
  private readonly noisePips: HTMLDivElement[];

  private readonly slotEls: Record<WeaponId, HTMLDivElement>;
  private readonly weaponNameEl: HTMLSpanElement;
  private readonly weaponExtraEl: HTMLSpanElement;
  private readonly weaponTagEl: HTMLDivElement;

  // Cinematic Letterbox, Chapter Card & Live Radio/Tape Comms HUD
  private readonly cinemaLayerEl: HTMLDivElement;
  private readonly lbTopEl: HTMLDivElement;
  private readonly lbBotEl: HTMLDivElement;
  private readonly chapterCardEl: HTMLDivElement;
  private readonly chapterKickerEl: HTMLDivElement;
  private readonly chapterTitleEl: HTMLDivElement;

  private readonly commsEl: HTMLDivElement;
  private readonly commsSpeakerEl: HTMLSpanElement;
  private readonly commsTitleEl: HTMLSpanElement;
  private readonly commsTextEl: HTMLDivElement;
  private readonly commsProgressFillEl: HTMLDivElement;
  private readonly commsBars: HTMLDivElement[];

  private readonly titleOverlay: HTMLDivElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly shiftLibBtn: HTMLButtonElement;
  private readonly shiftGaryBtn: HTMLButtonElement;
  private readonly introToggleBtn: HTMLButtonElement;

  private readonly pauseOverlay: HTMLDivElement;
  private readonly codexListEl: HTMLDivElement;
  private readonly endOverlay: HTMLDivElement;

  private selectedShift: MonsterKind = 'librarian';
  private playIntroCutscene = true;
  private captionTimer = 0;
  private toastTimer = 0;
  private lastModeRendered = '';
  private lastPipsKey = '';
  private lastPromptText = '';
  private lastWeaponRendered: WeaponId | '' = '';
  private lastCodexKey = '';

  constructor(container: HTMLElement, private readonly cb: HudCallbacks) {
    this.root = document.createElement('div');
    container.appendChild(this.root);

    this.root.innerHTML = `
      <div class="wv-hud hidden" id="wv-hud">
        <div class="wv-ticket">
          <div class="wv-ticket-header">
            <span>CONTRACTOR #409 // ARCHIVE</span>
            <span id="wv-shift-tag">${REMIX.librarian.hudName}</span>
          </div>
          <div class="wv-fuse-row">
            <span class="wv-fuse-label" id="wv-fuse-text">FUSES 0 / 5</span>
            <div class="wv-fuse-pips" id="wv-fuse-pips"></div>
          </div>
          <div class="wv-score-line">
            <span id="wv-tape-count">TAPES 0 / 4</span>
            <span id="wv-score-text">0 PTS</span>
          </div>
          <div class="wv-objective-hint" id="wv-obj-hint">Find 5 ceramic fuses for the Exit Breaker</div>
        </div>

        <div class="wv-util-strip">
          <div class="wv-pill" id="wv-mute-pill">[M] AUDIO ON</div>
          <div class="wv-pill">[P] PAUSE / CODEX</div>
          <div class="wv-pill">[R] RESTART</div>
        </div>

        <div class="wv-crosshair"></div>
        <div class="wv-interact hidden" id="wv-interact"></div>
        <div class="wv-bonus-toast hidden" id="wv-bonus-toast"></div>
        <div class="wv-caption hidden" id="wv-caption"></div>

        <div class="wv-gauges">
          <div class="wv-gauge-row">
            <div class="wv-gauge-top">
              <span>FLASHLIGHT BATTERY [F]</span>
              <span id="wv-bat-pct">100%</span>
            </div>
            <div class="wv-bar-track">
              <div class="wv-bar-fill battery" id="wv-bat-fill" style="width:100%"></div>
            </div>
          </div>
          <div class="wv-gauge-row">
            <div class="wv-gauge-top">
              <span id="wv-comp-label">COMPOSURE</span>
              <span id="wv-comp-pct">100%</span>
            </div>
            <div class="wv-bar-track">
              <div class="wv-bar-fill composure" id="wv-comp-fill" style="width:100%"></div>
            </div>
          </div>
          <div class="wv-smack-alert hidden" id="wv-smack-alert">PRESS [F] TO SMACK FLASHLIGHT!</div>
          <div class="wv-noise-row">
            <span class="wv-noise-label">SOUND: <span class="wv-noise-state" id="wv-noise-state">QUIET</span></span>
            <div class="wv-noise-bars" id="wv-noise-bars">
              <div class="wv-noise-pip"></div>
              <div class="wv-noise-pip"></div>
              <div class="wv-noise-pip"></div>
              <div class="wv-noise-pip"></div>
              <div class="wv-noise-pip"></div>
            </div>
          </div>
        </div>

        <div class="wv-weapon-card">
          <div class="wv-slots">
            <div class="wv-slot active" data-w="flag_pistol">1 FLAG</div>
            <div class="wv-slot" data-w="confetti_shotgun">2 CONF</div>
            <div class="wv-slot" data-w="rubber_chicken">3 CHKN</div>
            <div class="wv-slot" data-w="dud_grenade">4 DUD</div>
          </div>
          <div class="wv-weapon-name">
            <span id="wv-wname">${REMIX.weapons.flagPistolName}</span>
            <span id="wv-wextra">READY</span>
          </div>
          <div class="wv-weapon-tag" id="wv-wtag"></div>
        </div>
      </div>

      <!-- CINEMATIC CUTSCENE LETTERBOX & CHAPTER TITLE LAYER -->
      <div class="wv-cinema-layer hidden" id="wv-cinema-layer">
        <div class="wv-letterbox-top" id="wv-lb-top"></div>
        <div class="wv-letterbox-bottom" id="wv-lb-bot"></div>
        <div class="wv-chapter-card" id="wv-chapter-card">
          <div class="wv-chapter-kicker" id="wv-chapter-kicker">CHAPTER I // GRAND MUNICIPAL ARCHIVE</div>
          <div class="wv-chapter-title" id="wv-chapter-title">SECTION 4(B)</div>
          <div class="wv-chapter-rule"></div>
        </div>
        <button class="wv-skip-btn" id="wv-skip-cutscene" type="button">SKIP CUTSCENE [SPACE]</button>
      </div>

      <!-- LIVE WALKIE-TALKIE / DICTAPHONE VOICE COMMS BANNER -->
      <div class="wv-comms hidden" id="wv-comms">
        <div class="wv-comms-header">
          <div class="wv-comms-left">
            <span class="wv-comms-dot"></span>
            <span class="wv-comms-speaker" id="wv-comms-speaker">MARA // DISPATCH CH-04</span>
            <span class="wv-comms-title" id="wv-comms-title">SHIFT BRIEFING</span>
          </div>
          <div class="wv-comms-wave" id="wv-comms-wave">
            <div class="wv-comms-bar"></div>
            <div class="wv-comms-bar"></div>
            <div class="wv-comms-bar"></div>
            <div class="wv-comms-bar"></div>
            <div class="wv-comms-bar"></div>
            <div class="wv-comms-bar"></div>
            <div class="wv-comms-bar"></div>
          </div>
        </div>
        <div class="wv-comms-text" id="wv-comms-text"></div>
        <div class="wv-comms-progress"><div class="wv-comms-progress-fill" id="wv-comms-prog"></div></div>
      </div>

      <!-- TITLE OVERLAY -->
      <div class="wv-overlay title-layout" id="wv-title-overlay">
        <div class="wv-folder" style="max-width:540px;padding:20px 24px">
          <div class="wv-title-meta-row">
            <div class="wv-stamp" style="margin-bottom:0">DIRECTOR'S CUT · VOICED EDITION</div>
            <button class="wv-toggle-chip on" id="wv-intro-toggle" type="button">CINEMATIC INTRO: ON</button>
          </div>
          <div class="wv-title">${REMIX.title}</div>
          <div class="wv-subtitle">
            Midnight shift at the Grand Municipal Archive. Slot <b>5 ceramic fuses</b> into the South Breaker Panel,
            uncover <b>4 Archivist Evidence Tapes</b>, and survive with a kit of defective gear. <i>Read the fine print.</i>
          </div>

          <div class="wv-shift-grid">
            <button class="wv-shift-btn selected" id="wv-shift-lib" type="button">
              <div class="wv-shift-name">${REMIX.librarian.chapterName}</div>
              <div class="wv-shift-desc">${REMIX.librarian.chapterText}</div>
            </button>
            <button class="wv-shift-btn" id="wv-shift-gary" type="button">
              <div class="wv-shift-name">${REMIX.gary.chapterName}</div>
              <div class="wv-shift-desc">${REMIX.gary.chapterText}</div>
            </button>
          </div>

          <div class="wv-controls-box">
            <b>WASD</b> Move &nbsp;|&nbsp; <b>SHIFT</b> Sprint (Loud) &nbsp;|&nbsp; <b>C / CTRL</b> Tiptoe (Silent) &nbsp;|&nbsp; <b>MOUSE</b> Look<br/>
            <b>1–4 / WHEEL</b> Broken Kit &nbsp;|&nbsp; <b>CLICK</b> Use Tool &nbsp;|&nbsp; <b>F</b> Smack Flashlight &nbsp;|&nbsp; <b>E</b> Fuse / Tape / Phone
          </div>

          <div class="wv-btn-row">
            <button class="wv-primary-btn" id="play-btn" type="button" disabled>LOADING ARCHIVE...</button>
          </div>
        </div>
        <a class="wv-maker" id="wv-maker" href="https://mergestorm.ai/?utm_source=warranty-void&amp;utm_medium=game&amp;utm_campaign=built-by" target="_blank" rel="noopener">Built by Mergestorm</a>
      </div>

      <!-- PAUSE & ARCHIVE STORY CODEX OVERLAY -->
      <div class="wv-overlay hidden" id="wv-pause-overlay">
        <div class="wv-folder" style="max-width:600px">
          <div class="wv-stamp">UNPAID BREAK — ARCHIVE CODEX</div>
          <div class="wv-title" style="font-size:28px">SHIFT PAUSED</div>
          <div class="wv-codex-box">
            <div class="wv-codex-heading">ARCHIVIST ARTHUR VANCE — RECOVERED EVIDENCE TAPES</div>
            <div id="wv-codex-list"></div>
          </div>
          <div class="wv-contract-clause">
            <b>CONTRACT §4(b) — THE FINE PRINT:</b> All issued gear is provided AS-IS, WARRANTY VOID. Distraction noise
            is billed as "tactical leverage." Contractor waives all claims involving blind archivists, unblinking
            predecessors (#404), or expired surplus ordnance.
          </div>
          <div class="wv-controls-box" style="margin-top:8px;margin-bottom:12px">
            <b>WASD</b> Move &nbsp;|&nbsp; <b>SHIFT</b> Sprint &nbsp;|&nbsp; <b>C</b> Silent Crouch &nbsp;|&nbsp; <b>1–4</b> Broken Tools<br/>
            <b>F</b> Smack Flashlight &nbsp;|&nbsp; <b>E</b> Fuse / Evidence Tape / Support Phone &nbsp;|&nbsp; <b>M</b> Mute &nbsp;|&nbsp; <b>R</b> Retry
          </div>
          <div class="wv-btn-row">
            <button class="wv-primary-btn" id="wv-resume-btn" type="button">RESUME SHIFT</button>
            <button class="wv-secondary-btn" id="wv-pause-restart" type="button">RESTART [R]</button>
            <button class="wv-secondary-btn" id="wv-pause-title" type="button">TITLE SCREEN</button>
          </div>
        </div>
      </div>

      <!-- END / DEATH / INCIDENT REPORT OVERLAY -->
      <div class="wv-overlay hidden" id="wv-end-overlay"></div>
    `;

    this.hudEl = this.root.querySelector('#wv-hud')!;
    this.fusePipsEl = this.root.querySelector('#wv-fuse-pips')!;
    this.fuseTextEl = this.root.querySelector('#wv-fuse-text')!;
    this.scoreTextEl = this.root.querySelector('#wv-score-text')!;
    this.shiftLabelEl = this.root.querySelector('#wv-shift-tag')!;
    this.objectiveHintEl = this.root.querySelector('#wv-obj-hint')!;
    this.mutePillEl = this.root.querySelector('#wv-mute-pill')!;

    this.interactEl = this.root.querySelector('#wv-interact')!;
    this.captionEl = this.root.querySelector('#wv-caption')!;
    this.bonusToastEl = this.root.querySelector('#wv-bonus-toast')!;

    this.batteryPctEl = this.root.querySelector('#wv-bat-pct')!;
    this.batteryFillEl = this.root.querySelector('#wv-bat-fill')!;
    this.smackAlertEl = this.root.querySelector('#wv-smack-alert')!;
    this.composureLabelEl = this.root.querySelector('#wv-comp-label')!;
    this.composurePctEl = this.root.querySelector('#wv-comp-pct')!;
    this.composureFillEl = this.root.querySelector('#wv-comp-fill')!;
    this.noiseStateEl = this.root.querySelector('#wv-noise-state')!;
    this.noisePips = Array.from(this.root.querySelectorAll('#wv-noise-bars .wv-noise-pip'));

    this.slotEls = {
      flag_pistol: this.root.querySelector('[data-w="flag_pistol"]')!,
      confetti_shotgun: this.root.querySelector('[data-w="confetti_shotgun"]')!,
      rubber_chicken: this.root.querySelector('[data-w="rubber_chicken"]')!,
      dud_grenade: this.root.querySelector('[data-w="dud_grenade"]')!,
    };
    this.weaponNameEl = this.root.querySelector('#wv-wname')!;
    this.weaponExtraEl = this.root.querySelector('#wv-wextra')!;
    this.weaponTagEl = this.root.querySelector('#wv-wtag')!;

    this.cinemaLayerEl = this.root.querySelector('#wv-cinema-layer')!;
    this.lbTopEl = this.root.querySelector('#wv-lb-top')!;
    this.lbBotEl = this.root.querySelector('#wv-lb-bot')!;
    this.chapterCardEl = this.root.querySelector('#wv-chapter-card')!;
    this.chapterKickerEl = this.root.querySelector('#wv-chapter-kicker')!;
    this.chapterTitleEl = this.root.querySelector('#wv-chapter-title')!;

    this.commsEl = this.root.querySelector('#wv-comms')!;
    this.commsSpeakerEl = this.root.querySelector('#wv-comms-speaker')!;
    this.commsTitleEl = this.root.querySelector('#wv-comms-title')!;
    this.commsTextEl = this.root.querySelector('#wv-comms-text')!;
    this.commsProgressFillEl = this.root.querySelector('#wv-comms-prog')!;
    this.commsBars = Array.from(this.root.querySelectorAll('#wv-comms-wave .wv-comms-bar'));

    this.titleOverlay = this.root.querySelector('#wv-title-overlay')!;
    this.startBtn = this.root.querySelector('#play-btn')!;
    this.shiftLibBtn = this.root.querySelector('#wv-shift-lib')!;
    this.shiftGaryBtn = this.root.querySelector('#wv-shift-gary')!;
    this.introToggleBtn = this.root.querySelector('#wv-intro-toggle')!;
    this.pauseOverlay = this.root.querySelector('#wv-pause-overlay')!;
    this.codexListEl = this.root.querySelector('#wv-codex-list')!;
    this.endOverlay = this.root.querySelector('#wv-end-overlay')!;

    this.shiftLibBtn.addEventListener('click', () => this.selectShift('librarian'));
    this.shiftGaryBtn.addEventListener('click', () => this.selectShift('gary'));
    this.introToggleBtn.addEventListener('click', () => {
      this.playIntroCutscene = !this.playIntroCutscene;
      this.introToggleBtn.classList.toggle('on', this.playIntroCutscene);
      this.introToggleBtn.textContent = this.playIntroCutscene ? 'CINEMATIC INTRO: ON' : 'CINEMATIC INTRO: SKIP';
    });
    this.startBtn.addEventListener('click', () => this.cb.onStartShift(this.selectedShift, this.playIntroCutscene));
    const maker = this.root.querySelector<HTMLAnchorElement>('#wv-maker');
    maker?.addEventListener('click', (e) => {
      if (openOnArcade(maker.href)) e.preventDefault();
    });
    this.root.querySelector('#wv-skip-cutscene')!.addEventListener('click', () => this.cb.onSkipCutscene());
    this.root.querySelector('#wv-resume-btn')!.addEventListener('click', () => this.cb.onResume());
    this.root.querySelector('#wv-pause-restart')!.addEventListener('click', () => this.cb.onRestart());
    this.root.querySelector('#wv-pause-title')!.addEventListener('click', () => this.cb.onReturnTitle());
  }

  selectShift(kind: MonsterKind): void {
    this.selectedShift = kind;
    this.shiftLibBtn.classList.toggle('selected', kind === 'librarian');
    this.shiftGaryBtn.classList.toggle('selected', kind === 'gary');
  }

  setReady(ready: boolean, label?: string): void {
    this.startBtn.disabled = !ready;
    this.startBtn.textContent = ready ? 'BEGIN NIGHT SHIFT' : label || 'LOADING ARCHIVE...';
  }

  setMuted(muted: boolean): void {
    this.mutePillEl.textContent = muted ? '[M] MUTED' : '[M] AUDIO ON';
  }

  clearTransient(): void {
    this.captionTimer = 0;
    this.toastTimer = 0;
    this.captionEl.classList.add('hidden');
    this.bonusToastEl.classList.add('hidden');
  }

  showCaption(text: string, duration = 3.2): void {
    this.captionEl.textContent = text;
    this.captionEl.classList.remove('hidden');
    this.captionTimer = duration;
  }

  showBonusToast(text: string, duration = 2.6): void {
    this.bonusToastEl.textContent = text;
    this.bonusToastEl.classList.remove('hidden');
    this.toastTimer = duration;
  }

  update(
    sim: WarrantyVoidSim,
    prompt: InteractPrompt | null,
    dt: number,
    jumpscareActive = false,
    cutscene: CutsceneFrameOutput | null = null,
    transmission: ActiveVoiceTransmission | null = null,
  ): void {
    if (this.captionTimer > 0) {
      this.captionTimer -= dt;
      if (this.captionTimer <= 0) this.captionEl.classList.add('hidden');
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.bonusToastEl.classList.add('hidden');
    }

    const inCutscene = Boolean(cutscene && cutscene.active);
    const mode = sim.mode;
    const hideAllForScare = jumpscareActive;

    // 0A. Cinematic Letterbox Bars & AAA Chapter Title Cards
    this.cinemaLayerEl.classList.toggle('hidden', !inCutscene || hideAllForScare);
    if (inCutscene && cutscene && !hideAllForScare) {
      const lbScale = Math.max(0, Math.min(1, cutscene.letterbox));
      this.lbTopEl.style.transform = `scaleY(${lbScale})`;
      this.lbBotEl.style.transform = `scaleY(${lbScale})`;
      this.chapterCardEl.style.opacity = cutscene.chapterAlpha.toFixed(3);
      if (cutscene.chapterAlpha > 0.01) {
        this.chapterKickerEl.textContent = cutscene.chapterKicker;
        this.chapterTitleEl.textContent = cutscene.chapterTitle;
      }
    }

    // 0B. Live Walkie-Talkie Radio & Vintage Dictaphone Comms Banner
    const showComms = Boolean(transmission) && !hideAllForScare && mode !== 'title';
    this.commsEl.classList.toggle('hidden', !showComms);
    if (showComms && transmission) {
      this.commsEl.classList.toggle('tape', transmission.channel === 'tape');
      this.commsEl.classList.toggle('cutscene-pos', inCutscene);
      this.commsSpeakerEl.textContent = transmission.speaker;
      this.commsTitleEl.textContent = `// ${transmission.title}`;
      this.commsTextEl.textContent = `"${transmission.subtitle}"`;
      this.commsProgressFillEl.style.width = `${Math.round(transmission.progress * 100)}%`;

      const tWave = performance.now() * 0.014;
      for (let i = 0; i < this.commsBars.length; i++) {
        const shape = 0.55 + 0.45 * Math.sin(tWave + i * 1.15);
        const h = Math.max(3, Math.min(15, Math.round(3 + transmission.level * 12 * shape)));
        this.commsBars[i].style.height = `${h}px`;
      }
    }

    // Hide gameplay HUD during jumpscare OR active cutscene
    this.hudEl.classList.toggle('hidden', hideAllForScare || inCutscene || mode !== 'playing');
    this.titleOverlay.classList.toggle('hidden', mode !== 'title');
    this.pauseOverlay.classList.toggle('hidden', mode !== 'paused');

    if (mode === 'paused') {
      this.renderCodex(sim);
    }

    // Wait for Escape Epilogue Cutscene to finish before presenting the Victory Dossier!
    if ((mode === 'dead' || mode === 'won') && !hideAllForScare && !inCutscene) {
      if (this.lastModeRendered !== mode) {
        this.renderEndScreen(sim);
      }
      this.endOverlay.classList.remove('hidden');
      this.lastModeRendered = mode;
    } else {
      this.endOverlay.classList.add('hidden');
      if (!hideAllForScare && !inCutscene) {
        this.lastModeRendered = mode;
      }
    }

    if (mode !== 'playing' || hideAllForScare || inCutscene) return;

    // Hide minor caption bar whenever full voiced Comms banner is visible so there is ZERO overlap
    if (showComms) {
      this.captionEl.classList.add('hidden');
    }

    // 1. Fuses, Evidence Tapes & Score Ticket (diffed -> ZERO DOM thrashing at 60fps!)
    const inst = sim.stats.fusesInstalled;
    const held = sim.player.fusesHeld;
    const cards = sim.stats.cardsCollected;
    const pipsKey = `${inst}:${held}:${cards}:${sim.shutterOpen ? 1 : 0}:${sim.stats.score}:${sim.monsterKind}`;
    if (pipsKey !== this.lastPipsKey) {
      this.lastPipsKey = pipsKey;
      this.shiftLabelEl.textContent = REMIX[sim.monsterKind].hudName;
      this.fuseTextEl.textContent = held > 0 ? `FUSES ${inst}/5 (+${held} HELD)` : `FUSES ${inst} / 5`;
      this.scoreTextEl.textContent = `${sim.stats.score.toLocaleString()} PTS`;
      const tapeEl = this.root.querySelector('#wv-tape-count');
      if (tapeEl) tapeEl.textContent = `TAPES ${cards} / 4`;

      let pipsHtml = '';
      for (let i = 0; i < 5; i++) {
        const cls = i < inst ? 'installed' : i < inst + held ? 'held' : '';
        pipsHtml += `<div class="wv-pip ${cls}"></div>`;
      }
      this.fusePipsEl.innerHTML = pipsHtml;

      if (sim.shutterOpen) {
        this.objectiveHintEl.style.color = '#146e38';
      } else if (held > 0) {
        this.objectiveHintEl.textContent = `Slot ${held} fuse${held > 1 ? 's' : ''} into the South Exit Breaker Panel`;
        this.objectiveHintEl.style.color = '#8a4c00';
      } else {
        this.objectiveHintEl.textContent = `Find ${5 - inst} ceramic fuse${5 - inst === 1 ? '' : 's'} & uncover Archive Tapes`;
        this.objectiveHintEl.style.color = '#821818';
      }
    }

    // Live Exit Shutter directional bearing during breach escape climax!
    if (sim.shutterOpen) {
      const dx = sim.layout.exitShutter.x - sim.player.x;
      const dz = sim.layout.exitShutter.z - sim.player.z;
      const distM = Math.max(1, Math.round(Math.hypot(dx, dz)));
      // Forward vector is (-sin(yaw), -cos(yaw)); right vector is (cos(yaw), -sin(yaw))
      const fx = -Math.sin(sim.player.yaw);
      const fz = -Math.cos(sim.player.yaw);
      const rx = Math.cos(sim.player.yaw);
      const rz = -Math.sin(sim.player.yaw);
      const len = Math.max(0.01, Math.hypot(dx, dz));
      const dotF = (dx * fx + dz * fz) / len;
      const dotR = (dx * rx + dz * rz) / len;
      const dirLabel =
        dotF > 0.65
          ? '▲ EXIT AHEAD'
          : dotF < -0.65
            ? '▼ EXIT BEHIND'
            : dotR > 0
              ? '► EXIT RIGHT'
              : '◄ EXIT LEFT';
      this.objectiveHintEl.textContent = `${dirLabel} — SOUTH SHUTTER (${distM}m)`;
    }

    // 2. Diegetic Interaction Prompt (diffed!)
    const nextPrompt = prompt ? prompt.label : '';
    if (nextPrompt !== this.lastPromptText) {
      this.lastPromptText = nextPrompt;
      if (nextPrompt) {
        this.interactEl.textContent = nextPrompt;
        this.interactEl.classList.remove('hidden');
      } else {
        this.interactEl.classList.add('hidden');
      }
    }

    // 3. Battery & Composure Gauges
    const batPct = Math.round((sim.player.flashlightBattery / sim.player.flashlightMaxBattery) * 100);
    this.batteryPctEl.textContent = sim.player.flashlightOn ? `${batPct}%` : 'DEAD';
    this.batteryFillEl.style.width = `${batPct}%`;
    const critical = !sim.player.flashlightOn || sim.player.flashlightBattery <= 4.0;
    this.batteryFillEl.classList.toggle('critical', critical);
    this.smackAlertEl.classList.toggle('hidden', !critical);

    this.composureLabelEl.textContent = sim.monsterKind === 'gary' ? 'EYE BLINK METER' : 'NERVE';
    const compPct = Math.round(sim.player.composure * 100);
    this.composurePctEl.textContent = `${compPct}%`;
    this.composureFillEl.style.width = `${compPct}%`;

    // 3B. Live Acoustic Signature / Stealth Noise Risk Meter!
    let recentMaxRadius = 0;
    for (let i = sim.recentNoises.length - 1; i >= 0; i--) {
      const n = sim.recentNoises[i];
      if (sim.time - n.time <= 1.25) {
        if (n.radius > recentMaxRadius) recentMaxRadius = n.radius;
      } else {
        break;
      }
    }
    let noiseLevel = 0;
    let noiseText = sim.player.crouching ? 'SILENT (CROUCH)' : 'QUIET';
    let noiseCls = '';
    if (recentMaxRadius >= 12.5 || (sim.player.sprinting && sim.player.speed > 1.2)) {
      noiseLevel = 5;
      noiseText = REMIX.loudText;
      noiseCls = 'loud';
    } else if (recentMaxRadius >= 5.0 || (!sim.player.crouching && sim.player.speed > 0.6)) {
      noiseLevel = 3;
      noiseText = 'FOOTSTEPS';
      noiseCls = 'audible';
    } else if (sim.player.crouching) {
      noiseLevel = 1;
    }
    this.noiseStateEl.textContent = noiseText;
    this.noiseStateEl.className = `wv-noise-state ${noiseCls}`.trim();
    for (let i = 0; i < this.noisePips.length; i++) {
      const pip = this.noisePips[i];
      const active = i < noiseLevel;
      pip.style.height = active ? `${4 + i * 1.8}px` : '3px';
      pip.className = `wv-noise-pip${active ? (noiseCls === 'loud' ? ' on-loud' : noiseCls === 'audible' ? ' on-audible' : ' on-silent') : ''}`;
    }

    // 4. Equipped Weapon Card
    const w = sim.player.equippedWeapon;
    if (w !== this.lastWeaponRendered) {
      this.lastWeaponRendered = w;
      for (const [id, el] of Object.entries(this.slotEls) as Array<[WeaponId, HTMLDivElement]>) {
        el.classList.toggle('active', id === w);
      }
      const meta = WEAPON_META[w];
      this.weaponNameEl.textContent = meta.name;
      this.weaponTagEl.textContent = meta.tag;
    }
    if (w === 'flag_pistol') {
      this.weaponExtraEl.textContent = sim.player.flagExtended ? 'WIND BACK IN' : 'LOADED?';
    } else if (w === 'confetti_shotgun') {
      this.weaponExtraEl.textContent = sim.player.weaponCooldown > 0 ? 'REPACKING' : 'FESTIVE';
    } else if (w === 'rubber_chicken') {
      this.weaponExtraEl.textContent = sim.player.hasChicken ? '1 IN HAND' : 'THROWN [E]';
    } else {
      this.weaponExtraEl.textContent = `×${sim.player.grenadeAmmo} SURPLUS`;
    }
  }

  private renderCodex(sim: WarrantyVoidSim): void {
    const key = sim.warrantyCards.map((c) => (c.collected ? '1' : '0')).join('');
    if (key === this.lastCodexKey) return;
    this.lastCodexKey = key;

    this.codexListEl.innerHTML = sim.warrantyCards
      .map((c) => {
        const meta = EVIDENCE_TAPE_META[c.id];
        if (!meta) return '';
        if (!c.collected) {
          return `<div class="wv-codex-item locked"><span>${meta.tapeNum} — UNDISCOVERED (${meta.location})</span><span>LOCKED</span></div>`;
        }
        return `
          <div class="wv-codex-item">
            <div>
              <b>${meta.tapeNum}: ${meta.title}</b><br/>
              <span style="opacity:0.82">${meta.lessonSummary}</span>
            </div>
            <button class="wv-codex-play-btn" data-replay="${meta.voiceId}" type="button">PLAY</button>
          </div>
        `;
      })
      .join('');

    this.codexListEl.querySelectorAll<HTMLButtonElement>('[data-replay]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vid = btn.dataset.replay as VoiceLineId | undefined;
        if (vid) this.cb.onReplayTape(vid);
      });
    });
  }

  private renderEndScreen(sim: WarrantyVoidSim): void {
    const mins = Math.floor(sim.stats.elapsedSec / 60);
    const secs = Math.floor(sim.stats.elapsedSec % 60);
    const timeStr = `${mins}:${String(secs).padStart(2, '0')}`;

    if (sim.mode === 'dead') {
      this.endOverlay.innerHTML = `
        <div class="wv-folder death">
          <div class="wv-stamp">WORKERS COMP CLAIM DENIED</div>
          <div class="wv-title" style="color:#e63b33">CONTRACT VOIDED</div>
          <div class="wv-cause-banner">CAUSE OF DEATH: ${sim.stats.causeOfDeath}</div>
          <div class="wv-subtitle">
            Standard contractor liability waiver §4(b) voids all claims involving defective novelty gear or haunted archives.
            <i>Tip: Broken tools are distractions, not weapons — use confetti, rubber chicken, and the reception hold-music phone!</i>
          </div>
          <table class="wv-report-table">
            <tr><td>Assigned Hazard</td><td>${REMIX[sim.monsterKind].reportName}</td></tr>
            <tr><td>Fuses Installed</td><td>${sim.stats.fusesInstalled} / 5 (${sim.stats.fusesCollected} found)</td></tr>
            <tr><td>Evidence Tapes Recovered</td><td>${sim.stats.cardsCollected} / 4</td></tr>
            <tr><td>Successful Decoys</td><td>${sim.stats.successfulDecoys}</td></tr>
            <tr><td>Time on Site</td><td>${timeStr}</td></tr>
            <tr class="wv-total-row"><td>POSTHUMOUS PAYOUT</td><td>${sim.stats.score.toLocaleString()} PTS</td></tr>
          </table>
          <div class="wv-btn-row">
            <button class="wv-primary-btn" id="wv-retry-btn" type="button">CLOCK BACK IN [R]</button>
            <button class="wv-secondary-btn" id="wv-end-title-btn" type="button">SWITCH CHAPTER</button>
          </div>
        </div>
      `;
    } else {
      const zeroSmack = sim.stats.flashlightSmacks === 0 ? '+500 PTS' : '0 PTS';
      const unlockedLessons = sim.warrantyCards
        .filter((c) => c.collected && EVIDENCE_TAPE_META[c.id])
        .map((c) => {
          const m = EVIDENCE_TAPE_META[c.id];
          return `<div>• <b>${m.lessonTitle}:</b> ${m.lessonSummary}</div>`;
        })
        .join('');

      this.endOverlay.innerHTML = `
        <div class="wv-folder" style="max-width:640px">
          <div class="wv-stamp green">FORM 1099-B — PAID IN FULL</div>
          <div class="wv-title" style="font-size:30px">CONTRACTOR INCIDENT REPORT</div>
          <div class="wv-lesson-seal">
            <div class="wv-lesson-seal-tag">THE FINE PRINT DECODED — ARCHIVE LESSON UNLOCKED</div>
            <div class="wv-lesson-seal-quote">
              "Read what you sign — and stop waiting for perfect tools. Composure, awareness, and creative mastery of a flawed kit beat blind obedience every time."
            </div>
            ${unlockedLessons ? `<div class="wv-lesson-list">${unlockedLessons}</div>` : ''}
          </div>
          <table class="wv-report-table">
            <tr><td>Containment Target</td><td>${REMIX[sim.monsterKind].reportName}</td></tr>
            <tr><td>Fuses Installed</td><td>5 / 5</td></tr>
            <tr><td>Evidence Tapes Recovered</td><td>${sim.stats.cardsCollected} / 4</td></tr>
            <tr><td>Successful Decoy Lures</td><td>${sim.stats.successfulDecoys}</td></tr>
            <tr><td>Zero-Smack Bonus</td><td>${sim.stats.flashlightSmacks} smacks (${zeroSmack})</td></tr>
            <tr><td>Escape Time</td><td>${timeStr}</td></tr>
            <tr class="wv-total-row"><td>TOTAL CONTRACTOR SCORE</td><td>${sim.stats.score.toLocaleString()} PTS</td></tr>
          </table>
          <div class="wv-btn-row">
            <button class="wv-primary-btn" id="wv-retry-btn" type="button" style="background:#166e39;border-color:#0b3b1e;box-shadow:0 4px 0 #0b3b1e">PLAY AGAIN [R]</button>
            <button class="wv-secondary-btn" id="wv-end-title-btn" type="button">TRY CHAPTER ${sim.monsterKind === 'librarian' ? `II (${REMIX.gary.shortName})` : `I (${REMIX.librarian.shortName})`}</button>
          </div>
        </div>
      `;
    }

    this.endOverlay.querySelector('#wv-retry-btn')!.addEventListener('click', () => this.cb.onRestart());
    this.endOverlay.querySelector('#wv-end-title-btn')!.addEventListener('click', () => {
      if (sim.mode === 'won') {
        const nextKind: MonsterKind = sim.monsterKind === 'librarian' ? 'gary' : 'librarian';
        this.cb.onPlayOtherChapter(nextKind);
      } else {
        this.cb.onReturnTitle();
      }
    });
  }
}
