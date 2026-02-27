import type { MainToWorkerMessage, WorkerToMainMessage, SimulationConfig } from '../types';
import { PhysicsEngine } from './engine';

/**
 * Physics Web Worker.
 * 
 * Runs the physics simulation on a dedicated thread.
 * Shares position/velocity data with the main thread via SharedArrayBuffer.
 * 
 * Protocol:
 * - Main sends 'init' with config + shared buffers → worker creates engine
 * - Main sends 'start' → worker begins simulation loop
 * - Main sends 'pause' → worker pauses
 * - Main sends 'reset' → worker resets with new count + buffers
 * - Main sends 'setSpeed' → worker adjusts sim speed
 * - Worker sends 'frame' each physics tick with stats (including activeCount)
 */

let engine: PhysicsEngine | null = null;
let running = false;
let lastTime = 0;

function sendMessage(msg: WorkerToMainMessage): void {
  self.postMessage(msg);
}

/**
 * Physics loop: runs via setTimeout to decouple from requestAnimationFrame.
 * Targets ~120Hz physics updates.
 */
function physicsLoop(): void {
  if (!running || !engine) return;

  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 0.05); // cap at 50ms
  lastTime = now;

  if (dt > 0) {
    engine.step(dt);

    // Send stats back to main thread (lightweight message)
    sendMessage({
      type: 'frame',
      simulationTime: engine.simulationTime,
      avgSpeed: engine.getAverageSpeed(),
      count: engine.particles.count,
      activeCount: engine.particles.activeCount,
    });
  }

  // Schedule next tick — aim for ~120Hz but allow the browser to schedule
  setTimeout(physicsLoop, 4);
}

self.onmessage = (e: MessageEvent<MainToWorkerMessage>) => {
  const msg = e.data;

  switch (msg.type) {
    case 'init': {
      const positions = new Float32Array(msg.positionBuffer);
      const velocities = new Float32Array(msg.velocityBuffer);
      engine = new PhysicsEngine(msg.config, positions, velocities);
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
        engine.reset(msg.count, positions, velocities);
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
  }
};
