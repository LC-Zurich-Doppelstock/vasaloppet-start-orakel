import type { SimulationConfig, ParticleSystem } from '../types';
import { gaussianRandom } from '../config';
import { Track } from './track';
import { SpatialHash } from './spatial-hash';
import { applyPropulsion, applyRepulsionFlat, applyBoundary, applyDamping } from './forces';

/**
 * Physics engine: manages particle state and runs the simulation loop.
 * 
 * Phase 3: Updated for curved track geometry.
 * - Particles initialized along curved corral zone
 * - Forces use local track direction and slope
 */
export class PhysicsEngine {
  readonly config: SimulationConfig;
  readonly track: Track;
  particles: ParticleSystem;

  private spatialHash: SpatialHash;
  private accelerations: Float32Array;
  // Pre-allocated flat neighbor buffer (worst case: ~50 neighbors per query)
  private neighborBuffer: Int32Array;

  /** Elapsed simulation time in seconds */
  simulationTime: number = 0;

  constructor(config: SimulationConfig, positions?: Float32Array, velocities?: Float32Array) {
    this.config = { ...config };
    this.track = new Track(config);

    const n = config.particleCount;
    this.spatialHash = new SpatialHash(config.repulsionRadius * 2, n);

    // Use provided SharedArrayBuffer-backed arrays or create new ones
    this.particles = {
      count: n,
      positions: positions ?? new Float32Array(n * 2),
      velocities: velocities ?? new Float32Array(n * 2),
      desiredSpeeds: new Float32Array(n),
      radii: new Float32Array(n),
    };

    this.accelerations = new Float32Array(n * 2);
    // Max neighbors per query: generous estimate
    this.neighborBuffer = new Int32Array(512);

    this.initializeParticles();
  }

  /**
   * Place particles in the corral zone on the curved track.
   * The corral zone extends from distance=-500m to distance=0 (start line).
   */
  private initializeParticles(): void {
    const { config, particles, track } = this;
    const n = config.particleCount;

    // Scale corral depth based on particle count to avoid overpacking
    const corralDepth = Math.min(500, Math.max(50, n * 2 / 60)); // ~60m wide in corral zone

    for (let i = 0; i < n; i++) {
      // Get a random position in the corral zone using the track geometry
      const pos = track.getRandomCorralPosition(-corralDepth, 0);
      particles.positions[i * 2] = pos.x;
      particles.positions[i * 2 + 1] = pos.y;

      particles.velocities[i * 2] = 0;
      particles.velocities[i * 2 + 1] = 0;

      particles.desiredSpeeds[i] = Math.max(
        1.0,
        gaussianRandom(config.desiredSpeedMean, config.desiredSpeedStdDev),
      );

      particles.radii[i] = config.particleRadius;
    }
  }

  /**
   * Reset with new shared buffers and particle count.
   */
  reset(count: number, positions: Float32Array, velocities: Float32Array): void {
    const n = count;
    this.particles.count = n;
    this.particles.positions = positions;
    this.particles.velocities = velocities;
    this.particles.desiredSpeeds = new Float32Array(n);
    this.particles.radii = new Float32Array(n);
    this.accelerations = new Float32Array(n * 2);
    this.config.particleCount = n;
    this.spatialHash = new SpatialHash(this.config.repulsionRadius * 2, n);

    this.simulationTime = 0;
    this.initializeParticles();
  }

  /**
   * Advance the simulation by the given real-time delta (seconds).
   */
  step(realDt: number): void {
    const dt = this.config.physicsTimestep;
    const simDt = realDt * this.config.simulationSpeed;
    const maxSimDt = dt * 10;
    const clampedDt = Math.min(simDt, maxSimDt);

    let timeRemaining = clampedDt;
    while (timeRemaining >= dt) {
      this.fixedStep(dt);
      timeRemaining -= dt;
    }
  }

  /**
   * Single fixed-timestep physics step using Velocity Verlet integration.
   */
  private fixedStep(dt: number): void {
    const { particles, accelerations, config, track, spatialHash, neighborBuffer } = this;
    const { positions, velocities, desiredSpeeds } = particles;
    const n = particles.count;
    const n2 = n * 2;
    const halfDt = dt * 0.5;

    // --- Velocity Verlet: half-step velocity ---
    for (let i = 0; i < n2; i++) {
      velocities[i] += accelerations[i] * halfDt;
    }

    // --- Update positions ---
    for (let i = 0; i < n2; i++) {
      positions[i] += velocities[i] * dt;
    }

    // --- Compute new accelerations ---
    accelerations.fill(0);

    // Rebuild spatial hash
    spatialHash.rebuild(positions, n);

    // Apply forces
    applyPropulsion(positions, velocities, desiredSpeeds, accelerations, n, config, track);
    applyRepulsionFlat(
      positions,
      accelerations,
      n,
      neighborBuffer,
      (x, y, results) => spatialHash.queryNeighborsFlat(x, y, results),
      config,
    );
    applyBoundary(positions, accelerations, n, config, track);

    // --- Velocity Verlet: second half-step ---
    for (let i = 0; i < n2; i++) {
      velocities[i] += accelerations[i] * halfDt;
    }

    // Apply damping
    applyDamping(velocities, n, config.damping);

    this.simulationTime += dt;
  }

  /**
   * Get average speed of all particles.
   */
  getAverageSpeed(): number {
    const { velocities, count } = this.particles;
    let totalSpeed = 0;
    for (let i = 0; i < count; i++) {
      const vx = velocities[i * 2];
      const vy = velocities[i * 2 + 1];
      totalSpeed += Math.sqrt(vx * vx + vy * vy);
    }
    return count > 0 ? totalSpeed / count : 0;
  }
}
