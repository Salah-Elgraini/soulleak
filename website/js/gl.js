// What every 3D scene on this page needs. No library.
window.InkGL = {
  // Builds one shader program and looks up its uniforms. Throws when the graphics card refuses it.
  program(gl, vs, fs, names) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + src); gl.compileShader(s); gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'a');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'shader');
    return { p, u: Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)])) };
  },
  // Any CSS color as three numbers from 0 to 1.
  rgb(color) {
    const c = this.paint = this.paint || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    c.fillStyle = color; c.fillRect(0, 0, 1, 1);
    return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255);
  },
  // A slow computer gets a softer picture rather than a slower one. soften() runs each time the quality drops.
  pace(quality, lowest) {
    let slow = 0;
    return {
      get quality() { return quality; },
      check(dt, soften) {
        slow = dt > 0.04 ? slow + 1 : Math.max(0, slow - 1);
        if (slow > 40 && quality > lowest) { quality *= 0.75; slow = 0; soften(); }
      }
    };
  }
};
