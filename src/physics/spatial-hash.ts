/**
 * Optimized spatial hash grid for efficient neighbor queries.
 * 
 * Phase 2: Zero-allocation design using flat typed arrays.
 * 
 * Uses a counting sort approach:
 * 1. Count particles per cell
 * 2. Prefix sum to get cell start indices
 * 3. Scatter particle indices into sorted array
 * 
 * This avoids Map lookups, array push/clear, and all GC pressure.
 */
export class SpatialHash {
  private readonly cellSize: number;
  private readonly invCellSize: number;

  // Hash table size (power of 2 for fast modulo via bitmask)
  private readonly tableSize: number;
  private readonly tableMask: number;

  // cellCount[hash] = number of particles in this cell
  private cellCount: Int32Array;
  // cellStart[hash] = starting index in sortedIndices for this cell
  private cellStart: Int32Array;
  // Flat sorted array of particle indices, grouped by cell
  private sortedIndices: Int32Array;
  // Temporary: which cell each particle hashes to
  private particleCellHash: Int32Array;

  // Capacity tracking
  private maxParticles: number;

  // Large primes for hashing cell coordinates
  private static readonly HASH_PRIME1 = 73856093;
  private static readonly HASH_PRIME2 = 19349663;

  constructor(cellSize: number, initialCapacity: number = 16384) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;

    // Table size: next power of 2 >= 4 * initialCapacity (low load factor)
    this.tableSize = Math.max(1024, nextPow2(initialCapacity * 4));
    this.tableMask = this.tableSize - 1;

    this.cellCount = new Int32Array(this.tableSize);
    this.cellStart = new Int32Array(this.tableSize);
    this.sortedIndices = new Int32Array(initialCapacity);
    this.particleCellHash = new Int32Array(initialCapacity);
    this.maxParticles = initialCapacity;
  }

  /**
   * Hash cell coordinates to a table index.
   */
  private hashCell(cx: number, cy: number): number {
    const h = ((cx * SpatialHash.HASH_PRIME1) ^ (cy * SpatialHash.HASH_PRIME2)) | 0;
    return (h & 0x7FFFFFFF) & this.tableMask;
  }

  /**
   * Ensure arrays can hold the given particle count.
   */
  private ensureCapacity(count: number): void {
    if (count > this.maxParticles) {
      this.maxParticles = count * 2;
      this.sortedIndices = new Int32Array(this.maxParticles);
      this.particleCellHash = new Int32Array(this.maxParticles);
    }
  }

  /**
   * Clear and rebuild the grid from particle positions.
   * positions: interleaved [x0, y0, x1, y1, ...]
   * count: number of particles
   */
  rebuild(positions: Float32Array, count: number): void {
    this.ensureCapacity(count);

    const { cellCount, cellStart, sortedIndices, particleCellHash, invCellSize } = this;

    // 1. Clear cell counts
    cellCount.fill(0);

    // 2. Count particles per cell
    for (let i = 0; i < count; i++) {
      const cx = Math.floor(positions[i * 2] * invCellSize);
      const cy = Math.floor(positions[i * 2 + 1] * invCellSize);
      const h = this.hashCell(cx, cy);
      particleCellHash[i] = h;
      cellCount[h]++;
    }

    // 3. Prefix sum: compute start index for each cell
    let sum = 0;
    for (let i = 0; i < this.tableSize; i++) {
      cellStart[i] = sum;
      sum += cellCount[i];
    }

    // 4. Reset cellCount to use as write cursor
    cellCount.fill(0);

    // 5. Scatter particle indices into sorted array
    for (let i = 0; i < count; i++) {
      const h = particleCellHash[i];
      const idx = cellStart[h] + cellCount[h];
      sortedIndices[idx] = i;
      cellCount[h]++;
    }
  }

  /**
   * Query all particle indices within the 3x3 neighborhood of a given position.
   * Calls the callback for each neighbor found.
   * Returns the total count of neighbors.
   *
   * This version writes into a pre-allocated Int32Array to avoid any allocations.
   */
  queryNeighborsFlat(
    x: number,
    y: number,
    results: Int32Array,
  ): number {
    let resultCount = 0;
    const cx = Math.floor(x * this.invCellSize);
    const cy = Math.floor(y * this.invCellSize);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const h = this.hashCell(cx + dx, cy + dy);
        const start = this.cellStart[h];
        const end = start + this.cellCount[h];
        for (let k = start; k < end; k++) {
          results[resultCount++] = this.sortedIndices[k];
        }
      }
    }

    return resultCount;
  }

  /**
   * Legacy API: query neighbors into a JS array (for backward compatibility).
   */
  queryNeighbors(
    x: number,
    y: number,
    results: number[],
  ): number {
    results.length = 0;
    const cx = Math.floor(x * this.invCellSize);
    const cy = Math.floor(y * this.invCellSize);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const h = this.hashCell(cx + dx, cy + dy);
        const start = this.cellStart[h];
        const end = start + this.cellCount[h];
        for (let k = start; k < end; k++) {
          results.push(this.sortedIndices[k]);
        }
      }
    }

    return results.length;
  }
}

/**
 * Next power of 2 >= n.
 */
function nextPow2(n: number): number {
  let v = n - 1;
  v |= v >> 1;
  v |= v >> 2;
  v |= v >> 4;
  v |= v >> 8;
  v |= v >> 16;
  return v + 1;
}
