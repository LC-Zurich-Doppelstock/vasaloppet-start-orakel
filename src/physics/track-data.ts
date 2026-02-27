import type { TrackPoint } from '../types';

/**
 * Generate the track centerline for the first 2km of Vasaloppet.
 * 
 * The track is defined by 5 segments with curves, variable width, and elevation.
 * We generate a dense polyline (~5m spacing) with smooth transitions.
 * 
 * Coordinate system:
 * - Positive x = initial forward direction (race direction for Seg 1)
 * - Start line at x=0, corrals at negative x
 * - "Right bend" = clockwise rotation when viewed from above = negative angle in standard math
 * - "Left turn" = counter-clockwise = positive angle
 * 
 * Track Plan (from specs.md):
 *   Seg 1: 1500m flat, straight, 50 tracks (60m wide)
 *   Seg 2: 200m, 5% grade, right bend 60°, 30 tracks (36m wide)
 *   Seg 3: 200m, 20% grade, straight steep uphill, 20 tracks (24m wide)
 *   Seg 4: 50m, 10% grade, right bend 60°, 15 tracks (18m wide)
 *   Seg 5: 50m, 10% grade, left turn 150°, 8 tracks (9.6m wide)
 * 
 * The corral zone extends 500m behind the start line (negative x).
 */

interface SegmentDef {
  length: number;       // meters
  grade: number;        // fraction (0.05 = 5%)
  startElev: number;    // meters
  endElev: number;      // meters
  bendAngle: number;    // radians, positive = left (CCW), negative = right (CW)
  startWidth: number;   // meters
  endWidth: number;     // meters
}

/**
 * Width transition zone: the width changes linearly over TRANSITION_LENGTH meters
 * at segment boundaries rather than changing abruptly.
 */
const TRANSITION_LENGTH = 25; // meters

/**
 * Sampling resolution for centerline points.
 */
const SAMPLE_INTERVAL = 2; // meters between centerline points

export function generateTrackData(): TrackPoint[] {
  // Define the 5 segments
  const segments: SegmentDef[] = [
    { length: 1500, grade: 0,    startElev: 0,  endElev: 0,  bendAngle: 0,                    startWidth: 60,   endWidth: 60 },
    { length: 200,  grade: 0.05, startElev: 0,  endElev: 10, bendAngle: -Math.PI / 3,         startWidth: 60,   endWidth: 36 },
    { length: 200,  grade: 0.20, startElev: 10, endElev: 50, bendAngle: 0,                    startWidth: 36,   endWidth: 24 },
    { length: 50,   grade: 0.10, startElev: 50, endElev: 55, bendAngle: -Math.PI / 3,         startWidth: 24,   endWidth: 18 },
    { length: 50,   grade: 0.10, startElev: 55, endElev: 60, bendAngle: Math.PI * 150 / 180,  startWidth: 18,   endWidth: 9.6 },
  ];

  const points: TrackPoint[] = [];

  // Include the corral zone: 500m behind the start line
  // The corral zone is a straight extension in the -x direction with constant 60m width
  const corralLength = 500;
  const corralSamples = Math.ceil(corralLength / SAMPLE_INTERVAL);
  for (let i = 0; i <= corralSamples; i++) {
    const t = i / corralSamples;
    const dist = -corralLength + t * corralLength; // -500 to 0
    points.push({
      distance: dist,
      x: dist,
      y: 0,
      width: 60,
      elevation: 0,
      angle: 0, // +x direction
    });
  }

  // Generate points for each segment
  let currentX = 0;
  let currentY = 0;
  let currentAngle = 0; // radians, 0 = +x direction
  let cumulativeDistance = 0;

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const numSamples = Math.ceil(seg.length / SAMPLE_INTERVAL);

    for (let i = 1; i <= numSamples; i++) {
      const t = i / numSamples;
      const stepDist = seg.length / numSamples;
      
      // Angle changes linearly over the segment for bends
      const angleStep = seg.bendAngle / numSamples;
      currentAngle += angleStep;

      // Move forward in current direction
      currentX += Math.cos(currentAngle) * stepDist;
      currentY += Math.sin(currentAngle) * stepDist;
      cumulativeDistance += stepDist;

      // Interpolate elevation
      const elevation = seg.startElev + t * (seg.endElev - seg.startElev);

      // Interpolate width within this segment
      const width = seg.startWidth + t * (seg.endWidth - seg.startWidth);

      points.push({
        distance: cumulativeDistance,
        x: currentX,
        y: currentY,
        width,
        elevation,
        angle: currentAngle,
      });
    }
  }

  return points;
}

/**
 * Smooth the width transitions at segment boundaries.
 * (Already handled by linear interpolation within segments, but this
 * could be enhanced with a smoothstep if visual quality requires it.)
 */
