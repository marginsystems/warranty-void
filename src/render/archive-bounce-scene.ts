import { buildColliders, LAYOUT } from '../sim/layout.ts';
import type { ArchiveManifest, LayoutData } from '../sim/types.ts';
import type {
  BounceBox,
  BounceColor,
  BounceLightSource,
  BounceScene,
} from '../three-kit/bounce-light/index.ts';

export const ARCHIVE_BOUNCE_SCENE = {
  pageMetres: 4,
  innerCells: 16,
  dirInnerCells: 8,
  heights: [0.35, 1.15, 2.05, 3.05] as readonly [number, number, number, number],
  topFade: [4.2, 5.2] as readonly [number, number],
  maxMemoryBytes: 512 * 1024,
  maxIrradiance: 10.0,
  softening: 0.85,
  pageThreshold: 0.003,
  multiVisDist: 10.0,
  emitterCell: 12,

  // Interior fixture calibration (matched to Cycles archive lighting without blowing out dark horror shadows)
  lampPowerPerEnergy: 0.048,
  lampReach: 8.2,

  chandelierPosition: [0.0, 2.68, -0.3] as readonly [number, number, number],
  chandelierColor: [1.0, 0.72, 0.38] as BounceColor,
  chandelierPower: 3.8,
  chandelierReach: 9.5,

  sconcePositions: [
    [-1.42, 2.38, -3.255],
    [1.42, 2.38, -3.255],
  ] as readonly (readonly [number, number, number])[],
  sconceColor: [1.0, 0.64, 0.28] as BounceColor,
  sconcePower: 2.1,
  sconceReach: 7.2,
  sconceFrontBias: 0.45,
  sconceBackCutoff: -0.35,

  exitSignPosition: [0.0, 3.15, 8.35] as readonly [number, number, number],
  exitSignColor: [1.0, 0.16, 0.10] as BounceColor,
  exitSignPower: 3.4,
  exitSignReach: 8.5,

  breakerIndicatorPosition: [-2.35, 1.57, 8.32] as readonly [number, number, number],
  breakerIndicatorColor: [1.0, 0.18, 0.11] as BounceColor,
  breakerIndicatorPower: 2.1,
  breakerIndicatorReach: 5.8,

  // Moonlit exterior casement windows (inset 0.08 m from inner wall face so rays never graze outer wall blockers)
  windowInset: 0.08,
  windowColor: [0.36, 0.62, 1.0] as BounceColor,
  windowFrontBias: 0.18,
  windowBackCutoff: -0.05,
  westWindowZ: [5.8, -1.2, -5.6] as readonly number[],
  eastWindowZ: [5.8, -1.2, -5.6] as readonly number[],
  northWindowX: [-8.2, 8.2] as readonly number[],
  southWindowX: [-8.2, 8.2] as readonly number[],
  westWindowPower: 5.2,
  eastWindowPower: 4.5,
  northWindowPower: 4.8,
  southWindowPower: 3.4,
  sideWindowReach: 11.5,
  northWindowReach: 11.5,
  southWindowReach: 9.5,

  // Secondary floor and dark mahogany wall auto-bounce
  autoFloorOutsets: [1.5, 3.4] as readonly number[],
  autoFloorLift: 0.12,
  autoFloorArea: 2.8,
  autoFloorAlbedo: 0.24,
  autoWallBackOffset: 0.34,
  autoWallDrop: 0.75,
  autoWallArea: 2.2,
  autoWallAlbedo: 0.22,
  autoOppositeReach: 9.5,
  autoOppositeMinDist: 1.0,
  autoOppositeArea: 3.0,
  autoPointWallReach: 6.5,
  autoPointFloorArea: 2.5,
  autoPointWallArea: 2.0,
  autoBounceReach: 8.0,
  autoSoftening: 1.2,
} as const;

/**
 * Five overhead timber arch lintels above the Foyer and Director's Study doorways,
 * converted directly from blender/build_and_bake.py lines 490-494 (t2b -> Three.js Y-up).
 * Zero inset gaps so upper-layer light does not leak across doorway headers.
 */
export const ARCHIVE_OVERHEAD_ARCH_HEADERS: readonly BounceBox[] = [
  // Arch_FoyerGrandHeader: center (0.0, 3.44, 3.6), size (4.4, 0.72, 0.44)
  { minX: -2.2, maxX: 2.2, minY: 3.08, maxY: 3.8, minZ: 3.38, maxZ: 3.82 },
  // Arch_FoyerWestHeader: center (-9.3, 3.46, 3.6), size (5.4, 0.68, 0.44)
  { minX: -12.0, maxX: -6.6, minY: 3.12, maxY: 3.8, minZ: 3.38, maxZ: 3.82 },
  // Arch_FoyerEastHeader: center (9.3, 3.46, 3.6), size (5.4, 0.68, 0.44)
  { minX: 6.6, maxX: 12.0, minY: 3.12, maxY: 3.8, minZ: 3.38, maxZ: 3.82 },
  // Arch_StudyDoorLHeader: center (-3.65, 3.41, -3.8), size (2.7, 0.78, 0.42)
  { minX: -5.0, maxX: -2.3, minY: 3.02, maxY: 3.8, minZ: -4.01, maxZ: -3.59 },
  // Arch_StudyDoorRHeader: center (3.65, 3.41, -3.8), size (2.7, 0.78, 0.42)
  { minX: 2.3, maxX: 5.0, minY: 3.02, maxY: 3.8, minZ: -4.01, maxZ: -3.59 },
];

export function buildArchiveBounceBlockers(layout: LayoutData = LAYOUT): BounceBox[] {
  const colliders = buildColliders(layout);
  const blockers: BounceBox[] = colliders.map((box) => ({
    minX: box.minX,
    maxX: box.maxX,
    minY: 0,
    maxY: box.height,
    minZ: box.minZ,
    maxZ: box.maxZ,
  }));

  for (const header of ARCHIVE_OVERHEAD_ARCH_HEADERS) {
    blockers.push(header);
  }

  return blockers;
}

export function buildArchiveBounceLights(
  layout: LayoutData = LAYOUT,
  lampBulbs?: ArchiveManifest['lampBulbs'],
): BounceLightSource[] {
  const lights: BounceLightSource[] = [];
  const cfg = ARCHIVE_BOUNCE_SCENE;
  const hw = layout.room.width * 0.5;
  const hd = layout.room.depth * 0.5;

  // 1. Five warm 2600K tungsten banker reading lamps (manifest exact bulb coords when available)
  const bulbById = new Map((lampBulbs ?? []).map((b) => [b.id, b]));
  for (const lamp of layout.lamps) {
    const manifestBulb = bulbById.get(lamp.id);
    const pos: readonly [number, number, number] = manifestBulb ? manifestBulb.pos : [lamp.x, lamp.y, lamp.z];
    const color: BounceColor = manifestBulb ? manifestBulb.color : lamp.color;
    const energy = manifestBulb ? manifestBulb.energy : lamp.energy;
    lights.push({
      kind: 'point',
      position: pos,
      color,
      power: energy * cfg.lampPowerPerEnergy,
      reach: cfg.lampReach,
    });
  }

  // 2. Grand Reading Hall overhead chandelier
  lights.push({
    kind: 'point',
    position: cfg.chandelierPosition,
    color: cfg.chandelierColor,
    power: cfg.chandelierPower,
    reach: cfg.chandelierReach,
  });

  // 3. Two central Reading Hall antique wall sconces flanking the Archivist portrait
  for (const sconcePos of cfg.sconcePositions) {
    lights.push({
      kind: 'point',
      position: sconcePos,
      color: cfg.sconceColor,
      power: cfg.sconcePower,
      reach: cfg.sconceReach,
      facing: {
        normal: [0, 0, 1],
        frontBias: cfg.sconceFrontBias,
        backCutoff: cfg.sconceBackCutoff,
      },
    });
  }

  // 4. Emergency crimson EXIT sign above steel shutter + red breaker panel indicator
  lights.push({
    kind: 'point',
    position: cfg.exitSignPosition,
    color: cfg.exitSignColor,
    power: cfg.exitSignPower,
    reach: cfg.exitSignReach,
  });
  lights.push({
    kind: 'point',
    position: cfg.breakerIndicatorPosition,
    color: cfg.breakerIndicatorColor,
    power: cfg.breakerIndicatorPower,
    reach: cfg.breakerIndicatorReach,
  });

  // 5. Ten cool moonlit casement windows along West, East, North, and South walls
  const wx = -hw + cfg.windowInset;
  for (const wz of cfg.westWindowZ) {
    lights.push({
      kind: 'rect',
      center: [wx, 1.98, wz],
      axisU: [0, 0, 2.1],
      axisV: [0, 2.4, 0],
      color: cfg.windowColor,
      power: cfg.westWindowPower,
      reach: cfg.sideWindowReach,
      samplesU: 3,
      samplesV: 2,
      facing: {
        normal: [1, -0.22, 0],
        frontBias: cfg.windowFrontBias,
        backCutoff: cfg.windowBackCutoff,
      },
    });
  }

  const ex = hw - cfg.windowInset;
  for (const ez of cfg.eastWindowZ) {
    lights.push({
      kind: 'rect',
      center: [ex, 1.98, ez],
      axisU: [0, 0, 2.1],
      axisV: [0, 2.4, 0],
      color: cfg.windowColor,
      power: cfg.eastWindowPower,
      reach: cfg.sideWindowReach,
      samplesU: 3,
      samplesV: 2,
      facing: {
        normal: [-1, -0.22, 0],
        frontBias: cfg.windowFrontBias,
        backCutoff: cfg.windowBackCutoff,
      },
    });
  }

  const nz = -hd + cfg.windowInset;
  for (const nx of cfg.northWindowX) {
    lights.push({
      kind: 'rect',
      center: [nx, 1.98, nz],
      axisU: [2.2, 0, 0],
      axisV: [0, 2.4, 0],
      color: cfg.windowColor,
      power: cfg.northWindowPower,
      reach: cfg.northWindowReach,
      samplesU: 3,
      samplesV: 2,
      facing: {
        normal: [0, -0.22, 1],
        frontBias: cfg.windowFrontBias,
        backCutoff: cfg.windowBackCutoff,
      },
    });
  }

  const sz = hd - cfg.windowInset;
  for (const sx of cfg.southWindowX) {
    lights.push({
      kind: 'rect',
      center: [sx, 2.35, sz],
      axisU: [2.0, 0, 0],
      axisV: [0, 1.7, 0],
      color: cfg.windowColor,
      power: cfg.southWindowPower,
      reach: cfg.southWindowReach,
      samplesU: 2,
      samplesV: 2,
      facing: {
        normal: [0, -0.14, -1],
        frontBias: cfg.windowFrontBias,
        backCutoff: cfg.windowBackCutoff,
      },
    });
  }

  return lights;
}

export function buildArchiveBounceScene(
  layout: LayoutData = LAYOUT,
  lampBulbs?: ArchiveManifest['lampBulbs'],
): BounceScene {
  const cfg = ARCHIVE_BOUNCE_SCENE;
  const hw = layout.room.width * 0.5;
  const hd = layout.room.depth * 0.5;

  return {
    lights: buildArchiveBounceLights(layout, lampBulbs),
    blockers: buildArchiveBounceBlockers(layout),
    settings: {
      bounds: {
        minX: -hw,
        maxX: hw,
        minZ: -hd,
        maxZ: hd,
      },
      pageMetres: cfg.pageMetres,
      innerCells: cfg.innerCells,
      dirInnerCells: cfg.dirInnerCells,
      heights: cfg.heights,
      topFade: cfg.topFade,
      maxMemoryBytes: cfg.maxMemoryBytes,
      maxIrradiance: cfg.maxIrradiance,
      softening: cfg.softening,
      pageThreshold: cfg.pageThreshold,
      multiVisDist: cfg.multiVisDist,
      emitterCell: cfg.emitterCell,
      includeAutoBounce: true,
      autoBounce: {
        floorOutsets: cfg.autoFloorOutsets,
        floorLift: cfg.autoFloorLift,
        floorArea: cfg.autoFloorArea,
        floorAlbedo: cfg.autoFloorAlbedo,
        wallBackOffset: cfg.autoWallBackOffset,
        wallDrop: cfg.autoWallDrop,
        wallArea: cfg.autoWallArea,
        wallAlbedo: cfg.autoWallAlbedo,
        oppositeReach: cfg.autoOppositeReach,
        oppositeMinDist: cfg.autoOppositeMinDist,
        oppositeArea: cfg.autoOppositeArea,
        pointWallReach: cfg.autoPointWallReach,
        pointFloorArea: cfg.autoPointFloorArea,
        pointWallArea: cfg.autoPointWallArea,
        bounceReach: cfg.autoBounceReach,
        softening: cfg.autoSoftening,
      },
    },
  };
}
