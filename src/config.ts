import type { SimulationConfig } from './types';

/**
 * Default simulation configuration.
 * Speed distribution: uniform between desiredSpeedMin and desiredSpeedMax.
 * Phase 4: includes corral configuration for mass start.
 */
export const DEFAULT_CONFIG: SimulationConfig = {
  // Particles
  particleCount: 10000,
  particleRadius: 0.5,             // 0.5m personal space radius
  desiredSpeedMin: 3.0,            // ~3 m/s (~10.8 km/h, slower skiers)
  desiredSpeedMax: 7.0,            // ~7 m/s (~25.2 km/h, faster skiers)

  // Forces
  propulsionStrength: 8.0,         // how aggressively skiers reach desired speed
  repulsionStrength: 50.0,         // inter-particle repulsion strength
  repulsionRadius: 1.5,            // repulsion kicks in within 1.5m
  boundaryStrength: 100.0,         // strong boundary push-back
  damping: 0.98,                   // velocity damping per step (1.0 = no damping)

  // Simulation
  physicsTimestep: 1 / 120,        // 120 Hz physics
  simulationSpeed: 1.0,            // real-time

  // Track
  trackLength: 1070,               // ~1070m race track
  trackWidth: 60,                  // 60m wide at start (50 tracks x 1.2m)

  // Corrals (Phase 4)
  corral: {
    numCorrals: 10,
    corralDepth: 50,               // 50m deep per corral
    corralWidth: 60,               // 60m wide (full start zone width)
    packingDensity: 0.5,           // ~0.5 skiers/m^2
  },
};

/**
 * Generate a uniformly distributed random speed between min and max.
 */
export function uniformRandomSpeed(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/**
 * Get the speed range for a specific corral.
 * Corral 0 (front) = fastest, Corral N-1 (back) = slowest.
 * Each corral's range overlaps with adjacent corrals by ~30%.
 *
 * The overall range [desiredSpeedMin, desiredSpeedMax] is divided so that
 * corral 0 gets the top portion and corral N-1 gets the bottom portion,
 * with smooth overlap.
 */
export function getCorralSpeedRange(
  corralIndex: number,
  numCorrals: number,
  globalMin: number,
  globalMax: number,
): { min: number; max: number } {
  const range = globalMax - globalMin;
  // Width of each corral's speed band (with overlap)
  // Base band width + overlap
  const bandWidth = range / numCorrals;
  const overlapFraction = 0.3;
  const effectiveBandWidth = bandWidth * (1 + overlapFraction);

  // Corral 0 is the fastest (highest speeds), corral N-1 is the slowest
  // Center of corral i's band:
  const centerSpeed = globalMax - (corralIndex + 0.5) * bandWidth;
  const halfBand = effectiveBandWidth / 2;

  return {
    min: Math.max(globalMin, centerSpeed - halfBand),
    max: Math.min(globalMax, centerSpeed + halfBand),
  };
}
