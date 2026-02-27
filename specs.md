# Vasaloppet Start Simulation

A particle-based physics simulation of 10,000+ cross-country skiers during the first 2km of Vasaloppet, rendered in real-time in the browser.

## Technology Stack

| Component | Choice |
| --------- | ---------------------------------------- |
| Language | TypeScript |
| Build | Vite |
| Rendering | WebGL 2 (instanced rendering) |
| UI Overlay | HTML/CSS (Vite-managed) |
| Physics | Custom engine, running in Web Worker |

## Architecture

```
┌─────────────────────────────────────────┐
│            Main Thread                  │
│  ┌─────────────┐  ┌──────────────────┐  │
│  │   WebGL     │  │   UI Controls    │  │
│  │   Renderer  │  │   (HTML/CSS)     │  │
│  └──────▲──────┘  └────────┬─────────┘  │
│         │                  │             │
│         │  positions       │ params      │
│         │  buffer          │             │
├─────────┼──────────────────┼─────────────┤
│         │   SharedArrayBuffer /          │
│         │   postMessage                  │
├─────────┼──────────────────┼─────────────┤
│            Web Worker                    │
│  ┌─────────────────────────────────┐     │
│  │   Physics Engine                │     │
│  │   - Spatial hash grid           │     │
│  │   - Force computation           │     │
│  │   - Integration (Verlet)        │     │
│  │   - Track constraints           │     │
│  └─────────────────────────────────┘     │
└──────────────────────────────────────────┘
```

## Physics Model

Each skier is a **circular particle** with:

- **Position** (x, y) — on 2D track surface
- **Velocity** (vx, vy) — current movement vector
- **Desired speed** — individual target speed (uniform distribution between configurable min and max)
- **Radius** — collision / personal space radius (~0.5m)

### Forces

1. **Self-propulsion** — drives particle toward its desired speed along the track direction
2. **Repulsion** — soft-body repulsion from nearby particles (prevents overlap, smooth falloff)
3. **Track boundary** — penalty force pushing particles back onto the track surface
4. **Slope effect** — speed modifier based on local elevation gradient (Phase 3)
5. **Friction/damping** — prevents unrealistic acceleration, models glide resistance

*Not modeled*: aerodynamic drafting (negligible at start-congestion speeds).

### Integration

Velocity Verlet — stable, simple, second-order accurate. Fixed timestep with interpolation for rendering.

### Collision Detection

Spatial hash grid — O(n) average for neighbor queries. Cell size tuned to ~2x particle interaction radius. Rebuilt each physics step.

## Track Model

The track is defined as a 2D surface:

- **Centerline**: A polyline of (x, y) points defining the track path
- **Width**: Variable width at each centerline point, expressed in number of classic track lanes
- **Lane spacing**: 1.2m center-to-center between classic track lanes
- **Elevation**: Height value at each centerline point (for slope-based speed effects)
- **Boundaries**: Derived from centerline + width; enforced via penalty forces

### Track Plan — First ~1km

Total race distance: **~1,070m** (+ 500m corral zone + 100m numerical extension) | Total elevation gain: **+62m**

**Slope transitions** between segments are gradual: grade is smoothly interpolated over a 30m transition zone at each segment boundary to avoid abrupt slope changes.

**Skier removal**: Skiers reaching the end of the track (the 100m extension) leave the simulation permanently.

```
         START LINE (x=0)
         ║                          ║
         ║   50 tracks (60m wide)   ║
         ║                          ║
         ║  Seg 1: 500m flat        ║
         ║  straight, 0% grade      ║
         ║  elevation: 0m → 0m      ║
         ║                          ║
         ╚══════════╗               ║
                    ║  Seg 2: 200m  ╝
                    ║  light right bend (60°)
                    ║  5% grade, 0m → +10m
                    ║  30 tracks (36m wide)
                    ║
                    ║  Seg 3: 150m
                    ║  straight, steep uphill
                    ║  20% grade, +10m → +40m
                    ║  20 tracks (24m wide)
                    ║
                    ╚═══╗  Seg 4: 70m
                        ║  gentle right bend (60°)
                        ║  10% grade, +40m → +47m
                        ║  15 tracks (18m wide)
                   ╔════╝
                   ║  Seg 5: 50m
                   ║  sharp left turn (150°)
                   ║  10% grade, +47m → +52m
                   ║  8 tracks (9.6m wide)
                   ║
                   ║  Seg 6: 100m (extension)
                   ║  straight, 10% grade
                   ║  +52m → +62m
                   ║  8 tracks (9.6m wide)
                   ║
                   ↑ (skiers exit here)
```

| Segment | Description | Length | Grade | Elev. start | Elev. end | Tracks | Width |
| ------- | ------------------------------- | ------ | ----- | ----------- | --------- | ------ | ----- |
| 1 | Flat, straight | 500m | 0% | 0m | 0m | 50 | 60.0m |
| 2 | Light right bend (60°), uphill | 200m | 5% | 0m | +10m | 30 | 36.0m |
| 3 | Straight, steep uphill | 150m | 20% | +10m | +40m | 20 | 24.0m |
| 4 | Gentle right bend (60°), uphill | 70m | 10% | +40m | +47m | 15 | 18.0m |
| 5 | Sharp left turn (150°), uphill | 50m | 10% | +47m | +52m | 8 | 9.6m |
| 6 | Extension (numerical buffer) | 100m | 10% | +52m | +62m | 8 | 9.6m |

**Key bottleneck**: Track narrows from 60m (50 tracks) to 9.6m (8 tracks) over 470m while climbing 52m. This 6:1 compression ratio combined with the steep grade is the primary source of congestion.

### Width Transitions

Track width changes happen gradually at segment boundaries (linear interpolation over ~20-30m) rather than abrupt steps. The narrowing funnels skiers inward and is a major driver of the start congestion.

### Bend Geometry

- **60° bends** (Seg 2, 4): Smooth arcs. The track direction changes by 60° over the segment length.
- **150° left turn** (Seg 5): A sharp switchback. Direction changes 150° over 50m. This is a significant choke point — skiers on the outside of the turn travel further and must slow down.

## Start Configuration

### Corrals

- **10 corrals** stacked front-to-back behind the start line
- Each corral spans the **full track width** (60m) × **50m deep**
- Packing density: **~0.5 skiers/m²** (~1,000 skiers per 3,000m² corral), leaving room between skiers
- **Corral 1** is directly behind the start line (x = -50m to x = 0m)
- **Corral 10** is furthest back (x = -500m to x = -450m)
- Corral 1 has the fastest seeded skiers; Corral 10 the slowest
- Desired speed distribution per corral: faster mean in lower-numbered corrals, with overlap between adjacent corrals

```
  START LINE (x = 0)
  ════════════════════════════════════════════  ← 60m wide
  │  Corral 1  (x = -50m to 0m)    ~1000 skiers  │  fastest
  ├────────────────────────────────────────────┤
  │  Corral 2  (x = -100m to -50m) ~1000 skiers  │
  ├────────────────────────────────────────────┤
  │  Corral 3  (x = -150m to -100m)            │
  ├────────────────────────────────────────────┤
  │  ...                                        │
  ├────────────────────────────────────────────┤
  │  Corral 10 (x = -500m to -450m) ~1000 skiers │  slowest
  ════════════════════════════════════════════
```

Total start zone depth: **500m** behind the start line.

### Mass Start

- **Pre-start**: All skiers packed in their corrals with zero velocity, jostling via repulsion forces
- **t=0 (start signal)**: Self-propulsion activates for all skiers simultaneously
- **Initial dynamics**: Rear corrals are delayed naturally — front corrals block them until space opens up. Even though all skiers "start" at t=0, skiers in Corral 10 won't actually begin moving forward until the wave propagates back (~30-60 seconds delay in practice)

## Visualization

### WebGL Renderer

- Each skier rendered as an instanced point/quad
- Color-coded by group, speed, or density (configurable)
- Track boundaries rendered as line geometry
- Elevation shown via subtle shading on the track surface

### Camera

- Pan and zoom (mouse drag + scroll wheel)
- Follow-mode: camera tracks the leading group or a selected skier
- Minimap showing full 2km with viewport indicator

### UI Controls

- Play / Pause / Reset
- Simulation speed slider (0.25x to 10x)
- Particle count slider (for performance tuning)
- Toggle overlays: density heatmap, velocity vectors, track elevation
- Stats panel: elapsed time, average speed, throughput at checkpoints

## Implementation Phases

### Phase 1 — Minimal Simulation (MVP)

Get particles moving on a flat, straight track with basic interactions.

- [ ] Vite + TypeScript project setup
- [ ] Basic WebGL 2 renderer with instanced point rendering
- [ ] Simple flat rectangular track (no curves, no elevation)
- [ ] Particle system: position, velocity, desired speed
- [ ] Self-propulsion force (drive toward desired speed)
- [ ] Repulsion force between nearby particles
- [ ] Spatial hash grid for neighbor lookup
- [ ] Track boundary enforcement (keep particles on track)
- [ ] Basic UI: play/pause, reset, speed slider
- [ ] Camera: pan and zoom
- [ ] Target: ~1,000 particles running smoothly

### Phase 2 — Scale to 10k+

Optimize for full-field simulation.

- [ ] Move physics to Web Worker
- [ ] SharedArrayBuffer for position data transfer (zero-copy to renderer)
- [ ] Optimize spatial hash grid (typed arrays, no allocations per frame)
- [ ] Tune instanced rendering for 10k+ particles
- [ ] Add particle count slider for performance testing
- [ ] Profile and optimize hot loops
- [ ] Target: 10,000+ particles at 60fps render, 120Hz+ physics

### Phase 3 — Track Geometry

Model the real first 2km of Vasaloppet.

- [ ] Curved track centerline (polyline)
- [ ] Variable track width (wide start area narrowing into course)
- [ ] Elevation profile along centerline
- [ ] Slope-based speed modifier (uphill slows, downhill accelerates)
- [ ] Track direction field (particles orient along local track direction)
- [ ] Visual: render track shape, elevation shading
- [ ] Load track data from JSON configuration

### Phase 4 — Start Mechanics

Model the corral system and mass start.

- [ ] Define corral areas (rectangular zones behind start line)
- [ ] Assign skiers to corrals based on seeding/group
- [ ] Pre-start state: particles packed in corrals, jostling
- [ ] Start signal: release all corrals, self-propulsion activates
- [ ] Bottleneck dynamics as wide start funnels into narrower track
- [ ] Different desired-speed distributions per corral (faster skiers in front corrals)

### Phase 5 — Polish and Analysis

Make it look good and extract insights.

- [ ] Color modes: by group, by current speed, by density
- [ ] Density heatmap overlay
- [ ] Velocity vector overlay (optional)
- [ ] Minimap with viewport indicator
- [ ] Follow-cam mode (track a specific skier or the leaders)
- [ ] Stats panel: elapsed time, average speed, flow rate at checkpoints
- [ ] Record/replay: save simulation state for playback
- [ ] Screenshot/export functionality

## Configuration

All simulation parameters should be adjustable via a config object (and eventually a UI panel):

```typescript
interface SimulationConfig {
  // Particles
  particleCount: number;          // total number of skiers
  particleRadius: number;         // collision/personal space radius (meters)
  desiredSpeedMin: number;         // min desired speed (m/s)
  desiredSpeedMax: number;         // max desired speed (m/s)

  // Forces
  propulsionStrength: number;     // how aggressively particles reach desired speed
  repulsionStrength: number;      // strength of inter-particle repulsion
  repulsionRadius: number;        // range of repulsion force (meters)
  boundaryStrength: number;       // strength of track boundary penalty
  damping: number;                // velocity damping factor

  // Simulation
  physicsTimestep: number;        // fixed dt for physics (seconds)
  simulationSpeed: number;        // time multiplier (1.0 = real-time)

  // Track
  trackData: TrackPoint[];        // centerline + width + elevation
}
```

## File Structure (Planned)

```
vasaloppet/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
├── specs.md
├── src/
│   ├── main.ts                   # entry point, wires everything together
│   ├── config.ts                 # simulation configuration / defaults
│   ├── types.ts                  # shared type definitions
│   ├── physics/
│   │   ├── engine.ts             # physics loop, integration, force application
│   │   ├── spatial-hash.ts       # spatial hash grid for neighbor queries
│   │   ├── forces.ts             # force functions (propulsion, repulsion, boundary)
│   │   ├── track.ts              # track geometry, boundary checks, direction field
│   │   └── worker.ts             # web worker entry point (Phase 2)
│   ├── renderer/
│   │   ├── webgl-renderer.ts     # WebGL 2 setup, instanced rendering
│   │   ├── shaders/
│   │   │   ├── particle.vert     # vertex shader for instanced particles
│   │   │   └── particle.frag     # fragment shader for particles
│   │   ├── camera.ts             # pan/zoom camera
│   │   └── track-renderer.ts     # track boundary / surface rendering
│   ├── ui/
│   │   ├── controls.ts           # play/pause/reset/speed UI
│   │   └── stats.ts              # stats overlay
│   └── data/
│       └── track-first-2km.json  # track centerline, width, elevation data
└── public/
    └── (static assets)
```

## Design Decisions

### Skier Shape: Circles

Skiers are modeled as **circular particles**. At the zoom levels needed to view 10k+ particles, individual shape is not distinguishable. Circles give us simple, fast collision detection (distance check only). If close-up views are added later, we can render oriented visuals on top of circular collision.

### Technique: Classic Only

Vasaloppet is a classic-technique race. This has concrete implications for the simulation:

- **Track structure**: Classic skiing uses groomed tracks (parallel grooves in the snow). The track surface has discrete "lanes" — pairs of grooves spaced ~20-25cm apart, with lane pairs spaced ~1.0-1.5m apart.
- **Movement constraint**: Skiers primarily move forward within their lane. Lateral movement (lane changes) is deliberate and slower — you have to step out of the grooves.
- **Overtaking**: Happens by moving into an adjacent lane or using a wider section of track. This is a major source of congestion at the start.
- **Track width**: Expressed as number of available lanes rather than a continuous width. The start area may have 20+ lanes; the course narrows to 4-6 lanes.

**Phase 1** treats the track as a continuous 2D surface (no discrete lanes). **Phase 3+** may introduce lane structure if the continuous model doesn't produce realistic bottleneck behavior.

### Drafting: Not Modeled

Drafting (aerodynamic benefit from skiing behind someone) is **not included**. The effect is minor in cross-country skiing (~5-10% air resistance reduction) and negligible at the slow, congested speeds of a mass start. This keeps the force model simple. Can be revisited if needed.

### Track Data: User-Described, Manually Encoded

The track geometry for the first 2km is built from the user's description of the course layout and encoded as a JSON file (`src/data/track-first-2km.json`) containing centerline points with width and elevation at each point. See the **Track Plan** section above for the full layout.

The encoding can be refined iteratively as the simulation develops.
