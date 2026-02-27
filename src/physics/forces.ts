import type { SimulationConfig } from '../types';
import type { Track } from './track';

/**
 * Force functions for the particle simulation.
 * 
 * Phase 2: Optimized for 10k+ particles.
 * - All force functions write directly into acceleration arrays.
 * - Repulsion uses flat Int32Array neighbor buffer (zero allocation).
 * - Hot loops minimized: no object creation, no function calls.
 */

/**
 * Self-propulsion: drives each particle toward its desired speed
 * along the track forward direction.
 * 
 * For Phase 1/2 (flat straight track), forward is always +x,
 * so we inline it instead of calling track.getForwardDirection().
 */
export function applyPropulsion(
  positions: Float32Array,
  velocities: Float32Array,
  desiredSpeeds: Float32Array,
  accels: Float32Array,
  count: number,
  config: SimulationConfig,
  _track: Track,
): void {
  const strength = config.propulsionStrength;

  // Phase 1/2: forward direction is always (1, 0)
  // So targetVx = desiredSpeed, targetVy = 0
  for (let i = 0; i < count; i++) {
    const i2 = i * 2;
    const desSpeed = desiredSpeeds[i];
    accels[i2] += strength * (desSpeed - velocities[i2]);
    accels[i2 + 1] += strength * (0 - velocities[i2 + 1]);
  }
}

/**
 * Inter-particle repulsion using flat typed-array neighbor buffer.
 * 
 * F_rep = repulsionStrength * (1 - dist/repulsionRadius)^2 * normal
 * Only applied when dist < repulsionRadius.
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
 * Track boundary enforcement: pushes particles back onto the track.
 * 
 * Phase 2: inlined boundary math for the rectangular track to avoid
 * object allocation from getBoundaryInfo().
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
  const minX = track.minX;
  const maxX = track.maxX;
  const minY = track.minY;
  const maxY = track.maxY;

  for (let i = 0; i < count; i++) {
    const i2 = i * 2;
    let px = positions[i2];
    let py = positions[i2 + 1];

    // Left boundary (minY)
    const dLeft = py - minY;
    if (dLeft < margin) {
      accels[i2 + 1] += strength * (margin - dLeft);
    }

    // Right boundary (maxY)
    const dRight = maxY - py;
    if (dRight < margin) {
      accels[i2 + 1] -= strength * (margin - dRight);
    }

    // Back boundary (minX)
    const dBack = px - minX;
    if (dBack < margin) {
      accels[i2] += strength * (margin - dBack);
    }

    // Front boundary (maxX)
    const dFront = maxX - px;
    if (dFront < margin) {
      accels[i2] -= strength * (margin - dFront);
    }

    // Hard clamp
    if (px < minX + 0.1 || px > maxX - 0.1 || py < minY + 0.1 || py > maxY - 0.1) {
      positions[i2] = Math.max(minX + 0.1, Math.min(maxX - 0.1, px));
      positions[i2 + 1] = Math.max(minY + 0.1, Math.min(maxY - 0.1, py));
    }
  }
}

/**
 * Apply velocity damping to all particles.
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
