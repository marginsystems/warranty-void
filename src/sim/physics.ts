import type { AABB2D, ProjectileBody } from './types.ts';
import { REMIX } from '../remix.config.ts';

export interface BounceCallbackInfo {
  body: ProjectileBody;
  speed: number;
  surface: 'floor' | 'wall' | 'ceiling';
}

const GRAVITY = -16.5;

/**
 * Deterministic 3D rigid-body projectile physics for thrown Rubber Chicken & Dud Grenade.
 * Handles gravity, floor/ceiling restitution, AABB wall/bookshelf/table reflection,
 * spin angular velocity, and exact bounce callbacks for acoustic squawks & metallic clinks!
 */
export function stepProjectile(
  body: ProjectileBody,
  dt: number,
  colliders: readonly AABB2D[],
  ceilingY: number,
  onBounce?: (info: BounceCallbackInfo) => void,
): void {
  if (body.pickedUp || body.detonated) return;

  // Substep for zero tunneling even on fast throws!
  const substeps = 3;
  const h = dt / substeps;
  const restitution = body.kind === 'rubber_chicken' ? REMIX.weapons.chickenBounce : 0.42;
  const floorFriction = body.kind === 'rubber_chicken' ? 0.80 : 0.86;

  for (let s = 0; s < substeps; s++) {
    if (!body.settled) {
      body.vy += GRAVITY * h;
      body.x += body.vx * h;
      body.y += body.vy * h;
      body.z += body.vz * h;

      body.rx += body.avx * h;
      body.ry += body.avy * h;
      body.rz += body.avz * h;

      // Floor collision
      if (body.y < body.radius) {
        body.y = body.radius;
        const impact = Math.abs(body.vy);
        if (impact > 1.05) {
          body.vy = impact * restitution;
          body.vx *= floorFriction;
          body.vz *= floorFriction;
          // Rubber chicken tumbles hilariously on bounce
          body.avx = (body.vz * 5.2) + (body.bounces % 2 === 0 ? 4.5 : -4.5);
          body.avz = -body.vx * 5.2;
          body.bounces++;
          onBounce?.({ body, speed: impact, surface: 'floor' });
        } else {
          body.vy = 0;
          body.vx *= Math.pow(0.22, h);
          body.vz *= Math.pow(0.22, h);
          body.avx *= Math.pow(0.15, h);
          body.avy *= Math.pow(0.15, h);
          body.avz *= Math.pow(0.15, h);
          if (Math.hypot(body.vx, body.vz) < 0.08) {
            body.vx = body.vy = body.vz = 0;
            body.avx = body.avy = body.avz = 0;
            body.settled = true;
          }
        }
      }

      // Ceiling collision
      if (body.y > ceilingY - body.radius) {
        body.y = ceilingY - body.radius;
        if (body.vy > 0) {
          const impact = body.vy;
          body.vy = -body.vy * restitution;
          body.bounces++;
          onBounce?.({ body, speed: impact, surface: 'ceiling' });
        }
      }

      // 3D AABB collision against walls, bookshelves, and tabletops
      for (const box of colliders) {
        const cx = Math.max(box.minX, Math.min(body.x, box.maxX));
        const cz = Math.max(box.minZ, Math.min(body.z, box.maxZ));
        const cy = Math.max(0, Math.min(body.y, box.height));
        const dx = body.x - cx;
        const dy = body.y - cy;
        const dz = body.z - cz;
        const distSq = dx * dx + dy * dy + dz * dz;

        if (distSq < body.radius * body.radius) {
          // Determine dominant collision normal
          if (body.y > box.height - 0.06 && dy >= 0 && body.vy <= 0) {
            // Landed on top of a desk or console!
            body.y = box.height + body.radius;
            const impact = Math.abs(body.vy);
            if (impact > 1.05) {
              body.vy = impact * restitution;
              body.vx *= floorFriction;
              body.vz *= floorFriction;
              body.bounces++;
              onBounce?.({ body, speed: impact, surface: 'floor' });
            } else {
              body.vy = 0;
              body.vx *= 0.85;
              body.vz *= 0.85;
            }
          } else {
            // Side wall or bookshelf bounce!
            let nx = dx;
            let nz = dz;
            const len = Math.hypot(nx, nz);
            if (len > 1e-6) {
              nx /= len;
              nz /= len;
              const overlap = body.radius - len;
              body.x += nx * overlap;
              body.z += nz * overlap;
            } else {
              const dL = Math.abs(body.x - box.minX);
              const dR = Math.abs(box.maxX - body.x);
              const dT = Math.abs(body.z - box.minZ);
              const dB = Math.abs(box.maxZ - body.z);
              const m = Math.min(dL, dR, dT, dB);
              if (m === dL) { nx = -1; nz = 0; body.x = box.minX - body.radius; }
              else if (m === dR) { nx = 1; nz = 0; body.x = box.maxX + body.radius; }
              else if (m === dT) { nx = 0; nz = -1; body.z = box.minZ - body.radius; }
              else { nx = 0; nz = 1; body.z = box.maxZ + body.radius; }
            }

            const vn = body.vx * nx + body.vz * nz;
            if (vn < 0) {
              const impact = -vn;
              body.vx -= (1 + restitution) * vn * nx;
              body.vz -= (1 + restitution) * vn * nz;
              body.avy += impact * 2.5;
              if (impact > 0.9) {
                body.bounces++;
                onBounce?.({ body, speed: impact, surface: 'wall' });
              }
            }
          }
        }
      }
    }
  }
}
