/**
 * Spatial hash grid for efficient neighbor queries.
 * 
 * Divides 2D space into cells of a fixed size. Each cell stores
 * indices of particles that fall within it. Neighbor queries check
 * the 9 surrounding cells (3x3 grid around the query cell).
 * 
 * Rebuilt from scratch each physics step — no incremental updates.
 * Uses flat typed arrays for cache-friendly access.
 */
export class SpatialHash {
  private readonly cellSize: number;
  private readonly invCellSize: number;

  // Map from cell key to list of particle indices
  // Using a Map<number, number[]> for simplicity in Phase 1.
  // Phase 2 will use flat typed arrays.
  private cells: Map<number, number[]> = new Map();

  // Large prime for hashing cell coordinates
  private static readonly HASH_PRIME1 = 73856093;
  private static readonly HASH_PRIME2 = 19349663;

  constructor(cellSize: number) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
  }

  /**
   * Hash a cell coordinate to a single integer key.
   */
  private hashCell(cx: number, cy: number): number {
    // Bit-level hashing for integer cell coordinates
    return (cx * SpatialHash.HASH_PRIME1) ^ (cy * SpatialHash.HASH_PRIME2);
  }

  /**
   * Get the cell coordinates for a world position.
   */
  private getCellCoords(x: number, y: number): [number, number] {
    return [
      Math.floor(x * this.invCellSize),
      Math.floor(y * this.invCellSize),
    ];
  }

  /**
   * Clear and rebuild the grid from particle positions.
   * positions: interleaved [x0, y0, x1, y1, ...]
   * count: number of particles
   */
  rebuild(positions: Float32Array, count: number): void {
    this.cells.clear();

    for (let i = 0; i < count; i++) {
      const x = positions[i * 2];
      const y = positions[i * 2 + 1];
      const [cx, cy] = this.getCellCoords(x, y);
      const key = this.hashCell(cx, cy);

      let cell = this.cells.get(key);
      if (cell === undefined) {
        cell = [];
        this.cells.set(key, cell);
      }
      cell.push(i);
    }
  }

  /**
   * Query all particle indices within the neighborhood of a given position.
   * Checks the 3x3 grid of cells around the query position.
   * Results are written into the provided array and the count is returned.
   */
  queryNeighbors(
    x: number,
    y: number,
    results: number[],
  ): number {
    results.length = 0;
    const [cx, cy] = this.getCellCoords(x, y);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key = this.hashCell(cx + dx, cy + dy);
        const cell = this.cells.get(key);
        if (cell !== undefined) {
          for (let k = 0; k < cell.length; k++) {
            results.push(cell[k]);
          }
        }
      }
    }

    return results.length;
  }
}
