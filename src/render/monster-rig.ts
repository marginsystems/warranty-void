import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GaryPose, MonsterKind, MonsterSimState } from '../sim/types.ts';
import { createGaryNameTagTexture } from './pbr-textures.ts';

/**
 * Injects procedural 3D object-space weathered matte bone/plaster mottling, rib crevice shading,
 * and organic horror patina onto voxel-sculpted monster meshes (works seamlessly with zero UVs!).
 */
function patchHorrorSculptMaterial(mat: THREE.MeshStandardMaterial, variant: 'gary_bone' | 'lib_cloth' | 'lib_skin'): void {
  if (variant === 'gary_bone') {
    mat.color.setHex(0xb2a896);
    mat.roughness = 0.88;
    mat.metalness = 0.02;
  } else if (variant === 'lib_cloth') {
    mat.roughness = 0.92;
  } else if (variant === 'lib_skin') {
    mat.color.setHex(0xbcb29e);
    mat.roughness = 0.84;
  }

  mat.customProgramCacheKey = () => `wv_monster_sculpt_${variant}`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSculptPos;\nvarying vec3 vSculptNorm;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSculptPos = position;\nvSculptNorm = normalize(normal);',
      );

    const mottlingGlsl =
      variant === 'gary_bone'
        ? `
        // Procedural 3D weathered matte plaster/bone mottling + dark rib/crevice grime!
        float n1 = sin(vSculptPos.x * 26.0 + vSculptPos.y * 19.0) * cos(vSculptPos.z * 23.0 - vSculptPos.y * 14.0);
        float n2 = sin(vSculptPos.x * 61.0 - vSculptPos.z * 53.0) * cos(vSculptPos.y * 71.0);
        float ribBand = smoothstep(0.25, 0.95, abs(sin(vSculptPos.y * 42.0)));
        // Crevice darkening under rib ridges & horizontal undersides
        float underShadow = mix(0.68, 1.0, smoothstep(-0.65, 0.35, vSculptNorm.y));
        float grime = 0.78 + 0.16 * n1 + 0.07 * n2;
        float ribShade = mix(0.84, 1.02, ribBand);
        vec3 patina = mix(vec3(0.62, 0.56, 0.48), vec3(0.95, 0.91, 0.84), clamp(grime * ribShade * underShadow, 0.0, 1.0));
        diffuseColor.rgb *= patina;
      `
        : `
        float n1 = sin(vSculptPos.x * 34.0 + vSculptPos.y * 28.0) * cos(vSculptPos.z * 31.0);
        float n2 = sin(vSculptPos.y * 85.0 + vSculptPos.x * 47.0);
        diffuseColor.rgb *= (0.86 + 0.10 * n1 + 0.05 * n2);
      `;

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSculptPos;\nvarying vec3 vSculptNorm;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${mottlingGlsl}`);
  };
  mat.needsUpdate = true;
}

interface LibrarianParts {
  body: THREE.Object3D | null;
  head: THREE.Object3D | null;
  armL: THREE.Object3D | null;
  shushArm: THREE.Object3D | null;
  pages: THREE.Object3D | null;
}

interface GaryParts {
  torso: THREE.Object3D | null;
  head: THREE.Object3D | null;
  armL: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  legR: THREE.Object3D | null;
}

export class MonsterVisualRig {
  readonly group = new THREE.Group();
  private libRoot: THREE.Object3D | null = null;
  private garyRoot: THREE.Object3D | null = null;
  private libParts: LibrarianParts = { body: null, head: null, armL: null, shushArm: null, pages: null };
  private garyParts: GaryParts = { torso: null, head: null, armL: null, armR: null, legL: null, legR: null };
  private auraLight: THREE.PointLight;
  private walkPhase = 0;
  private lastGaryPose: GaryPose | null = null;

  constructor() {
    // Subtle eerie collar lantern-ember / silhouette aura so monster ALWAYS reads hauntingly in dark halls!
    this.auraLight = new THREE.PointLight(0xff8a30, 2.2, 6.2, 1.8);
    this.auraLight.position.set(0, 1.98, 0.22);
    this.group.add(this.auraLight);
  }

  async load(loader: GLTFLoader): Promise<void> {
    const [libGltf, garyGltf] = await Promise.all([
      loader.loadAsync('./models/librarian.glb'),
      loader.loadAsync('./models/gary.glb'),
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
              patchHorrorSculptMaterial(m, 'lib_cloth');
            } else if (m.name.includes('Lib_Skin')) {
              patchHorrorSculptMaterial(m, 'lib_skin');
            }
          }
        }
      }
      if (o.name === 'Body') this.libParts.body = o;
      if (o.name === 'Head') this.libParts.head = o;
      if (o.name === 'ArmL') this.libParts.armL = o;
      if (o.name === 'ShushArm') this.libParts.shushArm = o;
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
              patchHorrorSculptMaterial(m, 'gary_bone');
            } else if (m.name.includes('Gary_Dark')) {
              // Pitch-dark hollow eye sockets & gaping mouth void!
              m.color.setHex(0x020102);
              m.roughness = 0.99;
              m.metalness = 0.0;
              m.emissive.setHex(0x000000);
            } else if (m.name.includes('Gary_HiVis')) {
              m.roughness = 0.84;
              m.emissiveIntensity = 0.12;
            }
          }
        }
      }
      if (o.name === 'Torso') this.garyParts.torso = o;
      if (o.name === 'Head') this.garyParts.head = o;
      if (o.name === 'ArmL') this.garyParts.armL = o;
      if (o.name === 'ArmR') this.garyParts.armR = o;
      if (o.name === 'LegL') this.garyParts.legL = o;
      if (o.name === 'LegR') this.garyParts.legR = o;
    });

    // Attach crisp readable "HELLO MY NAME IS: GARY" contractor badge onto Gary's chest!
    if (this.garyParts.torso) {
      const tagMat = new THREE.MeshStandardMaterial({
        map: createGaryNameTagTexture(),
        roughness: 0.58,
      });
      const chestTag = new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.072), tagMat);
      chestTag.position.set(0.01, 0.34, 0.155);
      chestTag.rotation.z = 0.12; // slightly crooked!
      this.garyParts.torso.add(chestTag);
    }

    this.group.add(this.garyRoot);
    this.setActiveKind('librarian');
  }

  setActiveKind(kind: MonsterKind): void {
    if (this.libRoot) this.libRoot.visible = kind === 'librarian';
    if (this.garyRoot) this.garyRoot.visible = kind === 'gary';
    if (kind === 'librarian') {
      this.auraLight.color.setHex(0xff8e36);
      this.auraLight.intensity = 2.4;
      this.auraLight.position.set(0, 1.98, 0.22);
    } else {
      // Cold eerie pale moonlight glint around Gary's hollow contractor silhouette!
      this.auraLight.color.setHex(0xbad6ff);
      this.auraLight.intensity = 1.65;
      this.auraLight.position.set(0, 2.05, 0.28);
    }
  }

  update(state: MonsterSimState, time: number, dt: number): void {
    this.setActiveKind(state.kind);
    this.group.position.set(state.x, 0, state.z);

    // Smooth yaw interpolation for Librarian; instantaneous uncanny snap for Gary!
    if (state.kind === 'gary') {
      this.group.rotation.y = state.yaw;
    } else {
      let diff = state.yaw - this.group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.group.rotation.y += diff * Math.min(1, dt * 10.0);
    }

    if (state.kind === 'librarian') {
      this.animateLibrarian(state, time, dt);
    } else {
      this.animateGary(state, time, dt);
    }
  }

  private animateLibrarian(s: MonsterSimState, time: number, dt: number): void {
    const p = this.libParts;
    const moving = s.speed > 0.2;
    const sprinting = s.librarianState === 'INVESTIGATE_SPRINT' || s.librarianState === 'CHASE';
    const shushing = s.librarianState === 'SHUSH';
    const distracted = s.librarianState === 'DISTRACTED';
    const stunned = s.librarianState === 'STUNNED';

    this.walkPhase += dt * (sprinting ? 11.5 : moving ? 5.8 : 2.2);

    if (p.body) {
      if (stunned) {
        // Dizzy rocking back and forth after Dud Grenade flashbang!
        p.body.position.y = 0.0;
        p.body.rotation.x = -0.22 + Math.sin(time * 7.0) * 0.08;
        p.body.rotation.z = Math.sin(time * 4.5) * 0.24;
      } else if (distracted) {
        // Politely bobbing/swaying to elevator hold music or admiring confetti!
        const bopFreq = s.distractKind === 'hold_music' ? 5.2 : 2.4;
        p.body.position.y = Math.abs(Math.sin(time * bopFreq)) * 0.05;
        p.body.rotation.x = s.distractKind === 'confetti' ? 0.22 : 0.04;
        p.body.rotation.z = Math.sin(time * bopFreq * 0.5) * 0.14;
      } else {
        // Eerie floating glide! Aggressive predatory lean forward when sprinting!
        p.body.position.y = Math.sin(this.walkPhase) * (moving ? 0.045 : 0.02);
        p.body.rotation.x = sprinting ? 0.22 : shushing ? -0.06 : 0.05;
        p.body.rotation.z = Math.sin(this.walkPhase * 0.5) * (sprinting ? 0.09 : 0.035);
      }
    }

    if (p.head) {
      if (stunned) {
        p.head.rotation.set(0.25, Math.sin(time * 13.0) * 0.5, Math.cos(time * 9.0) * 0.35);
      } else if (distracted && s.distractKind === 'hold_music') {
        p.head.rotation.set(Math.sin(time * 5.2) * 0.12, Math.sin(time * 2.6) * 0.28, Math.sin(time * 2.6) * 0.22);
      } else if (distracted && s.distractKind === 'confetti') {
        // Peering down curiously at sparkly floor confetti!
        p.head.rotation.set(0.38, Math.sin(time * 1.9) * 0.42, Math.sin(time * 2.2) * 0.12);
      } else {
        // Uncanny fast micro-twitches of her open-book head (signature homage to original design!)
        const twitch = Math.sin(time * 27.0) * Math.sin(time * 11.3) > 0.72 ? (Math.sin(time * 63.0) * 0.22) : 0;
        p.head.rotation.set(
          shushing ? -0.08 : 0.04,
          twitch + Math.sin(time * 1.7) * 0.12,
          twitch * 0.7 + (shushing ? 0.1 : 0),
        );
      }
    }

    if (p.shushArm) {
      if (shushing) {
        // Raises skeletal shushing finger proudly right in front of her book-head & trembles angrily!
        const lift = Math.sin(s.shushProgress * Math.PI * 0.5);
        p.shushArm.rotation.set(-0.22 * lift + Math.sin(time * 38.0) * 0.035, 0.12 * lift, -0.18 * lift);
      } else if (sprinting) {
        p.shushArm.rotation.set(-0.18 + Math.sin(this.walkPhase) * 0.12, 0, -0.1);
      } else if (stunned) {
        p.shushArm.rotation.set(0.4, 0, -0.6);
      } else {
        p.shushArm.rotation.set(Math.sin(time * 1.8) * 0.05, 0, 0);
      }
    }

    if (p.armL) {
      if (sprinting) {
        p.armL.rotation.set(Math.sin(this.walkPhase + 1.4) * 0.48, 0, 0.12);
      } else if (distracted) {
        p.armL.rotation.set(-0.25, 0, 0.22 + Math.sin(time * 5.2) * 0.15);
      } else {
        p.armL.rotation.set(Math.sin(this.walkPhase) * 0.14, 0, 0.05);
      }
    }

    if (p.pages) {
      p.pages.rotation.y = time * (sprinting ? 2.6 : 0.75);
      p.pages.position.y = Math.sin(time * 2.1) * 0.08;
    }

    // Flickering eerie lantern ember intensity inside collar
    this.auraLight.intensity = stunned
      ? 0.9
      : shushing
        ? 3.8 + Math.sin(time * 32.0) * 0.8
        : 2.3 + Math.sin(time * 6.5) * 0.35;
  }

  private animateGary(s: MonsterSimState, time: number, dt: number): void {
    const p = this.garyParts;

    if (s.garyState === 'STUNNED') {
      if (p.torso) p.torso.rotation.set(-0.25, Math.sin(time * 8.0) * 0.25, Math.cos(time * 6.0) * 0.22);
      if (p.armL) p.armL.rotation.set(-1.9, 0, 0.7);
      if (p.armR) p.armR.rotation.set(-1.9, 0, -0.7);
      return;
    }

    if (s.garyState === 'FROZEN_POSE') {
      // Snap INSTANTLY to one of 5 hilariously awkward frozen poses! Zero movement while watched!
      if (this.lastGaryPose !== s.garyPose) {
        this.lastGaryPose = s.garyPose;
        this.applyGaryPose(s.garyPose);
      }
      return;
    }

    // STALKING unobserved: rapid jerky creepy strides
    this.lastGaryPose = null;
    this.walkPhase += dt * 13.0;
    const sw = Math.sin(this.walkPhase);
    if (p.torso) {
      p.torso.position.y = 1.26 + Math.abs(sw) * 0.05;
      p.torso.rotation.set(0.24, sw * 0.14, sw * 0.08);
    }
    if (p.head) p.head.rotation.set(-0.12, -sw * 0.12, Math.sin(this.walkPhase * 0.5) * 0.16);
    if (p.armL) p.armL.rotation.set(-0.85 + sw * 0.7, 0, 0.22);
    if (p.armR) p.armR.rotation.set(-0.85 - sw * 0.7, 0, -0.22);
    if (p.legL) p.legL.rotation.set(-sw * 0.55, 0, 0);
    if (p.legR) p.legR.rotation.set(sw * 0.55, 0, 0);
  }

  private applyGaryPose(pose: GaryPose): void {
    const p = this.garyParts;
    if (!p.torso || !p.head || !p.armL || !p.armR || !p.legL || !p.legR) return;

    // Reset baseline
    p.torso.position.y = 1.26;
    p.torso.rotation.set(0, 0, 0);
    p.head.rotation.set(0, 0, 0);
    p.armL.rotation.set(0, 0, 0);
    p.armR.rotation.set(0, 0, 0);
    p.legL.rotation.set(0, 0, 0);
    p.legR.rotation.set(0, 0, 0);

    switch (pose) {
      case 'JAZZ_HANDS':
        // Arms flung wildly overhead, torso leaned back, goofy tilted head!
        p.torso.rotation.set(-0.16, 0.1, 0.14);
        p.head.rotation.set(0.08, -0.15, -0.35);
        p.armL.rotation.set(-2.55, 0.2, 0.55);
        p.armR.rotation.set(-2.45, -0.2, -0.62);
        p.legL.rotation.set(-0.22, 0, 0.12);
        p.legR.rotation.set(0.28, 0, -0.10);
        break;
      case 'TIPTOE_SNEAK':
        // Hunched absurdly like a cartoon burglar caught mid-tiptoe!
        p.torso.position.y = 1.15;
        p.torso.rotation.set(0.38, -0.12, -0.10);
        p.head.rotation.set(-0.28, 0.22, 0.25);
        p.armL.rotation.set(-1.1, 0.3, 0.52);
        p.armR.rotation.set(-0.65, -0.3, -0.58);
        p.legL.rotation.set(-0.55, 0, 0.08);
        p.legR.rotation.set(0.35, 0, -0.05);
        break;
      case 'REACHING_SHELF':
        // One arm reaching way up like he was just looking for a book!
        p.torso.rotation.set(0.12, 0.32, -0.14);
        p.head.rotation.set(-0.1, -0.35, 0.28);
        p.armL.rotation.set(-2.75, 0.1, 0.18);
        p.armR.rotation.set(0.45, 0.2, -0.35);
        p.legL.rotation.set(0.18, 0, 0);
        p.legR.rotation.set(-0.15, 0, 0);
        break;
      case 'POLITE_WAVE':
        // Awkward polite hallway wave with crooked head tilt!
        p.torso.rotation.set(0.04, -0.15, 0.08);
        p.head.rotation.set(0.05, 0.18, 0.34);
        p.armL.rotation.set(-2.15, -0.2, 0.42);
        p.armR.rotation.set(0.15, 0, -0.12);
        p.legL.rotation.set(-0.12, 0, 0.05);
        p.legR.rotation.set(0.16, 0, -0.05);
        break;
      case 'MID_STRIDE':
      default:
        // Classic terrifying caught-mid-lunge freeze
        p.torso.rotation.set(0.28, 0.18, -0.12);
        p.head.rotation.set(-0.18, -0.20, 0.22);
        p.armL.rotation.set(-1.45, 0.15, 0.28);
        p.armR.rotation.set(-1.15, -0.15, -0.32);
        p.legL.rotation.set(-0.48, 0, 0.04);
        p.legR.rotation.set(0.44, 0, -0.04);
        break;
    }
  }
}
