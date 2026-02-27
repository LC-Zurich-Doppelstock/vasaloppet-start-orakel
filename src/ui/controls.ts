import { SimState, RacePhase } from '../types';

/**
 * UI Controls: manages the HTML control panel and stats display.
 * Phase 4: Adds "Start Race" button and race phase indicator.
 */
export class UIControls {
  private btnPlay: HTMLButtonElement;
  private btnPause: HTMLButtonElement;
  private btnReset: HTMLButtonElement;
  private btnStartRace: HTMLButtonElement;
  private btnColorMode: HTMLButtonElement;
  private sliderSpeed: HTMLInputElement;
  private sliderCount: HTMLInputElement;
  private valSpeed: HTMLSpanElement;
  private valCount: HTMLSpanElement;

  private statTime: HTMLSpanElement;
  private statFps: HTMLSpanElement;
  private statAvgSpeed: HTMLSpanElement;
  private statCount: HTMLSpanElement;
  private statPhase: HTMLSpanElement;

  onStateChange: ((state: SimState) => void) | null = null;
  onSpeedChange: ((speed: number) => void) | null = null;
  onCountChange: ((count: number) => void) | null = null;
  onStartRace: (() => void) | null = null;
  onColorModeChange: ((mode: number) => void) | null = null;

  private colorMode: number = 0;

  private frameCount = 0;
  private fpsAccumulator = 0;
  private lastFpsUpdate = 0;
  private currentFps = 0;

  constructor() {
    this.btnPlay = document.getElementById('btn-play') as HTMLButtonElement;
    this.btnPause = document.getElementById('btn-pause') as HTMLButtonElement;
    this.btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
    this.btnStartRace = document.getElementById('btn-start-race') as HTMLButtonElement;
    this.btnColorMode = document.getElementById('btn-color-mode') as HTMLButtonElement;
    this.sliderSpeed = document.getElementById('slider-speed') as HTMLInputElement;
    this.sliderCount = document.getElementById('slider-count') as HTMLInputElement;
    this.valSpeed = document.getElementById('val-speed') as HTMLSpanElement;
    this.valCount = document.getElementById('val-count') as HTMLSpanElement;

    this.statTime = document.getElementById('stat-time') as HTMLSpanElement;
    this.statFps = document.getElementById('stat-fps') as HTMLSpanElement;
    this.statAvgSpeed = document.getElementById('stat-avg-speed') as HTMLSpanElement;
    this.statCount = document.getElementById('stat-count') as HTMLSpanElement;
    this.statPhase = document.getElementById('stat-phase') as HTMLSpanElement;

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
      // Re-enable start race button
      this.btnStartRace.disabled = false;
      this.btnStartRace.classList.remove('started');
    });

    this.btnStartRace.addEventListener('click', () => {
      this.onStartRace?.();
      this.btnStartRace.disabled = true;
      this.btnStartRace.classList.add('started');
    });

    this.btnColorMode.addEventListener('click', () => {
      this.colorMode = this.colorMode === 0 ? 1 : 0;
      this.btnColorMode.textContent = this.colorMode === 0 ? 'Color: Group' : 'Color: Speed';
      this.onColorModeChange?.(this.colorMode);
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
   */
  updateStats(
    simTime: number,
    avgSpeed: number,
    activeCount: number,
    timestamp: number,
    totalCount?: number,
    racePhase?: RacePhase,
  ): void {
    this.frameCount++;
    this.fpsAccumulator += timestamp - this.lastFpsUpdate;
    this.lastFpsUpdate = timestamp;

    if (this.fpsAccumulator >= 500) {
      this.currentFps = Math.round((this.frameCount / this.fpsAccumulator) * 1000);
      this.frameCount = 0;
      this.fpsAccumulator = 0;
    }

    this.statTime.textContent = `${simTime.toFixed(1)}s`;
    this.statFps.textContent = `${this.currentFps}`;
    this.statAvgSpeed.textContent = `${avgSpeed.toFixed(1)} m/s`;

    if (totalCount !== undefined && totalCount !== activeCount) {
      this.statCount.textContent = `${activeCount} / ${totalCount}`;
    } else {
      this.statCount.textContent = `${activeCount}`;
    }

    if (this.statPhase) {
      if (racePhase === RacePhase.PRE_START) {
        this.statPhase.textContent = 'Pre-start';
        this.statPhase.style.color = '#f0c040';
      } else {
        this.statPhase.textContent = 'Racing';
        this.statPhase.style.color = '#40f040';
      }
    }
  }
}
