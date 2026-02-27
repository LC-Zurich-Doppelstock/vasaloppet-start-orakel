import type { ParticleSystem } from '../types';
import { Camera } from './camera';
import { Track } from '../physics/track';

// ============================================================
// Shader sources
// ============================================================

const PARTICLE_VERT = `#version 300 es
precision highp float;

// Per-vertex (unit quad)
in vec2 a_quadPos;

// Per-instance (particle data)
in vec2 a_position;
in vec2 a_velocity;

uniform mat4 u_viewProj;
uniform float u_pointSize;  // world-space radius

out vec2 v_localPos;
out float v_speed;

void main() {
  // Compute speed for coloring
  v_speed = length(a_velocity);
  v_localPos = a_quadPos;

  // Billboard quad in world space
  vec2 worldPos = a_position + a_quadPos * u_pointSize;
  gl_Position = u_viewProj * vec4(worldPos, 0.0, 1.0);
}
`;

const PARTICLE_FRAG = `#version 300 es
precision highp float;

in vec2 v_localPos;
in float v_speed;

out vec4 fragColor;

void main() {
  // Circular particle: discard outside radius
  float dist = length(v_localPos);
  if (dist > 1.0) discard;

  // Smooth edge
  float alpha = 1.0 - smoothstep(0.7, 1.0, dist);

  // Color by speed: blue (slow) -> green (medium) -> red (fast)
  float t = clamp(v_speed / 8.0, 0.0, 1.0);
  vec3 color;
  if (t < 0.5) {
    color = mix(vec3(0.2, 0.4, 0.9), vec3(0.2, 0.8, 0.3), t * 2.0);
  } else {
    color = mix(vec3(0.2, 0.8, 0.3), vec3(0.9, 0.2, 0.2), (t - 0.5) * 2.0);
  }

  fragColor = vec4(color, alpha * 0.85);
}
`;

const TRACK_VERT = `#version 300 es
precision highp float;

in vec2 a_position;
uniform mat4 u_viewProj;

void main() {
  gl_Position = u_viewProj * vec4(a_position, 0.0, 1.0);
}
`;

const TRACK_FRAG = `#version 300 es
precision highp float;

uniform vec4 u_color;
out vec4 fragColor;

void main() {
  fragColor = u_color;
}
`;

// Track surface with elevation shading
const TRACK_SURFACE_VERT = `#version 300 es
precision highp float;

in vec2 a_position;
in float a_elevation;

uniform mat4 u_viewProj;

out float v_elevation;

void main() {
  v_elevation = a_elevation;
  gl_Position = u_viewProj * vec4(a_position, 0.0, 1.0);
}
`;

const TRACK_SURFACE_FRAG = `#version 300 es
precision highp float;

in float v_elevation;

out vec4 fragColor;

void main() {
  // Darker base color, gets slightly lighter with elevation
  float t = clamp(v_elevation / 60.0, 0.0, 1.0);
  vec3 color = mix(vec3(0.15, 0.17, 0.22), vec3(0.22, 0.25, 0.32), t);
  fragColor = vec4(color, 0.8);
}
`;

// ============================================================
// Helper: compile shaders and link program
// ============================================================

function createShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compilation failed: ${info}`);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
): WebGLProgram {
  const vert = createShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = createShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const program = gl.createProgram();
  if (!program) throw new Error('Failed to create program');
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program);
    throw new Error(`Program link failed: ${info}`);
  }
  return program;
}

// ============================================================
// WebGL Renderer
// ============================================================

export class WebGLRenderer {
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;

  // Particle rendering
  private particleProgram: WebGLProgram;
  private particleVAO: WebGLVertexArrayObject;
  private quadVBO: WebGLBuffer;
  private positionVBO: WebGLBuffer;
  private velocityVBO: WebGLBuffer;
  private particleUniforms: {
    viewProj: WebGLUniformLocation;
    pointSize: WebGLUniformLocation;
  };

  // Track outline rendering
  private trackProgram: WebGLProgram;
  private trackVAO: WebGLVertexArrayObject;
  private trackVBO: WebGLBuffer;
  private trackVertexCount: number = 0;
  private trackUniforms: {
    viewProj: WebGLUniformLocation;
    color: WebGLUniformLocation;
  };

  // Track surface rendering (filled polygon with elevation shading)
  private surfaceProgram: WebGLProgram;
  private surfaceVAO: WebGLVertexArrayObject;
  private surfaceVBO: WebGLBuffer;
  private surfaceVertexCount: number = 0;
  private surfaceUniforms: {
    viewProj: WebGLUniformLocation;
  };

  // Start line rendering
  private startLineVAO: WebGLVertexArrayObject;
  private startLineVBO: WebGLBuffer;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
    });
    if (!gl) throw new Error('WebGL 2 not supported');
    this.gl = gl;

    // Setup GL state
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0.08, 0.08, 0.14, 1.0);

    // --- Particle program setup ---
    this.particleProgram = createProgram(gl, PARTICLE_VERT, PARTICLE_FRAG);
    this.particleUniforms = {
      viewProj: gl.getUniformLocation(this.particleProgram, 'u_viewProj')!,
      pointSize: gl.getUniformLocation(this.particleProgram, 'u_pointSize')!,
    };

    // Unit quad (two triangles forming a [-1,1] square)
    const quadData = new Float32Array([
      -1, -1,   1, -1,   1, 1,
      -1, -1,   1, 1,   -1, 1,
    ]);

    this.particleVAO = gl.createVertexArray()!;
    gl.bindVertexArray(this.particleVAO);

    // Quad VBO (per-vertex)
    this.quadVBO = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVBO);
    gl.bufferData(gl.ARRAY_BUFFER, quadData, gl.STATIC_DRAW);
    const aQuadPos = gl.getAttribLocation(this.particleProgram, 'a_quadPos');
    gl.enableVertexAttribArray(aQuadPos);
    gl.vertexAttribPointer(aQuadPos, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(aQuadPos, 0); // per vertex

    // Position VBO (per-instance)
    this.positionVBO = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionVBO);
    const aPosition = gl.getAttribLocation(this.particleProgram, 'a_position');
    gl.enableVertexAttribArray(aPosition);
    gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(aPosition, 1); // per instance

    // Velocity VBO (per-instance)
    this.velocityVBO = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.velocityVBO);
    const aVelocity = gl.getAttribLocation(this.particleProgram, 'a_velocity');
    gl.enableVertexAttribArray(aVelocity);
    gl.vertexAttribPointer(aVelocity, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(aVelocity, 1); // per instance

    gl.bindVertexArray(null);

    // --- Track outline program setup ---
    this.trackProgram = createProgram(gl, TRACK_VERT, TRACK_FRAG);
    this.trackUniforms = {
      viewProj: gl.getUniformLocation(this.trackProgram, 'u_viewProj')!,
      color: gl.getUniformLocation(this.trackProgram, 'u_color')!,
    };

    this.trackVAO = gl.createVertexArray()!;
    gl.bindVertexArray(this.trackVAO);
    this.trackVBO = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.trackVBO);
    const aTrackPos = gl.getAttribLocation(this.trackProgram, 'a_position');
    gl.enableVertexAttribArray(aTrackPos);
    gl.vertexAttribPointer(aTrackPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // --- Track surface program setup ---
    this.surfaceProgram = createProgram(gl, TRACK_SURFACE_VERT, TRACK_SURFACE_FRAG);
    this.surfaceUniforms = {
      viewProj: gl.getUniformLocation(this.surfaceProgram, 'u_viewProj')!,
    };

    this.surfaceVAO = gl.createVertexArray()!;
    gl.bindVertexArray(this.surfaceVAO);
    this.surfaceVBO = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.surfaceVBO);
    // Interleaved: x, y, elevation (3 floats per vertex)
    const aSurfPos = gl.getAttribLocation(this.surfaceProgram, 'a_position');
    gl.enableVertexAttribArray(aSurfPos);
    gl.vertexAttribPointer(aSurfPos, 2, gl.FLOAT, false, 12, 0);
    const aSurfElev = gl.getAttribLocation(this.surfaceProgram, 'a_elevation');
    gl.enableVertexAttribArray(aSurfElev);
    gl.vertexAttribPointer(aSurfElev, 1, gl.FLOAT, false, 12, 8);
    gl.bindVertexArray(null);

    // Start line VAO (reuses track program)
    this.startLineVAO = gl.createVertexArray()!;
    gl.bindVertexArray(this.startLineVAO);
    this.startLineVBO = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.startLineVBO);
    const aStartPos = gl.getAttribLocation(this.trackProgram, 'a_position');
    gl.enableVertexAttribArray(aStartPos);
    gl.vertexAttribPointer(aStartPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  /**
   * Upload track geometry (boundaries, surface, start line).
   */
  setTrack(track: Track): void {
    const gl = this.gl;

    // --- Track outline ---
    // Left boundary forward, then right boundary backward (closed loop)
    const outline = track.getBoundaryPoints();
    const outlineData = new Float32Array((outline.length + 1) * 2);
    for (let i = 0; i < outline.length; i++) {
      outlineData[i * 2] = outline[i].x;
      outlineData[i * 2 + 1] = outline[i].y;
    }
    // Close the loop
    outlineData[outline.length * 2] = outline[0].x;
    outlineData[outline.length * 2 + 1] = outline[0].y;
    this.trackVertexCount = outline.length + 1;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.trackVBO);
    gl.bufferData(gl.ARRAY_BUFFER, outlineData, gl.STATIC_DRAW);

    // --- Track surface (triangle strip between left and right boundaries) ---
    // For each centerline point, we have a left and right boundary point
    // Create a triangle strip: L0, R0, L1, R1, L2, R2, ...
    const n = track.n;
    const surfaceData = new Float32Array(n * 2 * 3); // 2 verts per point, 3 floats per vert (x, y, elev)
    for (let i = 0; i < n; i++) {
      const li = track.leftBoundary[i];
      const ri = track.rightBoundary[i];
      const elev = track.celev[i];

      // Left vertex
      surfaceData[i * 6]     = li.x;
      surfaceData[i * 6 + 1] = li.y;
      surfaceData[i * 6 + 2] = elev;
      // Right vertex
      surfaceData[i * 6 + 3] = ri.x;
      surfaceData[i * 6 + 4] = ri.y;
      surfaceData[i * 6 + 5] = elev;
    }
    this.surfaceVertexCount = n * 2;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.surfaceVBO);
    gl.bufferData(gl.ARRAY_BUFFER, surfaceData, gl.STATIC_DRAW);

    // --- Start line ---
    const startLine = track.getStartLinePoints();
    const startLineData = new Float32Array([
      startLine.left.x, startLine.left.y,
      startLine.right.x, startLine.right.y,
    ]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.startLineVBO);
    gl.bufferData(gl.ARRAY_BUFFER, startLineData, gl.STATIC_DRAW);
  }

  /**
   * Resize the canvas to match its display size.
   */
  resize(): boolean {
    const canvas = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const displayW = Math.floor(canvas.clientWidth * dpr);
    const displayH = Math.floor(canvas.clientHeight * dpr);

    if (canvas.width !== displayW || canvas.height !== displayH) {
      canvas.width = displayW;
      canvas.height = displayH;
      this.gl.viewport(0, 0, displayW, displayH);
      return true;
    }
    return false;
  }

  /**
   * Render a frame.
   */
  render(particles: ParticleSystem, camera: Camera): void {
    const gl = this.gl;

    this.resize();
    camera.setCanvasSize(this.canvas.width, this.canvas.height);

    gl.clear(gl.COLOR_BUFFER_BIT);

    const vpMatrix = camera.getViewProjectionMatrix();

    // --- Draw track surface (filled) ---
    if (this.surfaceVertexCount > 0) {
      gl.useProgram(this.surfaceProgram);
      gl.uniformMatrix4fv(this.surfaceUniforms.viewProj, false, vpMatrix);
      gl.bindVertexArray(this.surfaceVAO);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, this.surfaceVertexCount);
    }

    // --- Draw track outline ---
    gl.useProgram(this.trackProgram);
    gl.uniformMatrix4fv(this.trackUniforms.viewProj, false, vpMatrix);

    gl.uniform4f(this.trackUniforms.color, 0.4, 0.45, 0.5, 0.7);
    gl.bindVertexArray(this.trackVAO);
    gl.lineWidth(1.0);
    gl.drawArrays(gl.LINE_STRIP, 0, this.trackVertexCount);

    // --- Draw start line ---
    gl.uniform4f(this.trackUniforms.color, 0.9, 0.9, 0.2, 0.8);
    gl.bindVertexArray(this.startLineVAO);
    gl.lineWidth(1.0);
    gl.drawArrays(gl.LINES, 0, 2);

    // --- Draw particles ---
    gl.useProgram(this.particleProgram);
    gl.uniformMatrix4fv(this.particleUniforms.viewProj, false, vpMatrix);
    gl.uniform1f(this.particleUniforms.pointSize, 0.5); // world-space radius

    // Upload particle positions
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionVBO);
    gl.bufferData(gl.ARRAY_BUFFER, particles.positions, gl.DYNAMIC_DRAW);

    // Upload particle velocities
    gl.bindBuffer(gl.ARRAY_BUFFER, this.velocityVBO);
    gl.bufferData(gl.ARRAY_BUFFER, particles.velocities, gl.DYNAMIC_DRAW);

    // Draw instanced quads
    gl.bindVertexArray(this.particleVAO);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, particles.count);
    gl.bindVertexArray(null);
  }

  /**
   * Clean up WebGL resources.
   */
  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.particleProgram);
    gl.deleteProgram(this.trackProgram);
    gl.deleteProgram(this.surfaceProgram);
    gl.deleteVertexArray(this.particleVAO);
    gl.deleteVertexArray(this.trackVAO);
    gl.deleteVertexArray(this.surfaceVAO);
    gl.deleteVertexArray(this.startLineVAO);
    gl.deleteBuffer(this.quadVBO);
    gl.deleteBuffer(this.positionVBO);
    gl.deleteBuffer(this.velocityVBO);
    gl.deleteBuffer(this.trackVBO);
    gl.deleteBuffer(this.surfaceVBO);
    gl.deleteBuffer(this.startLineVBO);
  }
}
