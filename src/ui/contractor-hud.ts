import type { InteractPrompt, WarrantyVoidSim } from '../sim/game-sim.ts';
import type { MonsterKind, WeaponId } from '../sim/types.ts';

const WEAPON_META: Record<WeaponId, { slot: string; name: string; tag: string }> = {
  flag_pistol: {
    slot: '1',
    name: 'FLAG PISTOL MK-IV',
    tag: 'Model 01 — Clicks loud. Pops red "BANG!" cloth. Not rated for undead or Tuesdays.',
  },
  confetti_shotgun: {
    slot: '2',
    name: 'CONFETTI SHOTGUN',
    tag: 'Model 02 — 12-ga party deterrence. Mesmerizes hostiles. Sweep-up not covered.',
  },
  rubber_chicken: {
    slot: '3',
    name: 'TACTICAL CHICKEN',
    tag: 'Model 03 — Throw to bounce & squawk down halls. Press [E] to retrieve.',
  },
  dud_grenade: {
    slot: '4',
    name: 'SURPLUS DUD GRENADE',
    tag: 'Model 04 — Does nothing... then detonates 35–48s later. Do not forget where.',
  },
};

export interface HudCallbacks {
  onStartShift: (kind: MonsterKind) => void;
  onResume: () => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onReturnTitle: () => void;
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

  private readonly slotEls: Record<WeaponId, HTMLDivElement>;
  private readonly weaponNameEl: HTMLSpanElement;
  private readonly weaponExtraEl: HTMLSpanElement;
  private readonly weaponTagEl: HTMLDivElement;

  private readonly titleOverlay: HTMLDivElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly shiftLibBtn: HTMLButtonElement;
  private readonly shiftGaryBtn: HTMLButtonElement;

  private readonly pauseOverlay: HTMLDivElement;
  private readonly endOverlay: HTMLDivElement;

  private selectedShift: MonsterKind = 'librarian';
  private captionTimer = 0;
  private toastTimer = 0;
  private lastModeRendered = '';
  private lastPipsKey = '';
  private lastPromptText = '';
  private lastWeaponRendered: WeaponId | '' = '';

  constructor(container: HTMLElement, private readonly cb: HudCallbacks) {
    this.root = document.createElement('div');
    container.appendChild(this.root);

    this.root.innerHTML = `
      <div class="wv-hud hidden" id="wv-hud">
        <div class="wv-ticket">
          <div class="wv-ticket-header">
            <span>DISPATCH #09 — ARCHIVE WING</span>
            <span id="wv-shift-tag">LIBRARIAN</span>
          </div>
          <div class="wv-fuse-row">
            <span class="wv-fuse-label" id="wv-fuse-text">FUSES 0 / 5</span>
            <div class="wv-fuse-pips" id="wv-fuse-pips"></div>
          </div>
          <div class="wv-score-line">
            <span>SHIFT PAYOUT</span>
            <span id="wv-score-text">0 PTS</span>
          </div>
          <div class="wv-objective-hint" id="wv-obj-hint">Find 5 ceramic fuses for the Exit Breaker</div>
        </div>

        <div class="wv-util-strip">
          <div class="wv-pill" id="wv-mute-pill">[M] AUDIO ON</div>
          <div class="wv-pill">[P] PAUSE</div>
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
        </div>

        <div class="wv-weapon-card">
          <div class="wv-slots">
            <div class="wv-slot active" data-w="flag_pistol">1 FLAG</div>
            <div class="wv-slot" data-w="confetti_shotgun">2 CONF</div>
            <div class="wv-slot" data-w="rubber_chicken">3 CHKN</div>
            <div class="wv-slot" data-w="dud_grenade">4 DUD</div>
          </div>
          <div class="wv-weapon-name">
            <span id="wv-wname">FLAG PISTOL MK-IV</span>
            <span id="wv-wextra">READY</span>
          </div>
          <div class="wv-weapon-tag" id="wv-wtag"></div>
        </div>
      </div>

      <!-- TITLE OVERLAY -->
      <div class="wv-overlay title-layout" id="wv-title-overlay">
        <div class="wv-folder" style="max-width:520px;padding:20px 24px">
          <div class="wv-stamp">MARGIN REMOVAL CO. — NO REFUNDS</div>
          <div class="wv-title">WARRANTY VOID</div>
          <div class="wv-subtitle">
            Night shift at the Grand Municipal Archive. Install <b>5 ceramic fuses</b> into the South Exit Shutter Breaker Panel and escape.
            Every contractor weapon you were issued is defective — use their failures on purpose.
          </div>

          <div class="wv-shift-grid">
            <button class="wv-shift-btn selected" id="wv-shift-lib" type="button">
              <div class="wv-shift-name">SHIFT 1: THE LIBRARIAN</div>
              <div class="wv-shift-desc">Blind archive phantom. Hunts any noise, stops to SHUSH first, hypnotized by confetti &amp; elevator hold music.</div>
            </button>
            <button class="wv-shift-btn" id="wv-shift-gary" type="button">
              <div class="wv-shift-name">SHIFT 2: GARY "THE WALKER"</div>
              <div class="wv-shift-desc">Moves ONLY while unobserved or during involuntary blinks. Freezes in ridiculous poses when caught in your beam.</div>
            </button>
          </div>

          <div class="wv-controls-box">
            <b>WASD</b> Move &nbsp;|&nbsp; <b>SHIFT</b> Sprint (Loud) &nbsp;|&nbsp; <b>C / CTRL</b> Tiptoe (Silent) &nbsp;|&nbsp; <b>MOUSE</b> Look<br/>
            <b>1–4 / WHEEL</b> Broken Tools &nbsp;|&nbsp; <b>CLICK</b> Use Tool &nbsp;|&nbsp; <b>F</b> Smack Flashlight &nbsp;|&nbsp; <b>E</b> Interact / Phone / Fuse
          </div>

          <div class="wv-btn-row">
            <button class="wv-primary-btn" id="play-btn" type="button" disabled>LOADING ARCHIVE...</button>
          </div>
        </div>
      </div>

      <!-- PAUSE OVERLAY -->
      <div class="wv-overlay hidden" id="wv-pause-overlay">
        <div class="wv-folder">
          <div class="wv-stamp">UNPAID BREAK — CLOCK PAUSED</div>
          <div class="wv-title" style="font-size:30px">SHIFT PAUSED</div>
          <div class="wv-controls-box" style="margin-top:12px">
            <b>WASD</b> Move &nbsp;|&nbsp; <b>SHIFT</b> Sprint (Loud) &nbsp;|&nbsp; <b>C / CTRL</b> Silent Crouch<br/>
            <b>1</b> Flag Pistol &nbsp;|&nbsp; <b>2</b> Confetti Shotgun &nbsp;|&nbsp; <b>3</b> Rubber Chicken &nbsp;|&nbsp; <b>4</b> Dud Grenade<br/>
            <b>F</b> Smack Flashlight &nbsp;|&nbsp; <b>E</b> Grab Fuse / Breaker / Support Phone &nbsp;|&nbsp; <b>M</b> Mute &nbsp;|&nbsp; <b>R</b> Retry
          </div>
          <div class="wv-btn-row">
            <button class="wv-primary-btn" id="wv-resume-btn" type="button">RESUME SHIFT</button>
            <button class="wv-secondary-btn" id="wv-pause-restart" type="button">RESTART [R]</button>
            <button class="wv-secondary-btn" id="wv-pause-title" type="button">SWITCH SHIFT</button>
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

    this.slotEls = {
      flag_pistol: this.root.querySelector('[data-w="flag_pistol"]')!,
      confetti_shotgun: this.root.querySelector('[data-w="confetti_shotgun"]')!,
      rubber_chicken: this.root.querySelector('[data-w="rubber_chicken"]')!,
      dud_grenade: this.root.querySelector('[data-w="dud_grenade"]')!,
    };
    this.weaponNameEl = this.root.querySelector('#wv-wname')!;
    this.weaponExtraEl = this.root.querySelector('#wv-wextra')!;
    this.weaponTagEl = this.root.querySelector('#wv-wtag')!;

    this.titleOverlay = this.root.querySelector('#wv-title-overlay')!;
    this.startBtn = this.root.querySelector('#play-btn')!;
    this.shiftLibBtn = this.root.querySelector('#wv-shift-lib')!;
    this.shiftGaryBtn = this.root.querySelector('#wv-shift-gary')!;
    this.pauseOverlay = this.root.querySelector('#wv-pause-overlay')!;
    this.endOverlay = this.root.querySelector('#wv-end-overlay')!;

    this.shiftLibBtn.addEventListener('click', () => this.selectShift('librarian'));
    this.shiftGaryBtn.addEventListener('click', () => this.selectShift('gary'));
    this.startBtn.addEventListener('click', () => this.cb.onStartShift(this.selectedShift));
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
    this.startBtn.textContent = ready ? 'CLOCK IN & ENTER ARCHIVE' : label || 'LOADING ARCHIVE...';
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

  update(sim: WarrantyVoidSim, prompt: InteractPrompt | null, dt: number, jumpscareActive = false): void {
    if (this.captionTimer > 0) {
      this.captionTimer -= dt;
      if (this.captionTimer <= 0) this.captionEl.classList.add('hidden');
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.bonusToastEl.classList.add('hidden');
    }

    const mode = sim.mode;
    const hideAllForScare = jumpscareActive;
    this.hudEl.classList.toggle('hidden', hideAllForScare || mode !== 'playing');
    this.titleOverlay.classList.toggle('hidden', mode !== 'title');
    this.pauseOverlay.classList.toggle('hidden', mode !== 'paused');

    if ((mode === 'dead' || mode === 'won') && !hideAllForScare) {
      if (this.lastModeRendered !== mode) {
        this.renderEndScreen(sim);
      }
      this.endOverlay.classList.remove('hidden');
      this.lastModeRendered = mode;
    } else {
      this.endOverlay.classList.add('hidden');
      if (!hideAllForScare) {
        this.lastModeRendered = mode;
      }
    }

    if (mode !== 'playing' || hideAllForScare) return;

    // 1. Fuses & Score Ticket (diffed so ZERO DOM thrashing at 60fps!)
    const inst = sim.stats.fusesInstalled;
    const held = sim.player.fusesHeld;
    const pipsKey = `${inst}:${held}:${sim.shutterOpen ? 1 : 0}:${sim.stats.score}:${sim.monsterKind}`;
    if (pipsKey !== this.lastPipsKey) {
      this.lastPipsKey = pipsKey;
      this.shiftLabelEl.textContent = sim.monsterKind === 'librarian' ? 'THE LIBRARIAN' : 'GARY (WALKER)';
      this.fuseTextEl.textContent = held > 0 ? `FUSES ${inst}/5 (+${held} HELD)` : `FUSES ${inst} / 5`;
      this.scoreTextEl.textContent = `${sim.stats.score.toLocaleString()} PTS`;

      let pipsHtml = '';
      for (let i = 0; i < 5; i++) {
        const cls = i < inst ? 'installed' : i < inst + held ? 'held' : '';
        pipsHtml += `<div class="wv-pip ${cls}"></div>`;
      }
      this.fusePipsEl.innerHTML = pipsHtml;

      if (sim.shutterOpen) {
        this.objectiveHintEl.textContent = 'SHUTTER RISING — GET OUT THROUGH THE SOUTH EXIT!';
        this.objectiveHintEl.style.color = '#146e38';
      } else if (held > 0) {
        this.objectiveHintEl.textContent = `Slot ${held} fuse${held > 1 ? 's' : ''} into the South Exit Breaker Panel`;
        this.objectiveHintEl.style.color = '#8a4c00';
      } else {
        this.objectiveHintEl.textContent = `Find ${5 - inst} ceramic fuse${5 - inst === 1 ? '' : 's'} in the dark Archive`;
        this.objectiveHintEl.style.color = '#821818';
      }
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

  private renderEndScreen(sim: WarrantyVoidSim): void {
    const mins = Math.floor(sim.stats.elapsedSec / 60);
    const secs = Math.floor(sim.stats.elapsedSec % 60);
    const timeStr = `${mins}:${String(secs).padStart(2, '0')}`;

    if (sim.mode === 'dead') {
      this.endOverlay.innerHTML = `
        <div class="wv-folder death">
          <div class="wv-stamp">WORKERS COMP CLAIM DENIED</div>
          <div class="wv-title" style="color:#e63b33">SHIFT TERMINATED</div>
          <div class="wv-cause-banner">CAUSE OF DEATH: ${sim.stats.causeOfDeath}</div>
          <div class="wv-subtitle">
            Standard contractor liability waiver §4(b) voids all medical claims involving defective novelty weaponry or haunted municipal archives.
          </div>
          <table class="wv-report-table">
            <tr><td>Assigned Hazard</td><td>${sim.monsterKind === 'librarian' ? 'The Librarian' : 'Gary "The Walker"'}</td></tr>
            <tr><td>Fuses Installed</td><td>${sim.stats.fusesInstalled} / 5 (${sim.stats.fusesCollected} found)</td></tr>
            <tr><td>Broken Weapons "Discharged"</td><td>${sim.stats.weaponsFired}</td></tr>
            <tr><td>Successful Decoys</td><td>${sim.stats.successfulDecoys}</td></tr>
            <tr><td>Time on Site</td><td>${timeStr}</td></tr>
            <tr class="wv-total-row"><td>POSTHUMOUS PAYOUT</td><td>${sim.stats.score.toLocaleString()} PTS</td></tr>
          </table>
          <div class="wv-btn-row">
            <button class="wv-primary-btn" id="wv-retry-btn" type="button">CLOCK BACK IN [R]</button>
            <button class="wv-secondary-btn" id="wv-end-title-btn" type="button">SWITCH SHIFT</button>
          </div>
        </div>
      `;
    } else {
      const zeroSmack = sim.stats.flashlightSmacks === 0 ? '+500 PTS' : '0 PTS';
      this.endOverlay.innerHTML = `
        <div class="wv-folder">
          <div class="wv-stamp green">FORM 1099-B — PAID IN FULL</div>
          <div class="wv-title" style="font-size:32px">CONTRACTOR INCIDENT REPORT</div>
          <div class="wv-subtitle">
            Exit Shutter successfully powered and Archive wing sealed. Please return all remaining rubber chickens to Dispatch by 08:00.
          </div>
          <table class="wv-report-table">
            <tr><td>Containment Target</td><td>${sim.monsterKind === 'librarian' ? 'The Librarian' : 'Gary "The Walker"'}</td></tr>
            <tr><td>Fuses Installed</td><td>5 / 5</td></tr>
            <tr><td>Broken Weapons "Discharged"</td><td>${sim.stats.weaponsFired}</td></tr>
            <tr><td>Successful Decoy Lures</td><td>${sim.stats.successfulDecoys}</td></tr>
            <tr><td>Flashlight Smacks (Zero-Smack Bonus)</td><td>${sim.stats.flashlightSmacks} (${zeroSmack})</td></tr>
            <tr><td>Warranty Cards Audited</td><td>${sim.stats.cardsCollected} / 4</td></tr>
            <tr><td>Involuntary Screams</td><td>${sim.stats.screams}</td></tr>
            <tr><td>Escape Time</td><td>${timeStr}</td></tr>
            <tr class="wv-total-row"><td>TOTAL CONTRACTOR SCORE</td><td>${sim.stats.score.toLocaleString()} PTS</td></tr>
          </table>
          <div class="wv-btn-row">
            <button class="wv-primary-btn" id="wv-retry-btn" type="button" style="background:#166e39;border-color:#0b3b1e;box-shadow:0 4px 0 #0b3b1e">PLAY AGAIN [R]</button>
            <button class="wv-secondary-btn" id="wv-end-title-btn" type="button">TRY OTHER SHIFT</button>
          </div>
        </div>
      `;
    }

    this.endOverlay.querySelector('#wv-retry-btn')!.addEventListener('click', () => this.cb.onRestart());
    this.endOverlay.querySelector('#wv-end-title-btn')!.addEventListener('click', () => this.cb.onReturnTitle());
  }
}
