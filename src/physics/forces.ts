import type { SimulationConfig } from '../types';
import type { Track } from './track';

/**
 * Force functions for the particle simulation.
 * 
 * Phase 3: Updated for curved track geometry.
 * - Propulsion follows local track direction (not always +x)
 * - Slope effect reduces/increases effective desired speed
 * - Boundary force uses Track.projectOnCenterline() for curved boundaries
 */

/**
 * Self-propulsion: drives each particle toward its desired speed
 * along the local track forward direction.
 * 
 * Phase 3: Uses track.projectOnCenterline() to get local forward direction
 * and grade for slope effects.
 * 
 * Slope effect: uphill reduces effective desired speed, downhill increases it.
 * Formula: effectiveSpeed = desiredSpeed * (1 - slopeEffect * grade)
 * A 20% grade with slopeEffect=3.0 would cut speed by 60%.
 */
const SLOPE_EFFECT = 3.0; // multiplier for grade's effect on speed

export function applyPropulsion(
  positions: Float32Array,
  velocities: Float32Array,
  desiredSpeeds: Float32Array,
  accels: Float32Array,
  count: number,
  config: SimulationConfig,
  track: Track,
): void {
  const strength = config.propulsionStrength;

  for (let i = 0; i < count; i++) {
    const i2 = i * 2;
    const px = positions[i2];
    const py = positions[i2 + 1];

    // Get local track info
    const proj = track.projectOnCenterline(px, py);
    const fwdX = proj.forwardX;
    const fwdY = proj.forwardY;
    const grade = proj.grade;

    // Slope-adjusted desired speed
    const desSpeed = desiredSpeeds[i] * Math.max(0.1, 1 - SLOPE_EFFECT * grade);

    // Target velocity along local forward direction
    const targetVx = fwdX * desSpeed;
    const targetVy = fwdY * desSpeed;

    accels[i2]     += strength * (targetVx - velocities[i2]);
    accels[i2 + 1] += strength * (targetVy - velocities[i2 + 1]);
  }
}

/**
 * Inter-particle repulsion using flat typed-array neighbor buffer.
 * 
 * F_rep = repulsionStrength * (1 - dist/repulsionRadius)^2 * normal
 * Only applied when dist < repulsionRadius.
 * 
 * (Unchanged from Phase 2 — no track dependency)
 */
export function applyRepulsionFlat(
  positions: Float32Array,
  accels: Float32Array,
  count: number,
  neighborBuffer: Int32Array,
  queryNeighborsFlat: (x: number, y: number, results: Int32Array) => number,
  config: SimulationConfig,
): void {
  const strength = config.repulsionStrength;
  const radius = config.repulsionRadius;
  const radiusSq = radius * radius;
  const invRadius = 1 / radius;

  for (let i = 0; i < count; i++) {
    const i2 = i * 2;
    const px = positions[i2];
    const py = positions[i2 + 1];

    const nCount = queryNeighborsFlat(px, py, neighborBuffer);

    for (let k = 0; k < nCount; k++) {
      const j = neighborBuffer[k];
      if (j <= i) continue; // avoid double-counting and self

      const j2 = j * 2;
      const dx = positions[j2] - px;
      const dy = positions[j2 + 1] - py;
      const distSq = dx * dx + dy * dy;

      if (distSq >= radiusSq || distSq < 1e-8) continue;

      const dist = Math.sqrt(distSq);
      const overlap = 1 - dist * invRadius;
      const force = strength * overlap * overlap;

      // Normalized direction * force
      const invDist = 1 / dist;
      const fx = force * dx * invDist;
      const fy = force * dy * invDist;

      accels[i2] -= fx;
      accels[i2 + 1] -= fy;
      accels[j2] += fx;
      accels[j2 + 1] += fy;
    }
  }
}

/**
 * Track boundary enforcement: pushes particles back onto the curved track.
 * 
 * Phase 3: Uses track.projectOnCenterline() to get lateral offset and 
 * local boundary distances for the curved track with variable width.
 */
export function applyBoundary(
  positions: Float32Array,
  accels: Float32Array,
  count: number,
  config: SimulationConfig,
  track: Track,
): void {
  const strength = config.boundaryStrength;
  const margin = config.particleRadius * 2;

  for (let i = 0; i < count; i++) {
    const i2 = i * 2;
    const px = positions[i2];
    const py = positions[i2 + 1];

    const proj = track.projectOnCenterline(px, py);
    const { lateralOffset, halfWidth, forwardX, forwardY } = proj;

    // Perpendicular (left-pointing)
    const perpX = -forwardY;
    const perpY = forwardX;

    // Distance to left boundary (positive = inside)
    const dLeft = halfWidth - lateralOffset;
    // Distance to right boundary (positive = inside)
    const dRight = halfWidth + lateralOffset;

    // Push away from left boundary (push right = -perp direction)
    if (dLeft < margin) {
      const push = strength * (margin - dLeft);
      accels[i2]     -= perpX * push;
      accels[i2 + 1] -= perpY * push;
    }

    // Push away from right boundary (push left = +perp direction)
    if (dRight < margin) {
      const push = strength * (margin - dRight);
      accels[i2]     += perpX * push;
      accels[i2 + 1] += perpY * push;
    }

    // Also handle front/back boundaries of the track
    // Use the centerline distance for longitudinal clamping
    const centerIdx = proj.centerIdx;
    const dist = track.cdist[centerIdx];
    const minDist = track.cdist[0];
    const maxDist = track.cdist[track.n - 1];

    // Back boundary (near corrals)
    if (centerIdx <= 2) {
      const dBack = dist - minDist;
      if (dBack < margin) {
        // Push forward (in local forward direction)
        const push = strength * (margin - dBack);
        accels[i2]     += forwardX * push;
        accels[i2 + 1] += forwardY * push;
      }
    }

    // Front boundary (end of track)
    if (centerIdx >= track.n - 3) {
      const dFront = maxDist - dist;
      if (dFront < margin) {
        // Push backward (against forward direction)
        const push = strength * (margin - dFront);
        accels[i2]     -= forwardX * push;
        accels[i2 + 1] -= forwardY * push;
      }
    }

    // Hard clamp: if way outside, teleport back to just inside the boundary
    if (Math.abs(lateralOffset) > halfWidth + 2) {
      const clampedOffset = Math.sign(lateralOffset) * (halfWidth * 0.85);
      positions[i2]     = track.cx[centerIdx] + perpX * clampedOffset;
      positions[i2 + 1] = track.cy[centerIdx] + perpY * clampedOffset;
    }
  }
}

/**
 * Apply velocity damping to all particles.
 * (Unchanged from Phase 2)
 */
export function applyDamping(
  velocities: Float32Array,
  count: number,
  damping: number,
): void {
  const len = count * 2;
  for (let i = 0; i < len; i++) {
    velocities[i] *= damping;
  }
}
