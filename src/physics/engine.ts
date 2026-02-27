import type { SimulationConfig, ParticleSystem } from '../types';
import { uniformRandomSpeed } from '../config';
import { Track } from './track';
import { SpatialHash } from './spatial-hash';
import { applyPropulsion, applyRepulsionFlat, applyBoundary, applyDamping } from './forces';

/**
 * Physics engine: manages particle state and runs the simulation loop.
 * 
 * Phase 3: Updated for curved track geometry.
 * - Particles initialized along curved corral zone
 * - Forces use local track direction and slope
 * - Skiers that reach the track end are deactivated (moved off-screen, zero velocity)
 */

/** Off-screen position for deactivated skiers */
const DEACTIVATED_X = -99999;
const DEACTIVATED_Y = -99999;

export class PhysicsEngine {
  readonly config: SimulationConfig;
  readonly track: Track;
  particles: ParticleSystem;

  private spatialHash: SpatialHash;
  private accelerations: Float32Array;
  // Pre-allocated flat neighbor buffer (worst case: ~50 neighbors per query)
  private neighborBuffer: Int32Array;
  /** Per-particle active flag: 1 = active, 0 = exited the track */
  private active: Uint8Array;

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
      activeCount: n,
      positions: positions ?? new Float32Array(n * 2),
      velocities: velocities ?? new Float32Array(n * 2),
      desiredSpeeds: new Float32Array(n),
      radii: new Float32Array(n),
    };

    this.accelerations = new Float32Array(n * 2);
    this.neighborBuffer = new Int32Array(512);
    this.active = new Uint8Array(n);
    this.active.fill(1);

    this.initializeParticles();
  }

  /**
   * Place particles in the corral zone on the curved track.
   * The corral zone extends from distance=-500m to distance=0 (start line).
   * Speed is uniformly distributed between desiredSpeedMin and desiredSpeedMax.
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

      // Uniform speed distribution
      particles.desiredSpeeds[i] = uniformRandomSpeed(
        config.desiredSpeedMin,
        config.desiredSpeedMax,
      );

      particles.radii[i] = config.particleRadius;
      this.active[i] = 1;
    }

    this.particles.activeCount = n;
  }

  /**
   * Reset with new shared buffers and particle count.
   */
  reset(count: number, positions: Float32Array, velocities: Float32Array): void {
    const n = count;
    this.particles.count = n;
    this.particles.activeCount = n;
    this.particles.positions = positions;
    this.particles.velocities = velocities;
    this.particles.desiredSpeeds = new Float32Array(n);
    this.particles.radii = new Float32Array(n);
    this.accelerations = new Float32Array(n * 2);
    this.active = new Uint8Array(n);
    this.active.fill(1);
    this.config.particleCount = n;
    this.spatialHash = new SpatialHash(this.config.repulsionRadius * 2, n);

    this.simulationTime = 0;
    this.initializeParticles();
  }

  /**
   * Check if skiers have reached the end of the track and deactivate them.
   */
  private removeExitedSkiers(): void {
    const { particles, track, active } = this;
    const n = particles.count;
    const maxDist = track.cdist[track.n - 1];
    // Deactivation threshold: within 20m of the track end
    const exitThreshold = maxDist - 20;

    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;

      const i2 = i * 2;
      const px = particles.positions[i2];
      const py = particles.positions[i2 + 1];

      const proj = track.projectOnCenterline(px, py);
      const dist = track.cdist[proj.centerIdx];

      if (dist >= exitThreshold) {
        // Deactivate: move off-screen and zero velocity
        active[i] = 0;
        particles.positions[i2] = DEACTIVATED_X;
        particles.positions[i2 + 1] = DEACTIVATED_Y;
        particles.velocities[i2] = 0;
        particles.velocities[i2 + 1] = 0;
      }
    }

    // Recount active
    let activeCount = 0;
    for (let i = 0; i < n; i++) {
      if (active[i]) activeCount++;
    }
    particles.activeCount = activeCount;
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

    // Check for skiers exiting the track (once per step call, not per fixedStep)
    this.removeExitedSkiers();
  }

  /**
   * Single fixed-timestep physics step using Velocity Verlet integration.
   */
  private fixedStep(dt: number): void {
    const { particles, accelerations, config, track, spatialHash, neighborBuffer, active } = this;
    const { positions, velocities, desiredSpeeds } = particles;
    const n = particles.count;
    const n2 = n * 2;
    const halfDt = dt * 0.5;

    // --- Velocity Verlet: half-step velocity (only active particles) ---
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const i2 = i * 2;
      velocities[i2] += accelerations[i2] * halfDt;
      velocities[i2 + 1] += accelerations[i2 + 1] * halfDt;
    }

    // --- Update positions (only active particles) ---
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const i2 = i * 2;
      positions[i2] += velocities[i2] * dt;
      positions[i2 + 1] += velocities[i2 + 1] * dt;
    }

    // --- Compute new accelerations ---
    accelerations.fill(0);

    // Rebuild spatial hash (includes all particles; deactivated ones are far off-screen)
    spatialHash.rebuild(positions, n);

    // Apply forces (force functions skip deactivated particles via position check)
    applyPropulsion(positions, velocities, desiredSpeeds, accelerations, n, config, track, active);
    applyRepulsionFlat(
      positions,
      accelerations,
      n,
      neighborBuffer,
      (x, y, results) => spatialHash.queryNeighborsFlat(x, y, results),
      config,
      active,
    );
    applyBoundary(positions, accelerations, n, config, track, active);

    // --- Velocity Verlet: second half-step (only active particles) ---
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const i2 = i * 2;
      velocities[i2] += accelerations[i2] * halfDt;
      velocities[i2 + 1] += accelerations[i2 + 1] * halfDt;
    }

    // Apply damping (only active particles)
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const i2 = i * 2;
      velocities[i2] *= config.damping;
      velocities[i2 + 1] *= config.damping;
    }

    this.simulationTime += dt;
  }

  /**
   * Get average speed of active particles.
   */
  getAverageSpeed(): number {
    const { velocities, count } = this.particles;
    let totalSpeed = 0;
    let activeN = 0;
    for (let i = 0; i < count; i++) {
      if (!this.active[i]) continue;
      const vx = velocities[i * 2];
      const vy = velocities[i * 2 + 1];
      totalSpeed += Math.sqrt(vx * vx + vy * vy);
      activeN++;
    }
    return activeN > 0 ? totalSpeed / activeN : 0;
  }
}
