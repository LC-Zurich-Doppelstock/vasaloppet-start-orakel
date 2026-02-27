import type { SimulationConfig } from '../types';
import { Track } from './track';

/**
 * Force functions for the particle simulation.
 * 
 * All force functions write directly into the acceleration arrays
 * to avoid allocations. Forces are accumulated additively.
 */

/**
 * Self-propulsion: drives each particle toward its desired speed
 * along the track forward direction.
 * 
 * F_prop = propulsionStrength * (desiredSpeed * forward - velocity)
 * 
 * This is essentially a spring force pulling velocity toward the target.
 */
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
    const px = positions[i * 2];
    const py = positions[i * 2 + 1];
    const vx = velocities[i * 2];
    const vy = velocities[i * 2 + 1];
    const desSpeed = desiredSpeeds[i];

    // Get desired direction from track
    const fwd = track.getForwardDirection(px, py);

    // Target velocity
    const targetVx = fwd.x * desSpeed;
    const targetVy = fwd.y * desSpeed;

    // Spring force toward target velocity
    accels[i * 2] += strength * (targetVx - vx);
    accels[i * 2 + 1] += strength * (targetVy - vy);
  }
}

/**
 * Inter-particle repulsion: soft-body repulsion preventing overlap.
 * 
 * F_rep = repulsionStrength * (1 - dist/repulsionRadius)^2 * normal
 * Only applied when dist < repulsionRadius.
 * 
 * Uses the spatial hash grid for efficient neighbor lookup.
 */
export function applyRepulsion(
  positions: Float32Array,
  accels: Float32Array,
  count: number,
  neighbors: number[],
  queryNeighbors: (x: number, y: number, results: number[]) => number,
  config: SimulationConfig,
): void {
  const strength = config.repulsionStrength;
  const radius = config.repulsionRadius;
  const radiusSq = radius * radius;

  for (let i = 0; i < count; i++) {
    const px = positions[i * 2];
    const py = positions[i * 2 + 1];

    queryNeighbors(px, py, neighbors);

    for (let k = 0; k < neighbors.length; k++) {
      const j = neighbors[k];
      if (j <= i) continue; // avoid double-counting and self

      const dx = positions[j * 2] - px;
      const dy = positions[j * 2 + 1] - py;
      const distSq = dx * dx + dy * dy;

      if (distSq >= radiusSq || distSq < 1e-8) continue;

      const dist = Math.sqrt(distSq);
      const overlap = 1 - dist / radius;
      const force = strength * overlap * overlap;

      // Normalized direction from i to j
      const nx = dx / dist;
      const ny = dy / dist;

      // Apply equal and opposite forces
      const fx = force * nx;
      const fy = force * ny;

      accels[i * 2] -= fx;
      accels[i * 2 + 1] -= fy;
      accels[j * 2] += fx;
      accels[j * 2 + 1] += fy;
    }
  }
}

/**
 * Track boundary enforcement: pushes particles back onto the track
 * when they approach or cross boundaries.
 * 
 * F_boundary = boundaryStrength / distance^2 * normal  (when close to edge)
 */
export function applyBoundary(
  positions: Float32Array,
  accels: Float32Array,
  count: number,
  config: SimulationConfig,
  track: Track,
): void {
  const strength = config.boundaryStrength;
  const margin = config.particleRadius * 2; // start pushing at 2× radius from edge

  for (let i = 0; i < count; i++) {
    const px = positions[i * 2];
    const py = positions[i * 2 + 1];

    const boundary = track.getBoundaryInfo(px, py);

    if (boundary.distance < margin) {
      // Force increases as particle gets closer to boundary
      const penetration = margin - boundary.distance;
      const force = strength * penetration;

      accels[i * 2] += force * boundary.normalX;
      accels[i * 2 + 1] += force * boundary.normalY;
    }

    // Hard clamp: if outside, teleport back in
    if (boundary.distance < 0) {
      const clampedX = Math.max(track.minX + 0.1, Math.min(track.maxX - 0.1, px));
      const clampedY = Math.max(track.minY + 0.1, Math.min(track.maxY - 0.1, py));
      positions[i * 2] = clampedX;
      positions[i * 2 + 1] = clampedY;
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
  for (let i = 0; i < count * 2; i++) {
    velocities[i] *= damping;
  }
}
