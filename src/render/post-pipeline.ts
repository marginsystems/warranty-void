import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * Horror Cinematic AgX Finishing Pass:
 * - Blender 4.4 AgX Punchy tone mapping (rich midnight shadows, warm golden lamp roll-off)
 * - Dynamic proximity heartbeat crimson-dark vignette & edge chromatic aberration
 * - Luminance-aware 35mm horror film grain
 * - Smooth eyelid blink shutter (for Gary mode!) & dud-grenade concussive flashbang decay
 */
class HorrorFilmPass extends Pass {
  private readonly fsQuad: FullScreenQuad;
  readonly material: THREE.ShaderMaterial;

  constructor() {
    super();
    this.needsSwap = false;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uExposure: { value: 1.32 },
        uDanger: { value: 0 }, // 0..1 proximity terror + heartbeat pulse
        uBlink: { value: 0 }, // 0..1 eyelid shutter close
        uFlash: { value: 0 }, // 0..1 dud grenade concussive whiteout
        uGrain: { value: 0.026 },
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
        uniform float uBlink;
        uniform float uFlash;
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

          // Cinematic A24 horror grade: slightly deeper shadows, crisp warm-vs-moonlit separation
          vec3 lumaW = vec3(0.2126, 0.7152, 0.0722);
          float luma = dot(val, lumaW);
          val = pow(max(val, vec3(0.0)), vec3(1.03));
          val = mix(vec3(luma), val, 1.12);
          return clamp(val, 0.0, 1.0);
        }

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          vec2 fromCenter = vUv - 0.5;
          float r2 = dot(fromCenter, fromCenter);

          // Micro chromatic aberration increases with monster proximity!
          float caAmount = 0.0014 + uDanger * 0.0075;
          vec2 caOff = fromCenter * r2 * caAmount * 3.2;
          float r = texture2D(tDiffuse, clamp(vUv + caOff, 0.001, 0.999)).r;
          float g = texture2D(tDiffuse, clamp(vUv, 0.001, 0.999)).g;
          float b = texture2D(tDiffuse, clamp(vUv - caOff, 0.001, 0.999)).b;

          vec3 hdr = vec3(r, g, b) * uExposure;
          vec3 col = agxToneMapping(hdr);

          // Concussive Dud Grenade flashbang whiteout
          col = mix(col, vec3(1.0, 0.97, 0.88), clamp(uFlash, 0.0, 1.0));

          // Natural horror optical vignette + pulsing crimson heartbeat edge tint when monster is near!
          float baseVig = clamp(1.0 - r2 * 0.92, 0.42, 1.0);
          col *= baseVig;

          float edgeMask = smoothstep(0.14, 0.58, r2);
          vec3 crimsonTint = vec3(0.55, 0.04, 0.05);
          col = mix(col, col * 0.35 + crimsonTint * 0.42, edgeMask * uDanger * 0.72);

          // Organic fine 35mm horror film grain
          float n = hash12(gl_FragCoord.xy + fract(uTime * 23.17) * 100.0) - 0.5;
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float grainWeight = (uGrain + uDanger * 0.025) * (1.0 - smoothstep(0.68, 1.0, luma));
          col = clamp(col + n * grainWeight, 0.0, 1.0);

          // Smooth curved eyelid blink shutter (top & bottom lids meet smoothly!)
          if (uBlink > 0.001) {
            float lidCurve = abs(vUv.y - 0.5) + 0.08 * (fromCenter.x * fromCenter.x);
            float openHalf = mix(0.56, -0.04, clamp(uBlink, 0.0, 1.0));
            float lidMask = 1.0 - smoothstep(openHalf - 0.045, openHalf + 0.02, lidCurve);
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

export interface HorrorPostPipeline {
  render: (params: {
    time: number;
    danger: number;
    blink: number;
    flash: number;
    exposure?: number;
  }) => void;
  setSize: (width: number, height: number, pixelRatio: number) => void;
  dispose: () => void;
}

export function createHorrorPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
): HorrorPostPipeline {
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(2, Math.floor(window.innerWidth * pixelRatio));
  const h = Math.max(2, Math.floor(window.innerHeight * pixelRatio));

  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });

  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(window.innerWidth, window.innerHeight);

  const renderPass = new RenderPass(scene, camera);
  // Crisp selective bloom ONLY on hot banker lamps, fuse sparks, & glowing monster spectacles (zero milky haze!)
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.14, 0.34, 1.75);
  const smaaPass = new SMAAPass();
  const filmPass = new HorrorFilmPass();

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(smaaPass);
  composer.addPass(filmPass);

  return {
    render({ time, danger, blink, flash, exposure = 1.36 }) {
      filmPass.material.uniforms.uTime.value = time;
      filmPass.material.uniforms.uDanger.value = danger;
      filmPass.material.uniforms.uBlink.value = blink;
      filmPass.material.uniforms.uFlash.value = flash;
      filmPass.material.uniforms.uExposure.value = exposure;
      composer.render();
    },
    setSize(width, height, pr) {
      const rw = Math.max(2, Math.floor(width * pr));
      const rh = Math.max(2, Math.floor(height * pr));
      composer.setPixelRatio(pr);
      composer.setSize(width, height);
      bloomPass.setSize(rw, rh);
    },
    dispose() {
      bloomPass.dispose();
      smaaPass.dispose();
      filmPass.dispose();
      rt.dispose();
      composer.dispose();
    },
  };
}
