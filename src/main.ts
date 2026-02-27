import { SimState } from './types';
import { DEFAULT_CONFIG } from './config';
import { PhysicsEngine } from './physics/engine';
import { WebGLRenderer } from './renderer/webgl-renderer';
import { Camera } from './renderer/camera';
import { UIControls } from './ui/controls';

/**
 * Main application entry point.
 * Wires together physics, rendering, camera, and UI.
 */
class Simulation {
  private engine: PhysicsEngine;
  private renderer: WebGLRenderer;
  private camera: Camera;
  private ui: UIControls;

  private state: SimState = SimState.RUNNING;
  private lastTimestamp: number = 0;
  private animationFrameId: number = 0;

  constructor() {
    // Initialize physics
    const config = { ...DEFAULT_CONFIG };
    this.engine = new PhysicsEngine(config);

    // Initialize renderer
    const canvas = document.getElementById('simulation-canvas') as HTMLCanvasElement;
    if (!canvas) throw new Error('Canvas element not found');
    this.renderer = new WebGLRenderer(canvas);
    this.renderer.setTrack(this.engine.track);

    // Initialize camera — center on the start area
    // Start centered at x=-100 (middle of corral area), scale so we can see the width
    this.camera = new Camera(-100, 0, 0.15);
    this.camera.attachToCanvas(canvas);

    // Initialize UI
    this.ui = new UIControls();
    this.ui.onStateChange = (state) => {
      this.state = state;
    };
    this.ui.onSpeedChange = (speed) => {
      this.engine.config.simulationSpeed = speed;
    };
    this.ui.onCountChange = (count) => {
      this.engine.reset(count);
      this.renderer.setTrack(this.engine.track);
    };

    // Start the render loop
    this.lastTimestamp = performance.now();
    this.loop(this.lastTimestamp);
  }

  private loop = (timestamp: number): void => {
    this.animationFrameId = requestAnimationFrame(this.loop);

    const dt = Math.min((timestamp - this.lastTimestamp) / 1000, 0.1); // cap at 100ms
    this.lastTimestamp = timestamp;

    // Physics step
    if (this.state === SimState.RUNNING && dt > 0) {
      this.engine.step(dt);
    }

    // Render
    this.renderer.render(this.engine.particles, this.camera);

    // Update stats
    this.ui.updateStats(
      this.engine.simulationTime,
      this.engine.getAverageSpeed(),
      this.engine.particles.count,
      timestamp,
    );
  };

  dispose(): void {
    cancelAnimationFrame(this.animationFrameId);
    this.renderer.dispose();
  }
}

// --- Bootstrap ---
new Simulation();
