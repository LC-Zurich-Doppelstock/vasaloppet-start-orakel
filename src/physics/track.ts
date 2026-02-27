import type { SimulationConfig, Vec2 } from '../types';

/**
 * Phase 1 Track: A simple flat rectangle.
 * 
 * The track extends from x=0 to x=trackLength, centered on y=0.
 * Width spans from y = -trackWidth/2 to y = +trackWidth/2.
 * 
 * The "forward" direction is +x.
 */
export class Track {
  readonly length: number;
  readonly width: number;
  readonly halfWidth: number;

  // Boundary corners for rendering
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;

  constructor(config: SimulationConfig) {
    this.length = config.trackLength;
    this.width = config.trackWidth;
    this.halfWidth = config.trackWidth / 2;

    // The start zone extends 500m behind the start line (corrals)
    this.minX = -500;
    this.maxX = config.trackLength;
    this.minY = -this.halfWidth;
    this.maxY = this.halfWidth;
  }

  /**
   * Get the forward direction at a given position.
   * Phase 1: always +x direction.
   */
  getForwardDirection(_x: number, _y: number): Vec2 {
    return { x: 1, y: 0 };
  }

  /**
   * Get the signed distance to the nearest boundary.
   * Negative = inside track, positive = outside.
   * Also returns the boundary normal (pointing inward).
   */
  getBoundaryInfo(x: number, y: number): { distance: number; normalX: number; normalY: number } {
    // Distance to each boundary
    const dLeft = y - this.minY;     // distance from left (bottom) edge
    const dRight = this.maxY - y;    // distance from right (top) edge
    const dStart = x - this.minX;    // distance from back of corrals
    const dEnd = this.maxX - x;      // distance from end of track

    // Find the closest boundary
    let minDist = dLeft;
    let nx = 0;
    let ny = 1;  // normal pointing inward (upward from bottom edge)

    if (dRight < minDist) {
      minDist = dRight;
      nx = 0;
      ny = -1;  // pointing downward from top edge
    }
    if (dStart < minDist) {
      minDist = dStart;
      nx = 1;
      ny = 0;
    }
    if (dEnd < minDist) {
      minDist = dEnd;
      nx = -1;
      ny = 0;
    }

    return { distance: minDist, normalX: nx, normalY: ny };
  }

  /**
   * Check if a point is inside the track boundaries.
   */
  isInside(x: number, y: number): boolean {
    return x >= this.minX && x <= this.maxX && y >= this.minY && y <= this.maxY;
  }

  /**
   * Get the slope grade at a position (0 = flat).
   * Phase 1: always flat.
   */
  getGrade(_x: number, _y: number): number {
    return 0;
  }

  /**
   * Get boundary corner points for rendering.
   */
  getBoundaryPoints(): Vec2[] {
    return [
      { x: this.minX, y: this.minY },
      { x: this.maxX, y: this.minY },
      { x: this.maxX, y: this.maxY },
      { x: this.minX, y: this.maxY },
    ];
  }
}
