import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GaryPose, MonsterKind, MonsterSimState } from '../sim/types.ts';
import { REMIX } from '../remix.config.ts';
import { applyArchiveDynamicBounce } from './archive-bounce.ts';
import { createGaryNameTagTexture } from './pbr-textures.ts';

/**
 * Injects UV-free 3D organic FBM-noise normal-mapped micro-relief (Mikkelsen surface-gradient bump),
 * necrotic flesh/bone mottling, frayed burlap blindfold texture, clammy wet blood roughness contrast,
 * and subtle cold moonlight silhouette rim onto sculpted monster meshes (ZERO checkerboard/grid patterns!).
 */
const ORGANIC_NOISE_GLSL = /* glsl */ `
float wvHash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float wvNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(wvHash31(i), wvHash31(i + vec3(1.0, 0.0, 0.0)), f.x),
      mix(wvHash31(i + vec3(0.0, 1.0, 0.0)), wvHash31(i + vec3(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(wvHash31(i + vec3(0.0, 0.0, 1.0)), wvHash31(i + vec3(1.0, 0.0, 1.0)), f.x),
      mix(wvHash31(i + vec3(0.0, 1.0, 1.0)), wvHash31(i + vec3(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}
`;

export function patchHorrorSculptMaterial(
  mat: THREE.MeshStandardMaterial,
  variant: 'gary_bone' | 'lib_cloth' | 'lib_skin' | 'blindfold',
  lowPowerSoftwareGl = false,
): void {
  if (variant === 'gary_bone') {
    mat.color.setHex(REMIX.gary.boneColor);
    mat.roughness = 0.88;
    mat.metalness = 0.03;
  } else if (variant === 'lib_cloth') {
    mat.color.setHex(REMIX.librarian.dressColor);
    mat.roughness = 0.94;
    mat.metalness = 0.03;
  } else if (variant === 'lib_skin') {
    mat.color.setHex(REMIX.librarian.skinColor);
    mat.roughness = 0.82;
    mat.metalness = 0.03;
  } else if (variant === 'blindfold') {
    mat.color.setHex(REMIX.librarian.blindfoldColor);
    mat.roughness = 0.92;
    mat.metalness = 0.02;
  }

  // On software CPU rasterizers (SwiftShader/llvmpipe), skip heavy 16-hash 3D noise + dFdx/dFdy derivatives
  // across 76k monster triangles while preserving the silhouette & lighting; hardware GPUs get full micro-relief!
  if (lowPowerSoftwareGl) {
    mat.needsUpdate = true;
    return;
  }

  mat.customProgramCacheKey = () => `wv_nightmare_sculpt_v5_${variant}`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSculptPos;\nvarying vec3 vSculptNorm;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSculptPos = position;\nvSculptNorm = normalize(normal);',
      );

    // Fast 2-octave organic 3D noise evaluated ONCE and shared across albedo, bump normal & roughness!
    const noiseSetup =
      variant === 'gary_bone' || variant === 'lib_skin'
        ? `
        float wvNLo = wvNoise3(vSculptPos * 16.0);
        float wvNHi = wvNoise3(vSculptPos * 52.0 + vec3(wvNLo * 1.8));
      `
        : variant === 'blindfold'
          ? `
        float wvNLo = wvNoise3(vSculptPos * 28.0);
        float wvNHi = wvNoise3(vSculptPos * 96.0 + vec3(wvNLo * 1.2));
      `
          : `
        float wvNLo = wvNoise3(vSculptPos * 11.0);
        float wvNHi = wvNoise3(vSculptPos * 40.0 + vec3(wvNLo * 1.4));
      `;

    const mottlingGlsl =
      variant === 'gary_bone' || variant === 'lib_skin'
        ? `
        ${noiseSetup}
        float crack = smoothstep(0.66, 0.94, abs(wvNHi * 2.0 - 1.0));
        float underShadow = mix(0.42, 1.0, smoothstep(-0.72, 0.36, vSculptNorm.y));
        vec3 bruise = mix(vec3(0.36, 0.32, 0.31), vec3(0.94, 0.89, 0.79), clamp((0.46 + wvNLo * 0.62) * underShadow, 0.0, 1.0));
        bruise = mix(bruise, vec3(0.24, 0.27, 0.34), smoothstep(0.54, 0.84, wvNLo) * 0.44);
        bruise = mix(bruise, vec3(0.30, 0.10, 0.10), crack * 0.34);
        diffuseColor.rgb *= bruise;
      `
        : variant === 'blindfold'
          ? `
        ${noiseSetup}
        float stain = smoothstep(0.42, 0.78, wvNLo + (1.0 - abs(vSculptNorm.y)) * 0.16);
        diffuseColor.rgb *= (0.78 + wvNHi * 0.24) * mix(vec3(0.86, 0.82, 0.74), vec3(0.36, 0.08, 0.08), stain * 0.66);
      `
          : `
        ${noiseSetup}
        float hemDirt = mix(0.42, 1.0, smoothstep(0.0, 0.78, vSculptPos.y));
        diffuseColor.rgb *= (0.64 + wvNLo * 0.42 + wvNHi * 0.14) * hemDirt;
      `;

    const bumpStrengthVal = variant === 'gary_bone' || variant === 'lib_skin' ? '0.018' : '0.014';

    const roughnessGlsl =
      variant === 'gary_bone' || variant === 'lib_skin'
        ? `
        float wetSpot = smoothstep(0.50, 0.84, wvNLo);
        roughnessFactor = clamp(roughnessFactor * mix(0.36, 1.0, 1.0 - wetSpot * 0.65), 0.20, 0.96);
      `
        : variant === 'blindfold'
          ? `
        float bloodWet = smoothstep(0.44, 0.78, wvNLo);
        roughnessFactor = clamp(roughnessFactor * mix(0.28, 1.0, 1.0 - bloodWet * 0.70), 0.18, 0.98);
      `
          : `
        float dampCloth = smoothstep(0.35, 0.80, wvNLo);
        roughnessFactor = clamp(roughnessFactor * mix(0.68, 1.0, dampCloth), 0.54, 0.98);
      `;

    const rimGlsl =
      variant === 'lib_cloth'
        ? `
        float fresnelRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.8);
        outgoingLight += vec3(0.018, 0.026, 0.040) * fresnelRim;
      `
        : `
        float fresnelRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.4);
        outgoingLight += vec3(0.024, 0.018, 0.020) * fresnelRim;
      `;

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSculptPos;\nvarying vec3 vSculptNorm;\n${ORGANIC_NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${mottlingGlsl}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${roughnessGlsl}`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float bumpH = wvNLo * 0.55 + wvNHi * 0.45;
          vec3 surfPos = -vViewPosition;
          vec3 dPosX = dFdx( surfPos );
          vec3 dPosY = dFdy( surfPos );
          float dHx = dFdx( bumpH );
          float dHy = dFdy( bumpH );
          vec3 r1 = cross( dPosY, normal );
          vec3 r2 = cross( normal, dPosX );
          float det = dot( dPosX, r1 );
          float absDet = abs( det );
          if ( absDet > 1e-7 ) {
            vec3 surfGrad = sign( det ) * ( dHx * r1 + dHy * r2 );
            normal = normalize( absDet * normal - surfGrad * ${bumpStrengthVal} );
          }
        }
        `,
      )
      .replace('#include <opaque_fragment>', `${rimGlsl}\n#include <opaque_fragment>`);
  };
  mat.needsUpdate = true;
}

interface LibrarianParts {
  body: THREE.Object3D | null;
  head: THREE.Object3D | null;
  jaw: THREE.Object3D | null;
  armL: THREE.Object3D | null;
  armLFore: THREE.Object3D | null;
  shushArm: THREE.Object3D | null;
  shushArmFore: THREE.Object3D | null;
  pages: THREE.Object3D | null;
}

interface GaryParts {
  torso: THREE.Object3D | null;
  head: THREE.Object3D | null;
  jaw: THREE.Object3D | null;
  armL: THREE.Object3D | null;
  armLFore: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  armRFore: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  legLLower: THREE.Object3D | null;
  legR: THREE.Object3D | null;
  legRLower: THREE.Object3D | null;
}

export class MonsterVisualRig {
  readonly group = new THREE.Group();
  private libRoot: THREE.Object3D | null = null;
  private garyRoot: THREE.Object3D | null = null;
  private libParts: LibrarianParts = {
    body: null,
    head: null,
    jaw: null,
    armL: null,
    armLFore: null,
    shushArm: null,
    shushArmFore: null,
    pages: null,
  };
  private garyParts: GaryParts = {
    torso: null,
    head: null,
    jaw: null,
    armL: null,
    armLFore: null,
    armR: null,
    armRFore: null,
    legL: null,
    legLLower: null,
    legR: null,
    legRLower: null,
  };
  // Permanently visible point light (intensity modulated cleanly to 0..N without shader recompiles!)
  // Kept ultra-faint in normal gameplay so monsters genuinely lurk inside black shadows until hit by flashlight!
  private readonly scareLight: THREE.PointLight;
  private walkPhase = 0;
  private lastGaryPose: GaryPose | null = null;
  private activeKind: MonsterKind | null = null;
  private libJawRestY = 0;
  private garyTorsoRestY = 1.295;
  private garyJawRestY = 0;
  private libEyeMat: THREE.MeshStandardMaterial | null = null;
  private garyEyeMat: THREE.MeshStandardMaterial | null = null;
  private readonly lowPowerSoftwareGl: boolean;

  constructor(lowPowerSoftwareGl = false) {
    this.lowPowerSoftwareGl = lowPowerSoftwareGl;
    this.scareLight = new THREE.PointLight(0xd2dde8, 0.14, 3.6, 2.0);
    this.scareLight.position.set(0, 2.22, 0.36);
    this.group.add(this.scareLight);
  }

  async load(
    loader: GLTFLoader,
    preloaded?: { libGltf: Promise<GLTF>; garyGltf: Promise<GLTF> },
  ): Promise<void> {
    const [libGltf, garyGltf] = await Promise.all([
      preloaded?.libGltf ?? loader.loadAsync('./models/librarian.glb'),
      preloaded?.garyGltf ?? loader.loadAsync('./models/gary.glb'),
    ]);

    this.libRoot = libGltf.scene;
    this.libRoot.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            if (m.name.includes('Lib_Dress') || m.name.includes('Lib_Cardigan')) {
              patchHorrorSculptMaterial(m, 'lib_cloth', this.lowPowerSoftwareGl);
            } else if (m.name.includes('Lib_Skin')) {
              patchHorrorSculptMaterial(m, 'lib_skin', this.lowPowerSoftwareGl);
            } else if (m.name.includes('Lib_Blindfold')) {
              patchHorrorSculptMaterial(m, 'blindfold', this.lowPowerSoftwareGl);
            } else if (m.name.includes('Lib_Teeth')) {
              m.color.setHex(0x887d65);
              m.roughness = 0.32;
              m.metalness = 0.02;
            } else if (m.name.includes('Lib_Sinew')) {
              m.color.setHex(0x281212);
              m.roughness = 0.45;
            } else if (m.name.includes('Lib_DarkVoid')) {
              m.color.setHex(0x020102);
              m.roughness = 0.99;
              m.emissive.setHex(0x000000);
            } else if (m.name.includes('Lib_EyeGlint')) {
              this.libEyeMat = m;
              m.emissive.setHex(0xc8d2b4);
              m.emissiveIntensity = 1.1;
            }
          }
        }
      }
      if (o.name === 'Body') this.libParts.body = o;
      if (o.name === 'Head') this.libParts.head = o;
      if (o.name === 'Jaw') {
        this.libParts.jaw = o;
        this.libJawRestY = o.position.y;
      }
      if (o.name === 'ArmL') this.libParts.armL = o;
      if (o.name === 'ArmL_Fore') this.libParts.armLFore = o;
      if (o.name === 'ShushArm') this.libParts.shushArm = o;
      if (o.name === 'ShushArm_Fore') this.libParts.shushArmFore = o;
      if (o.name === 'FloatingPages') this.libParts.pages = o;
    });
    this.group.add(this.libRoot);

    this.garyRoot = garyGltf.scene;
    this.garyRoot.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            if (m.name.includes('Gary_Skin')) {
              patchHorrorSculptMaterial(m, 'gary_bone', this.lowPowerSoftwareGl);
            } else if (m.name.includes('Gary_Teeth')) {
              m.color.setHex(0x857a62);
              m.roughness = 0.32;
              m.metalness = 0.02;
            } else if (m.name.includes('Gary_Sinew')) {
              m.color.setHex(0x281212);
              m.roughness = 0.46;
            } else if (m.name.includes('Gary_Dark')) {
              m.color.setHex(0x020102);
              m.roughness = 0.99;
              m.metalness = 0.0;
              m.emissive.setHex(0x000000);
            } else if (m.name.includes('Gary_HiVis')) {
              m.roughness = 0.88;
              m.emissiveIntensity = 0.0;
            } else if (m.name.includes('Gary_EyeGlint')) {
              this.garyEyeMat = m;
              m.emissive.setHex(0xb8c8be);
              m.emissiveIntensity = 1.05;
            }
          }
        }
      }
      if (o.name === 'Torso') {
        this.garyParts.torso = o;
        this.garyTorsoRestY = o.position.y;
      }
      if (o.name === 'Head') this.garyParts.head = o;
      if (o.name === 'Jaw') {
        this.garyParts.jaw = o;
        this.garyJawRestY = o.position.y;
      }
      if (o.name === 'ArmL') this.garyParts.armL = o;
      if (o.name === 'ArmL_Fore') this.garyParts.armLFore = o;
      if (o.name === 'ArmR') this.garyParts.armR = o;
      if (o.name === 'ArmR_Fore') this.garyParts.armRFore = o;
      if (o.name === 'LegL') this.garyParts.legL = o;
      if (o.name === 'LegL_Lower') this.garyParts.legLLower = o;
      if (o.name === 'LegR') this.garyParts.legR = o;
      if (o.name === 'LegR_Lower') this.garyParts.legRLower = o;
    });

    // Attach grimy crooked "HELLO MY NAME IS: GARY" contractor badge onto Gary's torn left vest flap
    // (leaves the real bare anatomical sternum & ribcage completely unobstructed in the center!)
    if (this.garyParts.torso) {
      const tagMat = new THREE.MeshStandardMaterial({
        map: createGaryNameTagTexture(),
        color: new THREE.Color(0xc2b7a6),
        roughness: 0.76,
      });
      const chestTag = new THREE.Mesh(new THREE.PlaneGeometry(0.095, 0.058), tagMat);
      chestTag.position.set(0.118, 0.56, 0.145);
      chestTag.rotation.set(0, 0.42, 0.14);
      this.garyParts.torso.add(chestTag);
    }

    this.group.add(this.garyRoot);
    if (!this.lowPowerSoftwareGl) {
      applyArchiveDynamicBounce(this.group, {
        excludeNames: ['Lib_DarkVoid', 'Gary_Dark', 'Lib_EyeGlint', 'Gary_EyeGlint'],
      });
    }
    this.activeKind = null;
    this.setActiveKind('librarian');
  }

  setActiveKind(kind: MonsterKind): void {
    if (this.activeKind === kind && this.libRoot && this.garyRoot) return;
    this.activeKind = kind;
    if (this.libRoot) this.libRoot.visible = kind === 'librarian';
    if (this.garyRoot) this.garyRoot.visible = kind === 'gary';
  }

  /** World-space position of the monster's skull face for visceral jumpscare camera lock-on! */
  getFaceWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    const head = this.activeKind === 'librarian' ? this.libParts.head : this.garyParts.head;
    if (head) {
      head.getWorldPosition(out);
      out.y += 0.14;
      return out;
    }
    return out.set(this.group.position.x, 2.34, this.group.position.z);
  }

  update(state: MonsterSimState, time: number, dt: number, jumpscareProgress = 0, isTitle = false): void {
    this.setActiveKind(state.kind);
    this.group.position.set(state.x, 0, state.z);

    // Handle Gary's psychological Shadow Vanish cleanly (hides mesh & zeroes scareLight intensity without light.visible toggles!)
    const vanished = state.kind === 'gary' && state.vanishTimer > 0 && jumpscareProgress <= 0 && !isTitle;
    if (this.garyRoot && state.kind === 'gary') {
      this.garyRoot.visible = !vanished;
    }
    if (vanished) {
      this.scareLight.intensity = 0;
      return;
    }

    if (state.kind === 'gary' || jumpscareProgress > 0) {
      this.group.rotation.y = state.yaw;
    } else {
      let diff = state.yaw - this.group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.group.rotation.y += diff * Math.min(1, dt * 11.0);
    }

    // Scare rim-light: near-invisible in gameplay darkness so monster stays terrifyingly obscured until flashlight hits,
    // softly reveals silhouette on title screen, and blasts stark crimson-white strobe during jumpscare!
    if (jumpscareProgress > 0) {
      const strobe = Math.sin(time * 58.0) > -0.25 ? 1.0 : 0.35;
      this.scareLight.color.setHex(0xffbaa8);
      this.scareLight.intensity = (state.kind === 'librarian' ? 5.2 : 7.2) * strobe;
      this.scareLight.position.set(0, 2.10, 1.15);
    } else if (isTitle) {
      this.scareLight.color.setHex(0xb8c6d8);
      this.scareLight.intensity = 0.85;
      this.scareLight.position.set(-0.12, 2.24, 0.48);
    } else {
      this.scareLight.color.setHex(state.kind === 'librarian' ? 0x9aa8b8 : 0x8ea6c8);
      this.scareLight.intensity = 0.12;
      this.scareLight.position.set(0, 2.25, 0.36);
    }

    if (state.kind === 'librarian') {
      if (this.libEyeMat) {
        const enraged =
          jumpscareProgress > 0 ||
          state.librarianState === 'SHUSH' ||
          state.librarianState === 'CHASE' ||
          state.librarianState === 'INVESTIGATE_SPRINT';
        const eyePulse = 0.85 + 0.15 * Math.sin(time * (enraged ? 24.0 : 4.2));
        this.libEyeMat.emissive.setHex(enraged ? REMIX.librarian.angryEyeColor : REMIX.librarian.calmEyeColor);
        this.libEyeMat.emissiveIntensity = (jumpscareProgress > 0 ? 4.8 : enraged ? 3.2 : 1.15) * eyePulse;
      }
      this.animateLibrarian(state, time, dt, jumpscareProgress);
    } else {
      if (this.garyEyeMat) {
        const fierce = jumpscareProgress > 0 || state.garyState === 'STALK';
        const eyePulse = 0.85 + 0.15 * Math.sin(time * (fierce ? 22.0 : 3.5));
        this.garyEyeMat.emissive.setHex(jumpscareProgress > 0 ? 0xff4030 : state.observedByPlayer ? REMIX.gary.eyeColor : 0x8ea89c);
        this.garyEyeMat.emissiveIntensity = (jumpscareProgress > 0 ? 4.8 : state.observedByPlayer ? 2.4 : 1.1) * eyePulse;
      }
      this.animateGary(state, time, dt, jumpscareProgress);
    }
  }

  private animateLibrarian(s: MonsterSimState, time: number, dt: number, jumpscareProgress: number): void {
    const p = this.libParts;
    const moving = s.speed > 0.15;
    const sprinting = s.librarianState === 'INVESTIGATE_SPRINT' || s.librarianState === 'CHASE';
    const shushing = s.librarianState === 'SHUSH';
    const distracted = s.librarianState === 'DISTRACTED';
    const stunned = s.librarianState === 'STUNNED';
    const lurking = s.lurkPauseTimer > 0 && s.librarianState === 'PATROL';

    // Asymmetric limping surge cadence!
    this.walkPhase += dt * (sprinting ? 14.5 : moving ? 6.2 : 1.9);
    const limp = Math.sin(this.walkPhase) + 0.38 * Math.sin(this.walkPhase * 2.0 + 0.6);

    // Visceral Jumpscare: Lunges violently forward with jaws unhinged & claws tearing at camera!
    if (jumpscareProgress > 0) {
      const vib = Math.sin(time * 75.0);
      if (p.body) {
        p.body.position.y = -0.18 + Math.sin(time * 42.0) * 0.04;
        p.body.rotation.set(0.32 + vib * 0.06, 0, Math.cos(time * 51.0) * 0.14);
      }
      if (p.head) {
        p.head.rotation.set(-0.24 + vib * 0.08, Math.sin(time * 48.0) * 0.18, Math.cos(time * 62.0) * 0.28);
      }
      if (p.jaw) {
        // Impossibly wide unhinged screaming jaw!
        p.jaw.rotation.set(0.88 + Math.abs(vib) * 0.14, 0, 0);
        p.jaw.position.y = this.libJawRestY - 0.032;
      }
      if (p.armL) p.armL.rotation.set(-1.75 + vib * 0.25, 0.18, 0.32);
      if (p.armLFore) p.armLFore.rotation.set(-0.65, 0, -0.2);
      if (p.shushArm) p.shushArm.rotation.set(-1.65 - vib * 0.25, -0.22, -0.35);
      if (p.shushArmFore) p.shushArmFore.rotation.set(-0.55, 0, 0.25);
      return;
    }

    if (p.body) {
      if (stunned) {
        p.body.position.set(0, 0.0, 0);
        p.body.rotation.set(-0.24 + Math.sin(time * 7.0) * 0.09, 0, Math.sin(time * 4.5) * 0.26);
      } else if (distracted) {
        const bopFreq = s.distractKind === 'hold_music' ? 5.2 : 2.2;
        p.body.position.set(0, Math.abs(Math.sin(time * bopFreq)) * 0.045, 0);
        p.body.rotation.set(s.distractKind === 'confetti' ? 0.24 : 0.04, 0, Math.sin(time * bopFreq * 0.5) * 0.14);
      } else if (lurking) {
        // Terrifying P.T.-style corner-peeking: cranes entire gaunt torso & head sideways past a bookcase edge!
        const peekSign = s.twitchSign || 1;
        const targetPeekX = 0.26 * peekSign;
        p.body.position.x += (targetPeekX - p.body.position.x) * Math.min(1, dt * 6.5);
        p.body.position.y = Math.sin(time * 1.4) * 0.015;
        p.body.rotation.set(0.18, 0, -0.26 * peekSign + Math.sin(time * 2.1) * 0.025);
      } else {
        // Smoothly pull back from corner-peek lean into unnatural hunched predatory limp!
        p.body.position.x *= Math.exp(-dt * 9.0);
        p.body.position.y = (moving ? Math.abs(limp) * 0.055 : Math.sin(time * 1.6) * 0.015);
        p.body.rotation.set(
          sprinting ? 0.34 + Math.sin(this.walkPhase) * 0.06 : shushing ? -0.10 : 0.11 + limp * 0.04,
          0,
          sprinting ? Math.sin(this.walkPhase * 0.5) * 0.16 : limp * 0.075,
        );
      }
    }

    // Violent neck-crack head-snap twitches (like Jacob's Ladder / P.T.!)
    const snapAngle = s.twitchImpulse * s.twitchSign * 0.58;
    const microSpasm =
      Math.sin(time * 31.0) * Math.sin(time * 13.7) > 0.78 ? Math.sin(time * 79.0) * 0.28 : 0;

    if (p.head) {
      if (stunned) {
        p.head.rotation.set(0.28, Math.sin(time * 13.0) * 0.52, Math.cos(time * 9.0) * 0.38);
      } else if (distracted && s.distractKind === 'hold_music') {
        p.head.rotation.set(Math.sin(time * 5.2) * 0.12, Math.sin(time * 2.6) * 0.28, Math.sin(time * 2.6) * 0.22);
      } else if (distracted && s.distractKind === 'confetti') {
        p.head.rotation.set(0.42, Math.sin(time * 1.9) * 0.45, Math.sin(time * 2.2) * 0.15);
      } else {
        p.head.rotation.set(
          shushing ? -0.14 : sprinting ? -0.26 : 0.06,
          microSpasm + snapAngle * 0.45 + Math.sin(time * 1.3) * 0.14,
          snapAngle + microSpasm * 0.8 + (lurking ? 0.28 * s.twitchSign : 0),
        );
      }
    }

    // Hinged lower Jaw: slack & trembling while stalking, snapping WIDE OPEN on SHUSH & CHASE!
    if (p.jaw) {
      if (shushing) {
        const open = 0.48 + s.shushProgress * 0.32 + Math.sin(time * 42.0) * 0.04;
        p.jaw.rotation.set(open, 0, 0);
        p.jaw.position.y = this.libJawRestY - 0.024 * Math.min(1, open / 0.65);
      } else if (sprinting) {
        p.jaw.rotation.set(0.68 + Math.sin(time * 22.0) * 0.12, 0, 0);
        p.jaw.position.y = this.libJawRestY - 0.026;
      } else if (stunned) {
        p.jaw.rotation.set(0.55, 0, 0);
        p.jaw.position.y = this.libJawRestY - 0.018;
      } else if (distracted) {
        p.jaw.rotation.set(0.10, 0, 0);
        p.jaw.position.y = this.libJawRestY;
      } else {
        // Slack hanging dead jaw rattling softly with every limp step!
        const open = 0.18 + Math.max(0, Math.sin(time * 4.2)) * 0.11 + s.twitchImpulse * 0.32;
        p.jaw.rotation.set(open, 0, 0);
        p.jaw.position.y = this.libJawRestY - 0.012 * open;
      }
    }

    // Articulated Shushing Right Arm (Shoulder + Forearm — real hanging anatomical skeletal arm swings up to skull on SHUSH!)
    if (p.shushArm && p.shushArmFore) {
      if (shushing) {
        const lift = Math.sin(s.shushProgress * Math.PI * 0.5);
        p.shushArm.rotation.set(-1.35 * lift + Math.sin(time * 44.0) * 0.045, 0.34 * lift, -0.18 * lift);
        p.shushArmFore.rotation.set(-1.38 * lift, 0, 0.24 * lift);
      } else if (sprinting) {
        // Clawing wildly forward toward the player!
        p.shushArm.rotation.set(-1.18 + Math.sin(this.walkPhase) * 0.35, -0.15, -0.18);
        p.shushArmFore.rotation.set(-0.48 + Math.cos(this.walkPhase) * 0.25, 0, 0.1);
      } else if (stunned) {
        p.shushArm.rotation.set(0.35, 0, -0.65);
        p.shushArmFore.rotation.set(-0.7, 0, 0);
      } else {
        p.shushArm.rotation.set(-0.10 + Math.sin(this.walkPhase) * 0.14, 0, -0.06);
        p.shushArmFore.rotation.set(-0.28 + microSpasm * 0.4, 0, 0);
      }
    }

    // Articulated Spidery Left Claw Arm (Shoulder + Forearm)
    if (p.armL && p.armLFore) {
      if (sprinting) {
        p.armL.rotation.set(-1.25 - Math.sin(this.walkPhase) * 0.42, 0.15, 0.22);
        p.armLFore.rotation.set(-0.52 + Math.sin(this.walkPhase) * 0.3, 0, -0.12);
      } else if (distracted) {
        p.armL.rotation.set(-0.22, 0, 0.20 + Math.sin(time * 5.2) * 0.15);
        p.armLFore.rotation.set(-0.3, 0, 0);
      } else {
        p.armL.rotation.set(-0.12 + limp * 0.22, 0, 0.08);
        p.armLFore.rotation.set(-0.35 + Math.sin(time * 5.5) * 0.08 + microSpasm * 0.5, 0, 0);
      }
    }

    if (p.pages) {
      p.pages.rotation.y = time * (sprinting ? 3.2 : 0.65);
      p.pages.position.y = Math.sin(time * 1.9) * 0.07;
    }
  }

  private animateGary(s: MonsterSimState, time: number, dt: number, jumpscareProgress: number): void {
    const p = this.garyParts;
    const baseY = this.garyTorsoRestY;

    if (jumpscareProgress > 0) {
      const vib = Math.sin(time * 80.0);
      if (p.torso) {
        p.torso.position.y = baseY - 0.14;
        p.torso.rotation.set(0.36 + vib * 0.06, 0, Math.cos(time * 55.0) * 0.16);
      }
      if (p.head) p.head.rotation.set(-0.30, vib * 0.15, 0.32 * Math.sign(vib || 1));
      if (p.jaw) {
        p.jaw.rotation.set(0.84, 0, 0);
        p.jaw.position.y = this.garyJawRestY - 0.022;
      }
      if (p.armL) p.armL.rotation.set(-1.85 + vib * 0.2, 0.25, 0.35);
      if (p.armLFore) p.armLFore.rotation.set(-0.55, 0, 0);
      if (p.armR) p.armR.rotation.set(-1.85 - vib * 0.2, -0.25, -0.35);
      if (p.armRFore) p.armRFore.rotation.set(-0.55, 0, 0);
      return;
    }

    if (s.garyState === 'STUNNED') {
      if (p.torso) p.torso.rotation.set(-0.28, Math.sin(time * 8.0) * 0.25, Math.cos(time * 6.0) * 0.22);
      if (p.jaw) {
        p.jaw.rotation.set(0.5, 0, 0);
        p.jaw.position.y = this.garyJawRestY - 0.012;
      }
      if (p.armL) p.armL.rotation.set(-1.9, 0, 0.7);
      if (p.armR) p.armR.rotation.set(-1.9, 0, -0.7);
      return;
    }

    if (s.garyState === 'FROZEN_POSE') {
      if (this.lastGaryPose !== s.garyPose) {
        this.lastGaryPose = s.garyPose;
        this.applyGaryPose(s.garyPose);
      }
      return;
    }

    // STALKING unobserved: frantic hunched predatory spider-lunge strides!
    this.lastGaryPose = null;
    this.walkPhase += dt * 15.0;
    const sw = Math.sin(this.walkPhase);
    if (p.torso) {
      p.torso.position.y = baseY - 0.07 + Math.abs(sw) * 0.06;
      p.torso.rotation.set(0.30, sw * 0.18, sw * 0.12);
    }
    if (p.head) p.head.rotation.set(-0.22, -sw * 0.18, 0.35 * Math.sin(this.walkPhase * 0.5));
    if (p.jaw) {
      p.jaw.rotation.set(0.50, 0, 0);
      p.jaw.position.y = this.garyJawRestY - 0.012;
    }
    if (p.armL) p.armL.rotation.set(-1.15 + sw * 0.75, 0, 0.24);
    if (p.armLFore) p.armLFore.rotation.set(-0.65, 0, 0);
    if (p.armR) p.armR.rotation.set(-1.15 - sw * 0.75, 0, -0.24);
    if (p.armRFore) p.armRFore.rotation.set(-0.65, 0, 0);
    if (p.legL) p.legL.rotation.set(sw * 0.65, 0, 0);
    if (p.legLLower) p.legLLower.rotation.set(Math.max(0, -sw) * 0.85, 0, 0);
    if (p.legR) p.legR.rotation.set(-sw * 0.65, 0, 0);
    if (p.legRLower) p.legRLower.rotation.set(Math.max(0, sw) * 0.85, 0, 0);
  }

  private applyGaryPose(pose: GaryPose): void {
    const p = this.garyParts;
    const baseY = this.garyTorsoRestY;
    // Reset joints cleanly first
    if (p.torso) {
      p.torso.position.y = baseY;
      p.torso.rotation.set(0, 0, 0);
    }
    if (p.head) p.head.rotation.set(0, 0, 0);
    if (p.jaw) {
      p.jaw.rotation.set(0.28, 0, 0);
      p.jaw.position.y = this.garyJawRestY - 0.006;
    }
    if (p.armL) p.armL.rotation.set(0, 0, 0);
    if (p.armLFore) p.armLFore.rotation.set(0, 0, 0);
    if (p.armR) p.armR.rotation.set(0, 0, 0);
    if (p.armRFore) p.armRFore.rotation.set(0, 0, 0);
    if (p.legL) p.legL.rotation.set(0, 0, 0);
    if (p.legLLower) p.legLLower.rotation.set(0, 0, 0);
    if (p.legR) p.legR.rotation.set(0, 0, 0);
    if (p.legRLower) p.legRLower.rotation.set(0, 0, 0);

    if (pose === 'JAZZ_HANDS') {
      if (p.torso) {
        p.torso.position.y = baseY - 0.07;
        p.torso.rotation.set(0.18, 0.14, -0.14);
      }
      if (p.head) p.head.rotation.set(-0.22, -0.12, 0.58);
      if (p.jaw) {
        p.jaw.rotation.set(0.66, 0, 0);
        p.jaw.position.y = this.garyJawRestY - 0.016;
      }
      if (p.armL) p.armL.rotation.set(-2.25, 0.25, 0.55);
      if (p.armLFore) p.armLFore.rotation.set(-0.45, 0, 0.25);
      if (p.armR) p.armR.rotation.set(-2.15, -0.25, -0.58);
      if (p.armRFore) p.armRFore.rotation.set(-0.35, 0, -0.25);
      if (p.legL) p.legL.rotation.set(-0.32, 0, 0.14);
      if (p.legLLower) p.legLLower.rotation.set(0.45, 0, 0);
      if (p.legR) p.legR.rotation.set(0.28, 0, -0.14);
    } else if (pose === 'TIPTOE_SNEAK') {
      if (p.torso) {
        p.torso.position.y = baseY - 0.18;
        p.torso.rotation.set(0.46, -0.18, 0.16);
      }
      if (p.head) p.head.rotation.set(-0.48, 0.22, -0.45);
      if (p.jaw) {
        p.jaw.rotation.set(0.58, 0, 0);
        p.jaw.position.y = this.garyJawRestY - 0.014;
      }
      if (p.armL) p.armL.rotation.set(-1.35, 0.35, 0.25);
      if (p.armLFore) p.armLFore.rotation.set(-0.95, 0, 0);
      if (p.armR) p.armR.rotation.set(-1.55, -0.18, -0.22);
      if (p.armRFore) p.armRFore.rotation.set(-0.55, 0, 0);
      if (p.legL) p.legL.rotation.set(-0.55, 0, 0);
      if (p.legLLower) p.legLLower.rotation.set(0.92, 0, 0);
      if (p.legR) p.legR.rotation.set(0.32, 0, 0);
      if (p.legRLower) p.legRLower.rotation.set(0.38, 0, 0);
    } else if (pose === 'REACHING_SHELF') {
      if (p.torso) {
        p.torso.position.y = baseY - 0.05;
        p.torso.rotation.set(0.34, 0.28, -0.12);
      }
      if (p.head) p.head.rotation.set(-0.32, -0.28, 0.42);
      if (p.jaw) {
        p.jaw.rotation.set(0.72, 0, 0);
        p.jaw.position.y = this.garyJawRestY - 0.018;
      }
      if (p.armR) p.armR.rotation.set(-1.72, 0.12, -0.08);
      if (p.armRFore) p.armRFore.rotation.set(-0.18, 0, 0);
      if (p.armL) p.armL.rotation.set(0.45, 0, 0.35);
      if (p.armLFore) p.armLFore.rotation.set(-0.85, 0, 0);
      if (p.legL) p.legL.rotation.set(-0.42, 0, 0);
      if (p.legLLower) p.legLLower.rotation.set(0.55, 0, 0);
      if (p.legR) p.legR.rotation.set(0.44, 0, 0);
    } else if (pose === 'POLITE_WAVE') {
      if (p.torso) {
        p.torso.position.y = baseY;
        p.torso.rotation.set(0.08, -0.16, -0.18);
      }
      if (p.head) p.head.rotation.set(-0.12, 0.16, 0.68);
      if (p.jaw) {
        p.jaw.rotation.set(0.46, 0, 0);
        p.jaw.position.y = this.garyJawRestY - 0.011;
      }
      if (p.armR) p.armR.rotation.set(-2.35, 0.12, -0.45);
      if (p.armRFore) p.armRFore.rotation.set(-0.42, 0, 0.3);
      if (p.armL) p.armL.rotation.set(0.15, 0, 0.12);
      if (p.armLFore) p.armLFore.rotation.set(-0.25, 0, 0);
    } else {
      // MID_STRIDE — twisted dead sprint frozen inches away!
      if (p.torso) {
        p.torso.position.y = baseY - 0.10;
        p.torso.rotation.set(0.40, -0.22, 0.12);
      }
      if (p.head) p.head.rotation.set(-0.42, 0.24, -0.52);
      if (p.jaw) {
        p.jaw.rotation.set(0.62, 0, 0);
        p.jaw.position.y = this.garyJawRestY - 0.016;
      }
      if (p.armL) p.armL.rotation.set(-1.45, 0.1, 0.25);
      if (p.armLFore) p.armLFore.rotation.set(-0.62, 0, 0);
      if (p.armR) p.armR.rotation.set(0.65, 0, -0.22);
      if (p.armRFore) p.armRFore.rotation.set(-0.55, 0, 0);
      if (p.legL) p.legL.rotation.set(-0.58, 0, 0);
      if (p.legLLower) p.legLLower.rotation.set(0.68, 0, 0);
      if (p.legR) p.legR.rotation.set(0.54, 0, 0);
      if (p.legRLower) p.legRLower.rotation.set(0.42, 0, 0);
    }
  }
}
