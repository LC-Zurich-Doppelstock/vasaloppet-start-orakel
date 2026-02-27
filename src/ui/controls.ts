import { SimState } from '../types';

/**
 * UI Controls: manages the HTML control panel and stats display.
 * Communicates state changes via callbacks.
 */
export class UIControls {
  private btnPlay: HTMLButtonElement;
  private btnPause: HTMLButtonElement;
  private btnReset: HTMLButtonElement;
  private sliderSpeed: HTMLInputElement;
  private sliderCount: HTMLInputElement;
  private valSpeed: HTMLSpanElement;
  private valCount: HTMLSpanElement;

  private statTime: HTMLSpanElement;
  private statFps: HTMLSpanElement;
  private statAvgSpeed: HTMLSpanElement;
  private statCount: HTMLSpanElement;

  // Callbacks
  onStateChange: ((state: SimState) => void) | null = null;
  onSpeedChange: ((speed: number) => void) | null = null;
  onCountChange: ((count: number) => void) | null = null;

  // FPS tracking
  private frameCount = 0;
  private fpsAccumulator = 0;
  private lastFpsUpdate = 0;
  private currentFps = 0;

  constructor() {
    this.btnPlay = document.getElementById('btn-play') as HTMLButtonElement;
    this.btnPause = document.getElementById('btn-pause') as HTMLButtonElement;
    this.btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
    this.sliderSpeed = document.getElementById('slider-speed') as HTMLInputElement;
    this.sliderCount = document.getElementById('slider-count') as HTMLInputElement;
    this.valSpeed = document.getElementById('val-speed') as HTMLSpanElement;
    this.valCount = document.getElementById('val-count') as HTMLSpanElement;

    this.statTime = document.getElementById('stat-time') as HTMLSpanElement;
    this.statFps = document.getElementById('stat-fps') as HTMLSpanElement;
    this.statAvgSpeed = document.getElementById('stat-avg-speed') as HTMLSpanElement;
    this.statCount = document.getElementById('stat-count') as HTMLSpanElement;

    this.setupListeners();
  }

  private setupListeners(): void {
    this.btnPlay.addEventListener('click', () => {
      this.setActiveButton(SimState.RUNNING);
      this.onStateChange?.(SimState.RUNNING);
    });

    this.btnPause.addEventListener('click', () => {
      this.setActiveButton(SimState.PAUSED);
      this.onStateChange?.(SimState.PAUSED);
    });

    this.btnReset.addEventListener('click', () => {
      this.onCountChange?.(parseInt(this.sliderCount.value, 10));
    });

    this.sliderSpeed.addEventListener('input', () => {
      const speed = parseFloat(this.sliderSpeed.value);
      this.valSpeed.textContent = `${speed.toFixed(speed >= 1 ? 1 : 2)}x`;
      this.onSpeedChange?.(speed);
    });

    this.sliderCount.addEventListener('input', () => {
      const count = parseInt(this.sliderCount.value, 10);
      this.valCount.textContent = count.toString();
    });

    // Count change only applies on release (triggers reset)
    this.sliderCount.addEventListener('change', () => {
      const count = parseInt(this.sliderCount.value, 10);
      this.onCountChange?.(count);
    });
  }

  private setActiveButton(state: SimState): void {
    this.btnPlay.classList.toggle('active', state === SimState.RUNNING);
    this.btnPause.classList.toggle('active', state === SimState.PAUSED);
  }

  /**
   * Update the stats display. Call once per frame.
   * @param totalCount - optional total count (when different from activeCount due to exits)
   */
  updateStats(
    simTime: number,
    avgSpeed: number,
    activeCount: number,
    timestamp: number,
    totalCount?: number,
  ): void {
    this.frameCount++;
    this.fpsAccumulator += timestamp - this.lastFpsUpdate;
    this.lastFpsUpdate = timestamp;

    // Update FPS every 500ms
    if (this.fpsAccumulator >= 500) {
      this.currentFps = Math.round((this.frameCount / this.fpsAccumulator) * 1000);
      this.frameCount = 0;
      this.fpsAccumulator = 0;
    }

    this.statTime.textContent = `${simTime.toFixed(1)}s`;
    this.statFps.textContent = `${this.currentFps}`;
    this.statAvgSpeed.textContent = `${avgSpeed.toFixed(1)} m/s`;

    // Show active/total if skiers have exited
    if (totalCount !== undefined && totalCount !== activeCount) {
      this.statCount.textContent = `${activeCount} / ${totalCount}`;
    } else {
      this.statCount.textContent = `${activeCount}`;
    }
  }
}
