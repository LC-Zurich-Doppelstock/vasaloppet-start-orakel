import type { TrackPoint } from '../types';

/**
 * Generate the track centerline for the first ~1km of Vasaloppet.
 * 
 * The track is defined by 6 segments with curves, variable width, and elevation.
 * We generate a dense polyline (~2m spacing) with smooth transitions.
 * 
 * Coordinate system:
 * - Positive x = initial forward direction (race direction for Seg 1)
 * - Start line at x=0, corrals at negative x
 * - "Right bend" = clockwise rotation when viewed from above = negative angle in standard math
 * - "Left turn" = counter-clockwise = positive angle
 * 
 * Track Plan:
 *   Seg 1: 500m flat, straight, 50 tracks (60m wide)
 *   Seg 2: 200m, 5% grade, right bend 60°, 30 tracks (36m wide)
 *   Seg 3: 150m, 20% grade, straight steep uphill, 20 tracks (24m wide)
 *   Seg 4: 70m, 10% grade, right bend 60°, 15 tracks (18m wide)
 *   Seg 5: 50m, 10% grade, left turn 150°, 8 tracks (9.6m wide)
 *   Seg 6: 100m, 10% grade, straight extension, 8 tracks (9.6m wide)
 * 
 * The corral zone extends 500m behind the start line (negative x).
 * 
 * Slope transitions are gradual: grade is smoothly interpolated over a
 * SLOPE_TRANSITION_LENGTH zone at each segment boundary.
 */

interface SegmentDef {
  length: number;       // meters
  grade: number;        // fraction (0.05 = 5%)
  bendAngle: number;    // radians, positive = left (CCW), negative = right (CW)
  startWidth: number;   // meters
  endWidth: number;     // meters
}

/**
 * Sampling resolution for centerline points.
 */
const SAMPLE_INTERVAL = 2; // meters between centerline points

/**
 * Slope transition zone: grade changes are smoothed over this distance
 * at each segment boundary.
 */
const SLOPE_TRANSITION_LENGTH = 30; // meters

export function generateTrackData(): TrackPoint[] {
  // Define the 6 segments (grade is the "target" grade for the middle of the segment)
  const segments: SegmentDef[] = [
    { length: 500,  grade: 0,    bendAngle: 0,                    startWidth: 60,   endWidth: 60 },
    { length: 200,  grade: 0.05, bendAngle: -Math.PI / 3,         startWidth: 60,   endWidth: 36 },
    { length: 150,  grade: 0.20, bendAngle: 0,                    startWidth: 36,   endWidth: 24 },
    { length: 70,   grade: 0.10, bendAngle: -Math.PI / 3,         startWidth: 24,   endWidth: 18 },
    { length: 50,   grade: 0.10, bendAngle: Math.PI * 150 / 180,  startWidth: 18,   endWidth: 9.6 },
    { length: 100,  grade: 0.10, bendAngle: 0,                    startWidth: 9.6,  endWidth: 9.6 },
  ];

  // Pre-compute the total track length and build a "grade profile" function
  // that smoothly transitions between segment grades.
  const totalRaceLength = segments.reduce((s, seg) => s + seg.length, 0);
  
  // Build segment start distances (cumulative)
  const segStarts: number[] = [];
  let cumLen = 0;
  for (const seg of segments) {
    segStarts.push(cumLen);
    cumLen += seg.length;
  }

  /**
   * Get the smoothly-interpolated grade at a given race distance.
   * At segment boundaries, the grade transitions linearly over SLOPE_TRANSITION_LENGTH.
   */
  function getGradeAtDistance(dist: number): number {
    // Find which segment this distance falls in
    let segIdx = segments.length - 1;
    for (let i = 0; i < segments.length; i++) {
      if (dist < segStarts[i] + segments[i].length) {
        segIdx = i;
        break;
      }
    }

    const seg = segments[segIdx];
    const segStart = segStarts[segIdx];
    const segEnd = segStart + seg.length;
    const halfTransition = SLOPE_TRANSITION_LENGTH / 2;

    // Near the start of this segment, blend with previous segment's grade
    const distIntoSeg = dist - segStart;
    if (segIdx > 0 && distIntoSeg < halfTransition) {
      const prevGrade = segments[segIdx - 1].grade;
      const t = distIntoSeg / halfTransition;
      // Smoothstep for smooth transition
      const s = t * t * (3 - 2 * t);
      return prevGrade + (seg.grade - prevGrade) * s;
    }

    // Near the end of this segment, blend with next segment's grade
    const distToEnd = segEnd - dist;
    if (segIdx < segments.length - 1 && distToEnd < halfTransition) {
      const nextGrade = segments[segIdx + 1].grade;
      const t = distToEnd / halfTransition;
      const s = t * t * (3 - 2 * t);
      return nextGrade + (seg.grade - nextGrade) * s;
    }

    return seg.grade;
  }

  /**
   * Get the width at a given race distance.
   * Width changes linearly within each segment.
   */
  function getWidthAtDistance(dist: number): number {
    for (let i = 0; i < segments.length; i++) {
      const segStart = segStarts[i];
      const segEnd = segStart + segments[i].length;
      if (dist <= segEnd || i === segments.length - 1) {
        const t = Math.max(0, Math.min(1, (dist - segStart) / segments[i].length));
        return segments[i].startWidth + t * (segments[i].endWidth - segments[i].startWidth);
      }
    }
    return segments[segments.length - 1].endWidth;
  }

  /**
   * Get the bend rate (radians per meter) at a given race distance.
   */
  function getBendRateAtDistance(dist: number): number {
    for (let i = 0; i < segments.length; i++) {
      const segStart = segStarts[i];
      const segEnd = segStart + segments[i].length;
      if (dist <= segEnd || i === segments.length - 1) {
        return segments[i].bendAngle / segments[i].length;
      }
    }
    return 0;
  }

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

  // Generate race track points by stepping forward at SAMPLE_INTERVAL
  let currentX = 0;
  let currentY = 0;
  let currentAngle = 0;
  let currentElev = 0;
  let raceDist = 0;

  const numRaceSamples = Math.ceil(totalRaceLength / SAMPLE_INTERVAL);
  const stepDist = totalRaceLength / numRaceSamples;

  for (let i = 1; i <= numRaceSamples; i++) {
    raceDist = i * stepDist;

    // Get local properties at this distance
    const grade = getGradeAtDistance(raceDist);
    const bendRate = getBendRateAtDistance(raceDist);
    const width = getWidthAtDistance(raceDist);

    // Update angle (bend)
    currentAngle += bendRate * stepDist;

    // Move forward
    currentX += Math.cos(currentAngle) * stepDist;
    currentY += Math.sin(currentAngle) * stepDist;

    // Integrate elevation from grade
    currentElev += grade * stepDist;

    points.push({
      distance: raceDist,
      x: currentX,
      y: currentY,
      width,
      elevation: currentElev,
      angle: currentAngle,
    });
  }

  return points;
}
