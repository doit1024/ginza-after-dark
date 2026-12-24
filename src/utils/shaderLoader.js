// Zero-dependency GLSL ES 3.00 shader loader with #include resolution

const textCache = new Map();

async function fetchText(url) {
  if (textCache.has(url)) return textCache.get(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch shader: ${url} (${res.status})`);
  const txt = await res.text();
  textCache.set(url, txt);
  return txt;
}

function resolvePath(baseUrl, relPath) {
  const idx = baseUrl.lastIndexOf('/');
  const dir = idx >= 0 ? baseUrl.slice(0, idx + 1) : '';
  return dir + relPath;
}

export async function loadShaderSource(url, seen = new Set()) {
  if (seen.has(url)) return '';
  seen.add(url);
  const raw = await fetchText(url);
  const lines = raw.split('\n');
  const out = [];

  for (const line of lines) {
    const m = line.match(/^\s*#include\s+"([^"]+)"\s*$/);
    if (m) {
      const incUrl = resolvePath(url, m[1]);
      const incSrc = await loadShaderSource(incUrl, seen);
      out.push(`// --- begin include ${m[1]} ---`);
      out.push(incSrc);
      out.push(`// --- end include ${m[1]} ---`);
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

export function compileShader(gl, type, source, label = 'shader') {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    const numbered = source
      .split('\n')
      .map((l, idx) => `${String(idx + 1).padStart(4, ' ')}: ${l}`)
      .join('\n');
    console.error(`[GLSL Compile Error: ${label}]\n${log}\n${numbered}`);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error (${label}): ${log}`);
  }
  return shader;
}

export async function createProgramFromFiles(gl, vertUrl, fragUrl, label = 'program') {
  const [vertSrc, fragSrc] = await Promise.all([
    loadShaderSource(vertUrl),
    loadShaderSource(fragUrl),
  ]);
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc, `${label}.vert`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc, `${label}.frag`);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`Program link error (${label}): ${log}`);
  }
  return prog;
}
