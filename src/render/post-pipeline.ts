import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  getBloomResolution,
  getTargetPixelRatio,
} from './mobile-tier.ts';

/**
 * Oppressive A24 / P.T. Horror AgX Finishing Pass:
 * - Deep cold-teal shadow grade with harsh tungsten contrast
 * - Claustrophobic tunnel-vision vignette tightening as the monster closes in
 * - Heavy proximity heartbeat crimson pulse, chromatic split, & 35mm dark-room grain
 * - Visceral horizontal VHS/trauma distortion glitch during jumpscare catch!
 * - Smooth curved eyelid blink shutter (Gary mode) & dud-grenade flashbang whiteout
 */
export class HorrorFilmPass extends Pass {
  private readonly fsQuad: FullScreenQuad;
  readonly material: THREE.ShaderMaterial;

  constructor() {
    super();
    this.needsSwap = false;
    this.material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uExposure: { value: 1.08 },
        uDanger: { value: 0 }, // 0..1 proximity terror + heartbeat pulse
        uScare: { value: 0 }, // 0..1 visceral jumpscare trauma glitch
        uBlink: { value: 0 }, // 0..1 eyelid shutter close
        uFlash: { value: 0 }, // 0..1 dud grenade concussive whiteout
        uLightning: { value: 0 }, // 0..1 cold-blue midnight lightning flash bleed
        uCrouch: { value: 0 }, // 0..1 subtle stealth crouch vignette tighten
        uGrain: { value: 0.036 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uTime;
        uniform float uExposure;
        uniform float uDanger;
        uniform float uScare;
        uniform float uBlink;
        uniform float uFlash;
        uniform float uLightning;
        uniform float uCrouch;
        uniform float uGrain;
        varying vec2 vUv;

        vec3 agxDefaultContrastApprox(vec3 x) {
          vec3 x2 = x * x;
          vec3 x4 = x2 * x2;
          return + 15.5     * x4 * x2
                 - 40.14    * x4 * x
                 + 31.96    * x4
                 - 6.868    * x2 * x
                 + 0.4298   * x2
                 + 0.1191   * x
                 - 0.00232;
        }

        vec3 agxToneMapping(vec3 color) {
          const mat3 agx_mat = mat3(
            0.842479062253094, 0.0423282422610123, 0.0423756549057051,
            0.0784335999999992, 0.878468636469772, 0.0784336,
            0.0792237451477643, 0.0791661274605434, 0.879142973793104
          );
          const mat3 agx_mat_inv = mat3(
            1.19687900512017, -0.0528968517574562, -0.0529716355144438,
            -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
            -0.0990297440797205, -0.0989611768448433, 1.15107367264116
          );
          const float min_ev = -12.47393;
          const float max_ev = 4.026069;

          vec3 val = max(color, vec3(1e-6));
          val = agx_mat * val;
          val = clamp(log2(val), min_ev, max_ev);
          val = (val - min_ev) / (max_ev - min_ev);
          val = agxDefaultContrastApprox(val);
          val = agx_mat_inv * val;

          // Deep desaturated A24 midnight horror contrast with cold-slate dark shadows
          vec3 lumaW = vec3(0.2126, 0.7152, 0.0722);
          float luma = dot(val, lumaW);
          val = pow(max(val, vec3(0.0)), vec3(1.12));
          val = mix(vec3(luma), val, 0.88);
          // Cool bleak shadow push
          float shadowMask = 1.0 - smoothstep(0.0, 0.35, luma);
          val = mix(val, val * vec3(0.86, 0.94, 1.08), shadowMask * 0.42);
          return clamp(val, 0.0, 1.0);
        }

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          vec2 uv = vUv;

          // Visceral horizontal tear / trauma jitter during jumpscare!
          if (uScare > 0.01) {
            float band = floor(uv.y * 42.0);
            float tear = (hash12(vec2(band, floor(uTime * 36.0))) - 0.5) * 0.045 * uScare;
            uv.x = clamp(uv.x + tear, 0.001, 0.999);
          }

          vec2 fromCenter = uv - 0.5;
          float r2 = dot(fromCenter, fromCenter);

          // Chromatic edge split surges with danger & jumpscare trauma!
          float caAmount = 0.0018 + uDanger * 0.011 + uScare * 0.022;
          vec2 caOff = fromCenter * r2 * caAmount * 3.5;
          float r = texture2D(tDiffuse, clamp(uv + caOff, 0.001, 0.999)).r;
          float g = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g;
          float b = texture2D(tDiffuse, clamp(uv - caOff, 0.001, 0.999)).b;

          vec3 hdr = vec3(r, g, b) * (uExposure + uLightning * 0.24);
          hdr += vec3(0.06, 0.11, 0.22) * uLightning * 0.38;
          vec3 col = agxToneMapping(hdr);

          // Concussive Dud Grenade flashbang whiteout
          col = mix(col, vec3(1.0, 0.96, 0.86), clamp(uFlash, 0.0, 1.0));

          // Heavy claustrophobic tunnel-vision vignette tightening as terror builds or when crouched!
          float vigStrength = 1.38 + uDanger * 0.85 + uScare * 0.9 + uCrouch * 0.38;
          float baseVig = clamp(1.0 - r2 * vigStrength, 0.11, 1.0);
          col *= baseVig;

          // Pulsing dark-blood adrenaline perimeter tint
          float edgeMask = smoothstep(0.10, 0.52, r2);
          vec3 bloodTint = vec3(0.45, 0.02, 0.03);
          col = mix(col, col * 0.25 + bloodTint * 0.55, edgeMask * clamp(uDanger + uScare * 0.8, 0.0, 1.0) * 0.85);

          // Gritty 35mm dark-room horror grain
          float n = hash12(gl_FragCoord.xy + fract(uTime * 27.13) * 100.0) - 0.5;
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float grainWeight = (uGrain + uDanger * 0.038 + uScare * 0.08) * (1.0 - smoothstep(0.65, 1.0, luma));
          col = clamp(col + n * grainWeight, 0.0, 1.0);

          // Smooth curved eyelid blink shutter (top & bottom lids snap shut!)
          if (uBlink > 0.001) {
            float lidCurve = abs(vUv.y - 0.5) + 0.09 * (fromCenter.x * fromCenter.x);
            float openHalf = mix(0.56, -0.05, clamp(uBlink, 0.0, 1.0));
            float lidMask = 1.0 - smoothstep(openHalf - 0.04, openHalf + 0.02, lidCurve);
            col *= lidMask;
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(null);
    this.fsQuad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

export interface HorrorPostPipelineOptions {
  isPhone?: boolean;
  pixelRatio?: number;
}

type SmaaPassInternal = SMAAPass & {
  _edgesRT?: THREE.WebGLRenderTarget;
  _weightsRT?: THREE.WebGLRenderTarget;
  edgesRT?: THREE.WebGLRenderTarget;
  weightsRT?: THREE.WebGLRenderTarget;
};

/**
 * Switches SMAAPass edge and blend-weight render targets to 8-bit UnsignedByteType
 * on phones, cutting SMAA intermediate VRAM in half without removing antialiasing.
 */
export function applyPhoneSmaaRenderTargetType(smaaPass: SMAAPass): {
  edgesRT: THREE.WebGLRenderTarget | null;
  weightsRT: THREE.WebGLRenderTarget | null;
} {
  const internal = smaaPass as SmaaPassInternal;
  const edgesRT = internal._edgesRT ?? internal.edgesRT ?? null;
  const weightsRT = internal._weightsRT ?? internal.weightsRT ?? null;
  if (edgesRT) {
    edgesRT.texture.type = THREE.UnsignedByteType;
    edgesRT.texture.needsUpdate = true;
  }
  if (weightsRT) {
    weightsRT.texture.type = THREE.UnsignedByteType;
    weightsRT.texture.needsUpdate = true;
  }
  return { edgesRT, weightsRT };
}

export interface HorrorPostPipeline {
  render: (params: {
    time: number;
    danger: number;
    scare?: number;
    blink: number;
    flash: number;
    lightning?: number;
    crouch?: number;
    exposure?: number;
  }) => void;
  setSize: (width: number, height: number, pixelRatio: number) => void;
  dispose: () => void;
  readonly composer: EffectComposer;
  readonly bloomPass: UnrealBloomPass | null;
  readonly smaaPass: SMAAPass | null;
  readonly filmPass: HorrorFilmPass;
}

export function createHorrorPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  lowPowerSoftwareGl = false,
  options: HorrorPostPipelineOptions = {},
): HorrorPostPipeline {
  const isPhone = Boolean(options.isPhone);
  const fallbackDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const rawPixelRatio =
    options.pixelRatio !== undefined && Number.isFinite(options.pixelRatio) && options.pixelRatio > 0
      ? options.pixelRatio
      : fallbackDpr;
  const pixelRatio = getTargetPixelRatio(rawPixelRatio, isPhone, lowPowerSoftwareGl);

  const rendererSize = new THREE.Vector2();
  renderer.getSize(rendererSize);
  const cssW =
    rendererSize.x > 0
      ? rendererSize.x
      : typeof window !== 'undefined' && window.innerWidth > 0
        ? window.innerWidth
        : 2;
  const cssH =
    rendererSize.y > 0
      ? rendererSize.y
      : typeof window !== 'undefined' && window.innerHeight > 0
        ? window.innerHeight
        : 2;

  const w = Math.max(2, Math.floor(cssW * pixelRatio));
  const h = Math.max(2, Math.floor(cssH * pixelRatio));

  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: lowPowerSoftwareGl ? THREE.UnsignedByteType : THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });

  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(cssW, cssH);

  const renderPass = new RenderPass(scene, camera);
  const bloomSize = getBloomResolution(cssW, cssH, pixelRatio, isPhone);
  const bloomPass = lowPowerSoftwareGl
    ? null
    : new UnrealBloomPass(new THREE.Vector2(bloomSize.width, bloomSize.height), 0.16, 0.36, 1.65);
  const smaaPass = lowPowerSoftwareGl ? null : new SMAAPass();
  if (smaaPass && isPhone) {
    applyPhoneSmaaRenderTargetType(smaaPass);
  }
  const filmPass = new HorrorFilmPass();

  composer.addPass(renderPass);
  if (bloomPass) {
    composer.addPass(bloomPass);
    // EffectComposer.addPass() calls pass.setSize(fullW, fullH); re-apply tier bloom size immediately at boot.
    bloomPass.setSize(bloomSize.width, bloomSize.height);
  }
  if (smaaPass) composer.addPass(smaaPass);
  composer.addPass(filmPass);

  return {
    composer,
    bloomPass,
    smaaPass,
    filmPass,
    render({ time, danger, scare = 0, blink, flash, lightning = 0, crouch = 0, exposure = 1.08 }) {
      filmPass.material.uniforms.uTime.value = time;
      filmPass.material.uniforms.uDanger.value = danger;
      filmPass.material.uniforms.uScare.value = scare;
      filmPass.material.uniforms.uBlink.value = blink;
      filmPass.material.uniforms.uFlash.value = flash;
      filmPass.material.uniforms.uLightning.value = lightning;
      filmPass.material.uniforms.uCrouch.value = crouch;
      filmPass.material.uniforms.uExposure.value = exposure;
      composer.render();
    },
    setSize(width, height, pr) {
      const effPr = getTargetPixelRatio(pr, isPhone, lowPowerSoftwareGl);
      const nextBloomSize = getBloomResolution(width, height, effPr, isPhone);
      composer.setPixelRatio(effPr);
      composer.setSize(width, height);
      bloomPass?.setSize(nextBloomSize.width, nextBloomSize.height);
    },
    dispose() {
      bloomPass?.materialHighPassFilter?.dispose();
      bloomPass?.dispose();
      smaaPass?.dispose();
      filmPass.dispose();
      rt.dispose();
      composer.dispose();
    },
  };
}
