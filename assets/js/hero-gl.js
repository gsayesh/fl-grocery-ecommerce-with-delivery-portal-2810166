/* Notun Haat — hero: the produce photograph on a WebGL plane. A slow light sweep and a cursor-led parallax give the still
   image depth. The <img> under the canvas is the poster: no WebGL, small screens or reduced motion simply keep the photo. */
(function () {
  'use strict';
  const canvas = document.getElementById('gl'), hero = document.getElementById('hero');
  if (!canvas || matchMedia('(prefers-reduced-motion: reduce)').matches || innerWidth < 768) return;
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) return;
  const VS = 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
  const FS = `precision mediump float;varying vec2 v;uniform sampler2D t;uniform vec2 m,res,img;uniform float time;
    void main(){
      vec2 s=vec2(res.x/res.y,1.),i=vec2(img.x/img.y,1.);                       // object-fit: cover
      vec2 sc=s.x>i.x?vec2(1.,i.x/s.x):vec2(s.x/i.x,1.);
      vec2 uv=(v-.5)*sc*.94+.5; uv.y=1.-uv.y;
      float d=distance(v,m*.5+.5);
      uv+=m*vec2(-.012,.012)*(1.2-v.x);                                          // parallax, stronger away from the headline
      uv+=.0025*vec2(sin(uv.y*18.+time*.7),cos(uv.x*16.+time*.6))*smoothstep(.2,1.,v.x);   // a breath of movement on the produce
      vec3 c=texture2D(t,uv).rgb;
      float sweep=smoothstep(.35,0.,abs(v.x+v.y*.35-mod(time*.09,2.2)+.4));     // slow light sweep
      c+=c*sweep*.22; c+=c*smoothstep(.45,0.,d)*.16;                             // the cursor carries a soft light
      gl_FragColor=vec4(c,1.);}`;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = n => gl.getUniformLocation(prog, n), mouse = [0, 0], aim = [0, 0];
  const img = new Image();
  img.onload = () => {
    try {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);   // throws on file:// in some browsers: the poster stays
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } catch (e) { return; }
    gl.uniform2f(U('img'), img.naturalWidth, img.naturalHeight);
    let visible = true, shown = false;
    new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(hero);
    const size = () => { const r = canvas.getBoundingClientRect(), k = Math.min(devicePixelRatio || 1, 1.5); canvas.width = r.width * k; canvas.height = r.height * k; gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(U('res'), canvas.width, canvas.height); };
    size(); addEventListener('resize', size);
    hero.addEventListener('pointermove', e => { const r = hero.getBoundingClientRect(); aim[0] = (e.clientX - r.left) / r.width * 2 - 1; aim[1] = 1 - (e.clientY - r.top) / r.height * 2; });
    hero.addEventListener('pointerleave', () => { aim[0] = aim[1] = 0; });
    (function frame(t) {
      requestAnimationFrame(frame);
      if (!visible || document.hidden) return;
      mouse[0] += (aim[0] - mouse[0]) * .05; mouse[1] += (aim[1] - mouse[1]) * .05;
      gl.uniform2f(U('m'), mouse[0], mouse[1]); gl.uniform1f(U('time'), t / 1000);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!shown) { shown = true; canvas.classList.add('on'); }
    })(0);
  };
  img.src = hero.querySelector('.media img').currentSrc || hero.querySelector('.media img').src;
})();
