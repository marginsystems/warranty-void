import layoutRaw from './layout-data.json' with { type: 'json' };
import type { AABB2D, LayoutData, Vec2 } from './types.ts';

export const LAYOUT: LayoutData = layoutRaw as LayoutData;

export function buildColliders(layout: LayoutData = LAYOUT): AABB2D[] {
  const boxes: AABB2D[] = [];
  const hw = layout.room.width * 0.5;
  const hd = layout.room.depth * 0.5;
  const t = 0.4;

  // Perimeter outer walls
  boxes.push({ id: 'outer_w', minX: -hw - t, maxX: -hw, minZ: -hd - t, maxZ: hd + t, height: layout.room.height, blocksSight: true });
  boxes.push({ id: 'outer_e', minX: hw, maxX: hw + t, minZ: -hd - t, maxZ: hd + t, height: layout.room.height, blocksSight: true });
  boxes.push({ id: 'outer_n', minX: -hw - t, maxX: hw + t, minZ: -hd - t, maxZ: -hd, height: layout.room.height, blocksSight: true });
  boxes.push({ id: 'outer_s', minX: -hw - t, maxX: hw + t, minZ: hd, maxZ: hd + t, height: layout.room.height, blocksSight: true });

  // Interior partition walls
  for (const w of layout.walls) {
    boxes.push({
      id: w.id,
      minX: w.x - w.sx * 0.5,
      maxX: w.x + w.sx * 0.5,
      minZ: w.z - w.sz * 0.5,
      maxZ: w.z + w.sz * 0.5,
      height: w.h,
      blocksSight: true,
    });
  }

  // Furniture & tall bookshelves
  for (const o of layout.obstacles) {
    boxes.push({
      id: o.id,
      minX: o.x - o.sx * 0.5,
      maxX: o.x + o.sx * 0.5,
      minZ: o.z - o.sz * 0.5,
      maxZ: o.z + o.sz * 0.5,
      height: o.h,
      // Tall bookshelves block eye-level line of sight; low tables/desks do NOT block sight!
      blocksSight: o.h >= 1.55,
    });
  }

  // Flanking Foyer Archway pedestals
  for (const side of [-1, 1]) {
    const px = side * 2.55;
    const pz = 4.18;
    boxes.push({
      id: side < 0 ? 'pedestal_l' : 'pedestal_r',
      minX: px - 0.28,
      maxX: px + 0.28,
      minZ: pz - 0.28,
      maxZ: pz + 0.28,
      height: 1.45,
      blocksSight: false,
    });
  }

  return boxes;
}

/**
 * Push a circle (player or monster) cleanly out of all overlapping 2D AABBs (smooth wall sliding).
 */
export function resolveCircleCollisions(
  pos: Vec2,
  radius: number,
  colliders: readonly AABB2D[],
  iterations = 3,
): { x: number; z: number; hit: boolean } {
  let x = pos.x;
  let z = pos.z;
  let hit = false;

  for (let iter = 0; iter < iterations; iter++) {
    for (const b of colliders) {
      const cx = Math.max(b.minX, Math.min(x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - cx;
      const dz = z - cz;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        hit = true;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          x += (dx / dist) * overlap;
          z += (dz / dist) * overlap;
        } else {
          // Inside AABB: eject along shallowest axis
          const dLeft = Math.abs(x - b.minX);
          const dRight = Math.abs(b.maxX - x);
          const dTop = Math.abs(z - b.minZ);
          const dBot = Math.abs(b.maxZ - z);
          const m = Math.min(dLeft, dRight, dTop, dBot);
          if (m === dLeft) x = b.minX - radius;
          else if (m === dRight) x = b.maxX + radius;
          else if (m === dTop) z = b.minZ - radius;
          else z = b.maxZ + radius;
        }
      }
    }
  }

  return { x, z, hit };
}

/**
 * Exact 2D ray-vs-AABB slab intersection for line-of-sight checks (walls & tall bookshelves).
 */
export function hasLineOfSight(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  colliders: readonly AABB2D[],
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return true;

  for (const box of colliders) {
    if (!box.blocksSight) continue;
    let tmin = 0.0;
    let tmax = 1.0;

    if (Math.abs(dx) < 1e-8) {
      if (ax < box.minX || ax > box.maxX) continue;
    } else {
      const inv = 1.0 / dx;
      let t1 = (box.minX - ax) * inv;
      let t2 = (box.maxX - ax) * inv;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }

    if (Math.abs(dz) < 1e-8) {
      if (az < box.minZ || az > box.maxZ) continue;
    } else {
      const inv = 1.0 / dz;
      let t1 = (box.minZ - az) * inv;
      let t2 = (box.maxZ - az) * inv;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }

    if (tmin < 0.99 && tmax > 0.01) {
      return false;
    }
  }

  return true;
}
