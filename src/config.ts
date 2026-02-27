import type { SimulationConfig } from './types';

/**
 * Default simulation configuration.
 * Speed distribution: uniform between desiredSpeedMin and desiredSpeedMax.
 */
export const DEFAULT_CONFIG: SimulationConfig = {
  // Particles
  particleCount: 1000,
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
  trackWidth: 60,                  // 60m wide at start (50 tracks × 1.2m)
};

/**
 * Generate a uniformly distributed random speed between min and max.
 */
export function uniformRandomSpeed(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
