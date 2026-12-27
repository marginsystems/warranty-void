import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { ArchiveAudioEngine } from '../src/audio/archive-audio.ts';
import {
  createRenderLoopController,
  disposeRendererAndContext,
  disposeSceneResources,
} from '../src/render/webgl-lifecycle.ts';

function createFakeRafHarness() {
  let nextId = 1;
  const queued = new Map<number, (now: number) => void>();
  const cancelled: number[] = [];

  return {
    requestFrame(cb: (now: number) => void): number {
      const id = nextId++;
      queued.set(id, cb);
      return id;
    },
    cancelFrame(id: number): void {
      cancelled.push(id);
      queued.delete(id);
    },
    pendingCount(): number {
      return queued.size;
    },
    cancelledIds(): number[] {
      return cancelled;
    },
    flushOne(now: number): boolean {
      const first = queued.entries().next();
      if (first.done) return false;
      const [id, cb] = first.value;
      queued.delete(id);
      cb(now);
      return true;
    },
  };
}

test('single-RAF render loop never stacks duplicate chains across start, frames, and repeated visibility events', () => {
  const raf = createFakeRafHarness();
  let hidden = false;
  let frameCount = 0;
  let clockResets = 0;
  let suspendCount = 0;
  let resumeCount = 0;

  const ctrl = createRenderLoopController({
    onFrame: () => {
      frameCount += 1;
    },
    onResetClock: () => {
      clockResets += 1;
    },
    onSuspendAudio: () => {
      suspendCount += 1;
    },
    onResumeAudio: () => {
      resumeCount += 1;
    },
    requestFrame: raf.requestFrame,
    cancelFrame: raf.cancelFrame,
    isDocumentHidden: () => hidden,
  });

  // Repeated start() only queues one RAF
  assert.equal(ctrl.start(), true);
  assert.equal(ctrl.start(), false);
  assert.equal(raf.pendingCount(), 1);
  const firstId = ctrl.getRafId();
  assert.notEqual(firstId, null);

  // Running frames advances one-by-one while keeping pendingCount === 1
  assert.equal(raf.flushOne(16), true);
  assert.equal(frameCount, 1);
  assert.equal(raf.pendingCount(), 1);

  assert.equal(raf.flushOne(32), true);
  assert.equal(frameCount, 2);
  assert.equal(raf.pendingCount(), 1);

  // Repeated visible visibilitychange events while already running NEVER stack RAFs
  ctrl.handleVisibilityChange(false);
  ctrl.handleVisibilityChange(false);
  assert.equal(raf.pendingCount(), 1);

  // Hiding tab cancels the single pending RAF and suspends audio
  const activeIdBeforeHide = ctrl.getRafId()!;
  hidden = true;
  ctrl.handleVisibilityChange(true);
  assert.equal(raf.pendingCount(), 0);
  assert.equal(ctrl.hasPendingFrame(), false);
  assert.deepEqual(raf.cancelledIds(), [activeIdBeforeHide]);
  assert.equal(suspendCount, 1);

  // Returning to visible resets frame clock, resumes audio, and queues exactly one RAF
  const resetsBefore = clockResets;
  const resumesBefore = resumeCount;
  hidden = false;
  ctrl.handleVisibilityChange(false);
  assert.equal(clockResets, resetsBefore + 1);
  assert.equal(resumeCount, resumesBefore + 1);
  assert.equal(raf.pendingCount(), 1);

  // Calling visible again does not stack another RAF
  ctrl.handleVisibilityChange(false);
  assert.equal(raf.pendingCount(), 1);

  assert.equal(raf.flushOne(5000), true);
  assert.equal(frameCount, 3);
  assert.equal(raf.pendingCount(), 1);
});

test('starting while document is hidden defers RAF until tab becomes visible', () => {
  const raf = createFakeRafHarness();
  let hidden = true;
  let frames = 0;

  const ctrl = createRenderLoopController({
    onFrame: () => {
      frames += 1;
    },
    requestFrame: raf.requestFrame,
    cancelFrame: raf.cancelFrame,
    isDocumentHidden: () => hidden,
  });

  assert.equal(ctrl.start(), false);
  assert.equal(raf.pendingCount(), 0);
  assert.equal(frames, 0);

  hidden = false;
  ctrl.handleVisibilityChange(false);
  assert.equal(raf.pendingCount(), 1);
  assert.equal(raf.flushOne(16), true);
  assert.equal(frames, 1);
});

test('webglcontextlost prevents default, pauses RAF, blocks visibility resume, and webglcontextrestored resumes cleanly', () => {
  const raf = createFakeRafHarness();
  let hidden = false;
  let prevented = false;
  let lostCalls = 0;
  let restoredCalls = 0;
  let clockResets = 0;
  let frames = 0;

  const ctrl = createRenderLoopController({
    onFrame: () => {
      frames += 1;
    },
    onResetClock: () => {
      clockResets += 1;
    },
    onContextLost: () => {
      lostCalls += 1;
    },
    onContextRestored: () => {
      restoredCalls += 1;
    },
    requestFrame: raf.requestFrame,
    cancelFrame: raf.cancelFrame,
    isDocumentHidden: () => hidden,
  });

  ctrl.start();
  const idBeforeLoss = ctrl.getRafId()!;
  assert.equal(raf.pendingCount(), 1);

  ctrl.handleContextLost({
    preventDefault() {
      prevented = true;
    },
  });

  assert.equal(prevented, true);
  assert.equal(ctrl.isContextLost(), true);
  assert.equal(lostCalls, 1);
  assert.equal(raf.pendingCount(), 0);
  assert.deepEqual(raf.cancelledIds(), [idBeforeLoss]);

  // Tab visibility toggle while context is lost must NOT schedule RAF
  ctrl.handleVisibilityChange(false);
  assert.equal(raf.pendingCount(), 0);

  // Restoring context while hidden keeps RAF paused until visible
  hidden = true;
  ctrl.handleContextRestored();
  assert.equal(ctrl.isContextLost(), false);
  assert.equal(restoredCalls, 1);
  assert.equal(raf.pendingCount(), 0);

  // Becoming visible now resumes cleanly with single RAF
  hidden = false;
  ctrl.handleVisibilityChange(false);
  assert.equal(raf.pendingCount(), 1);
  assert.equal(raf.flushOne(100), true);
  assert.equal(frames, 1);

  // Restoring context while visible resumes immediately and resets clock
  ctrl.handleContextLost({ preventDefault() {} });
  assert.equal(raf.pendingCount(), 0);
  const resetsBefore = clockResets;
  ctrl.handleContextRestored();
  assert.equal(clockResets, resetsBefore + 1);
  assert.equal(raf.pendingCount(), 1);
});

test('pagehide honors BFCache persisted=true and disposeAll is idempotent across pagehide/beforeunload', () => {
  const raf = createFakeRafHarness();
  let disposeCount = 0;
  let frames = 0;

  const ctrl = createRenderLoopController({
    onFrame: () => {
      frames += 1;
    },
    onDispose: () => {
      disposeCount += 1;
    },
    requestFrame: raf.requestFrame,
    cancelFrame: raf.cancelFrame,
    isDocumentHidden: () => false,
  });

  ctrl.start();
  assert.equal(raf.pendingCount(), 1);

  // BFCache preservation (persisted === true) must NOT dispose
  ctrl.handlePageHide({ persisted: true });
  assert.equal(ctrl.isDisposed(), false);
  assert.equal(disposeCount, 0);
  assert.equal(raf.pendingCount(), 1);

  // True unload (persisted === false) disposes once and cancels pending RAF
  const pendingBeforeDispose = ctrl.getRafId()!;
  ctrl.handlePageHide({ persisted: false });
  assert.equal(ctrl.isDisposed(), true);
  assert.equal(disposeCount, 1);
  assert.equal(raf.pendingCount(), 0);
  assert.deepEqual(raf.cancelledIds(), [pendingBeforeDispose]);

  // Repeated disposeAll / pagehide / resume / context restore / start are complete no-ops
  ctrl.disposeAll();
  ctrl.handlePageHide({ persisted: false });
  ctrl.handleVisibilityChange(false);
  ctrl.handleContextRestored();
  assert.equal(ctrl.start(), false);
  assert.equal(disposeCount, 1);
  assert.equal(raf.pendingCount(), 0);
  assert.equal(frames, 0);
});

test('disposeSceneResources deduplicates shared geometries, materials, textures, uniforms, lights, and scene.environment', () => {
  const disposeCounts = new Map<object, number>();
  const track = <T extends { dispose: () => void }>(res: T): T => {
    const orig = res.dispose.bind(res);
    res.dispose = () => {
      disposeCounts.set(res, (disposeCounts.get(res) ?? 0) + 1);
      orig();
    };
    return res;
  };

  const scene = new THREE.Scene();

  const sharedGeo = track(new THREE.BoxGeometry(1, 1, 1));
  const sharedTex = track(new THREE.Texture());
  const roughTex = track(new THREE.Texture());
  const sharedMat = track(
    new THREE.MeshStandardMaterial({
      map: sharedTex,
      roughnessMap: roughTex,
    }),
  );

  // Two meshes sharing the same geometry, material, and textures
  const meshA = new THREE.Mesh(sharedGeo, sharedMat);
  const meshB = new THREE.Mesh(sharedGeo, sharedMat);
  scene.add(meshA, meshB);

  // Multi-material mesh
  const extraGeo = track(new THREE.PlaneGeometry(1, 1));
  const extraMat = track(new THREE.MeshBasicMaterial({ map: sharedTex }));
  const multiMesh = new THREE.Mesh(extraGeo, [sharedMat, extraMat]);
  scene.add(multiMesh);

  // ShaderMaterial with single and array texture uniforms
  const shaderGeo = track(new THREE.BufferGeometry());
  const uniformTexA = track(new THREE.Texture());
  const uniformTexB = track(new THREE.Texture());
  const shaderMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uSingle: { value: uniformTexA },
        uList: { value: [sharedTex, uniformTexB] },
      },
    }),
  );
  scene.add(new THREE.Mesh(shaderGeo, shaderMat));

  // SpotLight with gobo texture + shadow
  const goboTex = track(new THREE.Texture());
  const spotLight = track(new THREE.SpotLight(0xffffff, 2));
  spotLight.map = goboTex;
  scene.add(spotLight);

  // InstancedMesh
  const instGeo = track(new THREE.SphereGeometry(0.2));
  const instMat = track(new THREE.MeshBasicMaterial());
  const instMesh = track(new THREE.InstancedMesh(instGeo, instMat, 4));
  scene.add(instMesh);

  // Environment texture
  const envTex = track(new THREE.Texture());
  scene.environment = envTex;

  const stats = disposeSceneResources(scene);
  assert.equal(stats.geometries, 4);
  assert.equal(stats.materials, 4);
  assert.equal(stats.textures, 6);
  assert.equal(stats.lights, 1);
  assert.equal(scene.environment, null);

  for (const res of [
    sharedGeo,
    extraGeo,
    shaderGeo,
    instGeo,
    sharedMat,
    extraMat,
    shaderMat,
    instMat,
    sharedTex,
    roughTex,
    uniformTexA,
    uniformTexB,
    goboTex,
    envTex,
    spotLight,
    instMesh,
  ]) {
    assert.equal(disposeCounts.get(res), 1, 'Every unique scene resource must be disposed exactly once');
  }
});

test('disposeRendererAndContext disposes renderer, calls WEBGL_lose_context, and tolerates errors', () => {
  const order: string[] = [];
  disposeRendererAndContext({
    dispose() {
      order.push('renderer.dispose');
    },
    getContext() {
      return {
        getExtension(name: string) {
          order.push(`getExtension:${name}`);
          return {
            loseContext() {
              order.push('loseContext');
            },
          };
        },
      };
    },
  });
  assert.deepEqual(order, [
    'renderer.dispose',
    'getExtension:WEBGL_lose_context',
    'loseContext',
  ]);

  // Must not throw if context is already lost or throws during teardown
  assert.doesNotThrow(() => {
    disposeRendererAndContext({
      dispose() {
        throw new Error('already lost');
      },
      getContext() {
        return null;
      },
    });
  });
});

test('ArchiveAudioEngine suspend/resume/dispose handle unlocked and active AudioContext states safely', () => {
  const audio = new ArchiveAudioEngine();

  // Safe no-ops before AudioContext is unlocked by a user gesture
  assert.doesNotThrow(() => {
    audio.suspend();
    audio.resume();
    audio.dispose();
  });

  // Delegates suspend/resume/close cleanly when an AudioContext is attached
  const calls: string[] = [];
  const fakeCtx = {
    state: 'running' as 'running' | 'suspended' | 'closed',
    suspend() {
      calls.push('suspend');
      this.state = 'suspended';
      return Promise.resolve();
    },
    resume() {
      calls.push('resume');
      this.state = 'running';
      return Promise.resolve();
    },
    close() {
      calls.push('close');
      this.state = 'closed';
      return Promise.resolve();
    },
  };
  (audio as unknown as { ctx: typeof fakeCtx | null }).ctx = fakeCtx;

  audio.suspend();
  audio.suspend(); // Already suspended -> no second call
  audio.resume();
  audio.resume(); // Already running -> no second call
  audio.dispose();
  audio.dispose(); // Already disposed -> no second close

  assert.deepEqual(calls, ['suspend', 'resume', 'close']);
});
