import type { SimulationConfig, ParticleSystem } from '../types';
import { gaussianRandom } from '../config';
import { Track } from './track';
import { SpatialHash } from './spatial-hash';
import { applyPropulsion, applyRepulsion, applyBoundary, applyDamping } from './forces';

/**
 * Physics engine: manages particle state and runs the simulation loop.
 * 
 * Uses Velocity Verlet integration with a fixed timestep.
 * Phase 1: runs on the main thread.
 * Phase 2: will move to a Web Worker.
 */
export class PhysicsEngine {
  readonly config: SimulationConfig;
  readonly track: Track;
  readonly particles: ParticleSystem;

  private spatialHash: SpatialHash;
  private accelerations: Float32Array;
  private neighborBuffer: number[] = [];

  /** Elapsed simulation time in seconds */
  simulationTime: number = 0;

  constructor(config: SimulationConfig) {
    this.config = config;
    this.track = new Track(config);
    this.spatialHash = new SpatialHash(config.repulsionRadius * 2);

    // Allocate particle arrays
    const n = config.particleCount;
    this.particles = {
      count: n,
      positions: new Float32Array(n * 2),
      velocities: new Float32Array(n * 2),
      desiredSpeeds: new Float32Array(n),
      radii: new Float32Array(n),
    };

    this.accelerations = new Float32Array(n * 2);

    this.initializeParticles();
  }

  /**
   * Place particles in the start zone (corrals behind start line).
   * 
   * Phase 1 simplified layout:
   * - Particles distributed across the corral area (x = -500 to 0, full width)
   * - Random positions within the area
   * - Zero initial velocity
   * - Desired speed sampled from Gaussian distribution
   */
  private initializeParticles(): void {
    const { config, particles, track } = this;
    const n = config.particleCount;

    // Corral area: x from -500 to 0, y from -halfWidth to +halfWidth
    // Scale corral depth to particle count (don't need full 500m for 1000 particles)
    const corralDepth = Math.min(500, Math.max(50, n * 2 / config.trackWidth));
    const corralStartX = -corralDepth;
    const corralEndX = 0;

    for (let i = 0; i < n; i++) {
      // Random position within corral area
      particles.positions[i * 2] = corralStartX + Math.random() * (corralEndX - corralStartX);
      particles.positions[i * 2 + 1] = track.minY + Math.random() * track.width;

      // Zero initial velocity
      particles.velocities[i * 2] = 0;
      particles.velocities[i * 2 + 1] = 0;

      // Desired speed from Gaussian distribution, clamped to positive
      particles.desiredSpeeds[i] = Math.max(
        1.0,
        gaussianRandom(config.desiredSpeedMean, config.desiredSpeedStdDev),
      );

      // Uniform radius
      particles.radii[i] = config.particleRadius;
    }
  }

  /**
   * Reset the simulation to initial state.
   */
  reset(newCount?: number): void {
    if (newCount !== undefined && newCount !== this.particles.count) {
      // Reallocate arrays
      const n = newCount;
      this.particles.count = n;
      this.particles.positions = new Float32Array(n * 2);
      this.particles.velocities = new Float32Array(n * 2);
      this.particles.desiredSpeeds = new Float32Array(n);
      this.particles.radii = new Float32Array(n);
      this.accelerations = new Float32Array(n * 2);
      (this.config as { particleCount: number }).particleCount = n;
    }

    this.simulationTime = 0;
    this.initializeParticles();
  }

  /**
   * Advance the simulation by the given real-time delta (seconds).
   * Uses fixed timestep with accumulation.
   */
  step(realDt: number): void {
    const dt = this.config.physicsTimestep;
    const simDt = realDt * this.config.simulationSpeed;

    // Cap to prevent spiral of death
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
    const { particles, accelerations, config, track, spatialHash } = this;
    const { positions, velocities, desiredSpeeds } = particles;
    const n = particles.count;

    // --- Velocity Verlet: half-step velocity update ---
    // v(t + dt/2) = v(t) + a(t) * dt/2
    for (let i = 0; i < n * 2; i++) {
      velocities[i] += accelerations[i] * dt * 0.5;
    }

    // --- Update positions ---
    // x(t + dt) = x(t) + v(t + dt/2) * dt
    for (let i = 0; i < n * 2; i++) {
      positions[i] += velocities[i] * dt;
    }

    // --- Compute new accelerations ---
    // Clear accelerations
    accelerations.fill(0);

    // Rebuild spatial hash
    spatialHash.rebuild(positions, n);

    // Apply forces
    applyPropulsion(positions, velocities, desiredSpeeds, accelerations, n, config, track);
    applyRepulsion(
      positions,
      accelerations,
      n,
      this.neighborBuffer,
      (x, y, results) => spatialHash.queryNeighbors(x, y, results),
      config,
    );
    applyBoundary(positions, accelerations, n, config, track);

    // --- Velocity Verlet: second half-step velocity update ---
    // v(t + dt) = v(t + dt/2) + a(t + dt) * dt/2
    for (let i = 0; i < n * 2; i++) {
      velocities[i] += accelerations[i] * dt * 0.5;
    }

    // Apply damping
    applyDamping(velocities, n, config.damping);

    // Update simulation time
    this.simulationTime += dt;
  }

  /**
   * Get average speed of all particles (for stats display).
   */
  getAverageSpeed(): number {
    const { velocities, count } = this.particles;
    let totalSpeed = 0;
    for (let i = 0; i < count; i++) {
      const vx = velocities[i * 2];
      const vy = velocities[i * 2 + 1];
      totalSpeed += Math.sqrt(vx * vx + vy * vy);
    }
    return totalSpeed / count;
  }
}
