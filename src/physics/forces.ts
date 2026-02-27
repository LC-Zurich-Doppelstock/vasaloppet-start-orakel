import type { SimulationConfig } from '../types';
import type { Track } from './track';

/**
 * Force functions for the particle simulation.
 * 
 * Phase 3: Updated for curved track geometry.
 * - Propulsion follows local track direction (not always +x)
 * - Slope effect reduces/increases effective desired speed
 * - Boundary force uses Track.projectOnCenterline() for curved boundaries
 * - All force functions accept an `active` array and skip deactivated particles
 */

const SLOPE_EFFECT = 3.0;

export function applyPropulsion(
  positions: Float32Array,
  velocities: Float32Array,
  desiredSpeeds: Float32Array,
  accels: Float32Array,
  count: number,
  config: SimulationConfig,
  track: Track,
  active: Uint8Array,
): void {
  const strength = config.propulsionStrength;

  for (let i = 0; i < count; i++) {
    if (!active[i]) continue;

    const i2 = i * 2;
    const px = positions[i2];
    const py = positions[i2 + 1];

    const proj = track.projectOnCenterline(px, py);
    const fwdX = proj.forwardX;
    const fwdY = proj.forwardY;
    const grade = proj.grade;

    const desSpeed = desiredSpeeds[i] * Math.max(0.1, 1 - SLOPE_EFFECT * grade);

    const targetVx = fwdX * desSpeed;
    const targetVy = fwdY * desSpeed;

    accels[i2]     += strength * (targetVx - velocities[i2]);
    accels[i2 + 1] += strength * (targetVy - velocities[i2 + 1]);
  }
}

export function applyRepulsionFlat(
  positions: Float32Array,
  accels: Float32Array,
  count: number,
  neighborBuffer: Int32Array,
  queryNeighborsFlat: (x: number, y: number, results: Int32Array) => number,
  config: SimulationConfig,
  active: Uint8Array,
): void {
  const strength = config.repulsionStrength;
  const radius = config.repulsionRadius;
  const radiusSq = radius * radius;
  const invRadius = 1 / radius;

  for (let i = 0; i < count; i++) {
    if (!active[i]) continue;

    const i2 = i * 2;
    const px = positions[i2];
    const py = positions[i2 + 1];

    const nCount = queryNeighborsFlat(px, py, neighborBuffer);

    for (let k = 0; k < nCount; k++) {
      const j = neighborBuffer[k];
      if (j <= i) continue;
      if (!active[j]) continue;

      const j2 = j * 2;
      const dx = positions[j2] - px;
      const dy = positions[j2 + 1] - py;
      const distSq = dx * dx + dy * dy;

      if (distSq >= radiusSq || distSq < 1e-8) continue;

      const dist = Math.sqrt(distSq);
      const overlap = 1 - dist * invRadius;
      const force = strength * overlap * overlap;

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

export function applyBoundary(
  positions: Float32Array,
  accels: Float32Array,
  count: number,
  config: SimulationConfig,
  track: Track,
  active: Uint8Array,
): void {
  const strength = config.boundaryStrength;
  const margin = config.particleRadius * 2;

  for (let i = 0; i < count; i++) {
    if (!active[i]) continue;

    const i2 = i * 2;
    const px = positions[i2];
    const py = positions[i2 + 1];

    const proj = track.projectOnCenterline(px, py);
    const { lateralOffset, halfWidth, forwardX, forwardY } = proj;

    const perpX = -forwardY;
    const perpY = forwardX;

    const dLeft = halfWidth - lateralOffset;
    const dRight = halfWidth + lateralOffset;

    if (dLeft < margin) {
      const push = strength * (margin - dLeft);
      accels[i2]     -= perpX * push;
      accels[i2 + 1] -= perpY * push;
    }

    if (dRight < margin) {
      const push = strength * (margin - dRight);
      accels[i2]     += perpX * push;
      accels[i2 + 1] += perpY * push;
    }

    const centerIdx = proj.centerIdx;
    const dist = track.cdist[centerIdx];
    const minDist = track.cdist[0];

    if (centerIdx <= 2) {
      const dBack = dist - minDist;
      if (dBack < margin) {
        const push = strength * (margin - dBack);
        accels[i2]     += forwardX * push;
        accels[i2 + 1] += forwardY * push;
      }
    }

    // No front boundary push — skiers exit the track instead

    if (Math.abs(lateralOffset) > halfWidth + 2) {
      const clampedOffset = Math.sign(lateralOffset) * (halfWidth * 0.85);
      positions[i2]     = track.cx[centerIdx] + perpX * clampedOffset;
      positions[i2 + 1] = track.cy[centerIdx] + perpY * clampedOffset;
    }
  }
}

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
