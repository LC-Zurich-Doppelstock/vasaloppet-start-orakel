import type { SimulationConfig } from './types';

/**
 * Default simulation configuration for Phase 1.
 * Flat rectangular track, ~1000 particles.
 */
export const DEFAULT_CONFIG: SimulationConfig = {
  // Particles
  particleCount: 1000,
  particleRadius: 0.5,             // 0.5m personal space radius
  desiredSpeedMean: 5.0,           // ~5 m/s (~18 km/h, moderate XC ski speed)
  desiredSpeedStdDev: 1.0,         // ±1 m/s standard deviation

  // Forces
  propulsionStrength: 8.0,         // how aggressively skiers reach desired speed
  repulsionStrength: 50.0,         // inter-particle repulsion strength
  repulsionRadius: 1.5,            // repulsion kicks in within 1.5m
  boundaryStrength: 100.0,         // strong boundary push-back
  damping: 0.98,                   // velocity damping per step (1.0 = no damping)

  // Simulation
  physicsTimestep: 1 / 120,        // 120 Hz physics
  simulationSpeed: 1.0,            // real-time

  // Track (Phase 1: flat rectangle representing the first 1500m straight)
  trackLength: 2000,               // 2000m long
  trackWidth: 60,                  // 60m wide (50 tracks × 1.2m)
};

/**
 * Box-Muller transform: generate a normally distributed random number.
 */
export function gaussianRandom(mean: number, stdDev: number): number {
  let u1 = 0;
  let u2 = 0;
  while (u1 === 0) u1 = Math.random();
  while (u2 === 0) u2 = Math.random();
  const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return mean + z * stdDev;
}
