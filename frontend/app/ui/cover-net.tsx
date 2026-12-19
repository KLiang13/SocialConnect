'use client';

import { useEffect, useRef } from 'react';
import {
  BufferAttribute, BufferGeometry, Color, LineBasicMaterial, LineSegments,
  OrthographicCamera, Points, PointsMaterial, Scene, WebGLRenderer,
} from 'three';

type Node = { x: number; y: number; vx: number; vy: number; depth: number; tint: Color };

const PINK = new Color('#ff7ab8');
const VIOLET = new Color('#b6a9ff');

/**
 * Ảnh bìa động: mạng điểm nối với nhau, trôi chậm và bị con trỏ kéo lại gần (WebGL qua three.js).
 * Đặt trong phần tử cha có position relative + overflow hidden; canvas trong suốt nên nền cover-art vẫn hiện phía sau.
 */
export default function CoverNet() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const host = element?.parentElement;
    if (!element || !host) return;

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ canvas: element, alpha: true, antialias: true });
    } catch (error) {
      // Không có WebGL (trình duyệt cũ, GPU bị tắt): giữ nguyên nền gradient tĩnh.
      console.warn('CoverNet: WebGL không khả dụng, dùng ảnh bìa tĩnh.', error);
      return;
    }
    renderer.setClearColor(0x000000, 0);
    const scene = new Scene();
    const camera = new OrthographicCamera(0, 1, 1, 0, -10, 10);
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    let width = 1; let height = 1; let link = 150;
    let nodes: Node[] = [];
    // Con trỏ là một nút thật ở cuối mảng: các điểm gần nó được nối vào nó.
    const cursor = { x: -9999, y: -9999, active: false };
    let lines: LineSegments; let dots: Points;
    let linePos: Float32Array; let lineCol: Float32Array; let dotPos: Float32Array;

    function build() {
      if (lines) { scene.remove(lines, dots); lines.geometry.dispose(); dots.geometry.dispose(); }
      const count = Math.min(110, Math.max(36, Math.round((width * height) / 9000)));
      link = Math.min(190, Math.max(110, Math.min(width, height) * 0.32));
      nodes = Array.from({ length: count }, (_, index) => {
        const angle = Math.random() * Math.PI * 2;
        const speed = 8 + Math.random() * 22;
        return {
          x: Math.random() * width, y: Math.random() * height,
          vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          depth: 0.45 + Math.random() * 0.55, tint: index % 3 === 0 ? VIOLET : PINK,
        };
      });
      const maxPairs = (count * (count + 1)) / 2;
      linePos = new Float32Array(maxPairs * 6);
      lineCol = new Float32Array(maxPairs * 6);
      const lineGeometry = new BufferGeometry();
      lineGeometry.setAttribute('position', new BufferAttribute(linePos, 3).setUsage(35048));
      lineGeometry.setAttribute('color', new BufferAttribute(lineCol, 3).setUsage(35048));
      lines = new LineSegments(lineGeometry, new LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: false }));
      lines.frustumCulled = false;
      dotPos = new Float32Array(count * 3);
      const dotGeometry = new BufferGeometry();
      dotGeometry.setAttribute('position', new BufferAttribute(dotPos, 3).setUsage(35048));
      dots = new Points(dotGeometry, new PointsMaterial({ color: 0xffffff, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.9, depthTest: false }));
      dots.frustumCulled = false;
      scene.add(lines, dots);
    }

    function resize() {
      const rect = host!.getBoundingClientRect();
      width = Math.max(1, rect.width); height = Math.max(1, rect.height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(width, height, false);
      camera.left = 0; camera.right = width; camera.top = height; camera.bottom = 0;
      camera.updateProjectionMatrix();
      build();
      frame(0);
    }

    function frame(dt: number) {
      for (const node of nodes) {
        if (cursor.active) {
          const dx = cursor.x - node.x; const dy = cursor.y - node.y;
          const distance = Math.hypot(dx, dy);
          if (distance < 190 && distance > 1) { node.vx += (dx / distance) * 40 * dt; node.vy += (dy / distance) * 40 * dt; }
        }
        // Giữ tốc độ trôi ổn định: kéo nhẹ về tốc độ nền để điểm không bị hút đứng yên quanh con trỏ.
        const speed = Math.hypot(node.vx, node.vy);
        if (speed > 34) { node.vx *= 34 / speed; node.vy *= 34 / speed; }
        node.x += node.vx * dt; node.y += node.vy * dt;
        if (node.x < 0 || node.x > width) { node.vx *= -1; node.x = Math.min(width, Math.max(0, node.x)); }
        if (node.y < 0 || node.y > height) { node.vy *= -1; node.y = Math.min(height, Math.max(0, node.y)); }
      }
      let segment = 0;
      const total = nodes.length;
      const at = (index: number) => index < total ? nodes[index] : { x: cursor.x, y: cursor.y, depth: 1, tint: VIOLET };
      const upper = cursor.active ? total + 1 : total;
      for (let i = 0; i < upper; i++) {
        const a = at(i);
        if (i < total) { dotPos[i * 3] = a.x; dotPos[i * 3 + 1] = a.y; dotPos[i * 3 + 2] = 0; }
        for (let j = i + 1; j < upper; j++) {
          const b = at(j);
          const reach = j === total ? link * 1.25 : link;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d >= reach) continue;
          const fade = (1 - d / reach) * (j === total ? 1 : Math.min(a.depth, b.depth));
          const o = segment * 6;
          linePos[o] = a.x; linePos[o + 1] = a.y; linePos[o + 2] = 0;
          linePos[o + 3] = b.x; linePos[o + 4] = b.y; linePos[o + 5] = 0;
          lineCol[o] = a.tint.r * fade; lineCol[o + 1] = a.tint.g * fade; lineCol[o + 2] = a.tint.b * fade;
          lineCol[o + 3] = b.tint.r * fade; lineCol[o + 4] = b.tint.g * fade; lineCol[o + 5] = b.tint.b * fade;
          segment++;
        }
      }
      lines.geometry.setDrawRange(0, segment * 2);
      (lines.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
      (lines.geometry.getAttribute('color') as BufferAttribute).needsUpdate = true;
      (dots.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
      renderer.render(scene, camera);
    }

    let raf = 0; let last = 0; let visible = true;
    function tick(now: number) {
      raf = 0;
      if (!visible || document.hidden || reduceMotion.matches) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      frame(dt);
      raf = requestAnimationFrame(tick);
    }
    function start() {
      if (raf || !visible || document.hidden || reduceMotion.matches) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }

    const move = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      cursor.x = event.clientX - rect.left; cursor.y = rect.height - (event.clientY - rect.top); cursor.active = true;
      if (reduceMotion.matches) frame(0);
    };
    const leave = () => { cursor.active = false; if (reduceMotion.matches) frame(0); };
    const observer = new ResizeObserver(resize);
    const visibility = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? true; start(); });
    const onHidden = () => start();
    const onMotion = () => { if (reduceMotion.matches) frame(0); else start(); };

    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    document.addEventListener('visibilitychange', onHidden);
    reduceMotion.addEventListener('change', onMotion);
    observer.observe(host); visibility.observe(host);
    resize(); start();

    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
      document.removeEventListener('visibilitychange', onHidden);
      reduceMotion.removeEventListener('change', onMotion);
      observer.disconnect(); visibility.disconnect();
      lines.geometry.dispose(); dots.geometry.dispose();
      (lines.material as LineBasicMaterial).dispose(); (dots.material as PointsMaterial).dispose();
      renderer.dispose(); renderer.forceContextLoss();
    };
  }, []);

  return <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />;
}
