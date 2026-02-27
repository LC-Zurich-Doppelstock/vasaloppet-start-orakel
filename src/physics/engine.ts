import type { SimulationConfig, ParticleSystem } from '../types';
import { RacePhase } from '../types';
import { uniformRandomSpeed, getCorralSpeedRange } from '../config';
import { Track } from './track';
import { SpatialHash } from './spatial-hash';
import { applyPropulsion, applyRepulsionFlat, applyBoundary } from './forces';

/**
 * Physics engine: manages particle state and runs the simulation loop.
 *
 * Phase 4: Corral system and mass start mechanics.
 * - 10 corrals stacked behind the start line, each 50m deep x 60m wide
 * - Skiers assigned to corrals; front corrals get faster skiers
 * - PRE_START: repulsion active but no propulsion (jostling in place)
 * - RACING: propulsion activates at t=0, natural wave propagation from front to back
 * - Skiers colored by corral assignment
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
  private neighborBuffer: Int32Array;
  /** Per-particle active flag: 1 = active, 0 = exited the track */
  private active: Uint8Array;
  /** Per-particle corral assignment (0 = corral 1/front, 9 = corral 10/back) */
  corralIds: Uint8Array;

  /** Current race phase */
  racePhase: RacePhase = RacePhase.PRE_START;

  /** Elapsed simulation time in seconds (starts counting from race start) */
  simulationTime: number = 0;

  /** Pre-start jostling time (counts up during PRE_START phase) */
  private preStartTime: number = 0;

  constructor(config: SimulationConfig, positions?: Float32Array, velocities?: Float32Array, sharedCorralIds?: Uint8Array) {
    this.config = { ...config };
    this.track = new Track(config);

    const n = config.particleCount;
    this.spatialHash = new SpatialHash(config.repulsionRadius * 2, n);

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
    // Use shared buffer if provided (for main thread to read corral IDs)
    this.corralIds = sharedCorralIds ?? new Uint8Array(n);

    this.initializeParticles();
  }

  /**
   * Place particles in corrals on the curved track.
   *
   * Corral layout:
   *   Corral 0 (fastest): x = -50m to x = 0m (right behind start line)
   *   Corral 1:           x = -100m to x = -50m
   *   ...
   *   Corral 9 (slowest): x = -500m to x = -450m
   *
   * Speed per corral: overlapping sub-ranges of [desiredSpeedMin, desiredSpeedMax].
   * Skiers are distributed evenly across corrals.
   */
  private initializeParticles(): void {
    const { config, particles, track, corralIds } = this;
    const n = config.particleCount;
    const { numCorrals, corralDepth } = config.corral;

    const skiersPerCorral = Math.ceil(n / numCorrals);

    for (let i = 0; i < n; i++) {
      const corralIdx = Math.min(Math.floor(i / skiersPerCorral), numCorrals - 1);
      corralIds[i] = corralIdx;

      // Corral zone: corral 0 is from -corralDepth to 0, corral 1 from -2*corralDepth to -corralDepth, etc.
      const corralStart = -(corralIdx + 1) * corralDepth;
      const corralEnd = -corralIdx * corralDepth;

      const pos = track.getRandomCorralPosition(corralStart, corralEnd);
      particles.positions[i * 2] = pos.x;
      particles.positions[i * 2 + 1] = pos.y;

      particles.velocities[i * 2] = 0;
      particles.velocities[i * 2 + 1] = 0;

      // Speed from this corral's range
      const speedRange = getCorralSpeedRange(
        corralIdx,
        numCorrals,
        config.desiredSpeedMin,
        config.desiredSpeedMax,
      );
      particles.desiredSpeeds[i] = uniformRandomSpeed(speedRange.min, speedRange.max);

      particles.radii[i] = config.particleRadius;
      this.active[i] = 1;
    }

    this.particles.activeCount = n;
    this.racePhase = RacePhase.PRE_START;
    this.simulationTime = 0;
    this.preStartTime = 0;
  }

  reset(count: number, positions: Float32Array, velocities: Float32Array, sharedCorralIds?: Uint8Array): void {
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
    this.corralIds = sharedCorralIds ?? new Uint8Array(n);
    this.config.particleCount = n;
    this.spatialHash = new SpatialHash(this.config.repulsionRadius * 2, n);

    this.simulationTime = 0;
    this.preStartTime = 0;
    this.racePhase = RacePhase.PRE_START;
    this.initializeParticles();
  }

  /**
   * Trigger the race start: switch from PRE_START to RACING.
   */
  startRace(): void {
    if (this.racePhase === RacePhase.PRE_START) {
      this.racePhase = RacePhase.RACING;
      this.simulationTime = 0;
    }
  }

  /**
   * Check if skiers have reached the end of the track and deactivate them.
   */
  private removeExitedSkiers(): void {
    const { particles, track, active } = this;
    const n = particles.count;
    const maxDist = track.cdist[track.n - 1];
    const exitThreshold = maxDist - 20;

    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;

      const i2 = i * 2;
      const px = particles.positions[i2];
      const py = particles.positions[i2 + 1];

      const proj = track.projectOnCenterline(px, py);
      const dist = track.cdist[proj.centerIdx];

      if (dist >= exitThreshold) {
        active[i] = 0;
        particles.positions[i2] = DEACTIVATED_X;
        particles.positions[i2 + 1] = DEACTIVATED_Y;
        particles.velocities[i2] = 0;
        particles.velocities[i2 + 1] = 0;
      }
    }

    let activeCount = 0;
    for (let i = 0; i < n; i++) {
      if (active[i]) activeCount++;
    }
    particles.activeCount = activeCount;
  }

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

    // Only remove exited skiers during RACING phase
    if (this.racePhase === RacePhase.RACING) {
      this.removeExitedSkiers();
    }
  }

  private fixedStep(dt: number): void {
    const { particles, accelerations, config, track, spatialHash, neighborBuffer, active } = this;
    const { positions, velocities, desiredSpeeds } = particles;
    const n = particles.count;
    const halfDt = dt * 0.5;
    const isRacing = this.racePhase === RacePhase.RACING;

    // Velocity Verlet: half-step velocity update
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const i2 = i * 2;
      velocities[i2] += accelerations[i2] * halfDt;
      velocities[i2 + 1] += accelerations[i2 + 1] * halfDt;
    }

    // Position update
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const i2 = i * 2;
      positions[i2] += velocities[i2] * dt;
      positions[i2 + 1] += velocities[i2 + 1] * dt;
    }

    // Clear accelerations
    accelerations.fill(0);

    // Rebuild spatial hash
    spatialHash.rebuild(positions, n);

    // Apply forces
    // Propulsion: ONLY during RACING phase
    if (isRacing) {
      applyPropulsion(positions, velocities, desiredSpeeds, accelerations, n, config, track, active);
    }

    // Repulsion: ALWAYS active (jostling in corrals during pre-start)
    applyRepulsionFlat(
      positions,
      accelerations,
      n,
      neighborBuffer,
      (x, y, results) => spatialHash.queryNeighborsFlat(x, y, results),
      config,
      active,
    );

    // Boundary: ALWAYS active
    applyBoundary(positions, accelerations, n, config, track, active);

    // Velocity Verlet: second half-step velocity update
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const i2 = i * 2;
      velocities[i2] += accelerations[i2] * halfDt;
      velocities[i2 + 1] += accelerations[i2 + 1] * halfDt;
    }

    // Damping
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const i2 = i * 2;
      velocities[i2] *= config.damping;
      velocities[i2 + 1] *= config.damping;
    }

    // Update time
    if (isRacing) {
      this.simulationTime += dt;
    } else {
      this.preStartTime += dt;
    }
  }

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
