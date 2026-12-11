/** Efectos de la home demo (/demo-home), hechos a mano sin dependencias.
 *  Técnicas copiadas de Magic UI / Aceternity: blur-fade, word reveal, number ticker,
 *  shimmer button, border beam, spotlight card, marquee y un hero con shader WebGL. */
import React, { useEffect, useRef, useState } from 'react';

export const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** true la primera vez que el elemento entra en viewport (y se queda en true). */
export function useInView<T extends Element>(margin = '0px 0px -10% 0px') {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || inView) return;
    if (reducedMotion() || !('IntersectionObserver' in window)) { setInView(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setInView(true); io.disconnect(); } }, { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [inView, margin]);
  return [ref, inView] as const;
}

/** Blur-fade (Magic UI): sube + quita blur al entrar. */
export function Reveal({ children, delay = 0, className = '', as: Tag = 'div' }: { key?: React.Key; children: React.ReactNode; delay?: number; className?: string; as?: React.ElementType }) {
  const [ref, inView] = useInView<HTMLDivElement>();
  return (
    <Tag ref={ref} className={`hd-reveal ${inView ? 'is-in' : ''} ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </Tag>
  );
}

/** Staggered word reveal: cada palabra sube desde una máscara. */
export function WordReveal({ text, className = '', italic = [] as string[], start = 0 }: { text: string; className?: string; italic?: string[]; start?: number }) {
  const [ref, inView] = useInView<HTMLSpanElement>('0px');
  return (
    <span ref={ref} className={className}>
      <span className="sr-only">{text}</span>
      {text.split(' ').map((w, i, arr) => (
        <span key={i} aria-hidden="true" className="inline-block overflow-hidden align-bottom pb-[0.12em] -mb-[0.12em]">
          <span
            className={`hd-word inline-block ${inView ? 'is-in' : ''} ${italic.includes(w) ? 'italic font-extralight' : ''}`}
            style={{ transitionDelay: `${start + i * 70}ms` }}
          >
            {w}{i < arr.length - 1 ? '\u00a0' : ''}
          </span>
        </span>
      ))}
    </span>
  );
}

/** Number ticker (Magic UI): cuenta hasta `value` con easing al entrar en viewport. */
export function NumberTicker({ value, prefix = '', suffix = '' }: { value: number; prefix?: string; suffix?: string }) {
  const [ref, inView] = useInView<HTMLSpanElement>();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!inView) return;
    if (reducedMotion()) { setN(value); return; }
    let raf = 0;
    const t0 = performance.now(), dur = 1600;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      setN(Math.round(value * (1 - Math.pow(1 - p, 4))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [inView, value]);
  return <span ref={ref} className="tabular-nums"><span aria-hidden="true">{prefix}{n}{suffix}</span><span className="sr-only">{prefix}{value}{suffix}</span></span>;
}

/** Spotlight card (Aceternity): un halo radial sigue al ratón. Solo cambia variables CSS. */
export function Spotlight({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
  };
  return <div onPointerMove={onMove} className={`hd-spot ${className}`}>{children}</div>;
}

/** Border beam (Magic UI): un destello recorre el borde. Poner dentro de un padre `relative`. */
export const BorderBeam = ({ delay = 0 }: { delay?: number }) => (
  <span aria-hidden="true" className="hd-beam" style={{ animationDelay: `${delay}s` }} />
);

/** Marquee CSS infinito (contenido duplicado, la copia aria-hidden). */
export function Marquee({ children, speed = 40 }: { children: React.ReactNode; speed?: number }) {
  return (
    <div className="hd-marquee group">
      {[0, 1].map((k) => (
        <div key={k} aria-hidden={k === 1 || undefined} inert={k === 1 || undefined} className="hd-marquee__track" style={{ animationDuration: `${speed}s` }}>
          {children}
        </div>
      ))}
    </div>
  );
}

const FRAG = `precision mediump float;
uniform vec2 r; uniform float t;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p*=2.02;a*=.5;}return v;}
void main(){vec2 uv=gl_FragCoord.xy/r;vec2 p=uv*vec2(r.x/r.y,1.)*1.6;
 float q=fbm(p+vec2(t*.08,t*.05));float w=fbm(p+q*1.8+vec2(-t*.065,t*.1));
 vec3 noir=vec3(.157,.086,.012),cafe=vec3(.247,.137,.02),gold=vec3(.78,.55,.30),almond=vec3(.953,.898,.847);
 vec3 c=mix(noir,cafe,smoothstep(.2,.8,q));c=mix(c,gold,smoothstep(.45,.9,w)*.7);
 c=mix(c,almond,smoothstep(.75,1.05,w)*.35*uv.y);
 c*=.75+.35*smoothstep(0.,1.,uv.y);gl_FragColor=vec4(c,1.);}`;

/** Fondo aurora con shader WebGL (estilo Scrolltide). Pausado fuera de pantalla / pestaña oculta,
 *  congelado en 1 frame con reduced-motion. Si no hay WebGL queda el gradiente CSS del padre. */
export function AuroraCanvas({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const gl = cv?.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
    if (!cv || !gl) return;
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram()!;
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return;
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const uR = gl.getUniformLocation(pr, 'r'), uT = gl.getUniformLocation(pr, 't');
    // Resolución reducida a propósito: el ruido es suave y así cuesta poco en móvil.
    let raf = 0, visible = true;
    const t0 = performance.now();
    const draw = (now: number) => {
      gl.uniform2f(uR, cv.width, cv.height); gl.uniform1f(uT, (now - t0) / 1000 + 20);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (visible && !reducedMotion() && !document.hidden) raf = requestAnimationFrame(draw);
    };
    const start = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
    // Cambiar cv.width borra el canvas: redibujar siempre (con reduced-motion no hay bucle).
    const resize = () => { const s = 0.5; cv.width = Math.max(1, cv.clientWidth * s); cv.height = Math.max(1, cv.clientHeight * s); gl.viewport(0, 0, cv.width, cv.height); start(); };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(cv);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); });
    io.observe(cv);
    const onVis = () => { if (!document.hidden && visible) start(); };
    document.addEventListener('visibilitychange', onVis);
    start();
    return () => { cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className={className} />;
}

/** CSS de los efectos (scoped con prefijo hd-, para no tocar index.css). */
export const DEMO_CSS = `
.hd-reveal{opacity:0;transform:translateY(24px);filter:blur(8px);transition:opacity .9s cubic-bezier(.16,1,.3,1),transform .9s cubic-bezier(.16,1,.3,1),filter .9s cubic-bezier(.16,1,.3,1)}
.hd-reveal.is-in{opacity:1;transform:none;filter:none}
.hd-fade{animation:hd-fade .6s ease-out both}
@keyframes hd-fade{from{opacity:.01}}
.hd-word{transform:translateY(110%);transition:transform 1s cubic-bezier(.16,1,.3,1)}
.hd-word.is-in{transform:none}
.hd-shimmer{position:relative;overflow:hidden;isolation:isolate}
.hd-shimmer::after{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(110deg,transparent 35%,rgba(255,255,255,.55) 50%,transparent 65%);transform:translateX(-100%);animation:hd-shine 3.2s ease-in-out infinite}
@keyframes hd-shine{0%,40%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
.hd-spot{position:relative;isolation:isolate}
.hd-spot::before{content:"";position:absolute;inset:0;z-index:2;pointer-events:none;border-radius:inherit;opacity:0;transition:opacity .4s;background:radial-gradient(420px circle at var(--mx,50%) var(--my,50%),rgba(243,229,216,.28),transparent 45%)}
.hd-spot:hover::before{opacity:1}
.hd-beam{position:absolute;inset:0;z-index:3;pointer-events:none;border-radius:inherit;padding:1.5px;overflow:hidden;
 -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude}
.hd-beam::before{content:"";position:absolute;left:50%;top:50%;width:200%;aspect-ratio:1;translate:-50% -50%;
 background:conic-gradient(from 0deg,transparent 0 78%,rgba(243,229,216,.95) 88%,#c98c4d 94%,transparent 100%);animation:hd-spin 6s linear infinite;animation-delay:inherit}
@keyframes hd-spin{to{transform:rotate(1turn)}}
.hd-marquee{display:flex;overflow:hidden;-webkit-mask-image:linear-gradient(90deg,transparent,#000 10%,#000 90%,transparent);mask-image:linear-gradient(90deg,transparent,#000 10%,#000 90%,transparent)}
.hd-marquee__track{display:flex;flex-shrink:0;align-items:center;gap:3.5rem;padding-right:3.5rem;animation:hd-marquee linear infinite}
.hd-marquee:hover .hd-marquee__track{animation-play-state:paused}
@keyframes hd-marquee{to{transform:translateX(-100%)}}
.hd-dots{background-image:radial-gradient(rgba(63,35,5,.16) 1px,transparent 1px);background-size:22px 22px}
.hd-noscroll::-webkit-scrollbar{display:none}.hd-noscroll{scrollbar-width:none}
@media (prefers-reduced-motion:reduce){
 .hd-reveal,.hd-word{opacity:1;transform:none;filter:none;transition:none}
 .hd-shimmer::after,.hd-beam::before,.hd-marquee__track,.hd-fade{animation:none}
 .hd-marquee__track+.hd-marquee__track{display:none}
}`;
