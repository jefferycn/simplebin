// STL 网页预览：解析二进制/ASCII STL，用 WebGL 画出来。
// 拖动旋转，双指/滚轮缩放，双击复位。不依赖外部库，文件不离开本机/NAS。

function parseSTL(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength >= 84) {
    const count = view.getUint32(80, true);
    if (84 + count * 50 === buffer.byteLength) return parseBinarySTL(view, count);
  }
  return parseASCIISTL(buffer);
}

function parseBinarySTL(view, count) {
  const positions = new Float32Array(count * 9);
  const normals = new Float32Array(count * 9);
  let offset = 84;
  for (let i = 0; i < count; i++) {
    const base = i * 9;
    // 跳过文件里存的法线（常为 0 或不准），按顶点现算，着色更稳。
    for (let v = 0; v < 3; v++) {
      positions[base + v * 3] = view.getFloat32(offset + 12 + v * 12, true);
      positions[base + v * 3 + 1] = view.getFloat32(offset + 16 + v * 12, true);
      positions[base + v * 3 + 2] = view.getFloat32(offset + 20 + v * 12, true);
    }
    writeFaceNormal(positions, normals, base);
    offset += 50;
  }
  return finishGeometry(positions, normals);
}

function parseASCIISTL(buffer) {
  const text = new TextDecoder('utf-8').decode(buffer);
  const nums = [];
  const re = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    nums.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (!nums.length || nums.length % 9 !== 0) throw new Error('STL 解析失败');
  const positions = new Float32Array(nums);
  const normals = new Float32Array(positions.length);
  for (let base = 0; base < positions.length; base += 9) writeFaceNormal(positions, normals, base);
  return finishGeometry(positions, normals);
}

function writeFaceNormal(positions, normals, base) {
  const ax = positions[base], ay = positions[base + 1], az = positions[base + 2];
  const bx = positions[base + 3], by = positions[base + 4], bz = positions[base + 5];
  const cx = positions[base + 6], cy = positions[base + 7], cz = positions[base + 8];
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len > 0) { nx /= len; ny /= len; nz /= len; } else { nx = 0; ny = 0; nz = 1; }
  for (let v = 0; v < 3; v++) {
    normals[base + v * 3] = nx;
    normals[base + v * 3 + 1] = ny;
    normals[base + v * 3 + 2] = nz;
  }
}

function finishGeometry(positions, normals) {
  if (!positions.length) throw new Error('STL 里没有三角面');
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  let radius = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const d = Math.hypot(positions[i] - center[0], positions[i + 1] - center[1], positions[i + 2] - center[2]);
    if (d > radius) radius = d;
  }
  return { positions, normals, center, radius: radius || 1, triangles: positions.length / 9 };
}

function matMul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

function rotX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
}

function rotY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
}

function translate(x, y, z) {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
}

function scale(s) {
  return new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]);
}

function normalMat3(m) {
  return new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);
}

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('着色器编译失败');
  return sh;
}

function mountSTL(canvas, url) {
  if (!canvas || canvas.dataset.stlMounted) return;
  canvas.dataset.stlMounted = '1';
  fetch(url, { credentials: 'same-origin' })
    .then(res => {
      if (!res.ok) throw new Error('请求失败：' + res.status);
      return res.arrayBuffer();
    })
    .then(buffer => startSTL(canvas, parseSTL(buffer)))
    .catch(() => {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'STL 预览加载失败，请下载查看。';
      canvas.replaceWith(p);
    });
}

function startSTL(canvas, geom) {
  const gl = canvas.getContext('webgl', { antialias: true }) || canvas.getContext('experimental-webgl');
  if (!gl) throw new Error('浏览器不支持 WebGL');

  const vs = compileShader(gl, gl.VERTEX_SHADER,
    'attribute vec3 aPos; attribute vec3 aNormal; uniform mat4 uMVP; uniform mat3 uNormalMat; varying vec3 vNormal;' +
    'void main(){ vNormal = uNormalMat * aNormal; gl_Position = uMVP * vec4(aPos, 1.0); }');
  const fs = compileShader(gl, gl.FRAGMENT_SHADER,
    'precision mediump float; varying vec3 vNormal;' +
    'void main(){ vec3 n = normalize(vNormal); vec3 l = normalize(vec3(0.4, 0.7, 0.8));' +
    'float d = max(dot(n, l), 0.0); vec3 base = vec3(0.35, 0.55, 0.85);' +
    'gl_FragColor = vec4(base * (0.35 + 0.65 * d), 1.0); }');
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('着色器链接失败');
  gl.useProgram(prog);

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, geom.positions, gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

  const norBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, norBuf);
  gl.bufferData(gl.ARRAY_BUFFER, geom.normals, gl.STATIC_DRAW);
  const aNormal = gl.getAttribLocation(prog, 'aNormal');
  gl.enableVertexAttribArray(aNormal);
  gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 0, 0);

  const uMVP = gl.getUniformLocation(prog, 'uMVP');
  const uNormalMat = gl.getUniformLocation(prog, 'uNormalMat');
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);

  let yaw = -0.7, pitch = 0.5, dist = 3.4;
  let pending = false;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 300;
    const h = canvas.clientHeight || 300;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function draw() {
    pending = false;
    const aspect = (canvas.width || 1) / (canvas.height || 1);
    const rot = matMul(rotX(pitch), rotY(yaw));
    let mvp = perspective(0.7, aspect, 0.1, 100);
    mvp = matMul(mvp, translate(0, 0, -dist));
    mvp = matMul(mvp, rot);
    mvp = matMul(mvp, scale(1 / geom.radius));
    mvp = matMul(mvp, translate(-geom.center[0], -geom.center[1], -geom.center[2]));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(uMVP, false, mvp);
    gl.uniformMatrix3fv(uNormalMat, false, normalMat3(rot));
    gl.drawArrays(gl.TRIANGLES, 0, geom.positions.length / 3);
  }

  function requestDraw() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(draw);
  }

  const pointers = new Map();
  let pinchStart = 0, distStart = dist;
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const pts = [...pointers.values()];
      pinchStart = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      distStart = dist;
    }
  });
  canvas.addEventListener('pointermove', e => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      yaw += (e.clientX - prev.x) * 0.01;
      pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - prev.y) * 0.01));
    } else if (pointers.size === 2 && pinchStart > 0) {
      const pts = [...pointers.values()];
      const now = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (now > 0) dist = Math.max(1.8, Math.min(10, distStart * pinchStart / now));
    }
    requestDraw();
  });
  const endPointer = e => { pointers.delete(e.pointerId); pinchStart = 0; };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    dist = Math.max(1.8, Math.min(10, dist * Math.exp(e.deltaY * 0.001)));
    requestDraw();
  }, { passive: false });
  canvas.addEventListener('dblclick', () => { yaw = -0.7; pitch = 0.5; dist = 3.4; requestDraw(); });
  window.addEventListener('resize', () => { resize(); requestDraw(); });

  resize();
  requestDraw();
}

function initSTLCanvases() {
  document.querySelectorAll('canvas[data-stl-src]').forEach(c => mountSTL(c, c.dataset.stlSrc));
}

const stlRoot = typeof window !== 'undefined' ? window : globalThis;
stlRoot.SimpleBinSTL = { mount: mountSTL, parseSTL };
if (typeof module !== 'undefined' && module.exports) module.exports = { parseSTL };
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSTLCanvases);
  else initSTLCanvases();
}
