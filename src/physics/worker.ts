import type { MainToWorkerMessage, WorkerToMainMessage } from '../types';
import { PhysicsEngine } from './engine';

/**
 * Physics Web Worker.
 *
 * Runs the physics simulation on a dedicated thread.
 * Shares position/velocity/corralId data with the main thread via SharedArrayBuffer.
 *
 * Phase 4: Supports startRace message and reports racePhase.
 */

let engine: PhysicsEngine | null = null;
let running = false;
let lastTime = 0;

function sendMessage(msg: WorkerToMainMessage): void {
  self.postMessage(msg);
}

function physicsLoop(): void {
  if (!running || !engine) return;

  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (dt > 0) {
    engine.step(dt);

    sendMessage({
      type: 'frame',
      simulationTime: engine.simulationTime,
      avgSpeed: engine.getAverageSpeed(),
      count: engine.particles.count,
      activeCount: engine.particles.activeCount,
      racePhase: engine.racePhase,
    });
  }

  setTimeout(physicsLoop, 4);
}

self.onmessage = (e: MessageEvent<MainToWorkerMessage>) => {
  const msg = e.data;

  switch (msg.type) {
    case 'init': {
      const positions = new Float32Array(msg.positionBuffer);
      const velocities = new Float32Array(msg.velocityBuffer);
      const corralIds = new Uint8Array(msg.corralIdBuffer);
      engine = new PhysicsEngine(msg.config, positions, velocities, corralIds);
      sendMessage({ type: 'ready' });
      break;
    }

    case 'start': {
      running = true;
      lastTime = performance.now();
      physicsLoop();
      break;
    }

    case 'pause': {
      running = false;
      break;
    }

    case 'reset': {
      running = false;
      if (engine) {
        const positions = new Float32Array(msg.positionBuffer);
        const velocities = new Float32Array(msg.velocityBuffer);
        const corralIds = new Uint8Array(msg.corralIdBuffer);
        engine.reset(msg.count, positions, velocities, corralIds);
      }
      sendMessage({ type: 'ready' });
      break;
    }

    case 'setSpeed': {
      if (engine) {
        engine.config.simulationSpeed = msg.speed;
      }
      break;
    }

    case 'startRace': {
      if (engine) {
        engine.startRace();
      }
      break;
    }
  }
};
