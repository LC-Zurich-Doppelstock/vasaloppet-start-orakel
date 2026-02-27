import type { MainToWorkerMessage, WorkerToMainMessage, ParticleSystem } from './types';
import { SimState } from './types';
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
 */
class Simulation {
  private renderer: WebGLRenderer;
  private camera: Camera;
  private ui: UIControls;
  private track: Track;
  private worker: Worker;

  // Shared buffers between main thread and worker
  private positionBuffer!: SharedArrayBuffer;
  private velocityBuffer!: SharedArrayBuffer;
  private particles!: ParticleSystem;

  private state: SimState = SimState.RUNNING;
  private animationFrameId: number = 0;

  // Stats from worker
  private simulationTime: number = 0;
  private avgSpeed: number = 0;
  private particleCount: number;
  private activeCount: number;

  constructor() {
    const config = { ...DEFAULT_CONFIG };
    this.particleCount = config.particleCount;
    this.activeCount = config.particleCount;
    this.track = new Track(config);

    // Initialize renderer
    const canvas = document.getElementById('simulation-canvas') as HTMLCanvasElement;
    if (!canvas) throw new Error('Canvas element not found');
    this.renderer = new WebGLRenderer(canvas);
    this.renderer.setTrack(this.track);

    // Initialize camera — center near start area, zoomed to see corral zone
    this.camera = new Camera(-100, 0, 0.25);
    this.camera.attachToCanvas(canvas);

    // Allocate shared buffers
    this.allocateBuffers(config.particleCount);

    // Create physics worker
    this.worker = new Worker(
      new URL('./physics/worker.ts', import.meta.url),
      { type: 'module' },
    );

    this.worker.onmessage = (e: MessageEvent<WorkerToMainMessage>) => {
      const msg = e.data;
      switch (msg.type) {
        case 'ready':
          // Worker is initialized, start if we should be running
          if (this.state === SimState.RUNNING) {
            this.sendWorker({ type: 'start' });
          }
          break;
        case 'frame':
          this.simulationTime = msg.simulationTime;
          this.avgSpeed = msg.avgSpeed;
          this.particleCount = msg.count;
          this.activeCount = msg.activeCount;
          break;
      }
    };

    // Initialize worker with config + shared buffers
    this.sendWorker({
      type: 'init',
      config,
      positionBuffer: this.positionBuffer,
      velocityBuffer: this.velocityBuffer,
    });

    // Initialize UI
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
      this.sendWorker({
        type: 'reset',
        count,
        positionBuffer: this.positionBuffer,
        velocityBuffer: this.velocityBuffer,
      });
    };

    // Start render loop
    this.renderLoop(performance.now());
  }

  /**
   * Allocate SharedArrayBuffers for position and velocity data.
   */
  private allocateBuffers(count: number): void {
    // Float32: 4 bytes per component, 2 components (x, y) per particle
    this.positionBuffer = new SharedArrayBuffer(count * 2 * 4);
    this.velocityBuffer = new SharedArrayBuffer(count * 2 * 4);

    this.particles = {
      count,
      activeCount: count,
      positions: new Float32Array(this.positionBuffer),
      velocities: new Float32Array(this.velocityBuffer),
      desiredSpeeds: new Float32Array(0), // not needed on main thread
      radii: new Float32Array(0),
    };
  }

  private sendWorker(msg: MainToWorkerMessage): void {
    this.worker.postMessage(msg);
  }

  /**
   * Render loop: runs at display refresh rate via requestAnimationFrame.
   */
  private renderLoop = (timestamp: number): void => {
    this.animationFrameId = requestAnimationFrame(this.renderLoop);

    // Update particle count in case it changed
    this.particles.count = this.particleCount;
    this.particles.activeCount = this.activeCount;

    // Render (reads shared position/velocity buffers directly)
    this.renderer.render(this.particles, this.camera);

    // Update stats — show active/total skiers
    this.ui.updateStats(
      this.simulationTime,
      this.avgSpeed,
      this.activeCount,
      timestamp,
      this.particleCount,
    );
  };

  dispose(): void {
    cancelAnimationFrame(this.animationFrameId);
    this.worker.terminate();
    this.renderer.dispose();
  }
}

// --- Bootstrap ---

// Check for SharedArrayBuffer support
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
