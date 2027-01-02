import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import type { PlayerSimState } from '../sim/game-sim.ts';
import type { WeaponId } from '../sim/types.ts';
import { applyArchiveDynamicBounce } from './archive-bounce.ts';
import { freezeStaticTransforms, mergeStaticMeshesByMaterial } from './lightmap-material.ts';
import { DESKTOP_SHADOW_MAP_SIZE } from './mobile-tier.ts';
import {
  canvasToDataTexture,
  createBluedSteelPbr,
  createDudGrenadePbr,
  createKnurledMetalPbr,
  createLatexRubberPbr,
  createSafetyYellowHazardPbr,
  createWalnutWoodPbr,
  createWovenBangFlagPbr,
} from './pbr-textures.ts';

/**
 * AAA PBR First-Person Viewmodel Rig attached to the camera:
 * - Left Hand: Knurled anodized-black + scuffed safety-yellow hazard-taped contractor flashlight
 *   with recessed chrome parabolic reflector, visible glowing filament bulb, & tactile red switch.
 * - Right Hand: 4 richly detailed multi-part PBR broken weapons with procedural albedo/bump/roughness
 *   maps, vertex-waving "BANG!" cloth pennant, twin-muzzle tucked foil confetti, spring-wobbly
 *   pebbled-latex Rubber Chicken, and stenciled cast-iron "SURPLUS '74" Dud Grenade!
 */
export class FirstPersonViewmodels {
  readonly root = new THREE.Group();
  readonly leftHand = new THREE.Group();
  readonly rightHand = new THREE.Group();

  // Real-time contractor flashlight SpotLight & Fresnel-faded volumetric beam cone
  readonly spotLight: THREE.SpotLight;
  readonly spotTarget = new THREE.Object3D();
  readonly fillLight: THREE.PointLight;
  private readonly beamCone: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly filamentMat: THREE.MeshStandardMaterial;
  private readonly glassMat: THREE.MeshPhysicalMaterial;

  // Individual weapon groups & dynamic subparts
  private readonly weaponGroups: Record<WeaponId, THREE.Group>;
  private readonly weaponEntries: ReadonlyArray<readonly [WeaponId, THREE.Group]>;
  private readonly flagRodGroup = new THREE.Group();
  private readonly flagFrontGeo: THREE.PlaneGeometry;
  private readonly flagBackGeo: THREE.PlaneGeometry;
  private readonly flagBaseZ: Float32Array;
  private readonly chickenNeckGroup = new THREE.Group();
  private readonly grenadeRing: THREE.Mesh;

  private flagExtendSmooth = 0;
  private swayX = 0;
  private swayY = 0;
  private chickenWobbleX = 0;
  private chickenWobbleZ = 0;
  private chickenVelX = 0;
  private chickenVelZ = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private lastEquipped: WeaponId = 'flag_pistol';
  private equipAnim = 0;
  private crouchBlend = 0;
  private readonly colorHealthy = new THREE.Color(REMIX.look.flashlightColor);
  private readonly colorBrownout = new THREE.Color(0xff9c4a);

  constructor(
    camera: THREE.PerspectiveCamera,
    scene: THREE.Scene,
    lowPowerSoftwareGl = false,
    shadowMapSize = DESKTOP_SHADOW_MAP_SIZE,
  ) {
    camera.add(this.root);
    this.root.add(this.leftHand);
    this.root.add(this.rightHand);
    void scene;

    // Shared procedural PBR texture sets
    const knurlPbr = createKnurledMetalPbr();
    const hazardPbr = createSafetyYellowHazardPbr();
    const steelPbr = createBluedSteelPbr();
    const walnutPbr = createWalnutWoodPbr();
    const latexPbr = createLatexRubberPbr();
    const grenadePbr = createDudGrenadePbr();
    const flagPbr = createWovenBangFlagPbr();

    const matKnurl = new THREE.MeshStandardMaterial({
      map: knurlPbr.map,
      bumpMap: knurlPbr.bumpMap,
      bumpScale: 0.008,
      roughnessMap: knurlPbr.roughnessMap,
      roughness: 0.62,
      metalness: 0.78,
    });
    const matHazard = new THREE.MeshStandardMaterial({
      map: hazardPbr.map,
      bumpMap: hazardPbr.bumpMap,
      bumpScale: 0.005,
      roughnessMap: hazardPbr.roughnessMap,
      roughness: 0.50,
      metalness: 0.22,
    });
    const matSteel = new THREE.MeshStandardMaterial({
      map: steelPbr.map,
      bumpMap: steelPbr.bumpMap,
      bumpScale: 0.004,
      roughnessMap: steelPbr.roughnessMap,
      roughness: 0.36,
      metalness: 0.88,
    });
    const matWalnut = new THREE.MeshStandardMaterial({
      map: walnutPbr.map,
      bumpMap: walnutPbr.bumpMap,
      bumpScale: 0.006,
      roughnessMap: walnutPbr.roughnessMap,
      roughness: 0.62,
      metalness: 0.06,
    });
    const matBrass = new THREE.MeshStandardMaterial({
      color: 0xc99c42,
      roughness: 0.26,
      metalness: 0.92,
    });
    const matChrome = new THREE.MeshStandardMaterial({
      color: 0xe6edf5,
      roughness: 0.08,
      metalness: 0.98,
    });
    const matRubber = new THREE.MeshStandardMaterial({
      color: 0x15171b,
      roughness: 0.88,
      metalness: 0.06,
    });
    const matSwitchRed = new THREE.MeshStandardMaterial({
      color: 0xb8221e,
      roughness: 0.65,
      metalness: 0.05,
    });

    // -------------------------------------------------------------
    // 1. LEFT HAND: AAA INDUSTRIAL CONTRACTOR FLASHLIGHT
    // -------------------------------------------------------------
    this.filamentMat = new THREE.MeshStandardMaterial({
      name: 'Viewmodel_Filament',
      color: 0xfff8e2,
      emissive: new THREE.Color(0xffdfa2),
      emissiveIntensity: 3.2,
      roughness: 0.1,
    });
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xfff4d8,
      roughness: 0.06,
      metalness: 0.05,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });

    const flash = new THREE.Group();

    // Knurled anodized-black rear battery tube
    const mainTube = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.024, 0.19, 20), matKnurl);
    mainTube.rotation.x = Math.PI * 0.5;
    mainTube.position.z = 0.02;
    flash.add(mainTube);

    // Rear rubberized tail-cap & steel lanyard D-ring
    const tailCap = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.026, 0.032, 18), matRubber);
    tailCap.rotation.x = Math.PI * 0.5;
    tailCap.position.z = 0.125;
    flash.add(tailCap);

    // Scuffed safety-yellow diagonal-hazard mid-collar band!
    const hazardBand = new THREE.Mesh(new THREE.CylinderGeometry(0.0275, 0.0275, 0.052, 20), matHazard);
    hazardBand.rotation.x = Math.PI * 0.5;
    hazardBand.position.z = -0.055;
    flash.add(hazardBand);

    // Tactile rubberized grip collar + raised red thumb switch housing
    const switchHousing = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.016, 0.044), matRubber);
    switchHousing.position.set(0, 0.026, -0.048);
    flash.add(switchHousing);
    const thumbSwitch = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.011, 0.022), matSwitchRed);
    thumbSwitch.position.set(0, 0.035, -0.052);
    flash.add(thumbSwitch);

    // Stepped cooling-fin neck leading into flared bezel
    for (let i = 0; i < 3; i++) {
      const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.032 + i * 0.0025, 0.030 + i * 0.002, 0.009, 20), matKnurl);
      fin.rotation.x = Math.PI * 0.5;
      fin.position.z = -0.092 - i * 0.013;
      flash.add(fin);
    }

    // Flared ribbed safety-yellow + black protective rubber head bezel (hollowed front!)
    const outerHead = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.034, 0.052, 22, 1, true),
      matHazard,
    );
    outerHead.rotation.x = Math.PI * 0.5;
    outerHead.position.z = -0.148;
    flash.add(outerHead);

    // Rear solid back-cap of head so zero light leaks backward toward camera!
    const headBack = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.031, 0.012, 20), matRubber);
    headBack.rotation.x = Math.PI * 0.5;
    headBack.position.z = -0.122;
    flash.add(headBack);

    // Protective front rubber bumper ring (matte black — eliminates harsh glowing ring!)
    const frontBumper = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.0055, 10, 24), matRubber);
    frontBumper.position.z = -0.174;
    flash.add(frontBumper);

    // Recessed metallic chrome parabolic reflector inside the head + visible glowing filament bulb!
    const reflector = new THREE.Mesh(
      new THREE.CylinderGeometry(0.039, 0.012, 0.042, 20, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.09, metalness: 0.96, side: THREE.BackSide }),
    );
    reflector.rotation.x = Math.PI * 0.5;
    reflector.position.z = -0.152;
    flash.add(reflector);

    const filament = new THREE.Mesh(new THREE.SphereGeometry(0.010, 12, 8), this.filamentMat);
    filament.position.z = -0.138;
    flash.add(filament);

    const frontGlass = new THREE.Mesh(new THREE.CircleGeometry(0.038, 20), this.glassMat);
    frontGlass.position.z = -0.171;
    frontGlass.rotation.y = Math.PI;
    flash.add(frontGlass);

    // Side steel pocket clip
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.010, 0.095), matChrome);
    clip.position.set(0.028, 0.004, 0.02);
    flash.add(clip);

    // Natural ergonomic contractor carry tilt!
    flash.rotation.set(0.04, -0.12, 0.14);
    this.leftHand.add(flash);
    this.leftHand.position.set(-0.27, -0.23, -0.45);

    // Volumetric swirling-dust horror flashlight beam cone (3D noise haze + shimmering dust motes + Fresnel falloff!)
    const coneGeo = new THREE.CylinderGeometry(0.048, 1.55, 6.8, 32, 1, true);
    coneGeo.translate(0, -3.4, 0);
    coneGeo.rotateX(Math.PI * 0.5);
    this.beamMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffe6bc) },
        uOpacity: { value: 0.115 },
        uTime: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vec4 mvPos = viewMatrix * wp;
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec3 vWorldPos;
        void main() {
          vec3 V = normalize(vViewPos);
          vec3 N = normalize(vNormalView);
          float edgeSoft = pow(abs(dot(N, V)), 2.35);
          float nearFade = smoothstep(1.0, 0.85, vUv.y);
          float farFade = smoothstep(0.0, 0.78, vUv.y);

          // World-locked turbulent archive smoke & floating dust haze caught inside the beam!
          vec3 p = vWorldPos * 1.45 + vec3(uTime * 0.16, -uTime * 0.11, uTime * 0.13);
          float wisp1 = 0.5 + 0.5 * sin(p.x * 2.1 + cos(p.z * 1.9 + uTime * 0.4)) * cos(p.y * 2.4 - p.x * 1.3);
          float wisp2 = 0.5 + 0.5 * sin(p.z * 3.7 - p.y * 2.9 + uTime * 0.55) * cos(p.x * 3.3);
          float dustFlecks = smoothstep(0.84, 0.99, sin(vWorldPos.x * 21.0 + uTime * 0.7) * cos(vWorldPos.y * 19.0 - uTime * 0.5) * sin(vWorldPos.z * 23.0));
          float haze = 0.52 + 0.36 * wisp1 + 0.24 * wisp2 + 0.45 * dustFlecks;

          float alpha = edgeSoft * nearFade * farFade * haze * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.beamCone = new THREE.Mesh(coneGeo, this.beamMat);
    this.beamCone.position.set(0.015, 0.005, -0.18);
    this.beamCone.renderOrder = 5;
    this.leftHand.add(this.beamCone);

    // Realistic dirty incandescent flashlight lens gobo (bright hot spot + subtle glass smudge ring!)
    const goboCanvas = document.createElement('canvas');
    goboCanvas.width = 256;
    goboCanvas.height = 256;
    const gCtx = goboCanvas.getContext('2d')!;
    gCtx.fillStyle = '#000000';
    gCtx.fillRect(0, 0, 256, 256);
    const rg = gCtx.createRadialGradient(128, 128, 4, 128, 128, 124);
    rg.addColorStop(0.0, 'rgba(255, 250, 236, 1.0)');
    rg.addColorStop(0.28, 'rgba(255, 240, 212, 0.92)');
    rg.addColorStop(0.55, 'rgba(220, 200, 168, 0.42)');
    rg.addColorStop(0.76, 'rgba(245, 224, 186, 0.52)'); // authentic parabolic reflector outer halo ring!
    rg.addColorStop(0.88, 'rgba(130, 118, 98, 0.16)');
    rg.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    gCtx.fillStyle = rg;
    gCtx.fillRect(0, 0, 256, 256);
    // Faint dirty lens smudges for gritty realism
    for (let i = 0; i < 18; i++) {
      const a = i * 1.9;
      const rad = 28 + (i % 5) * 18;
      gCtx.fillStyle = 'rgba(0,0,0,0.08)';
      gCtx.beginPath();
      gCtx.arc(128 + Math.cos(a) * rad, 128 + Math.sin(a) * rad, 8 + (i % 4) * 5, 0, Math.PI * 2);
      gCtx.fill();
    }
    const goboTex = canvasToDataTexture(goboCanvas, gCtx, true, 1, 1, true);

    // Tight, claustrophobic high-contrast soft-shadow horror SpotLight! (512px on phones, 1024px on desktop)
    const safeShadowSize =
      Number.isFinite(shadowMapSize) && shadowMapSize > 0
        ? Math.floor(shadowMapSize)
        : DESKTOP_SHADOW_MAP_SIZE;
    this.spotLight = new THREE.SpotLight(REMIX.look.flashlightColor, REMIX.look.flashlightPower, REMIX.look.flashlightReach, Math.PI * 0.215, 0.56, 1.55);
    this.spotLight.map = goboTex;
    this.spotLight.castShadow = true;
    this.spotLight.shadow.mapSize.set(safeShadowSize, safeShadowSize);
    this.spotLight.shadow.camera.near = 0.25;
    this.spotLight.shadow.camera.far = REMIX.look.flashlightReach;
    this.spotLight.shadow.bias = -0.0004;
    this.spotLight.shadow.normalBias = 0.018;
    this.spotLight.shadow.radius = 2.6;
    this.spotLight.position.set(-0.18, -0.12, -0.25);
    this.spotTarget.position.set(0, -0.02, -6.0);
    camera.add(this.spotLight);
    camera.add(this.spotTarget);
    this.spotLight.target = this.spotTarget;

    // Very subtle local bounce solely for viewmodel readability (keeps peripheral darkness oppressive!)
    this.fillLight = new THREE.PointLight(0xffdfb0, 0.28, 2.6, 2.0);
    this.fillLight.position.set(0.05, 0.04, -0.30);
    camera.add(this.fillLight);

    // -------------------------------------------------------------
    // 2. RIGHT HAND: 4 AAA PBR BROKEN WEAPON VIEWMODELS
    // -------------------------------------------------------------
    const pistol = this.buildFlagPistol(matSteel, matWalnut, matBrass, matChrome, flagPbr);
    this.flagFrontGeo = pistol.frontGeo;
    this.flagBackGeo = pistol.backGeo;
    this.flagBaseZ = pistol.baseZ;

    const shotgun = this.buildConfettiShotgun(matSteel, matWalnut, matBrass, matRubber);
    const chicken = this.buildRubberChicken(latexPbr);
    const grenade = this.buildDudGrenade(grenadePbr, matBrass, matSteel);
    this.grenadeRing = grenade.pullRing;

    this.weaponGroups = {
      flag_pistol: pistol.group,
      confetti_shotgun: shotgun,
      rubber_chicken: chicken,
      dud_grenade: grenade.group,
    };
    this.weaponEntries = [
      ['flag_pistol', pistol.group],
      ['confetti_shotgun', shotgun],
      ['rubber_chicken', chicken],
      ['dud_grenade', grenade.group],
    ];

    for (const [, grp] of this.weaponEntries) {
      this.rightHand.add(grp);
    }
    this.rightHand.position.set(0.28, -0.22, -0.46);
    if (!lowPowerSoftwareGl) {
      applyArchiveDynamicBounce(this.root, { excludeNames: ['Viewmodel_Filament'] });
    }

    // Freeze static child meshes & fixed camera-attached lights while keeping dynamic rig nodes auto-updating
    const dynamicNodes = new Set<THREE.Object3D>([
      this.leftHand,
      this.rightHand,
      this.spotTarget,
      this.flagRodGroup,
      this.chickenNeckGroup,
      this.grenadeRing,
    ]);
    freezeStaticTransforms(this.root, dynamicNodes);
    this.root.matrixWorldNeedsUpdate = true;

    this.spotLight.updateMatrix();
    this.spotLight.matrixAutoUpdate = false;
    this.spotLight.matrixWorldNeedsUpdate = true;
    this.fillLight.updateMatrix();
    this.fillLight.matrixAutoUpdate = false;
    this.fillLight.matrixWorldNeedsUpdate = true;
  }

  private buildFlagPistol(
    matSteel: THREE.MeshStandardMaterial,
    matWalnut: THREE.MeshStandardMaterial,
    matBrass: THREE.MeshStandardMaterial,
    matChrome: THREE.MeshStandardMaterial,
    flagPbr: { map: THREE.Texture; bumpMap: THREE.Texture },
  ): { group: THREE.Group; frontGeo: THREE.PlaneGeometry; backGeo: THREE.PlaneGeometry; baseZ: Float32Array } {
    const g = new THREE.Group();

    // Sculpted blued-steel frame + top strap
    const frameLower = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.056, 0.125), matSteel);
    frameLower.position.set(0, -0.008, -0.01);
    g.add(frameLower);
    const topStrap = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.014, 0.115), matSteel);
    topStrap.position.set(0, 0.042, -0.018);
    g.add(topStrap);

    // Tapered snub-nosed blued-steel barrel + under-lug ejector housing!
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0145, 0.0185, 0.195, 16), matSteel);
    barrel.rotation.x = Math.PI * 0.5;
    barrel.position.set(0, 0.028, -0.155);
    g.add(barrel);
    const underLug = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.13), matSteel);
    underLug.position.set(0, 0.008, -0.135);
    g.add(underLug);
    // Dark recessed bore hole
    const bore = new THREE.Mesh(
      new THREE.CircleGeometry(0.010, 12),
      new THREE.MeshBasicMaterial({ color: 0x060608 }),
    );
    bore.position.set(0, 0.028, -0.253);
    bore.rotation.y = Math.PI;
    g.add(bore);

    // Ramped front sight blade + brass notch dot
    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.018, 0.024), matSteel);
    frontSight.position.set(0, 0.046, -0.236);
    g.add(frontSight);

    // Fluted 6-Chamber Revolver Cylinder!
    const cylGroup = new THREE.Group();
    cylGroup.position.set(0, 0.012, -0.018);
    const coreCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.064, 18), matSteel);
    coreCyl.rotation.x = Math.PI * 0.5;
    cylGroup.add(coreCyl);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const flute = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.066, 10), matSteel);
      flute.rotation.x = Math.PI * 0.5;
      flute.position.set(Math.cos(ang) * 0.022, Math.sin(ang) * 0.022, 0);
      cylGroup.add(flute);
    }
    g.add(cylGroup);

    // Exposed metallic cocked hammer + curved trigger guard + brass trigger
    const hammer = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.028, 0.022), matChrome);
    hammer.position.set(0, 0.046, 0.048);
    hammer.rotation.x = -0.45;
    g.add(hammer);

    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0038, 8, 16, Math.PI * 1.1), matSteel);
    guard.rotation.y = Math.PI * 0.5;
    guard.rotation.z = Math.PI * 0.85;
    guard.position.set(0, -0.036, -0.018);
    g.add(guard);

    const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.022, 0.008), matBrass);
    trigger.position.set(0, -0.036, -0.014);
    trigger.rotation.x = 0.25;
    g.add(trigger);

    // Contoured Walnut Grip Panels + Brass Medallion Screws!
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.125, 0.048), matWalnut);
    grip.position.set(0, -0.078, 0.046);
    grip.rotation.x = 0.34;
    g.add(grip);
    for (const sx of [-0.019, 0.019]) {
      const med = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.003, 12), matBrass);
      med.rotation.z = Math.PI * 0.5;
      med.position.set(sx, -0.068, 0.044);
      g.add(med);
    }

    // Coiled Spring Wire Rod + Crinkled Woven Cloth "BANG!" Flag (with live wave deformation!)
    this.flagRodGroup.position.set(0, 0.028, -0.252);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.32, 8), matChrome);
    rod.rotation.x = Math.PI * 0.5;
    rod.position.z = -0.16;
    this.flagRodGroup.add(rod);
    // Tiny helical wire coils near muzzle
    for (let c = 0; c < 4; c++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.0018, 6, 12), matChrome);
      coil.position.z = -0.016 - c * 0.014;
      this.flagRodGroup.add(coil);
    }

    const flagMat = new THREE.MeshStandardMaterial({
      map: flagPbr.map,
      bumpMap: flagPbr.bumpMap,
      bumpScale: 0.009,
      roughness: 0.82,
      side: THREE.FrontSide,
      emissive: new THREE.Color(0x360608),
      emissiveIntensity: 0.30,
    });
    const frontGeo = new THREE.PlaneGeometry(0.20, 0.128, 10, 4);
    const backGeo = new THREE.PlaneGeometry(0.20, 0.128, 10, 4);
    const baseZ = new Float32Array(frontGeo.attributes.position.count);

    const flagFront = new THREE.Mesh(frontGeo, flagMat);
    flagFront.rotation.y = -Math.PI * 0.5;
    flagFront.position.set(-0.0012, -0.068, -0.215);
    const flagBack = new THREE.Mesh(backGeo, flagMat);
    flagBack.rotation.y = Math.PI * 0.5;
    flagBack.position.set(0.0012, -0.068, -0.215);
    this.flagRodGroup.add(flagFront, flagBack);
    g.add(this.flagRodGroup);

    return { group: g, frontGeo, backGeo, baseZ };
  }

  private buildConfettiShotgun(
    matSteel: THREE.MeshStandardMaterial,
    matWalnut: THREE.MeshStandardMaterial,
    matBrass: THREE.MeshStandardMaterial,
    matRubber: THREE.MeshStandardMaterial,
  ): THREE.Group {
    const g = new THREE.Group();

    // Twin side-by-side brushed blued-steel barrels + dark recessed bores + muzzle crown rings!
    const boreMat = new THREE.MeshBasicMaterial({ color: 0x050507 });
    for (const sx of [-0.0215, 0.0215]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.0205, 0.44, 18), matSteel);
      barrel.rotation.x = Math.PI * 0.5;
      barrel.position.set(sx, 0.026, -0.19);
      g.add(barrel);

      // Muzzle steel crown ring
      const crown = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0024, 8, 18), matSteel);
      crown.position.set(sx, 0.026, -0.41);
      g.add(crown);

      const bore = new THREE.Mesh(new THREE.CircleGeometry(0.015, 14), boreMat);
      bore.position.set(sx, 0.026, -0.409);
      bore.rotation.y = Math.PI;
      g.add(bore);
    }

    // Raised ventilated center sight rib + gleaming brass bead front sight!
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.009, 0.43), matSteel);
    rib.position.set(0, 0.043, -0.19);
    g.add(rib);
    const beadSight = new THREE.Mesh(new THREE.SphereGeometry(0.0048, 10, 8), matBrass);
    beadSight.position.set(0, 0.050, -0.398);
    g.add(beadSight);

    // Frayed metallic foil & colorful paper confetti strips visibly peeking out of BOTH twin muzzles!!
    // Reuse 6 shared foil materials and merge strips per color into 6 meshes instead of 14!
    const foilColors = [0xff3b9a, 0xffe433, 0x3be6ff, 0x5cff68, 0xff7038, 0xc96aff];
    const foilMats = foilColors.map(
      (color) =>
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.22,
          metalness: 0.55,
          side: THREE.DoubleSide,
        }),
    );
    const foilGroup = new THREE.Group();
    for (let bi = 0; bi < 2; bi++) {
      const bx = bi === 0 ? -0.0215 : 0.0215;
      for (let fi = 0; fi < 7; fi++) {
        const ang = (fi / 7) * Math.PI * 2 + bi * 0.5;
        const cMat = foilMats[(fi + bi * 3) % foilMats.length];
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.011, 0.036), cMat);
        strip.position.set(
          bx + Math.cos(ang) * 0.010,
          0.026 + Math.sin(ang) * 0.010,
          -0.416 - (fi % 3) * 0.006,
        );
        strip.rotation.set(
          Math.PI * 0.35 + (fi % 2) * 0.35,
          ang + 0.4,
          Math.sin(ang) * 0.5,
        );
        foilGroup.add(strip);
      }
    }
    mergeStaticMeshesByMaterial(foilGroup);
    for (const child of [...foilGroup.children]) {
      g.add(child);
    }

    // Contoured weathered walnut forend grip with brass barrel band
    const forend = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.042, 0.19), matWalnut);
    forend.position.set(0, -0.003, -0.155);
    g.add(forend);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.048, 0.014), matBrass);
    band.position.set(0, 0.008, -0.242);
    g.add(band);

    // Engraved blued-steel & brass break-action receiver + twin exposed hammers + break-latch!
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.062, 0.115), matSteel);
    receiver.position.set(0, 0.006, 0.055);
    g.add(receiver);
    const hingePin = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.080, 12), matBrass);
    hingePin.rotation.z = Math.PI * 0.5;
    hingePin.position.set(0, -0.004, 0.012);
    g.add(hingePin);
    // Brass break-action top release lever
    const latch = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.014, 0.058), matBrass);
    latch.position.set(0, 0.044, 0.076);
    latch.rotation.y = -0.18;
    g.add(latch);
    // Twin exposed brass hammers
    for (const sx of [-0.026, 0.026]) {
      const ham = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.032, 0.020), matBrass);
      ham.position.set(sx, 0.048, 0.065);
      ham.rotation.x = -0.35;
      g.add(ham);
    }

    // Trigger guard & double triggers
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.004, 8, 16, Math.PI), matBrass);
    guard.rotation.y = Math.PI * 0.5;
    guard.rotation.z = Math.PI;
    guard.position.set(0, -0.025, 0.075);
    g.add(guard);

    // Sloping weathered walnut sawed-off stock + black rubber recoil pad
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.088, 0.19), matWalnut);
    stock.position.set(0, -0.042, 0.185);
    stock.rotation.x = 0.28;
    g.add(stock);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.090, 0.016), matRubber);
    pad.position.set(0, -0.068, 0.278);
    pad.rotation.x = 0.28;
    g.add(pad);

    return g;
  }

  private buildRubberChicken(latexPbr: {
    map: THREE.Texture;
    bumpMap: THREE.Texture;
    roughnessMap?: THREE.Texture;
  }): THREE.Group {
    const g = new THREE.Group();
    const matLatex = new THREE.MeshStandardMaterial({
      map: latexPbr.map,
      bumpMap: latexPbr.bumpMap,
      bumpScale: 0.005,
      roughnessMap: latexPbr.roughnessMap,
      roughness: 0.30,
      metalness: 0.04,
      emissive: new THREE.Color(0x281e00),
      emissiveIntensity: 0.25,
    });
    const matRed = new THREE.MeshStandardMaterial({ color: 0xd12222, roughness: 0.38 });
    const matBeak = new THREE.MeshStandardMaterial({ color: 0xff6612, roughness: 0.34 });
    const matWhite = new THREE.MeshStandardMaterial({ color: 0xfbfbfb, roughness: 0.14 });
    const matBlack = new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.12 });

    // Plump contoured pebbled-latex body + subtle molded side wing bumps
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.060, 18, 14), matLatex);
    body.scale.set(0.86, 1.24, 0.92);
    body.position.set(0, -0.072, 0.0);
    g.add(body);
    for (const sx of [-0.048, 0.048]) {
      const wing = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), matLatex);
      wing.scale.set(0.45, 1.45, 0.95);
      wing.position.set(sx, -0.068, 0.006);
      g.add(wing);
    }

    // Wobbly flexible ribbed neck + head pivot!
    this.chickenNeckGroup.position.set(0, -0.005, -0.005);
    const neckCore = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.032, 0.155, 14), matLatex);
    neckCore.position.set(0, 0.075, -0.012);
    neckCore.rotation.x = -0.14;
    this.chickenNeckGroup.add(neckCore);

    // Molded flexible bellows neck rings
    for (let r = 0; r < 5; r++) {
      const t = r / 4;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.029 - t * 0.008, 0.0045, 8, 16),
        matLatex,
      );
      ring.rotation.x = Math.PI * 0.5 - 0.14;
      ring.position.set(0, 0.022 + r * 0.024, -0.004 - r * 0.003);
      this.chickenNeckGroup.add(ring);
    }

    // Contractor red "TACTICAL" tape collar
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.0265, 0.029, 0.024, 16), matRed);
    collar.position.set(0, 0.042, -0.008);
    collar.rotation.x = -0.14;
    this.chickenNeckGroup.add(collar);

    // Panicked bulbous head + scalloped 3-lobe comb + screaming double beak + glossy googly eyes!
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.039, 16, 12), matLatex);
    head.position.set(0, 0.162, -0.026);
    this.chickenNeckGroup.add(head);

    for (let ci = 0; ci < 3; ci++) {
      const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.014 - ci * 0.0015, 10, 8), matRed);
      lobe.scale.set(0.55, 1.35, 1.0);
      lobe.position.set(0, 0.198 - ci * 0.005, -0.044 + ci * 0.019);
      this.chickenNeckGroup.add(lobe);
    }

    const beakU = new THREE.Mesh(new THREE.ConeGeometry(0.019, 0.062, 10), matBeak);
    beakU.rotation.x = -Math.PI * 0.40;
    beakU.position.set(0, 0.168, -0.078);
    this.chickenNeckGroup.add(beakU);
    const beakL = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.052, 10), matBeak);
    beakL.rotation.x = -Math.PI * 0.68;
    beakL.position.set(0, 0.142, -0.072);
    this.chickenNeckGroup.add(beakL);
    // Dark screaming throat interior
    const throat = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 6), matBlack);
    throat.position.set(0, 0.155, -0.056);
    this.chickenNeckGroup.add(throat);

    for (const sx of [-0.024, 0.024]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.015, 12, 10), matWhite);
      eye.position.set(sx, 0.172, -0.052);
      this.chickenNeckGroup.add(eye);
      const pup = new THREE.Mesh(new THREE.SphereGeometry(0.0062, 8, 6), matBlack);
      pup.position.set(sx * 1.08, 0.174, -0.065);
      this.chickenNeckGroup.add(pup);
    }

    g.add(this.chickenNeckGroup);
    // Angled into comedic panicked profile!
    g.rotation.set(0.08, 0.78, -0.10);
    return g;
  }

  private buildDudGrenade(
    grenadePbr: { map: THREE.Texture; bumpMap: THREE.Texture },
    matBrass: THREE.MeshStandardMaterial,
    matSteel: THREE.MeshStandardMaterial,
  ): { group: THREE.Group; pullRing: THREE.Mesh } {
    const g = new THREE.Group();
    const matCast = new THREE.MeshStandardMaterial({
      map: grenadePbr.map,
      bumpMap: grenadePbr.bumpMap,
      bumpScale: 0.014,
      roughness: 0.70,
      metalness: 0.38,
    });

    // Segmented cast-iron pineapple body with stenciled "SURPLUS '74 — PROBABLY FINE"!
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.058, 20, 14), matCast);
    body.scale.set(0.88, 1.22, 0.88);
    body.rotation.y = -Math.PI * 0.45; // Face stencil right toward player's eye!
    g.add(body);

    // Threaded brass fuze collar & striker head
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.022, 14), matBrass);
    collar.position.y = 0.070;
    g.add(collar);
    const striker = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.024, 0.024), matSteel);
    striker.position.y = 0.088;
    g.add(striker);

    // Curved stamped-steel safety spoon lever
    const spoonTop = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.010, 0.020), matSteel);
    spoonTop.position.set(0.022, 0.098, 0);
    g.add(spoonTop);
    const spoonSide = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.105, 0.020), matSteel);
    spoonSide.position.set(0.044, 0.044, 0);
    spoonSide.rotation.z = -0.16;
    g.add(spoonSide);

    // Cotter pin & dangling shiny brass pull-ring!
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.038, 8), matBrass);
    pin.rotation.z = Math.PI * 0.5;
    pin.position.set(-0.014, 0.088, 0);
    g.add(pin);

    const pullRing = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0038, 8, 20), matBrass);
    pullRing.position.set(-0.036, 0.072, 0);
    pullRing.rotation.y = 0.4;
    g.add(pullRing);

    return { group: g, pullRing };
  }

  update(player: PlayerSimState, time: number, dt: number, visible: boolean, danger = 0, surgeDip = 0): void {
    this.root.visible = visible;
    // CRITICAL: Keep spotLight & fillLight ALWAYS .visible = true so Three.js NEVER recompiles
    // WebGL2 shaders when flashlight dies, smacks back on, or shifts start/end!
    const surgeFactor = surgeDip > 0.01 ? (Math.sin(time * 68.0) > -0.1 ? 1.0 - surgeDip * 0.72 : 0.08) : 1.0;
    const flPower = visible && player.flashlightOn ? player.flashlightFlicker * surgeFactor : 0;

    // Smooth camera mouse sway + panicked adrenaline hand tremor when monster is near!
    let dyaw = player.yaw - this.lastYaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const dpitch = player.pitch - this.lastPitch;
    this.lastYaw = player.yaw;
    this.lastPitch = player.pitch;

    const kSway = 1 - Math.exp(-dt * 12);
    this.swayX += (THREE.MathUtils.clamp(dyaw * 0.45, -0.05, 0.05) - this.swayX) * kSway;
    this.swayY += (THREE.MathUtils.clamp(dpitch * 0.45, -0.05, 0.05) - this.swayY) * kSway;

    const tremor = danger * danger * 0.0095;
    const tremX = Math.sin(time * 41.0) * tremor;
    const tremY = Math.cos(time * 37.0) * tremor;

    const moveFactor = Math.min(1, player.speed / REMIX.player.walkSpeed);
    const bobX = Math.cos(player.bobPhase * 0.5) * 0.015 * moveFactor;
    const bobY = Math.abs(Math.sin(player.bobPhase)) * 0.018 * moveFactor;

    // Smooth stealth crouch tuck & authentic dying-filament brownout tint!
    this.crouchBlend += ((player.crouching ? 1 : 0) - this.crouchBlend) * Math.min(1, dt * 9.0);
    const batFrac = player.flashlightBattery / Math.max(1, player.flashlightMaxBattery);
    const brownout = THREE.MathUtils.clamp((0.24 - batFrac) / 0.24, 0, 1);
    this.spotLight.color.copy(this.colorHealthy).lerp(this.colorBrownout, brownout * 0.72);
    this.beamMat.uniforms.uColor.value.copy(this.spotLight.color);

    // -------------------------------------------------------------
    // UPDATE FLASHLIGHT RIG, TERROR BEAM TREMOR & SMACK ANIMATION
    // -------------------------------------------------------------
    const smack = player.smackAnim;
    const smackPunch = Math.sin(smack * Math.PI);
    this.leftHand.position.set(
      -0.27 + this.crouchBlend * 0.035 + bobX - this.swayX * 0.6 + smackPunch * 0.11 + tremX,
      -0.23 - this.crouchBlend * 0.025 - bobY - this.swayY * 0.6 + smackPunch * 0.07 + tremY,
      -0.45 + this.crouchBlend * 0.03 + smackPunch * 0.06,
    );
    this.leftHand.rotation.set(
      smackPunch * 0.35 + tremY * 2.2,
      -0.06 - smackPunch * 0.48 + tremX * 2.4,
      smackPunch * 0.65,
    );

    // Trembling spotlight target makes the horror beam visibly shake in your hands when terrified!
    this.spotTarget.position.set(tremX * 14.0, -0.02 + tremY * 14.0, -6.0);
    this.spotLight.intensity = REMIX.look.flashlightPower * flPower;
    this.fillLight.intensity = 0.26 * flPower;
    this.beamCone.visible = visible && flPower > 0.05;
    this.beamMat.uniforms.uOpacity.value = (0.115 + danger * 0.03) * flPower;
    this.beamMat.uniforms.uTime.value = time;
    this.filamentMat.emissiveIntensity = 3.4 * flPower;
    this.glassMat.opacity = 0.16 + 0.14 * flPower;

    // -------------------------------------------------------------
    // UPDATE EQUIPPED BROKEN WEAPON RIG
    // -------------------------------------------------------------
    for (let i = 0; i < this.weaponEntries.length; i++) {
      const [id, grp] = this.weaponEntries[i];
      if (id === 'rubber_chicken') {
        grp.visible = player.equippedWeapon === id && player.hasChicken;
      } else if (id === 'dud_grenade') {
        grp.visible = player.equippedWeapon === id && player.grenadeAmmo > 0;
      } else {
        grp.visible = player.equippedWeapon === id;
      }
    }

    // Smooth weapon draw/holster spring animation when switching broken tools!
    if (player.equippedWeapon !== this.lastEquipped) {
      this.lastEquipped = player.equippedWeapon;
      this.equipAnim = 1.0;
    }
    this.equipAnim = Math.max(0, this.equipAnim - dt * 4.8);
    const drawDip = this.equipAnim * this.equipAnim;

    const recoil = Math.sin(player.weaponAnim * Math.PI);
    this.rightHand.position.set(
      0.28 - this.crouchBlend * 0.03 - bobX + this.swayX * 0.85,
      -0.22 - this.crouchBlend * 0.02 - bobY + this.swayY * 0.85 + recoil * 0.04 - drawDip * 0.22,
      -0.46 + this.crouchBlend * 0.025 + recoil * 0.11 + drawDip * 0.08,
    );
    this.rightHand.rotation.set(
      recoil * 0.34 - drawDip * 0.58,
      0.06 - this.swayX * 0.7 + drawDip * 0.18,
      -recoil * 0.12 - drawDip * 0.14,
    );

    // Flag Pistol smooth spring-out + cloth vertex-wave ripple (skipped whenever holstered or hidden!)
    const targetExt = player.flagExtended ? 1.0 : 0.0;
    this.flagExtendSmooth += (targetExt - this.flagExtendSmooth) * Math.min(1, dt * 16.0);
    this.flagRodGroup.visible = this.flagExtendSmooth > 0.02;
    this.flagRodGroup.scale.set(1, 1, Math.max(0.01, this.flagExtendSmooth));
    if (visible && this.weaponGroups.flag_pistol.visible && this.flagExtendSmooth > 0.05) {
      const fPos = this.flagFrontGeo.attributes.position;
      const bPos = this.flagBackGeo.attributes.position;
      for (let i = 0; i < fPos.count; i++) {
        const x = fPos.getX(i);
        const y = fPos.getY(i);
        const edge = (0.10 - x) / 0.20; // 0 at rod edge, 1 at trailing edge
        const wave = Math.sin(time * 9.5 + edge * 5.2 + y * 8.0) * 0.011 * edge * this.flagExtendSmooth;
        fPos.setZ(i, this.flagBaseZ[i] + wave);
        bPos.setZ(i, this.flagBaseZ[i] - wave);
      }
      fPos.needsUpdate = true;
      bPos.needsUpdate = true;
    }

    // Tactical Rubber Chicken spring-damper wobbly head/neck inertia!
    const targetWobX = THREE.MathUtils.clamp(-dpitch * 3.5 + bobY * 6.0, -0.35, 0.35);
    const targetWobZ = THREE.MathUtils.clamp(dyaw * 4.5 + bobX * 8.0, -0.40, 0.40);
    const kSpring = 68.0;
    const kDamp = 7.2;
    this.chickenVelX += ((targetWobX - this.chickenWobbleX) * kSpring - this.chickenVelX * kDamp) * dt;
    this.chickenVelZ += ((targetWobZ - this.chickenWobbleZ) * kSpring - this.chickenVelZ * kDamp) * dt;
    this.chickenWobbleX = THREE.MathUtils.clamp(this.chickenWobbleX + this.chickenVelX * dt, -0.38, 0.38);
    this.chickenWobbleZ = THREE.MathUtils.clamp(this.chickenWobbleZ + this.chickenVelZ * dt, -0.42, 0.42);
    this.chickenNeckGroup.rotation.set(
      this.chickenWobbleX + Math.sin(time * 4.2) * 0.025,
      0,
      this.chickenWobbleZ + Math.cos(time * 3.6) * 0.025,
    );

    // Dud Grenade dangling pull-ring jingle
    this.grenadeRing.rotation.z = Math.sin(time * 6.0 + player.bobPhase) * (0.08 + 0.16 * moveFactor);
  }
}
