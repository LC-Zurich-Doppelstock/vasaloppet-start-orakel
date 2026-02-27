import type { MainToWorkerMessage, WorkerToMainMessage, ParticleSystem } from './types';
import { SimState, RacePhase } from './types';
import { DEFAULT_CONFIG } from './config';
import { Track } from './physics/track';
import { WebGLRenderer } from './renderer/webgl-renderer';
import { Camera } from './renderer/camera';
import { UIControls } from './ui/controls';

/**
 * Main application entry point.
 *
 * Physics runs in a Web Worker.
 * Position/velocity data is shared via SharedArrayBuffer (zero-copy).
 * Main thread only handles rendering + UI.
 *
 * Phase 4: Corral system, pre-start jostling, mass start.
 */
class Simulation {
  private renderer: WebGLRenderer;
  private camera: Camera;
  private ui: UIControls;
  private track: Track;
  private worker: Worker;

  private positionBuffer!: SharedArrayBuffer;
  private velocityBuffer!: SharedArrayBuffer;
  private corralIdBuffer!: SharedArrayBuffer;
  private particles!: ParticleSystem;
  private corralIds!: Uint8Array;

  private state: SimState = SimState.RUNNING;
  private racePhase: RacePhase = RacePhase.PRE_START;
  private animationFrameId: number = 0;

  private simulationTime: number = 0;
  private avgSpeed: number = 0;
  private particleCount: number;
  private activeCount: number;

  constructor() {
    const config = { ...DEFAULT_CONFIG };
    this.particleCount = config.particleCount;
    this.activeCount = config.particleCount;
    this.track = new Track(config);

    const canvas = document.getElementById('simulation-canvas') as HTMLCanvasElement;
    if (!canvas) throw new Error('Canvas element not found');
    this.renderer = new WebGLRenderer(canvas, this.track);

    this.camera = new Camera(-100, 0, 0.25);
    this.camera.attachToCanvas(canvas);

    this.allocateBuffers(config.particleCount);

    this.worker = new Worker(
      new URL('./physics/worker.ts', import.meta.url),
      { type: 'module' },
    );

    this.worker.onmessage = (e: MessageEvent<WorkerToMainMessage>) => {
      const msg = e.data;
      switch (msg.type) {
        case 'ready':
          if (this.state === SimState.RUNNING) {
            this.sendWorker({ type: 'start' });
          }
          break;
        case 'frame':
          this.simulationTime = msg.simulationTime;
          this.avgSpeed = msg.avgSpeed;
          this.particleCount = msg.count;
          this.activeCount = msg.activeCount;
          this.racePhase = msg.racePhase;
          break;
      }
    };

    this.sendWorker({
      type: 'init',
      config,
      positionBuffer: this.positionBuffer,
      velocityBuffer: this.velocityBuffer,
      corralIdBuffer: this.corralIdBuffer,
    });

    this.ui = new UIControls();
    this.ui.onStateChange = (state) => {
      this.state = state;
      if (state === SimState.RUNNING) {
        this.sendWorker({ type: 'start' });
      } else {
        this.sendWorker({ type: 'pause' });
      }
    };
    this.ui.onSpeedChange = (speed) => {
      this.sendWorker({ type: 'setSpeed', speed });
    };
    this.ui.onCountChange = (count) => {
      this.sendWorker({ type: 'pause' });
      this.allocateBuffers(count);
      this.particleCount = count;
      this.activeCount = count;
      this.racePhase = RacePhase.PRE_START;
      this.sendWorker({
        type: 'reset',
        count,
        positionBuffer: this.positionBuffer,
        velocityBuffer: this.velocityBuffer,
        corralIdBuffer: this.corralIdBuffer,
      });
    };
    this.ui.onStartRace = () => {
      this.sendWorker({ type: 'startRace' });
    };
    this.ui.onColorModeChange = (mode) => {
      this.renderer.colorMode = mode;
    };

    this.renderLoop(performance.now());
  }

  private allocateBuffers(count: number): void {
    this.positionBuffer = new SharedArrayBuffer(count * 2 * 4);
    this.velocityBuffer = new SharedArrayBuffer(count * 2 * 4);
    this.corralIdBuffer = new SharedArrayBuffer(count); // 1 byte per particle

    this.corralIds = new Uint8Array(this.corralIdBuffer);

    this.particles = {
      count,
      activeCount: count,
      positions: new Float32Array(this.positionBuffer),
      velocities: new Float32Array(this.velocityBuffer),
      desiredSpeeds: new Float32Array(0),
      radii: new Float32Array(0),
    };
  }

  private sendWorker(msg: MainToWorkerMessage): void {
    this.worker.postMessage(msg);
  }

  private renderLoop = (_timestamp: number): void => {
    this.animationFrameId = requestAnimationFrame(this.renderLoop);

    this.particles.count = this.particleCount;
    this.particles.activeCount = this.activeCount;

    this.renderer.render(this.particles, this.camera, this.corralIds);

    this.ui.updateStats(
      this.simulationTime,
      this.avgSpeed,
      this.activeCount,
      performance.now(),
      this.particleCount,
      this.racePhase,
    );
  };

  dispose(): void {
    cancelAnimationFrame(this.animationFrameId);
    this.worker.terminate();
    this.renderer.dispose();
  }
}

// --- Bootstrap ---
if (typeof SharedArrayBuffer === 'undefined') {
  document.body.innerHTML = `
    <div style="color: #e0e0e0; font-family: monospace; padding: 40px; text-align: center;">
      <h2>SharedArrayBuffer not available</h2>
      <p>This simulation requires SharedArrayBuffer for multi-threaded physics.</p>
      <p>Make sure the page is served with the required COOP/COEP headers.</p>
      <p style="color: #888; margin-top: 20px;">
        Cross-Origin-Opener-Policy: same-origin<br>
        Cross-Origin-Embedder-Policy: require-corp
      </p>
    </div>
  `;
} else {
  new Simulation();
}
