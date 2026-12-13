import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GaryPose, MonsterKind, MonsterSimState } from '../sim/types.ts';
import { createGaryNameTagTexture } from './pbr-textures.ts';

/**
 * Injects procedural 3D object-space weathered necrotic flesh/bone mottling, deep rib & tendon
 * crevice occlusion, and rotting cloth decay onto sculpted monster meshes (zero UVs required!).
 */
function patchHorrorSculptMaterial(
  mat: THREE.MeshStandardMaterial,
  variant: 'gary_bone' | 'lib_cloth' | 'lib_skin' | 'blindfold',
): void {
  if (variant === 'gary_bone') {
    mat.color.setHex(0x8a8272);
    mat.roughness = 0.90;
    mat.metalness = 0.02;
  } else if (variant === 'lib_cloth') {
    mat.color.setHex(0x111216);
    mat.roughness = 0.96;
  } else if (variant === 'lib_skin') {
    mat.color.setHex(0x948c7a);
    mat.roughness = 0.85;
  } else if (variant === 'blindfold') {
    mat.color.setHex(0x7e725c);
    mat.roughness = 0.95;
  }

  mat.customProgramCacheKey = () => `wv_nightmare_sculpt_${variant}`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSculptPos;\nvarying vec3 vSculptNorm;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSculptPos = position;\nvSculptNorm = normalize(normal);',
      );

    const mottlingGlsl =
      variant === 'gary_bone' || variant === 'lib_skin'
        ? `
        // Procedural necrotic mottled dead-skin veins, bruising & hollow rib/socket crevice darkening!
        float n1 = sin(vSculptPos.x * 29.0 + vSculptPos.y * 23.0) * cos(vSculptPos.z * 27.0 - vSculptPos.y * 17.0);
        float n2 = sin(vSculptPos.x * 68.0 - vSculptPos.z * 59.0) * cos(vSculptPos.y * 74.0);
        float vein = smoothstep(0.62, 0.96, abs(sin(vSculptPos.x * 38.0 + n1 * 2.4) * cos(vSculptPos.y * 31.0 + n2 * 1.9)));
        float underShadow = mix(0.48, 1.0, smoothstep(-0.70, 0.35, vSculptNorm.y));
        float grime = 0.72 + 0.18 * n1 + 0.09 * n2;
        vec3 bruise = mix(vec3(0.42, 0.38, 0.36), vec3(0.92, 0.88, 0.80), clamp(grime * underShadow, 0.0, 1.0));
        bruise = mix(bruise, vec3(0.32, 0.35, 0.42), vein * 0.45);
        diffuseColor.rgb *= bruise;
      `
        : `
        // Rotting moth-eaten cloth & dried grime variation
        float n1 = sin(vSculptPos.x * 38.0 + vSculptPos.y * 31.0) * cos(vSculptPos.z * 35.0);
        float n2 = sin(vSculptPos.y * 92.0 + vSculptPos.x * 53.0);
        float dirt = mix(0.58, 1.0, smoothstep(0.0, 0.9, vSculptPos.y));
        diffuseColor.rgb *= (0.80 + 0.14 * n1 + 0.06 * n2) * dirt;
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
  private activeKind: MonsterKind = 'librarian';
  private libJawRestY = 0;

  constructor() {
    this.scareLight = new THREE.PointLight(0xd2dde8, 0.14, 3.6, 2.0);
    this.scareLight.position.set(0, 2.22, 0.36);
    this.group.add(this.scareLight);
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
            } else if (m.name.includes('Lib_Blindfold')) {
              patchHorrorSculptMaterial(m, 'blindfold');
            } else if (m.name.includes('Lib_DarkVoid')) {
              m.color.setHex(0x020102);
              m.roughness = 0.99;
              m.emissive.setHex(0x000000);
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
              patchHorrorSculptMaterial(m, 'gary_bone');
            } else if (m.name.includes('Gary_Dark')) {
              m.color.setHex(0x020102);
              m.roughness = 0.99;
              m.metalness = 0.0;
              m.emissive.setHex(0x000000);
            } else if (m.name.includes('Gary_HiVis')) {
              m.roughness = 0.88;
              m.emissiveIntensity = 0.0;
            }
          }
        }
      }
      if (o.name === 'Torso') this.garyParts.torso = o;
      if (o.name === 'Head') this.garyParts.head = o;
      if (o.name === 'Jaw') this.garyParts.jaw = o;
      if (o.name === 'ArmL') this.garyParts.armL = o;
      if (o.name === 'ArmL_Fore') this.garyParts.armLFore = o;
      if (o.name === 'ArmR') this.garyParts.armR = o;
      if (o.name === 'ArmR_Fore') this.garyParts.armRFore = o;
      if (o.name === 'LegL') this.garyParts.legL = o;
      if (o.name === 'LegL_Lower') this.garyParts.legLLower = o;
      if (o.name === 'LegR') this.garyParts.legR = o;
      if (o.name === 'LegR_Lower') this.garyParts.legRLower = o;
    });

    // Attach grimy crooked "HELLO MY NAME IS: GARY" contractor badge onto Gary's chest
    if (this.garyParts.torso) {
      const tagMat = new THREE.MeshStandardMaterial({
        map: createGaryNameTagTexture(),
        color: new THREE.Color(0xc8bfb0), // slightly grime-stained!
        roughness: 0.72,
      });
      const chestTag = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.068), tagMat);
      chestTag.position.set(0.01, 0.34, 0.145);
      chestTag.rotation.z = 0.15;
      this.garyParts.torso.add(chestTag);
    }

    this.group.add(this.garyRoot);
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
      this.scareLight.color.setHex(0xffd6c8);
      this.scareLight.intensity = 16.0 * strobe;
      this.scareLight.position.set(0, 2.05, 1.25);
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
      this.animateLibrarian(state, time, dt, jumpscareProgress);
    } else {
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
        p.body.position.y = 0.0;
        p.body.rotation.set(-0.24 + Math.sin(time * 7.0) * 0.09, 0, Math.sin(time * 4.5) * 0.26);
      } else if (distracted) {
        const bopFreq = s.distractKind === 'hold_music' ? 5.2 : 2.2;
        p.body.position.y = Math.abs(Math.sin(time * bopFreq)) * 0.045;
        p.body.rotation.set(s.distractKind === 'confetti' ? 0.24 : 0.04, 0, Math.sin(time * bopFreq * 0.5) * 0.14);
      } else if (lurking) {
        // Eerily leaning sideways as if peering around a dark bookshelf!
        p.body.position.y = Math.sin(time * 1.4) * 0.015;
        p.body.rotation.set(0.14, 0, 0.18 * s.twitchSign + Math.sin(time * 2.1) * 0.03);
      } else {
        // Unnatural hunched predatory lurch & dragging limp!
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

    // Articulated Shushing Right Arm (Shoulder + Forearm)
    if (p.shushArm && p.shushArmFore) {
      if (shushing) {
        const lift = Math.sin(s.shushProgress * Math.PI * 0.5);
        p.shushArm.rotation.set(-0.32 * lift + Math.sin(time * 44.0) * 0.045, 0.16 * lift, -0.20 * lift);
        p.shushArmFore.rotation.set(-0.30 * lift, 0, 0.15 * lift);
      } else if (sprinting) {
        // Clawing wildly forward toward the player!
        p.shushArm.rotation.set(-1.15 + Math.sin(this.walkPhase) * 0.35, -0.15, -0.18);
        p.shushArmFore.rotation.set(-0.45 + Math.cos(this.walkPhase) * 0.25, 0, 0.1);
      } else if (stunned) {
        p.shushArm.rotation.set(0.35, 0, -0.65);
        p.shushArmFore.rotation.set(-0.7, 0, 0);
      } else {
        p.shushArm.rotation.set(0.22 + Math.sin(this.walkPhase) * 0.14, 0, -0.06);
        p.shushArmFore.rotation.set(-0.22 + microSpasm * 0.4, 0, 0);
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

    if (jumpscareProgress > 0) {
      const vib = Math.sin(time * 80.0);
      if (p.torso) {
        p.torso.position.y = 1.18;
        p.torso.rotation.set(0.36 + vib * 0.06, 0, Math.cos(time * 55.0) * 0.16);
      }
      if (p.head) p.head.rotation.set(-0.30, vib * 0.15, 0.32 * Math.sign(vib || 1));
      if (p.jaw) p.jaw.rotation.set(0.82, 0, 0);
      if (p.armL) p.armL.rotation.set(-1.85 + vib * 0.2, 0.25, 0.35);
      if (p.armLFore) p.armLFore.rotation.set(-0.55, 0, 0);
      if (p.armR) p.armR.rotation.set(-1.85 - vib * 0.2, -0.25, -0.35);
      if (p.armRFore) p.armRFore.rotation.set(-0.55, 0, 0);
      return;
    }

    if (s.garyState === 'STUNNED') {
      if (p.torso) p.torso.rotation.set(-0.28, Math.sin(time * 8.0) * 0.25, Math.cos(time * 6.0) * 0.22);
      if (p.jaw) p.jaw.rotation.set(0.5, 0, 0);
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
    this.walkPhase += dt * 16.0;
    const sw = Math.sin(this.walkPhase);
    if (p.torso) {
      p.torso.position.y = 1.24 + Math.abs(sw) * 0.07;
      p.torso.rotation.set(0.32, sw * 0.18, sw * 0.12);
    }
    if (p.head) p.head.rotation.set(-0.24, -sw * 0.18, 0.35 * Math.sin(this.walkPhase * 0.5));
    if (p.jaw) p.jaw.rotation.set(0.52, 0, 0);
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
    // Reset joints cleanly first
    if (p.torso) {
      p.torso.position.y = 1.32;
      p.torso.rotation.set(0, 0, 0);
    }
    if (p.head) p.head.rotation.set(0, 0, 0);
    if (p.jaw) p.jaw.rotation.set(0.28, 0, 0);
    if (p.armL) p.armL.rotation.set(0, 0, 0);
    if (p.armLFore) p.armLFore.rotation.set(0, 0, 0);
    if (p.armR) p.armR.rotation.set(0, 0, 0);
    if (p.armRFore) p.armRFore.rotation.set(0, 0, 0);
    if (p.legL) p.legL.rotation.set(0, 0, 0);
    if (p.legLLower) p.legLLower.rotation.set(0, 0, 0);
    if (p.legR) p.legR.rotation.set(0, 0, 0);
    if (p.legRLower) p.legRLower.rotation.set(0, 0, 0);

    if (pose === 'JAZZ_HANDS') {
      // Disturbing uncanny crooked-neck frozen lunge with gnarled splayed claws!
      if (p.torso) {
        p.torso.position.y = 1.24;
        p.torso.rotation.set(0.18, 0.14, -0.14);
      }
      if (p.head) p.head.rotation.set(-0.22, -0.12, 0.58); // neck broken sideways!
      if (p.jaw) p.jaw.rotation.set(0.68, 0, 0);
      if (p.armL) p.armL.rotation.set(-2.25, 0.25, 0.55);
      if (p.armLFore) p.armLFore.rotation.set(-0.45, 0, 0.25);
      if (p.armR) p.armR.rotation.set(-2.15, -0.25, -0.58);
      if (p.armRFore) p.armRFore.rotation.set(-0.35, 0, -0.25);
      if (p.legL) p.legL.rotation.set(-0.32, 0, 0.14);
      if (p.legLLower) p.legLLower.rotation.set(0.45, 0, 0);
      if (p.legR) p.legR.rotation.set(0.28, 0, -0.14);
    } else if (pose === 'TIPTOE_SNEAK') {
      // Looming impossibly hunched forward, claws hovering inches from your throat!
      if (p.torso) {
        p.torso.position.y = 1.12;
        p.torso.rotation.set(0.48, -0.18, 0.16);
      }
      if (p.head) p.head.rotation.set(-0.52, 0.22, -0.45);
      if (p.jaw) p.jaw.rotation.set(0.58, 0, 0);
      if (p.armL) p.armL.rotation.set(-1.35, 0.35, 0.25);
      if (p.armLFore) p.armLFore.rotation.set(-0.95, 0, 0);
      if (p.armR) p.armR.rotation.set(-1.55, -0.18, -0.22);
      if (p.armRFore) p.armRFore.rotation.set(-0.55, 0, 0);
      if (p.legL) p.legL.rotation.set(-0.55, 0, 0);
      if (p.legLLower) p.legLLower.rotation.set(0.92, 0, 0);
      if (p.legR) p.legR.rotation.set(0.32, 0, 0);
      if (p.legRLower) p.legRLower.rotation.set(0.38, 0, 0);
    } else if (pose === 'REACHING_SHELF') {
      // Mid-lunge claw reaching straight out at player's eyes with gaping toothy jaw!
      if (p.torso) {
        p.torso.position.y = 1.26;
        p.torso.rotation.set(0.36, 0.28, -0.12);
      }
      if (p.head) p.head.rotation.set(-0.35, -0.28, 0.42);
      if (p.jaw) p.jaw.rotation.set(0.74, 0, 0);
      if (p.armR) p.armR.rotation.set(-1.72, 0.12, -0.08);
      if (p.armRFore) p.armRFore.rotation.set(-0.18, 0, 0);
      if (p.armL) p.armL.rotation.set(0.45, 0, 0.35);
      if (p.armLFore) p.armLFore.rotation.set(-0.85, 0, 0);
      if (p.legL) p.legL.rotation.set(-0.42, 0, 0);
      if (p.legLLower) p.legLLower.rotation.set(0.55, 0, 0);
      if (p.legR) p.legR.rotation.set(0.44, 0, 0);
    } else if (pose === 'POLITE_WAVE') {
      // Uncanny stiff dead-eyed stare, head cranked 65° sideways, single crooked claw raised
      if (p.torso) {
        p.torso.position.y = 1.32;
        p.torso.rotation.set(0.08, -0.16, -0.18);
      }
      if (p.head) p.head.rotation.set(-0.12, 0.16, 0.72);
      if (p.jaw) p.jaw.rotation.set(0.46, 0, 0);
      if (p.armR) p.armR.rotation.set(-2.35, 0.12, -0.45);
      if (p.armRFore) p.armRFore.rotation.set(-0.42, 0, 0.3);
      if (p.armL) p.armL.rotation.set(0.15, 0, 0.12);
      if (p.armLFore) p.armLFore.rotation.set(-0.25, 0, 0);
    } else {
      // MID_STRIDE — twisted dead sprint frozen inches away!
      if (p.torso) {
        p.torso.position.y = 1.20;
        p.torso.rotation.set(0.42, -0.22, 0.12);
      }
      if (p.head) p.head.rotation.set(-0.44, 0.24, -0.52);
      if (p.jaw) p.jaw.rotation.set(0.64, 0, 0);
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
