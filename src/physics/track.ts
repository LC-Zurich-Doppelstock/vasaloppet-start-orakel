import type { SimulationConfig, TrackPoint, Vec2 } from '../types';
import { generateTrackData } from './track-data';

/**
 * Phase 3 Track: Curved polyline centerline with variable width, elevation, and slope.
 * 
 * The track is defined by a dense set of centerline points, each with:
 * - position (x, y) in world space
 * - width at that point
 * - elevation
 * - forward direction angle
 * - distance along centerline from start
 * 
 * For any world position, we can find the closest centerline point and compute:
 * - signed distance to track center (for boundary enforcement)
 * - local forward direction (for propulsion)
 * - local grade/slope (for speed effects)
 * 
 * Performance: Uses a uniform grid spatial index for fast closest-point queries.
 */
export class Track {
  /** Full polyline of centerline points (including corral zone) */
  readonly centerline: TrackPoint[];

  /** Pre-computed flat arrays for fast access */
  readonly cx: Float32Array;      // centerline x positions
  readonly cy: Float32Array;      // centerline y positions
  readonly cwidth: Float32Array;  // width at each point
  readonly celev: Float32Array;   // elevation at each point
  readonly cangle: Float32Array;  // forward angle at each point
  readonly cdist: Float32Array;   // distance along centerline
  readonly cgrade: Float32Array;  // local grade at each point
  readonly n: number;             // number of centerline points

  /** Left and right boundary polylines for rendering */
  readonly leftBoundary: Vec2[];
  readonly rightBoundary: Vec2[];

  /** Bounding box of the full track (including boundaries) */
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;

  /** Start line position (distance=0) index */
  readonly startLineIndex: number;

  /** Total track length (from start to end, not including corral) */
  readonly trackLength: number;

  /** Corral zone depth behind start line */
  readonly corralDepth: number = 500;

  /** Spatial grid for fast nearest-centerline queries */
  private gridCellSize: number;
  private gridMinX: number;
  private gridMinY: number;
  private gridCols: number;
  private gridRows: number;
  /** For each grid cell: array of centerline point indices */
  private gridCells: Int32Array;
  private gridCellStart: Int32Array;
  private gridCellCount: Int32Array;

  constructor(_config: SimulationConfig) {
    const data = generateTrackData();
    this.centerline = data;
    this.n = data.length;

    // Build flat arrays
    this.cx = new Float32Array(this.n);
    this.cy = new Float32Array(this.n);
    this.cwidth = new Float32Array(this.n);
    this.celev = new Float32Array(this.n);
    this.cangle = new Float32Array(this.n);
    this.cdist = new Float32Array(this.n);
    this.cgrade = new Float32Array(this.n);

    for (let i = 0; i < this.n; i++) {
      const p = data[i];
      this.cx[i] = p.x;
      this.cy[i] = p.y;
      this.cwidth[i] = p.width;
      this.celev[i] = p.elevation;
      this.cangle[i] = p.angle;
      this.cdist[i] = p.distance;
    }

    // Compute local grade (elevation change per distance)
    for (let i = 0; i < this.n; i++) {
      if (i === 0) {
        this.cgrade[i] = 0;
      } else {
        const dd = this.cdist[i] - this.cdist[i - 1];
        const de = this.celev[i] - this.celev[i - 1];
        this.cgrade[i] = dd > 0.01 ? de / dd : 0;
      }
    }

    // Find start line index (distance=0)
    this.startLineIndex = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.cdist[i] >= 0) {
        this.startLineIndex = i;
        break;
      }
    }

    this.trackLength = this.cdist[this.n - 1];

    // Generate boundary polylines
    this.leftBoundary = [];
    this.rightBoundary = [];
    for (let i = 0; i < this.n; i++) {
      const halfW = this.cwidth[i] / 2;
      const angle = this.cangle[i];
      // Perpendicular: rotate forward direction by +90° (left) and -90° (right)
      const perpX = -Math.sin(angle);
      const perpY = Math.cos(angle);

      this.leftBoundary.push({
        x: this.cx[i] + perpX * halfW,
        y: this.cy[i] + perpY * halfW,
      });
      this.rightBoundary.push({
        x: this.cx[i] - perpX * halfW,
        y: this.cy[i] - perpY * halfW,
      });
    }

    // Compute bounding box
    let bMinX = Infinity, bMaxX = -Infinity;
    let bMinY = Infinity, bMaxY = -Infinity;
    for (let i = 0; i < this.n; i++) {
      const lp = this.leftBoundary[i];
      const rp = this.rightBoundary[i];
      bMinX = Math.min(bMinX, lp.x, rp.x);
      bMaxX = Math.max(bMaxX, lp.x, rp.x);
      bMinY = Math.min(bMinY, lp.y, rp.y);
      bMaxY = Math.max(bMaxY, lp.y, rp.y);
    }
    // Add margin
    this.minX = bMinX - 10;
    this.maxX = bMaxX + 10;
    this.minY = bMinY - 10;
    this.maxY = bMaxY + 10;

    // Build spatial grid for fast nearest-centerline queries
    this.gridCellSize = 20; // 20m cells
    this.gridMinX = this.minX;
    this.gridMinY = this.minY;
    this.gridCols = Math.ceil((this.maxX - this.minX) / this.gridCellSize) + 1;
    this.gridRows = Math.ceil((this.maxY - this.minY) / this.gridCellSize) + 1;

    const totalCells = this.gridCols * this.gridRows;
    this.gridCellCount = new Int32Array(totalCells);
    this.gridCellStart = new Int32Array(totalCells);
    this.gridCells = new Int32Array(0); // will be built below

    this.buildSpatialGrid();
  }

  /**
   * Build a spatial grid that maps grid cells to centerline point indices.
   * Each centerline point is inserted into the cell it falls in.
   * For queries, we check the cell + neighbors.
   */
  private buildSpatialGrid(): void {
    const { cx, cy, n, gridCellSize, gridMinX, gridMinY, gridCols } = this;
    const totalCells = this.gridCols * this.gridRows;

    // Count points per cell
    const counts = new Int32Array(totalCells);
    const cellOf = new Int32Array(n);

    for (let i = 0; i < n; i++) {
      const col = Math.floor((cx[i] - gridMinX) / gridCellSize);
      const row = Math.floor((cy[i] - gridMinY) / gridCellSize);
      const cell = row * gridCols + col;
      cellOf[i] = cell;
      counts[cell]++;
    }

    // Prefix sum
    const starts = new Int32Array(totalCells);
    let sum = 0;
    for (let i = 0; i < totalCells; i++) {
      starts[i] = sum;
      sum += counts[i];
    }

    // Scatter
    const sorted = new Int32Array(n);
    const writeIdx = new Int32Array(totalCells);
    for (let i = 0; i < n; i++) {
      const cell = cellOf[i];
      sorted[starts[cell] + writeIdx[cell]] = i;
      writeIdx[cell]++;
    }

    this.gridCellCount = counts;
    this.gridCellStart = starts;
    this.gridCells = sorted;
  }

  /**
   * Find the nearest centerline point index to a world position.
   * Uses the spatial grid for O(1) average lookup.
   */
  findNearestCenterlineIndex(wx: number, wy: number): number {
    const { cx, cy, gridCellSize, gridMinX, gridMinY, gridCols, gridRows,
            gridCells, gridCellStart, gridCellCount } = this;

    const col = Math.floor((wx - gridMinX) / gridCellSize);
    const row = Math.floor((wy - gridMinY) / gridCellSize);

    let bestIdx = 0;
    let bestDistSq = Infinity;

    // Search 3x3 neighborhood
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= gridRows || c < 0 || c >= gridCols) continue;
        const cell = r * gridCols + c;
        const start = gridCellStart[cell];
        const count = gridCellCount[cell];
        for (let k = 0; k < count; k++) {
          const idx = gridCells[start + k];
          const dx = cx[idx] - wx;
          const dy = cy[idx] - wy;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = idx;
          }
        }
      }
    }

    // If nothing found in 3x3 (particle very far from track), brute force
    if (bestDistSq === Infinity) {
      for (let i = 0; i < this.n; i++) {
        const dx = cx[i] - wx;
        const dy = cy[i] - wy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }

    return bestIdx;
  }

  /**
   * Project a world position onto the centerline and get detailed info.
   * Returns: signed lateral offset (positive = left of centerline),
   * half-width at that point, forward direction, grade, and centerline index.
   */
  projectOnCenterline(wx: number, wy: number): {
    centerIdx: number;
    lateralOffset: number; // signed: positive = left, negative = right
    halfWidth: number;
    forwardX: number;
    forwardY: number;
    grade: number;
    elevation: number;
  } {
    const idx = this.findNearestCenterlineIndex(wx, wy);

    const angle = this.cangle[idx];
    const forwardX = Math.cos(angle);
    const forwardY = Math.sin(angle);

    // Perpendicular (left-pointing)
    const perpX = -forwardY;
    const perpY = forwardX;

    // Vector from centerline to point
    const dx = wx - this.cx[idx];
    const dy = wy - this.cy[idx];

    // Lateral offset = dot product with perpendicular
    const lateralOffset = dx * perpX + dy * perpY;

    return {
      centerIdx: idx,
      lateralOffset,
      halfWidth: this.cwidth[idx] / 2,
      forwardX,
      forwardY,
      grade: this.cgrade[idx],
      elevation: this.celev[idx],
    };
  }

  /**
   * Get the forward direction at a given position.
   * Projects onto the nearest centerline point and returns its direction.
   */
  getForwardDirection(x: number, y: number): Vec2 {
    const idx = this.findNearestCenterlineIndex(x, y);
    const angle = this.cangle[idx];
    return { x: Math.cos(angle), y: Math.sin(angle) };
  }

  /**
   * Get the signed distance to the nearest boundary.
   * Negative = inside track, positive = outside.
   * Also returns the boundary normal (pointing inward).
   */
  getBoundaryInfo(x: number, y: number): { distance: number; normalX: number; normalY: number } {
    const proj = this.projectOnCenterline(x, y);
    const { lateralOffset, halfWidth, forwardX, forwardY } = proj;

    // Perpendicular pointing left
    const perpX = -forwardY;
    const perpY = forwardX;

    // Distance to left boundary: halfWidth - lateralOffset
    const dLeft = halfWidth - lateralOffset;
    // Distance to right boundary: halfWidth + lateralOffset (lateralOffset is negative on right side)
    const dRight = halfWidth + lateralOffset;

    // Pick the closer boundary
    if (dLeft < dRight) {
      // Closer to left boundary; normal points right (inward = -perp direction)
      return {
        distance: dLeft,
        normalX: -perpX,
        normalY: -perpY,
      };
    } else {
      // Closer to right boundary; normal points left (inward = +perp direction)
      return {
        distance: dRight,
        normalX: perpX,
        normalY: perpY,
      };
    }
  }

  /**
   * Check if a point is inside the track boundaries.
   */
  isInside(x: number, y: number): boolean {
    const proj = this.projectOnCenterline(x, y);
    return Math.abs(proj.lateralOffset) <= proj.halfWidth;
  }

  /**
   * Get the slope grade at a position.
   */
  getGrade(x: number, y: number): number {
    const idx = this.findNearestCenterlineIndex(x, y);
    return this.cgrade[idx];
  }

  /**
   * Get the forward direction angle at a centerline index.
   */
  getAngleAtIndex(idx: number): number {
    return this.cangle[Math.max(0, Math.min(idx, this.n - 1))];
  }

  /**
   * Get boundary corner points for rendering.
   * Returns the outline as a closed polygon: left boundary forward, right boundary backward.
   */
  getBoundaryPoints(): Vec2[] {
    const outline: Vec2[] = [];

    // Left boundary (forward)
    for (let i = 0; i < this.n; i++) {
      outline.push(this.leftBoundary[i]);
    }

    // Right boundary (backward, to close the polygon)
    for (let i = this.n - 1; i >= 0; i--) {
      outline.push(this.rightBoundary[i]);
    }

    return outline;
  }

  /**
   * Get the start line endpoints for rendering.
   */
  getStartLinePoints(): { left: Vec2; right: Vec2 } {
    const idx = this.startLineIndex;
    return {
      left: this.leftBoundary[idx],
      right: this.rightBoundary[idx],
    };
  }

  /**
   * Get a random position within the corral zone.
   * The corral zone is the region from distance = -corralDepth to distance = 0.
   * Lateral position is random within the track width at that point.
   */
  getRandomCorralPosition(corralStartDist: number, corralEndDist: number): Vec2 {
    // Pick a random distance along the track within the corral range
    const dist = corralStartDist + Math.random() * (corralEndDist - corralStartDist);

    // Find the centerline index closest to this distance
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < this.n; i++) {
      const diff = Math.abs(this.cdist[i] - dist);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }

    // Random lateral offset within the track width
    const halfW = this.cwidth[bestIdx] / 2;
    const lateralOffset = (Math.random() * 2 - 1) * halfW * 0.9; // 90% of width to avoid edges

    // Convert to world position
    const angle = this.cangle[bestIdx];
    const perpX = -Math.sin(angle);
    const perpY = Math.cos(angle);

    return {
      x: this.cx[bestIdx] + perpX * lateralOffset,
      y: this.cy[bestIdx] + perpY * lateralOffset,
    };
  }

  /**
   * Get the centerline index for a given distance along track.
   * Uses binary search.
   */
  getIndexAtDistance(dist: number): number {
    const { cdist, n } = this;
    if (dist <= cdist[0]) return 0;
    if (dist >= cdist[n - 1]) return n - 1;

    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdist[mid] < dist) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }
}
