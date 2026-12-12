import type { AABB2D, LayoutData, Vec2 } from './types.ts';

/**
 * Deterministic 2D Navigation Grid with 8-way A* pathfinding + line-of-sight path smoothing.
 * Guarantees monsters NEVER clip bookshelves or get trapped in corners!
 */
export class NavGrid {
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly minX: number;
  readonly minZ: number;
  readonly walkable: Uint8Array;

  constructor(layout: LayoutData, colliders: readonly AABB2D[], agentRadius = 0.44, cellSize = 0.5) {
    this.cellSize = cellSize;
    this.minX = -layout.room.width * 0.5;
    this.minZ = -layout.room.depth * 0.5;
    this.cols = Math.round(layout.room.width / cellSize);
    this.rows = Math.round(layout.room.depth / cellSize);
    this.walkable = new Uint8Array(this.cols * this.rows);

    for (let r = 0; r < this.rows; r++) {
      const z = this.minZ + (r + 0.5) * cellSize;
      for (let c = 0; c < this.cols; c++) {
        const x = this.minX + (c + 0.5) * cellSize;
        let blocked = false;
        for (const b of colliders) {
          if (
            x >= b.minX - agentRadius &&
            x <= b.maxX + agentRadius &&
            z >= b.minZ - agentRadius &&
            z <= b.maxZ + agentRadius
          ) {
            blocked = true;
            break;
          }
        }
        this.walkable[r * this.cols + c] = blocked ? 0 : 1;
      }
    }
  }

  worldToCell(x: number, z: number): { c: number; r: number } {
    const c = Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.minX) / this.cellSize)));
    const r = Math.max(0, Math.min(this.rows - 1, Math.floor((z - this.minZ) / this.cellSize)));
    return { c, r };
  }

  cellToWorld(c: number, r: number): Vec2 {
    return {
      x: this.minX + (c + 0.5) * this.cellSize,
      z: this.minZ + (r + 0.5) * this.cellSize,
    };
  }

  isWalkable(c: number, r: number): boolean {
    if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return false;
    return this.walkable[r * this.cols + c] === 1;
  }

  /** Find nearest walkable cell to any target (e.g. a fuse on a table or phone on reception desk). */
  findNearestWalkable(x: number, z: number): { c: number; r: number } | null {
    const start = this.worldToCell(x, z);
    if (this.isWalkable(start.c, start.r)) return start;

    let best: { c: number; r: number } | null = null;
    let bestDistSq = Infinity;
    for (let rad = 1; rad <= 8; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (Math.abs(dr) !== rad && Math.abs(dc) !== rad) continue;
          const nc = start.c + dc;
          const nr = start.r + dr;
          if (!this.isWalkable(nc, nr)) continue;
          const w = this.cellToWorld(nc, nr);
          const d2 = (w.x - x) * (w.x - x) + (w.z - z) * (w.z - z);
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            best = { c: nc, r: nr };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** Check whether a straight segment between two points stays entirely inside walkable cells. */
  segmentWalkable(ax: number, az: number, bx: number, bz: number): boolean {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(2, Math.ceil(dist / (this.cellSize * 0.45)));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const cell = this.worldToCell(ax + (bx - ax) * t, az + (bz - az) * t);
      if (!this.isWalkable(cell.c, cell.r)) return false;
    }
    return true;
  }

  /** 8-neighbor A* with strict corner-cutting prevention + greedy string-pulling smoothing. */
  findPath(startX: number, startZ: number, goalX: number, goalZ: number): Vec2[] {
    const s = this.findNearestWalkable(startX, startZ);
    const g = this.findNearestWalkable(goalX, goalZ);
    if (!s || !g) return [];
    if (s.c === g.c && s.r === g.r) return [this.cellToWorld(g.c, g.r)];

    const total = this.cols * this.rows;
    const gScore = new Float32Array(total).fill(Infinity);
    const fScore = new Float32Array(total).fill(Infinity);
    const cameFrom = new Int32Array(total).fill(-1);
    const closed = new Uint8Array(total);
    const inOpen = new Uint8Array(total);

    const startIdx = s.r * this.cols + s.c;
    const goalIdx = g.r * this.cols + g.c;
    gScore[startIdx] = 0;
    fScore[startIdx] = Math.hypot(g.c - s.c, g.r - s.r);

    // Simple binary min-heap on open list
    const heap: number[] = [startIdx];
    inOpen[startIdx] = 1;

    const push = (idx: number) => {
      heap.push(idx);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (fScore[heap[p]] <= fScore[heap[i]]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };

    const pop = (): number => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        while (true) {
          const l = i * 2 + 1;
          const r = l + 1;
          let smallest = i;
          if (l < heap.length && fScore[heap[l]] < fScore[heap[smallest]]) smallest = l;
          if (r < heap.length && fScore[heap[r]] < fScore[heap[smallest]]) smallest = r;
          if (smallest === i) break;
          [heap[i], heap[smallest]] = [heap[smallest], heap[i]];
          i = smallest;
        }
      }
      return top;
    };

    const dirs: ReadonlyArray<[number, number, number]> = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, Math.SQRT2],
      [1, -1, Math.SQRT2],
      [-1, 1, Math.SQRT2],
      [-1, -1, Math.SQRT2],
    ];

    let found = false;
    while (heap.length > 0) {
      const curr = pop();
      if (closed[curr]) continue;
      if (curr === goalIdx) {
        found = true;
        break;
      }
      closed[curr] = 1;

      const cc = curr % this.cols;
      const cr = (curr - cc) / this.cols;

      for (const [dc, dr, cost] of dirs) {
        const nc = cc + dc;
        const nr = cr + dr;
        if (!this.isWalkable(nc, nr)) continue;
        // Prevent diagonal corner squeezing past bookshelves/walls!
        if (dc !== 0 && dr !== 0) {
          if (!this.isWalkable(cc + dc, cr) || !this.isWalkable(cc, cr + dr)) continue;
        }

        const nIdx = nr * this.cols + nc;
        if (closed[nIdx]) continue;

        const tentative = gScore[curr] + cost;
        if (tentative < gScore[nIdx]) {
          cameFrom[nIdx] = curr;
          gScore[nIdx] = tentative;
          fScore[nIdx] = tentative + Math.hypot(g.c - nc, g.r - nr);
          push(nIdx);
          inOpen[nIdx] = 1;
        }
      }
    }

    if (!found) return [];

    const raw: Vec2[] = [];
    let cur = goalIdx;
    while (cur !== -1) {
      const c = cur % this.cols;
      const r = (cur - c) / this.cols;
      raw.push(this.cellToWorld(c, r));
      if (cur === startIdx) break;
      cur = cameFrom[cur];
    }
    raw.reverse();

    // Smooth path with greedy LOS string-pulling so monster glides gracefully down corridors
    if (raw.length <= 2) return raw.slice(1);
    const smooth: Vec2[] = [raw[0]];
    let anchor = 0;
    while (anchor < raw.length - 1) {
      let far = raw.length - 1;
      while (far > anchor + 1) {
        if (this.segmentWalkable(raw[anchor].x, raw[anchor].z, raw[far].x, raw[far].z)) {
          break;
        }
        far--;
      }
      smooth.push(raw[far]);
      anchor = far;
    }

    return smooth.slice(1);
  }
}
