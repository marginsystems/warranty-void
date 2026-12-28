import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FOV_UPDATE_EPSILON,
  PORTRAIT_FOV_MAX,
  portraitFov,
  setCameraFovIfChanged,
} from '../src/render/mobile-tier.ts';
import { WarrantyVoidSim } from '../src/sim/game-sim.ts';
import { LAYOUT } from '../src/sim/layout.ts';
import { ContractorHud } from '../src/ui/contractor-hud.ts';
import {
  MAX_LOOK_PITCH,
  STICK_SPRINT_THRESHOLD,
  TOUCH_LOOK_SENSITIVITY,
  TouchControls,
  clampLookPitch,
  computeStickVector,
  isTouchFirstDevice,
} from '../src/ui/touch-controls.ts';

interface DomWriteCounts {
  textContent: number;
  innerHTML: number;
  className: number;
  classList: number;
  style: number;
  attribute: number;
  dataset: number;
  total(): number;
  reset(): void;
}

function createWriteTracker(): DomWriteCounts {
  const counts: DomWriteCounts = {
    textContent: 0,
    innerHTML: 0,
    className: 0,
    classList: 0,
    style: 0,
    attribute: 0,
    dataset: 0,
    total() {
      return (
        this.textContent +
        this.innerHTML +
        this.className +
        this.classList +
        this.style +
        this.attribute +
        this.dataset
      );
    },
    reset() {
      this.textContent = 0;
      this.innerHTML = 0;
      this.className = 0;
      this.classList = 0;
      this.style = 0;
      this.attribute = 0;
      this.dataset = 0;
    },
  };
  return counts;
}

class FakeElement {
  readonly tagName: string;
  readonly ownerDocument: FakeDocument;
  readonly children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  id = '';
  type = '';
  disabled = false;
  href = '';
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string>;
  readonly style: Record<string, string>;
  readonly classList: {
    add: (...tokens: string[]) => void;
    remove: (...tokens: string[]) => void;
    toggle: (token: string, force?: boolean) => boolean;
    contains: (token: string) => boolean;
  };
  private readonly classes = new Set<string>();
  private readonly listeners = new Map<string, Set<EventListener>>();
  private _textContent = '';
  private _innerHTML = '';
  private rect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
  private readonly tracker: DomWriteCounts;

  constructor(tagName: string, doc: FakeDocument, tracker: DomWriteCounts) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = doc;
    this.tracker = tracker;

    const rawStyle: Record<string, string> = {};
    this.style = new Proxy(rawStyle, {
      set: (target, prop, value) => {
        if (typeof prop === 'string') {
          this.tracker.style += 1;
          target[prop] = String(value);
        }
        return true;
      },
    });

    const rawDataset: Record<string, string> = {};
    this.dataset = new Proxy(rawDataset, {
      set: (target, prop, value) => {
        if (typeof prop === 'string') {
          this.tracker.dataset += 1;
          target[prop] = String(value);
        }
        return true;
      },
    });

    this.classList = {
      add: (...tokens: string[]) => {
        this.tracker.classList += 1;
        for (const t of tokens) {
          if (t) this.classes.add(t);
        }
      },
      remove: (...tokens: string[]) => {
        this.tracker.classList += 1;
        for (const t of tokens) {
          this.classes.delete(t);
        }
      },
      toggle: (token: string, force?: boolean) => {
        this.tracker.classList += 1;
        const shouldHave = force !== undefined ? force : !this.classes.has(token);
        if (shouldHave) this.classes.add(token);
        else this.classes.delete(token);
        return shouldHave;
      },
      contains: (token: string) => this.classes.has(token),
    };
  }

  get className(): string {
    return Array.from(this.classes).join(' ');
  }

  set className(value: string) {
    this.tracker.className += 1;
    this.classes.clear();
    for (const token of value.split(/\s+/)) {
      if (token) this.classes.add(token);
    }
  }

  get textContent(): string {
    return this._textContent;
  }

  set textContent(value: string) {
    this.tracker.textContent += 1;
    this._textContent = value;
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  set innerHTML(html: string) {
    this.tracker.innerHTML += 1;
    this._innerHTML = html;
    this.children.length = 0;
    parseMiniHtmlInto(this, html);
  }

  setAttribute(name: string, value: string): void {
    this.tracker.attribute += 1;
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
    else if (name === 'class') {
      this.classes.clear();
      for (const t of value.split(/\s+/)) {
        if (t) this.classes.add(t);
      }
    } else if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      this.dataset[key] = value;
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setRect(left: number, top: number, width: number, height: number): void {
    this.rect = { left, top, width, height, right: left + width, bottom: top + height };
  }

  getBoundingClientRect() {
    return { ...this.rect };
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: FakeElement): FakeElement {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type?: string): number {
    if (type) return this.listeners.get(type)?.size ?? 0;
    let sum = 0;
    for (const set of this.listeners.values()) sum += set.size;
    return sum;
  }

  dispatchEvent(event: Event): boolean {
    const set = this.listeners.get(event.type);
    if (!set) return true;
    for (const fn of Array.from(set)) {
      fn.call(this, event);
    }
    return true;
  }

  matchesSimple(sel: string): boolean {
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) return this.classes.has(sel.slice(1));
    const attrMatch = sel.match(/^\[([a-z0-9_-]+)(?:="([^"]*)")?\]$/i);
    if (attrMatch) {
      const [, attrName, expected] = attrMatch;
      if (!attrName) return false;
      const actual = this.attributes.get(attrName);
      return expected === undefined ? actual !== undefined : actual === expected;
    }
    return this.tagName === sel.toUpperCase();
  }

  querySelectorAll(selector: string): FakeElement[] {
    const parts = selector.trim().split(/\s+/);
    const matches: FakeElement[] = [];
    const visit = (node: FakeElement, ancestors: FakeElement[]) => {
      for (const child of node.children) {
        if (parts.length === 1) {
          if (child.matchesSimple(parts[0]!)) matches.push(child);
        } else if (parts.length === 2) {
          if (child.matchesSimple(parts[1]!) && ancestors.some((a) => a.matchesSimple(parts[0]!))) {
            matches.push(child);
          }
        }
        visit(child, [...ancestors, child]);
      }
    };
    visit(this, [this]);
    return matches;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function parseMiniHtmlInto(root: FakeElement, html: string): void {
  const stack: FakeElement[] = [root];
  const voidTags = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
  const tagRegex = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)([^>]*?)(\/?)>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(html)) !== null) {
    const [, closeTag, openTag, attrStr, selfClose] = match;
    if (closeTag) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (!openTag) continue;
    const el = root.ownerDocument.createElement(openTag);
    if (attrStr) {
      const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRegex.exec(attrStr)) !== null) {
        const [, name, val] = am;
        if (!name) continue;
        if (name === 'disabled') el.disabled = true;
        else if (name === 'href') el.href = val ?? '';
        else if (name === 'type') el.type = val ?? '';
        else el.setAttribute(name, val ?? '');
      }
    }
    stack[stack.length - 1]!.appendChild(el);
    if (!selfClose && !voidTags.has(openTag.toLowerCase())) {
      stack.push(el);
    }
  }
}

class FakeDocument {
  readonly tracker: DomWriteCounts;
  readonly body: FakeElement;

  constructor(tracker: DomWriteCounts) {
    this.tracker = tracker;
    this.body = new FakeElement('body', this, tracker);
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this, this.tracker);
  }
}

class FakeWindow {
  private readonly listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(): number {
    let sum = 0;
    for (const set of this.listeners.values()) sum += set.size;
    return sum;
  }

  dispatch(type: string): void {
    const evt = { type, preventDefault() {}, stopPropagation() {} } as unknown as Event;
    for (const fn of Array.from(this.listeners.get(type) ?? [])) {
      fn(evt);
    }
  }
}

function makeTouchEvent(
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  changedTouches: Array<{ identifier: number; clientX: number; clientY: number }>,
  touches = changedTouches,
): Event & { defaultPrevented: boolean; propagationStopped: boolean } {
  const evt = {
    type,
    changedTouches,
    touches,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() {
      evt.defaultPrevented = true;
    },
    stopPropagation() {
      evt.propagationStopped = true;
    },
  };
  return evt as unknown as Event & { defaultPrevented: boolean; propagationStopped: boolean };
}

test('portraitFov leaves desktop/landscape unchanged, widens portrait smoothly, and clamps <= 84', () => {
  // Desktop & square aspects stay strictly unchanged
  assert.equal(portraitFov(68, 16 / 9), 68);
  assert.equal(portraitFov(68, 4 / 3), 68);
  assert.equal(portraitFov(68, 1.0), 68);
  assert.equal(portraitFov(72.2, 1.5), 72.2);

  // Invalid / non-positive aspects return baseFov unchanged
  assert.equal(portraitFov(68, 0), 68);
  assert.equal(portraitFov(68, -0.5), 68);
  assert.equal(portraitFov(68, Number.NaN), 68);
  assert.equal(portraitFov(68, Number.POSITIVE_INFINITY), 68);

  // Portrait aspects widen smoothly and monotonically up to the 84-degree cap
  const fov09 = portraitFov(68, 0.9);
  const fov075 = portraitFov(68, 0.75);
  const fov916 = portraitFov(68, 9 / 16);
  const fovTall = portraitFov(68, 390 / 844);
  const fovExtreme = portraitFov(68, 0.2);

  assert.ok(fov09 > 68 && fov09 < fov075, `Expected 68 < ${fov09} < ${fov075}`);
  assert.ok(fov075 < fov916 && fov916 <= PORTRAIT_FOV_MAX, `Expected ${fov075} < ${fov916} <= 84`);
  assert.equal(fovTall, PORTRAIT_FOV_MAX);
  assert.equal(fovExtreme, PORTRAIT_FOV_MAX);
  assert.ok(fovExtreme <= 84);

  // Tunnel-vision danger tightening still has headroom on 9:16 portrait phones
  const dangerPortrait = portraitFov(61.5, 9 / 16);
  assert.ok(dangerPortrait > 61.5 && dangerPortrait < fov916);
});

test('setCameraFovIfChanged skips redundant updateProjectionMatrix calls within 1e-4 epsilon', () => {
  let updates = 0;
  const fakeCam = {
    fov: 68,
    updateProjectionMatrix() {
      updates += 1;
    },
  };

  assert.equal(setCameraFovIfChanged(fakeCam, 68), false);
  assert.equal(setCameraFovIfChanged(fakeCam, 68 + FOV_UPDATE_EPSILON * 0.5), false);
  assert.equal(setCameraFovIfChanged(fakeCam, Number.NaN), false);
  assert.equal(updates, 0);

  assert.equal(setCameraFovIfChanged(fakeCam, 75.5), true);
  assert.equal(fakeCam.fov, 75.5);
  assert.equal(updates, 1);

  assert.equal(setCameraFovIfChanged(fakeCam, 75.5), false);
  assert.equal(updates, 1);
});

test('isTouchFirstDevice matches only (hover: none) and (pointer: coarse)', () => {
  assert.equal(
    isTouchFirstDevice({
      matchMedia: (q) => ({ matches: q === '(hover: none) and (pointer: coarse)' }),
    }),
    true,
  );
  assert.equal(
    isTouchFirstDevice({
      matchMedia: () => ({ matches: false }),
    }),
    false,
  );
  assert.equal(isTouchFirstDevice({ matchMedia: undefined }), false);
});

test('computeStickVector and clampLookPitch handle deadzone, sprint threshold 0.82, and pitch bounds', () => {
  // Deadzone
  assert.deepEqual(computeStickVector(2, -2, 50), {
    forward: 0,
    right: 0,
    sprint: false,
    knobX: 0,
    knobY: 0,
  });

  // Walk forward (50% deflection)
  const walk = computeStickVector(0, -25, 50);
  assert.ok(Math.abs(walk.forward - 0.5) < 1e-6);
  assert.equal(walk.right, 0);
  assert.equal(walk.sprint, false);

  // Just below sprint threshold (0.81) -> no sprint
  const fastWalk = computeStickVector(0, -40.5, 50);
  assert.equal(fastWalk.sprint, false);

  // At and above sprint threshold (>= 0.82) -> engages sprint, clamped to unit length
  const thresholdSprint = computeStickVector(0, -50 * STICK_SPRINT_THRESHOLD, 50);
  assert.equal(thresholdSprint.sprint, true);
  assert.ok(Math.abs(thresholdSprint.forward - 0.82) < 1e-6);

  const clampedDiag = computeStickVector(120, -120, 50);
  assert.equal(clampedDiag.sprint, true);
  assert.ok(Math.abs(Math.hypot(clampedDiag.forward, clampedDiag.right) - 1) < 1e-6);

  // Pitch clamp
  assert.equal(clampLookPitch(3.2), MAX_LOOK_PITCH);
  assert.equal(clampLookPitch(-4.0), -MAX_LOOK_PITCH);
  assert.equal(clampLookPitch(0.42), 0.42);
  assert.equal(clampLookPitch(Number.NaN), 0);
});

test('TouchControls handles stick axes, sprint, right-drag look, cutscene tap, crouch, actions, reset, and idempotent dispose', () => {
  const tracker = createWriteTracker();
  const doc = new FakeDocument(tracker);
  const win = new FakeWindow();
  const app = doc.createElement('div');
  const canvas = doc.createElement('canvas');
  canvas.setRect(0, 0, 360, 640);

  let interactCount = 0;
  let flashCount = 0;
  let itemCount = 0;
  let pauseCount = 0;
  let skipCount = 0;
  let cutsceneActive = false;

  const tc = new TouchControls(
    app as unknown as HTMLElement,
    canvas as unknown as HTMLElement,
    {
      onInteract: () => {
        interactCount += 1;
      },
      onFlashlight: () => {
        flashCount += 1;
      },
      onUseItem: () => {
        itemCount += 1;
      },
      onPause: () => {
        pauseCount += 1;
      },
      onSkipCutscene: () => {
        skipCount += 1;
      },
      isCutsceneActive: () => cutsceneActive,
    },
    {
      stickMaxRadius: 50,
      documentRef: doc as unknown as Document,
      windowRef: win as unknown as Window,
    },
  );

  const stickEl = tc.stickEl as unknown as FakeElement;
  stickEl.setRect(16, 504, 120, 120); // center = (76, 564)

  // Starts hidden; inputs ignored while hidden
  assert.equal(tc.isVisible(), false);
  stickEl.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 1, clientX: 76, clientY: 514 }]));
  assert.deepEqual(tc.getState(), { forward: 0, right: 0, sprint: false, crouch: false });

  // Cutscene tap-to-skip works even while gameplay controls are hidden
  cutsceneActive = true;
  canvas.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 9, clientX: 220, clientY: 300 }]));
  canvas.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 9, clientX: 224, clientY: 302 }]));
  assert.equal(skipCount, 1);

  // Dragging during cutscene does NOT skip
  canvas.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 10, clientX: 220, clientY: 300 }]));
  canvas.dispatchEvent(makeTouchEvent('touchmove', [{ identifier: 10, clientX: 270, clientY: 300 }]));
  canvas.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 10, clientX: 270, clientY: 300 }]));
  assert.equal(skipCount, 1);
  cutsceneActive = false;

  // Show controls for gameplay
  tc.setVisible(true);
  assert.equal(tc.isVisible(), true);
  assert.equal((tc.root as unknown as FakeElement).classList.contains('hidden'), false);

  // Stick walk & sprint + simultaneous right-side canvas look drag
  stickEl.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 1, clientX: 76, clientY: 564 }]));
  stickEl.dispatchEvent(makeTouchEvent('touchmove', [{ identifier: 1, clientX: 76, clientY: 539 }])); // dy = -25 -> 0.5 fwd
  let state = tc.getState();
  assert.ok(Math.abs(state.forward - 0.5) < 1e-6);
  assert.equal(state.right, 0);
  assert.equal(state.sprint, false);

  // Push stick past 0.82 outer ring -> engages sprint
  stickEl.dispatchEvent(makeTouchEvent('touchmove', [{ identifier: 1, clientX: 76, clientY: 514 }])); // dy = -50 -> 1.0 fwd
  state = tc.getState();
  assert.ok(Math.abs(state.forward - 1.0) < 1e-6);
  assert.equal(state.sprint, true);

  // Left-side canvas drag is ignored for look
  canvas.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 2, clientX: 80, clientY: 280 }]));
  canvas.dispatchEvent(makeTouchEvent('touchmove', [{ identifier: 2, clientX: 130, clientY: 260 }]));
  assert.deepEqual(tc.consumeLookDelta(), { yawDelta: 0, pitchDelta: 0 });
  canvas.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 2, clientX: 130, clientY: 260 }]));

  // Right-side canvas drag rotates yaw/pitch while left stick stays held
  canvas.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 3, clientX: 260, clientY: 280 }]));
  canvas.dispatchEvent(makeTouchEvent('touchmove', [{ identifier: 3, clientX: 210, clientY: 260 }])); // dx=-50, dy=-20
  const look = tc.consumeLookDelta();
  assert.ok(Math.abs(look.yawDelta - 50 * TOUCH_LOOK_SENSITIVITY) < 1e-9);
  assert.ok(Math.abs(look.pitchDelta - 20 * TOUCH_LOOK_SENSITIVITY) < 1e-9);
  // Consumed once -> resets to zero
  assert.deepEqual(tc.consumeLookDelta(), { yawDelta: 0, pitchDelta: 0 });
  // Pitch clamping enforces -1.34..1.34 even after huge vertical drags
  canvas.dispatchEvent(makeTouchEvent('touchmove', [{ identifier: 3, clientX: 210, clientY: -2000 }]));
  const bigLook = tc.consumeLookDelta();
  // Mirror main.ts: pitch = clampLookPitch(pitch + look.pitchDelta), accumulated across drags
  let pitch = clampLookPitch(0 + look.pitchDelta);
  pitch = clampLookPitch(pitch + bigLook.pitchDelta);
  assert.equal(pitch, MAX_LOOK_PITCH);

  // Stick stayed held throughout right-drag
  assert.equal(tc.getState().sprint, true);

  // Crouch toggle
  const crouchBtn = tc.crouchBtn as unknown as FakeElement;
  crouchBtn.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 4, clientX: 300, clientY: 540 }]));
  crouchBtn.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 4, clientX: 300, clientY: 540 }]));
  assert.equal(tc.getState().crouch, true);
  assert.equal(crouchBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(crouchBtn.classList.contains('active'), true);

  crouchBtn.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 5, clientX: 300, clientY: 540 }]));
  crouchBtn.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 5, clientX: 300, clientY: 540 }]));
  assert.equal(tc.getState().crouch, false);
  assert.equal(crouchBtn.getAttribute('aria-pressed'), 'false');

  // Action buttons
  const useBtn = tc.useBtn as unknown as FakeElement;
  const flashBtn = tc.flashBtn as unknown as FakeElement;
  const itemBtn = tc.itemBtn as unknown as FakeElement;
  const pauseBtn = tc.pauseBtn as unknown as FakeElement;

  useBtn.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 6, clientX: 310, clientY: 590 }]));
  useBtn.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 6, clientX: 310, clientY: 590 }]));
  flashBtn.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 7, clientX: 230, clientY: 540 }]));
  flashBtn.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 7, clientX: 230, clientY: 540 }]));
  itemBtn.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 8, clientX: 230, clientY: 590 }]));
  itemBtn.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 8, clientX: 230, clientY: 590 }]));
  assert.equal(interactCount, 1);
  assert.equal(flashCount, 1);
  assert.equal(itemCount, 1);

  // Toggle crouch on + queue look delta, then verify pause & reset clear everything
  crouchBtn.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 11, clientX: 300, clientY: 540 }]));
  canvas.dispatchEvent(makeTouchEvent('touchmove', [{ identifier: 3, clientX: 240, clientY: 260 }]));
  assert.equal(tc.getState().crouch, true);
  assert.equal(tc.getState().sprint, true);

  pauseBtn.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 12, clientX: 320, clientY: 20 }]));
  pauseBtn.dispatchEvent(makeTouchEvent('touchend', [{ identifier: 12, clientX: 320, clientY: 20 }]));
  assert.equal(pauseCount, 1);
  assert.deepEqual(tc.getState(), { forward: 0, right: 0, sprint: false, crouch: false });
  assert.deepEqual(tc.consumeLookDelta(), { yawDelta: 0, pitchDelta: 0 });

  // setVisible(false) resets any held stick/crouch
  stickEl.dispatchEvent(makeTouchEvent('touchstart', [{ identifier: 13, clientX: 76, clientY: 514 }]));
  assert.equal(tc.getState().sprint, true);
  tc.setVisible(false);
  assert.deepEqual(tc.getState(), { forward: 0, right: 0, sprint: false, crouch: false });

  // dispose() removes DOM and all event listeners cleanly and is idempotent
  assert.equal(app.children.length, 1);
  assert.ok(canvas.listenerCount() > 0);
  assert.ok(win.listenerCount() > 0);

  tc.dispose();
  tc.dispose(); // idempotent second call
  assert.equal(tc.isDisposed(), true);
  assert.equal(app.children.length, 0);
  assert.equal(canvas.listenerCount(), 0);
  assert.equal(stickEl.listenerCount(), 0);
  assert.equal(useBtn.listenerCount(), 0);
  assert.equal(flashBtn.listenerCount(), 0);
  assert.equal(crouchBtn.listenerCount(), 0);
  assert.equal(itemBtn.listenerCount(), 0);
  assert.equal(pauseBtn.listenerCount(), 0);
  assert.equal(win.listenerCount(), 0);
});

test('ContractorHud dirty-checking performs zero DOM mutations on unchanged 60 Hz frames', () => {
  const tracker = createWriteTracker();
  const doc = new FakeDocument(tracker);
  const app = doc.createElement('div');
  const prevDoc = globalThis.document;
  (globalThis as unknown as { document: Document }).document = doc as unknown as Document;

  try {
    const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
    sim.reset('librarian', 'playing');

    const hud = new ContractorHud(app as unknown as HTMLElement, {
      onStartShift: () => {},
      onResume: () => {},
      onRestart: () => {},
      onToggleMute: () => {},
      onReturnTitle: () => {},
      onPlayOtherChapter: () => {},
      onSkipCutscene: () => {},
      onReplayTape: () => {},
    });

    // Frame 1 populates live HUD state
    hud.update(sim, null, 1 / 60);
    assert.equal(doc.body.dataset.owaGameplay, 'true');

    // Reset write tracker and run 60 unchanged frames -> ZERO DOM writes!
    tracker.reset();
    for (let i = 0; i < 60; i++) {
      hud.update(sim, null, 1 / 60);
    }
    assert.equal(tracker.total(), 0, `Expected 0 DOM writes on 60 unchanged frames, got ${JSON.stringify(tracker)}`);

    // Mutate battery, weapon extra, crouch noise, and interact prompt -> writes happen once
    sim.player.flashlightBattery = 3.0; // triggers percentage + critical + smack alert
    sim.player.flagExtended = true; // changes #wv-wextra to WIND BACK IN
    sim.player.crouching = true; // changes noise text + pip 0
    const prompt = { kind: 'fuse' as const, id: 'f1', label: '[E] Take Ceramic Fuse', x: 0, y: 1, z: 0 };

    hud.update(sim, prompt, 1 / 60);
    assert.ok(tracker.total() > 0, 'Expected DOM writes when HUD values changed');

    // Immediately returns to 0 DOM mutations on subsequent unchanged frames
    tracker.reset();
    for (let i = 0; i < 10; i++) {
      hud.update(sim, prompt, 1 / 60);
    }
    assert.equal(tracker.total(), 0, `Expected 0 DOM writes after state settled, got ${JSON.stringify(tracker)}`);

    // Exit shutter bearing updates once and stays dirty-checked
    sim.shutterOpen = true;
    hud.update(sim, prompt, 1 / 60);
    assert.ok(tracker.total() > 0);

    tracker.reset();
    hud.update(sim, prompt, 1 / 60);
    assert.equal(tracker.total(), 0);
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as unknown as { document?: Document }).document;
    } else {
      (globalThis as unknown as { document: Document }).document = prevDoc;
    }
  }
});

test('index.html contains a valid #owa-portrait replay matching real HUD and TouchControls IDs', () => {
  const root = new URL('../', import.meta.url);
  const html = readFileSync(new URL('index.html', root), 'utf8');
  const hudSrc = readFileSync(new URL('src/ui/contractor-hud.ts', root), 'utf8');
  const touchSrc = readFileSync(new URL('src/ui/touch-controls.ts', root), 'utf8');
  const combinedUiSrc = `${hudSrc}\n${touchSrc}`;

  const match = html.match(/<script\s+type="application\/json"\s+id="owa-portrait">([\s\S]*?)<\/script>/);
  assert.ok(match, 'Missing <script type="application/json" id="owa-portrait"> in index.html');
  const rawJson = match[1]!.trim();
  assert.ok(rawJson.length > 0 && rawJson.length <= 2048, `owa-portrait JSON length ${rawJson.length} must be <= 2048`);

  const plan = JSON.parse(rawJson) as Record<string, unknown>;
  assert.equal(typeof plan, 'object');
  assert.ok(plan !== null && !Array.isArray(plan));

  const allowedKeys = new Set(['setup', 'ready', 'play', 'changed']);
  for (const key of Object.keys(plan)) {
    assert.ok(allowedKeys.has(key), `Unexpected top-level key "${key}" in owa-portrait`);
  }

  const isSelector = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 128;
  const isPoint = (v: unknown): v is [number, number] =>
    Array.isArray(v) &&
    v.length === 2 &&
    Number.isInteger(v[0]) &&
    v[0] >= 0 &&
    v[0] < 360 &&
    Number.isInteger(v[1]) &&
    v[1] >= 0 &&
    v[1] < 640;

  const referencedIds = new Set<string>();
  const collectIds = (sel: string) => {
    for (const m of sel.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
      if (m[1]) referencedIds.add(m[1]);
    }
  };

  // Validate setup (optional, <= 12 items)
  if (plan.setup !== undefined) {
    assert.ok(Array.isArray(plan.setup) && plan.setup.length <= 12);
    for (const step of plan.setup) {
      if (typeof step === 'number') {
        assert.ok(Number.isInteger(step) && step >= 0 && step <= 15_000);
      } else if (isSelector(step)) {
        collectIds(step);
      } else {
        assert.ok(isPoint(step), `Invalid setup step: ${JSON.stringify(step)}`);
      }
    }
  }

  // Validate ready (optional selector)
  if (plan.ready !== undefined) {
    assert.ok(isSelector(plan.ready));
    collectIds(plan.ready);
  }

  // Validate play (required, 1..6 gestures)
  assert.ok(Array.isArray(plan.play) && plan.play.length >= 1 && plan.play.length <= 6);
  for (const g of plan.play) {
    if (isSelector(g)) {
      collectIds(g);
    } else if (isPoint(g)) {
      // ok
    } else if (Array.isArray(g)) {
      assert.equal(g.length, 4);
      assert.ok(isPoint(g.slice(0, 2)) && isPoint(g.slice(2)), `Invalid drag gesture: ${JSON.stringify(g)}`);
    } else if (g && typeof g === 'object' && 'from' in g && 'by' in g) {
      const obj = g as { from: unknown; by: unknown };
      assert.ok(isSelector(obj.from));
      collectIds(obj.from);
      assert.ok(
        Array.isArray(obj.by) &&
          obj.by.length === 2 &&
          obj.by.every((n) => Number.isInteger(n) && Math.abs(n as number) <= 320),
      );
    } else {
      assert.fail(`Invalid play gesture: ${JSON.stringify(g)}`);
    }
  }

  // Validate changed (optional selector)
  if (plan.changed !== undefined) {
    assert.ok(isSelector(plan.changed));
    collectIds(plan.changed);
  }

  // Every referenced DOM ID must actually exist in contractor-hud.ts or touch-controls.ts
  assert.ok(referencedIds.size >= 4, 'Expected owa-portrait to reference real HUD and touch control IDs');
  for (const id of referencedIds) {
    const idExists =
      combinedUiSrc.includes(`id="${id}"`) ||
      combinedUiSrc.includes(`id = '${id}'`) ||
      combinedUiSrc.includes(`createButton(doc, '${id}'`);
    assert.ok(idExists, `owa-portrait references #${id}, which was not found in contractor-hud.ts or touch-controls.ts`);
  }
});
