// ============================================================
// Shared type definitions for the Vasaloppet simulation
// ============================================================

/** A point on the track centerline */
export interface TrackPoint {
  /** Distance along the centerline from start (meters) */
  distance: number;
  /** X position in world space (meters) */
  x: number;
  /** Y position in world space (meters) */
  y: number;
  /** Track width at this point (meters) */
  width: number;
  /** Elevation at this point (meters) */
  elevation: number;
  /** Direction angle at this point (radians, 0 = +x axis) */
  angle: number;
}

/** Track boundary segment (left or right edge) */
export interface TrackBoundary {
  /** Points defining the boundary polyline */
  points: Vec2[];
}

/** Simple 2D vector */
export interface Vec2 {
  x: number;
  y: number;
}

/** Particle state — stored in typed arrays for performance, this is the logical interface */
export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  desiredSpeed: number;
  radius: number;
}

/** Simulation state — all particle data stored in flat typed arrays */
export interface ParticleSystem {
  count: number;
  /** Number of particles still active (not yet exited) */
  activeCount: number;
  /** Interleaved [x0, y0, x1, y1, ...] */
  positions: Float32Array;
  /** Interleaved [vx0, vy0, vx1, vy1, ...] */
  velocities: Float32Array;
  /** Per-particle desired speed */
  desiredSpeeds: Float32Array;
  /** Per-particle radius */
  radii: Float32Array;
}

/** Corral configuration */
export interface CorralConfig {
  /** Number of corrals */
  numCorrals: number;
  /** Depth of each corral in meters */
  corralDepth: number;
  /** Width of corral zone in meters (same as track start width) */
  corralWidth: number;
  /** Packing density: skiers per square meter */
  packingDensity: number;
}

/** Simulation configuration */
export interface SimulationConfig {
  // Particles
  particleCount: number;
  particleRadius: number;          // meters
  desiredSpeedMin: number;         // min desired speed (m/s) — uniform distribution
  desiredSpeedMax: number;         // max desired speed (m/s) — uniform distribution

  // Forces
  propulsionStrength: number;
  repulsionStrength: number;
  repulsionRadius: number;         // meters
  boundaryStrength: number;
  damping: number;

  // Simulation
  physicsTimestep: number;         // seconds
  simulationSpeed: number;         // multiplier

  // Track
  trackLength: number;             // meters
  trackWidth: number;              // meters

  // Corrals (Phase 4)
  corral: CorralConfig;
}

/** Simulation state enum */
export enum SimState {
  PAUSED = 'paused',
  RUNNING = 'running',
}

/**
 * Race phase: tracks whether the race has started.
 * PRE_START: skiers jostle in corrals, no propulsion
 * RACING: propulsion active, skiers move forward
 */
export enum RacePhase {
  PRE_START = 'pre_start',
  RACING = 'racing',
}

// ============================================================
// Worker message protocol
// ============================================================

/** Messages from main thread to worker */
export type MainToWorkerMessage =
  | { type: 'init'; config: SimulationConfig; positionBuffer: SharedArrayBuffer; velocityBuffer: SharedArrayBuffer; corralIdBuffer: SharedArrayBuffer }
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'reset'; count: number; positionBuffer: SharedArrayBuffer; velocityBuffer: SharedArrayBuffer; corralIdBuffer: SharedArrayBuffer }
  | { type: 'setSpeed'; speed: number }
  | { type: 'startRace' };

/** Messages from worker to main thread */
export type WorkerToMainMessage =
  | { type: 'ready' }
  | { type: 'frame'; simulationTime: number; avgSpeed: number; count: number; activeCount: number; racePhase: RacePhase };
