export const STICK_SPRINT_THRESHOLD = 0.82;
export const STICK_DEADZONE = 0.08;
export const TOUCH_LOOK_SENSITIVITY = 0.0058;
export const MAX_LOOK_PITCH = 1.34;
export const CUTSCENE_TAP_MAX_MOVE_PX = 18;
export const DEFAULT_STICK_MAX_RADIUS = 48;

export interface TouchEnv {
  readonly matchMedia?: ((query: string) => { readonly matches: boolean }) | undefined;
}

export interface TouchMoveState {
  readonly forward: number;
  readonly right: number;
  readonly sprint: boolean;
  readonly crouch: boolean;
}

export interface TouchLookDelta {
  readonly yawDelta: number;
  readonly pitchDelta: number;
}

export interface StickVectorResult {
  readonly forward: number;
  readonly right: number;
  readonly sprint: boolean;
  readonly knobX: number;
  readonly knobY: number;
}

export interface TouchControlsCallbacks {
  readonly onInteract: () => void;
  readonly onFlashlight: () => void;
  readonly onUseItem: () => void;
  readonly onPause: () => void;
  readonly onSkipCutscene?: () => void;
  readonly isCutsceneActive?: () => boolean;
  readonly onTouchActivity?: () => void;
}

export interface TouchControlsOptions {
  readonly lookSensitivity?: number;
  readonly stickMaxRadius?: number;
  readonly documentRef?: Document;
  readonly windowRef?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

interface TouchPointLike {
  readonly identifier: number;
  readonly clientX: number;
  readonly clientY: number;
}

interface TouchEventLike extends Event {
  readonly changedTouches?: ArrayLike<TouchPointLike>;
  readonly touches?: ArrayLike<TouchPointLike>;
}

/**
 * Returns true only on touch-first / coarse-pointer devices without hover capability.
 * Leaves desktop mice, trackpads, and fine-pointer touch laptops completely untouched.
 */
export function isTouchFirstDevice(env?: TouchEnv): boolean {
  const matchMedia =
    env && 'matchMedia' in env
      ? env.matchMedia
      : typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? (q: string) => window.matchMedia(q)
        : undefined;
  if (typeof matchMedia !== 'function') return false;
  return Boolean(matchMedia('(hover: none) and (pointer: coarse)').matches);
}

/**
 * Clamps first-person look pitch to the safe vertical range (-1.34..1.34 rad).
 */
export function clampLookPitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return 0;
  return Math.max(-MAX_LOOK_PITCH, Math.min(MAX_LOOK_PITCH, pitch));
}

/**
 * Maps raw thumbstick offset (dx, dy) in CSS pixels into normalized movement axes (-1..1),
 * sprint engagement (deflection >= 0.82), and clamped visual knob coordinates.
 */
export function computeStickVector(dx: number, dy: number, maxRadius: number): StickVectorResult {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(maxRadius) || maxRadius <= 0) {
    return { forward: 0, right: 0, sprint: false, knobX: 0, knobY: 0 };
  }
  const dist = Math.hypot(dx, dy);
  if (dist <= 0) {
    return { forward: 0, right: 0, sprint: false, knobX: 0, knobY: 0 };
  }
  const norm = Math.min(1, dist / maxRadius);
  if (norm < STICK_DEADZONE) {
    return { forward: 0, right: 0, sprint: false, knobX: 0, knobY: 0 };
  }
  const ux = dx / dist;
  const uy = dy / dist;
  return {
    forward: -uy * norm,
    right: ux * norm,
    sprint: norm >= STICK_SPRINT_THRESHOLD,
    knobX: ux * norm * maxRadius,
    knobY: uy * norm * maxRadius,
  };
}

function findTouchById(list: ArrayLike<TouchPointLike> | undefined, id: number): TouchPointLike | null {
  if (!list) return null;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (t && t.identifier === id) return t;
  }
  return null;
}

/**
 * Upright portrait touch-only control overlay:
 * - Left virtual thumbstick for smooth walking/strafing (outer deflection >= 0.82 engages sprint)
 * - Right-side canvas touch drag for smooth yaw/pitch look, plus tap-to-skip active cutscenes
 * - Ergonomic touch action buttons (USE, FLASH, CROUCH, ITEM, PAUSE)
 * - Full reset on hide/pause/context-loss and idempotent dispose()
 */
export class TouchControls {
  readonly root: HTMLDivElement;
  readonly stickEl: HTMLDivElement;
  readonly knobEl: HTMLDivElement;
  readonly actionsEl: HTMLDivElement;
  readonly useBtn: HTMLButtonElement;
  readonly flashBtn: HTMLButtonElement;
  readonly crouchBtn: HTMLButtonElement;
  readonly itemBtn: HTMLButtonElement;
  readonly pauseBtn: HTMLButtonElement;

  private readonly lookTarget: HTMLElement;
  private readonly cb: TouchControlsCallbacks;
  private readonly lookSensitivity: number;
  private readonly configuredStickRadius: number | undefined;
  private readonly cleanups: Array<() => void> = [];

  private visible = false;
  private disposed = false;

  private stickTouchId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private stickRadius = DEFAULT_STICK_MAX_RADIUS;
  private forward = 0;
  private right = 0;
  private sprint = false;
  private crouch = false;

  private lookTouchId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private lookYawDelta = 0;
  private lookPitchDelta = 0;

  private cutsceneTapId: number | null = null;
  private cutsceneTapStartX = 0;
  private cutsceneTapStartY = 0;
  private cutsceneTapMoved = false;

  private lastKnobTransform = 'translate3d(0px, 0px, 0px)';
  private lastStickActive = false;
  private lastStickSprint = false;
  private lastCrouchActive = false;
  private lastInteractReady = false;
  private lastFlashCritical = false;

  constructor(
    container: HTMLElement,
    lookTarget: HTMLElement,
    callbacks: TouchControlsCallbacks,
    options: TouchControlsOptions = {},
  ) {
    this.lookTarget = lookTarget;
    this.cb = callbacks;
    this.lookSensitivity = options.lookSensitivity ?? TOUCH_LOOK_SENSITIVITY;
    this.configuredStickRadius = options.stickMaxRadius;

    const doc = options.documentRef ?? container.ownerDocument ?? document;
    const win = options.windowRef ?? (typeof window !== 'undefined' ? window : undefined);

    this.root = doc.createElement('div');
    this.root.id = 'wv-touch-controls';
    this.root.className = 'wv-touch-controls hidden';

    // Left virtual thumbstick
    this.stickEl = doc.createElement('div');
    this.stickEl.id = 'wv-touch-stick';
    this.stickEl.className = 'wv-touch-stick';
    this.stickEl.setAttribute('role', 'group');
    this.stickEl.setAttribute('aria-label', 'Move');

    const stickBase = doc.createElement('div');
    stickBase.className = 'wv-touch-stick-base';

    const sprintRing = doc.createElement('div');
    sprintRing.className = 'wv-touch-stick-sprint-ring';

    this.knobEl = doc.createElement('div');
    this.knobEl.id = 'wv-touch-stick-knob';
    this.knobEl.className = 'wv-touch-stick-knob';
    this.knobEl.style.transform = this.lastKnobTransform;

    stickBase.appendChild(sprintRing);
    stickBase.appendChild(this.knobEl);
    this.stickEl.appendChild(stickBase);
    this.root.appendChild(this.stickEl);

    // Top-right pause button
    this.pauseBtn = this.createButton(doc, 'wv-touch-pause', 'wv-touch-btn wv-touch-pause', 'PAUSE', 'Pause');
    this.root.appendChild(this.pauseBtn);

    // Bottom-right ergonomic 2x2 action grid
    this.actionsEl = doc.createElement('div');
    this.actionsEl.id = 'wv-touch-actions';
    this.actionsEl.className = 'wv-touch-actions';

    this.flashBtn = this.createButton(doc, 'wv-touch-flash', 'wv-touch-btn wv-touch-flash', 'FLASH', 'Flashlight');
    this.crouchBtn = this.createButton(doc, 'wv-touch-crouch', 'wv-touch-btn wv-touch-crouch', 'CROUCH', 'Crouch');
    this.crouchBtn.setAttribute('aria-pressed', 'false');
    this.itemBtn = this.createButton(doc, 'wv-touch-item', 'wv-touch-btn wv-touch-item', 'ITEM', 'Use Item');
    this.useBtn = this.createButton(doc, 'wv-touch-use', 'wv-touch-btn wv-touch-use', 'USE', 'Interact');

    this.actionsEl.appendChild(this.flashBtn);
    this.actionsEl.appendChild(this.crouchBtn);
    this.actionsEl.appendChild(this.itemBtn);
    this.actionsEl.appendChild(this.useBtn);
    this.root.appendChild(this.actionsEl);

    container.appendChild(this.root);

    this.bindStickEvents();
    this.bindLookEvents();
    this.bindActionButton(this.useBtn, () => this.cb.onInteract());
    this.bindActionButton(this.flashBtn, () => this.cb.onFlashlight());
    this.bindActionButton(this.crouchBtn, () => {
      this.crouch = !this.crouch;
      this.syncCrouchDom();
    });
    this.bindActionButton(this.itemBtn, () => this.cb.onUseItem());
    this.bindActionButton(this.pauseBtn, () => {
      this.reset();
      this.cb.onPause();
    });

    if (win) {
      const onBlur = (): void => {
        this.reset(true);
      };
      win.addEventListener('blur', onBlur);
      this.cleanups.push(() => win.removeEventListener('blur', onBlur));
    }
  }

  private createButton(
    doc: Document,
    id: string,
    className: string,
    label: string,
    ariaLabel: string,
  ): HTMLButtonElement {
    const btn = doc.createElement('button');
    btn.id = id;
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.setAttribute('aria-label', ariaLabel);
    return btn;
  }

  private listen(
    target: EventTarget,
    type: string,
    handler: EventListener,
    options?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, options);
    this.cleanups.push(() => target.removeEventListener(type, handler, options));
  }

  private bindStickEvents(): void {
    const onStickStart = (rawEvent: Event): void => {
      if (!this.visible || this.disposed) return;
      const e = rawEvent as TouchEventLike;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onTouchActivity?.();
      if (this.stickTouchId !== null) return;
      const touch = e.changedTouches?.[0];
      if (!touch) return;

      const rect = this.stickEl.getBoundingClientRect();
      this.stickOriginX = rect.width > 0 ? rect.left + rect.width * 0.5 : touch.clientX;
      this.stickOriginY = rect.height > 0 ? rect.top + rect.height * 0.5 : touch.clientY;
      this.stickRadius =
        this.configuredStickRadius ?? (rect.width > 0 ? Math.max(24, rect.width * 0.4) : DEFAULT_STICK_MAX_RADIUS);
      this.stickTouchId = touch.identifier;
      this.setStickActiveDom(true);
      this.updateStickFromPoint(touch.clientX, touch.clientY);
    };

    const onStickMove = (rawEvent: Event): void => {
      if (this.stickTouchId === null || !this.visible || this.disposed) return;
      const e = rawEvent as TouchEventLike;
      const touch = findTouchById(e.changedTouches, this.stickTouchId) ?? findTouchById(e.touches, this.stickTouchId);
      if (!touch) return;
      e.preventDefault();
      e.stopPropagation();
      this.updateStickFromPoint(touch.clientX, touch.clientY);
    };

    const onStickEnd = (rawEvent: Event): void => {
      if (this.stickTouchId === null || this.disposed) return;
      const e = rawEvent as TouchEventLike;
      const touch = findTouchById(e.changedTouches, this.stickTouchId);
      if (!touch) return;
      e.preventDefault();
      e.stopPropagation();
      this.releaseStick();
    };

    this.listen(this.stickEl, 'touchstart', onStickStart, { passive: false });
    this.listen(this.stickEl, 'touchmove', onStickMove, { passive: false });
    this.listen(this.stickEl, 'touchend', onStickEnd, { passive: false });
    this.listen(this.stickEl, 'touchcancel', onStickEnd, { passive: false });
  }

  private bindLookEvents(): void {
    const onLookStart = (rawEvent: Event): void => {
      if (this.disposed) return;
      const e = rawEvent as TouchEventLike;
      this.cb.onTouchActivity?.();

      // Tap anywhere on canvas during an active cutscene to skip it cleanly
      if (this.cb.isCutsceneActive?.()) {
        if (this.cutsceneTapId === null) {
          const touch = e.changedTouches?.[0];
          if (touch) {
            e.preventDefault();
            this.cutsceneTapId = touch.identifier;
            this.cutsceneTapStartX = touch.clientX;
            this.cutsceneTapStartY = touch.clientY;
            this.cutsceneTapMoved = false;
          }
        }
        return;
      }

      if (!this.visible || this.lookTouchId !== null) return;
      const touches = e.changedTouches;
      if (!touches || touches.length === 0) return;

      const rect = this.lookTarget.getBoundingClientRect();
      const rightStartX = rect.width > 0 ? rect.left + rect.width * 0.5 : Number.NEGATIVE_INFINITY;
      for (let i = 0; i < touches.length; i++) {
        const touch = touches[i];
        if (!touch || touch.identifier === this.stickTouchId) continue;
        if (touch.clientX < rightStartX) continue;
        e.preventDefault();
        this.lookTouchId = touch.identifier;
        this.lookLastX = touch.clientX;
        this.lookLastY = touch.clientY;
        break;
      }
    };

    const onLookMove = (rawEvent: Event): void => {
      if (this.disposed) return;
      const e = rawEvent as TouchEventLike;

      if (this.cutsceneTapId !== null) {
        const tapTouch =
          findTouchById(e.changedTouches, this.cutsceneTapId) ?? findTouchById(e.touches, this.cutsceneTapId);
        if (tapTouch) {
          e.preventDefault();
          if (
            Math.hypot(tapTouch.clientX - this.cutsceneTapStartX, tapTouch.clientY - this.cutsceneTapStartY) >
            CUTSCENE_TAP_MAX_MOVE_PX
          ) {
            this.cutsceneTapMoved = true;
          }
        }
      }

      if (this.lookTouchId !== null && this.visible) {
        const touch =
          findTouchById(e.changedTouches, this.lookTouchId) ?? findTouchById(e.touches, this.lookTouchId);
        if (touch) {
          e.preventDefault();
          const dx = touch.clientX - this.lookLastX;
          const dy = touch.clientY - this.lookLastY;
          this.lookLastX = touch.clientX;
          this.lookLastY = touch.clientY;
          this.lookYawDelta -= dx * this.lookSensitivity;
          this.lookPitchDelta -= dy * this.lookSensitivity;
        }
      }
    };

    const onLookEnd = (rawEvent: Event): void => {
      if (this.disposed) return;
      const e = rawEvent as TouchEventLike;

      if (this.cutsceneTapId !== null) {
        const tapTouch = findTouchById(e.changedTouches, this.cutsceneTapId);
        if (tapTouch) {
          e.preventDefault();
          const shouldSkip =
            e.type === 'touchend' && !this.cutsceneTapMoved && Boolean(this.cb.isCutsceneActive?.());
          this.cutsceneTapId = null;
          this.cutsceneTapMoved = false;
          if (shouldSkip) {
            this.cb.onSkipCutscene?.();
          }
        }
      }

      if (this.lookTouchId !== null) {
        const touch = findTouchById(e.changedTouches, this.lookTouchId);
        if (touch) {
          e.preventDefault();
          this.lookTouchId = null;
        }
      }
    };

    this.listen(this.lookTarget, 'touchstart', onLookStart, { passive: false });
    this.listen(this.lookTarget, 'touchmove', onLookMove, { passive: false });
    this.listen(this.lookTarget, 'touchend', onLookEnd, { passive: false });
    this.listen(this.lookTarget, 'touchcancel', onLookEnd, { passive: false });
  }

  private bindActionButton(btn: HTMLButtonElement, action: () => void): void {
    let lastTouchActionAt = -1000;

    const onTouchStart = (e: Event): void => {
      if (!this.visible || this.disposed) return;
      e.preventDefault();
      e.stopPropagation();
      lastTouchActionAt = performance.now();
      this.cb.onTouchActivity?.();
      btn.classList.add('pressed');
      action();
    };

    const onTouchEnd = (e: Event): void => {
      e.preventDefault();
      e.stopPropagation();
      btn.classList.remove('pressed');
    };

    const onClick = (e: Event): void => {
      if (!this.visible || this.disposed) return;
      if (performance.now() - lastTouchActionAt < 450) return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onTouchActivity?.();
      action();
    };

    this.listen(btn, 'touchstart', onTouchStart, { passive: false });
    this.listen(btn, 'touchend', onTouchEnd, { passive: false });
    this.listen(btn, 'touchcancel', onTouchEnd, { passive: false });
    this.listen(btn, 'click', onClick);
  }

  private updateStickFromPoint(clientX: number, clientY: number): void {
    const vec = computeStickVector(clientX - this.stickOriginX, clientY - this.stickOriginY, this.stickRadius);
    this.forward = vec.forward;
    this.right = vec.right;
    this.sprint = vec.sprint;

    const nextTransform = `translate3d(${vec.knobX.toFixed(1)}px, ${vec.knobY.toFixed(1)}px, 0px)`;
    if (nextTransform !== this.lastKnobTransform) {
      this.lastKnobTransform = nextTransform;
      this.knobEl.style.transform = nextTransform;
    }
    this.setStickSprintDom(vec.sprint);
  }

  private releaseStick(): void {
    this.stickTouchId = null;
    this.forward = 0;
    this.right = 0;
    this.sprint = false;
    this.setStickActiveDom(false);
    this.setStickSprintDom(false);
    const zeroTransform = 'translate3d(0px, 0px, 0px)';
    if (this.lastKnobTransform !== zeroTransform) {
      this.lastKnobTransform = zeroTransform;
      this.knobEl.style.transform = zeroTransform;
    }
  }

  private setStickActiveDom(active: boolean): void {
    if (active === this.lastStickActive) return;
    this.lastStickActive = active;
    this.stickEl.classList.toggle('active', active);
  }

  private setStickSprintDom(sprinting: boolean): void {
    if (sprinting === this.lastStickSprint) return;
    this.lastStickSprint = sprinting;
    this.stickEl.classList.toggle('sprinting', sprinting);
  }

  private syncCrouchDom(): void {
    if (this.crouch === this.lastCrouchActive) return;
    this.lastCrouchActive = this.crouch;
    this.crouchBtn.classList.toggle('active', this.crouch);
    this.crouchBtn.setAttribute('aria-pressed', this.crouch ? 'true' : 'false');
  }

  getState(): TouchMoveState {
    return {
      forward: this.forward,
      right: this.right,
      sprint: this.sprint,
      crouch: this.crouch,
    };
  }

  consumeLookDelta(): TouchLookDelta {
    const yawDelta = this.lookYawDelta;
    const pitchDelta = this.lookPitchDelta;
    this.lookYawDelta = 0;
    this.lookPitchDelta = 0;
    return { yawDelta, pitchDelta };
  }

  isVisible(): boolean {
    return this.visible;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  setVisible(visible: boolean): void {
    if (this.disposed || visible === this.visible) return;
    this.visible = visible;
    this.root.classList.toggle('hidden', !visible);
    if (!visible) {
      this.reset();
    }
  }

  setInteractAvailable(available: boolean): void {
    if (this.disposed || available === this.lastInteractReady) return;
    this.lastInteractReady = available;
    this.useBtn.classList.toggle('ready', available);
  }

  setFlashlightCritical(critical: boolean): void {
    if (this.disposed || critical === this.lastFlashCritical) return;
    this.lastFlashCritical = critical;
    this.flashBtn.classList.toggle('alert', critical);
  }

  /**
   * Clears all active touches, stick axes, and pending look deltas. The crouch toggle is
   * cleared unless `keepCrouch` is set (used on window blur, where crouch is a user-set toggle).
   */
  reset(keepCrouch = false): void {
    this.releaseStick();
    this.lookTouchId = null;
    this.lookYawDelta = 0;
    this.lookPitchDelta = 0;
    this.cutsceneTapId = null;
    this.cutsceneTapMoved = false;
    if (!keepCrouch) {
      this.crouch = false;
    }
    this.syncCrouchDom();
    this.useBtn.classList.remove('pressed');
    this.flashBtn.classList.remove('pressed');
    this.crouchBtn.classList.remove('pressed');
    this.itemBtn.classList.remove('pressed');
    this.pauseBtn.classList.remove('pressed');
  }

  /**
   * Idempotently clears active inputs, unregisters all event listeners, and removes DOM.
   */
  dispose(): void {
    if (this.disposed) return;
    this.reset();
    this.visible = false;
    this.disposed = true;
    for (const cleanup of this.cleanups) {
      cleanup();
    }
    this.cleanups.length = 0;
    this.root.parentNode?.removeChild(this.root);
  }
}
