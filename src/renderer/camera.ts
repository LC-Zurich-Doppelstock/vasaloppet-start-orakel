/**
 * Camera: handles pan and zoom for the 2D simulation view.
 * 
 * Converts between world coordinates (meters) and screen coordinates (pixels).
 * The camera defines a view rectangle in world space.
 */
export class Camera {
  /** Camera center in world coordinates */
  centerX: number;
  centerY: number;

  /** Zoom level: world units per pixel. Smaller = more zoomed in. */
  private _scale: number;

  /** Canvas dimensions */
  private canvasWidth: number = 1;
  private canvasHeight: number = 1;

  /** Zoom limits */
  private readonly minScale = 0.01;   // very zoomed in (1 pixel = 1cm)
  private readonly maxScale = 10.0;   // very zoomed out (1 pixel = 10m)

  /** Pan state */
  private isPanning = false;
  private panStartX = 0;
  private panStartY = 0;
  private panStartCenterX = 0;
  private panStartCenterY = 0;

  constructor(centerX: number, centerY: number, scale: number) {
    this.centerX = centerX;
    this.centerY = centerY;
    this._scale = scale;
  }

  get scale(): number {
    return this._scale;
  }

  /**
   * Update canvas dimensions (call on resize).
   */
  setCanvasSize(width: number, height: number): void {
    this.canvasWidth = width;
    this.canvasHeight = height;
  }

  /**
   * Get the view-projection matrix as a flat Float32Array (column-major 4x4).
   * Maps world coordinates to clip space [-1, 1].
   */
  getViewProjectionMatrix(): Float32Array {
    const halfW = (this.canvasWidth * this._scale) / 2;
    const halfH = (this.canvasHeight * this._scale) / 2;

    // Orthographic projection centered on camera position
    const left = this.centerX - halfW;
    const right = this.centerX + halfW;
    const bottom = this.centerY - halfH;
    const top = this.centerY + halfH;

    // Column-major orthographic projection matrix
    const mat = new Float32Array(16);
    mat[0] = 2 / (right - left);
    mat[5] = 2 / (top - bottom);
    mat[10] = -1;
    mat[12] = -(right + left) / (right - left);
    mat[13] = -(top + bottom) / (top - bottom);
    mat[15] = 1;

    return mat;
  }

  /**
   * Get world-space bounds of the current view.
   */
  getViewBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    const halfW = (this.canvasWidth * this._scale) / 2;
    const halfH = (this.canvasHeight * this._scale) / 2;
    return {
      minX: this.centerX - halfW,
      maxX: this.centerX + halfW,
      minY: this.centerY - halfH,
      maxY: this.centerY + halfH,
    };
  }

  /**
   * Convert screen coordinates to world coordinates.
   */
  screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    const halfW = (this.canvasWidth * this._scale) / 2;
    const halfH = (this.canvasHeight * this._scale) / 2;
    return {
      x: this.centerX - halfW + screenX * this._scale,
      y: this.centerY + halfH - screenY * this._scale, // flip Y
    };
  }

  /**
   * Zoom in/out centered on a screen position.
   */
  zoom(screenX: number, screenY: number, delta: number): void {
    const worldBefore = this.screenToWorld(screenX, screenY);

    // Exponential zoom
    const zoomFactor = Math.pow(1.001, delta);
    this._scale = Math.max(this.minScale, Math.min(this.maxScale, this._scale * zoomFactor));

    // Adjust center so the world point under the cursor stays fixed
    const worldAfter = this.screenToWorld(screenX, screenY);
    this.centerX += worldBefore.x - worldAfter.x;
    this.centerY += worldBefore.y - worldAfter.y;
  }

  /**
   * Start panning (on mouse down).
   */
  startPan(screenX: number, screenY: number): void {
    this.isPanning = true;
    this.panStartX = screenX;
    this.panStartY = screenY;
    this.panStartCenterX = this.centerX;
    this.panStartCenterY = this.centerY;
  }

  /**
   * Update pan (on mouse move).
   */
  updatePan(screenX: number, screenY: number): void {
    if (!this.isPanning) return;
    const dx = (screenX - this.panStartX) * this._scale;
    const dy = (screenY - this.panStartY) * this._scale;
    this.centerX = this.panStartCenterX - dx;
    this.centerY = this.panStartCenterY + dy; // flip Y
  }

  /**
   * End panning (on mouse up).
   */
  endPan(): void {
    this.isPanning = false;
  }

  /**
   * Attach mouse event listeners to a canvas element.
   */
  attachToCanvas(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) { // left click
        this.startPan(e.offsetX, e.offsetY);
      }
    });

    canvas.addEventListener('mousemove', (e) => {
      this.updatePan(e.offsetX, e.offsetY);
    });

    canvas.addEventListener('mouseup', () => {
      this.endPan();
    });

    canvas.addEventListener('mouseleave', () => {
      this.endPan();
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(e.offsetX, e.offsetY, e.deltaY);
    }, { passive: false });
  }
}
