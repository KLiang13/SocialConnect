'use client';

import { useEffect, useRef } from 'react';

const BLOBS = 16;
const frag = `
precision highp float;
uniform vec2 uRes; uniform float uTime; uniform vec3 uBlobs[${BLOBS}];
uniform vec3 uColor; uniform vec3 uLight;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 11.7; a *= .5; } return v; }
void main() {
  vec2 p = (gl_FragCoord.xy / uRes) * 2. - 1.; p.x *= uRes.x / uRes.y;
  vec2 warp = vec2(fbm(p * 1.6 + uTime * .05), fbm(p * 1.6 - uTime * .04 + 5.)) - .5;
  float d = 0.;
  for (int i = 0; i < ${BLOBS}; i++) {
    vec2 q = p - uBlobs[i].xy + warp * .55;
    float r = uBlobs[i].z;
    d += exp(-dot(q, q) / (r * r));
  }
  float wisps = .55 + .9 * fbm(p * 2.6 + warp * 2. + uTime * .03);
  float a = clamp(d * wisps, 0., 1.);
  a = smoothstep(.04, .95, a) * .78;
  vec3 col = mix(uColor, uLight, smoothstep(.2, .9, wisps * d));
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

type Puff = { hx: number; hy: number; x: number; y: number; vx: number; vy: number; r: number; phase: number };

/** WebGL cloud layer: soft teal puffs that drift on their own and get pushed away by the pointer, then spring back. */
export default function Smoke() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let stop = () => {};
    let cancelled = false;
    (async () => {
      const THREE = await import('three');
      if (cancelled) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, premultipliedAlpha: true }); }
      catch { return; } // No WebGL: the CSS gradient behind this layer stays as the fallback.
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      renderer.setClearColor(0x000000, 0);
      el.appendChild(renderer.domElement);
      renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';

      // Resolve a CSS token (it may be var()/oklch) to sRGB by letting a canvas parse it.
      const resolve = (token: string) => {
        const probe = document.createElement('i');
        probe.style.color = `var(${token})`; document.body.appendChild(probe);
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.fillStyle = getComputedStyle(probe).color; probe.remove();
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      };
      const palette = () => {
        const primary = resolve('--color-brand-500');
        const light = primary.clone().lerp(new THREE.Color(document.documentElement.classList.contains('dark-mode') ? 0x0c111d : 0xffffff), .3);
        return { primary, light };
      };
      const colors = palette();
      const uniforms = {
        uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 },
        uBlobs: { value: Array.from({ length: BLOBS }, () => new THREE.Vector3()) },
        uColor: { value: colors.primary }, uLight: { value: colors.light },
      };
      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({ uniforms, fragmentShader: frag, vertexShader: 'void main(){gl_Position=vec4(position,1.);}', transparent: true, depthTest: false })));

      let aspect = 1;
      const puffs: Puff[] = Array.from({ length: BLOBS }, (_, i) => {
        const a = (i * 2.399963) % (Math.PI * 2); // golden angle spreads homes evenly
        const m = Math.sqrt((i + .5) / BLOBS);
        return { hx: Math.cos(a) * m, hy: Math.sin(a) * m * .75, x: 0, y: 0, vx: 0, vy: 0, r: .32 + (i % 4) * .07, phase: i * 1.7 };
      });
      puffs.forEach(p => { p.x = p.hx * 1.4; p.y = p.hy * 1.4; });
      const pointer = { x: 9, y: 9, vx: 0, vy: 0, seen: 0 };

      const resize = () => {
        const w = el.clientWidth || 1, h = el.clientHeight || 1;
        renderer.setSize(w, h, false);
        uniforms.uRes.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
        aspect = w / h;
      };
      const move = (e: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width * 2 - 1) * aspect;
        const y = -((e.clientY - rect.top) / rect.height * 2 - 1);
        pointer.vx = x - pointer.x; pointer.vy = y - pointer.y; pointer.x = x; pointer.y = y; pointer.seen = performance.now();
      };
      const step = (dt: number, t: number) => {
        const reach = .55, idle = performance.now() - pointer.seen > 2500;
        for (const p of puffs) {
          // Spring home plus a slow wander so the cloud keeps floating without input.
          let fx = (p.hx * aspect * .9 - p.x) * 1.6 + Math.sin(t * .35 + p.phase) * .12;
          let fy = (p.hy - p.y) * 1.6 + Math.cos(t * .3 + p.phase * 1.3) * .1;
          if (!idle) {
            const dx = p.x - pointer.x, dy = p.y - pointer.y, d = Math.hypot(dx, dy) + 1e-4;
            if (d < reach + p.r) {
              const k = (1 - d / (reach + p.r)) ** 2;
              fx += (dx / d) * k * 9 + pointer.vx * k * 40; // push away and drag along with the pointer's motion
              fy += (dy / d) * k * 9 + pointer.vy * k * 40;
            }
          }
          p.vx = (p.vx + fx * dt) * Math.pow(.2, dt); // damping keeps the return floaty, not springy
          p.vy = (p.vy + fy * dt) * Math.pow(.2, dt);
          p.x += p.vx * dt; p.y += p.vy * dt;
        }
        pointer.vx *= .85; pointer.vy *= .85;
      };
      const write = () => puffs.forEach((p, i) => uniforms.uBlobs.value[i].set(p.x, p.y, p.r));

      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      let raf = 0, last = performance.now(), time = 0;
      const frame = (now: number) => {
        raf = requestAnimationFrame(frame);
        const dt = Math.min((now - last) / 1000, .05); last = now; time += dt;
        step(dt, time); write(); uniforms.uTime.value = time;
        renderer.render(scene, camera);
      };
      resize();
      if (reduced) { for (let i = 0; i < 60; i++) step(1 / 30, i / 30); write(); renderer.render(scene, camera); }
      else raf = requestAnimationFrame(frame);

      const theme = new MutationObserver(() => {
        const c = palette(); uniforms.uColor.value = c.primary; uniforms.uLight.value = c.light;
        if (reduced) renderer.render(scene, camera);
      });
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
      const onVisible = () => { if (document.hidden) cancelAnimationFrame(raf); else if (!reduced) { last = performance.now(); raf = requestAnimationFrame(frame); } };
      window.addEventListener('resize', resize);
      window.addEventListener('pointermove', move);
      document.addEventListener('visibilitychange', onVisible);
      stop = () => {
        cancelAnimationFrame(raf); theme.disconnect();
        window.removeEventListener('resize', resize); window.removeEventListener('pointermove', move);
        document.removeEventListener('visibilitychange', onVisible);
        renderer.dispose(); renderer.domElement.remove();
      };
    })();
    return () => { cancelled = true; stop(); };
  }, []);

  return <div ref={host} aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-[radial-gradient(60vmax_45vmax_at_8%_0%,var(--color-brand-200),transparent_70%),radial-gradient(50vmax_40vmax_at_100%_100%,var(--color-brand-100),transparent_70%)]" />;
}
