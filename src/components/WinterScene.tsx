/**
 * Hand-built winter night scene for the landing page: snowy hills, a tiny
 * village with warm windows and snow-laden pines. Everything is vector so it
 * stays crisp on any phone and weighs almost nothing.
 */

interface PineProps {
  x: number;
  y: number;
  scale?: number;
  tone?: 'near' | 'far';
  snow?: string;
}

function Pine({ x, y, scale = 1, tone = 'near', snow = '#e3eeff' }: PineProps) {
  const body = tone === 'near' ? '#07142b' : '#0d2142';
  const bodyLight = tone === 'near' ? '#0c1e3d' : '#153059';
  const snowOpacity = tone === 'near' ? 0.94 : 0.55;
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <rect x="-5" y="-14" width="10" height="18" rx="1.5" fill="#050d1c" />
      {/* bottom tier */}
      <path d="M0 -56 L58 4 L-58 4 Z" fill={bodyLight} />
      <path d="M0 -56 L29 -18 Q16 -11 3 -17 Q-9 -11 -29 -18 Z" fill={snow} opacity={snowOpacity} />
      {/* middle tier */}
      <path d="M0 -102 L45 -34 L-45 -34 Z" fill={body} />
      <path d="M0 -102 L23 -67 Q11 -61 2 -66 Q-8 -60 -23 -67 Z" fill={snow} opacity={snowOpacity} />
      {/* top tier */}
      <path d="M0 -146 L31 -84 L-31 -84 Z" fill={bodyLight} />
      <path d="M0 -146 L17 -114 Q8 -108 2 -112 Q-6 -107 -17 -114 Z" fill={snow} opacity={snowOpacity} />
    </g>
  );
}

interface HouseProps {
  x: number;
  y: number;
  scale?: number;
  dim?: boolean;
  flip?: boolean;
}

function House({ x, y, scale = 1, dim = false, flip = false }: HouseProps) {
  const glow = dim ? 0.3 : 0.62;
  const windowFill = dim ? '#e8b96b' : '#ffd27a';
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}>
      {/* warm glow halo */}
      <ellipse cx="0" cy="-34" rx="86" ry="58" fill="url(#houseGlow)" opacity={glow} />
      {/* chimney */}
      <rect x="22" y="-99" width="12" height="26" fill="#081428" />
      <rect x="20" y="-102" width="16" height="5" rx="2" fill="#e6f0ff" opacity="0.9" />
      {/* body */}
      <rect x="-38" y="-58" width="76" height="60" rx="2" fill="#091830" />
      <rect x="-38" y="-58" width="76" height="4" fill="#061020" />
      {/* snow-covered roof */}
      <path d="M-55 -55 L0 -102 L55 -55 Z" fill="#dbe8fc" />
      <path d="M-55 -55 L0 -102 L55 -55 L47 -55 L0 -94 L-47 -55 Z" fill="#f4f9ff" opacity="0.85" />
      <path d="M-57 -54 L57 -54" stroke="#081428" strokeWidth="5" strokeLinecap="round" />
      {/* attic window */}
      <circle cx="0" cy="-72" r="5.5" fill={windowFill} />
      <path d="M0 -78v12M-6 -72h12" stroke="#091830" strokeWidth="2" />
      {/* lower windows */}
      <g>
        <rect x="-27" y="-44" width="18" height="22" rx="1.5" fill={windowFill} />
        <path d="M-18 -44v22M-27 -33h18" stroke="#091830" strokeWidth="2.2" />
        <rect x="-25" y="-42" width="14" height="18" fill="url(#windowShine)" opacity="0.55" />
      </g>
      <g>
        <rect x="9" y="-44" width="18" height="22" rx="1.5" fill={windowFill} />
        <path d="M18 -44v22M9 -33h18" stroke="#091830" strokeWidth="2.2" />
        <rect x="11" y="-42" width="14" height="18" fill="url(#windowShine)" opacity="0.55" />
      </g>
      {/* snow sill */}
      <rect x="-30" y="-23" width="24" height="3.5" rx="1.7" fill="#eef5ff" />
      <rect x="6" y="-23" width="24" height="3.5" rx="1.7" fill="#eef5ff" />
      {/* door */}
      <rect x="-5" y="-16" width="11" height="18" rx="2" fill="#2a140c" />
      {/* snow drift at the base */}
      <path d="M-60 2 Q-24 -8 0 -2 Q28 -9 60 2 L60 5 L-60 5 Z" fill="#bcd3f3" opacity="0.9" />
    </g>
  );
}

/** Tiny string of festive lights strung between the two main houses. */
function LightGarland() {
  const bulbs: Array<[number, number, string]> = [];
  const x0 = 300;
  const x1 = 522;
  const y0 = 296;
  const sag = 26;
  const colors = ['#ffcf7a', '#ff8a7a', '#9be3ff', '#ffe6a8', '#ffd27a'];
  const count = 11;
  for (let i = 1; i < count; i++) {
    const t = i / count;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + Math.sin(Math.PI * t) * sag;
    bulbs.push([x, y, colors[i % colors.length]]);
  }
  return (
    <g>
      <path
        d={`M${x0} ${y0} Q${(x0 + x1) / 2} ${y0 + sag * 2.1} ${x1} ${y0}`}
        fill="none"
        stroke="#0a1730"
        strokeWidth="1.2"
        opacity="0.7"
      />
      {bulbs.map(([x, y, color], index) => (
        <g key={index}>
          <circle cx={x} cy={y + 5} r="9" fill={color} opacity="0.16" />
          <circle cx={x} cy={y + 5} r="3.4" fill={color} />
          <circle cx={x} cy={y} r="1.5" fill="#0a1730" />
        </g>
      ))}
    </g>
  );
}

export function WinterScene({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 800 420"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="hillFar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#16325c" />
          <stop offset="1" stopColor="#0b1c38" />
        </linearGradient>
        <linearGradient id="hillMid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5f82b8" />
          <stop offset="0.55" stopColor="#33527f" />
          <stop offset="1" stopColor="#1a3257" />
        </linearGradient>
        <linearGradient id="snowFront" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c7dcf8" />
          <stop offset="0.4" stopColor="#8eb0dd" />
          <stop offset="1" stopColor="#4d6f9f" />
        </linearGradient>
        <linearGradient id="snowFore" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e9f2ff" />
          <stop offset="1" stopColor="#9ab9e4" />
        </linearGradient>
        <radialGradient id="houseGlow">
          <stop offset="0" stopColor="#ffb65c" stopOpacity="0.8" />
          <stop offset="0.5" stopColor="#ff9c45" stopOpacity="0.25" />
          <stop offset="1" stopColor="#ff9c45" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="windowShine" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff6dc" stopOpacity="0.9" />
          <stop offset="1" stopColor="#fff6dc" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="villageMist">
          <stop offset="0" stopColor="#ffb266" stopOpacity="0.26" />
          <stop offset="0.6" stopColor="#ffb266" stopOpacity="0.07" />
          <stop offset="1" stopColor="#ffb266" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Distant ridge */}
      <path
        d="M0 262 C 120 222 210 244 320 232 C 430 220 520 196 640 226 C 710 242 760 236 800 224 L800 420 L0 420 Z"
        fill="url(#hillFar)"
      />
      <path
        d="M0 262 C 120 222 210 244 320 232 C 430 220 520 196 640 226 C 710 242 760 236 800 224"
        fill="none"
        stroke="#8fb2e2"
        strokeOpacity="0.32"
        strokeWidth="2"
      />

      {/* Far tree line */}
      <g opacity="0.75">
        <Pine x={200} y={276} scale={0.42} tone="far" />
        <Pine x={332} y={270} scale={0.34} tone="far" />
        <Pine x={412} y={266} scale={0.4} tone="far" />
        <Pine x={452} y={268} scale={0.32} tone="far" />
        <Pine x={486} y={272} scale={0.38} tone="far" />
        <Pine x={520} y={278} scale={0.3} tone="far" />
        <Pine x={610} y={280} scale={0.4} tone="far" />
      </g>

      {/* Middle snowy hill */}
      <path
        d="M0 318 C 130 286 250 312 380 302 C 500 292 620 300 800 286 L800 420 L0 420 Z"
        fill="url(#hillMid)"
      />
      <path
        d="M0 318 C 130 286 250 312 380 302 C 500 292 620 300 800 286"
        fill="none"
        stroke="#d9e8ff"
        strokeOpacity="0.5"
        strokeWidth="2.5"
      />

      {/* Warm village glow */}
      <ellipse cx="400" cy="340" rx="230" ry="80" fill="url(#villageMist)" />

      {/* Village */}
      <g>
        <Pine x={310} y={356} scale={0.62} tone="far" snow="#cfe0fa" />
        <House x={248} y={352} scale={0.92} />
        <House x={366} y={335} scale={0.52} dim flip />
        <House x={466} y={334} scale={0.56} dim />
        <House x={558} y={354} scale={0.86} flip />
        <LightGarland />
        <Pine x={214} y={372} scale={1.02} />
        <Pine x={302} y={368} scale={0.78} snow="#d6e6ff" />
        <Pine x={500} y={370} scale={0.72} />
        <Pine x={606} y={376} scale={1.08} />
      </g>

      {/* Redemption: a winding path of warm light leadings towards the viewer */}
      <path
        d="M398 360 C 392 374 410 384 396 398 C 388 408 410 414 408 424 L438 424 C 428 408 444 396 430 382 C 420 370 430 364 414 356 Z"
        fill="#7fa3d6"
        opacity="0.4"
      />

      {/* Foreground snow drifts */}
      <path
        d="M0 372 C 90 350 170 372 260 384 C 360 398 440 360 540 372 C 640 384 720 362 800 356 L800 420 L0 420 Z"
        fill="url(#snowFront)"
      />
      <path
        d="M0 372 C 90 350 170 372 260 384 C 360 398 440 360 540 372 C 640 384 720 362 800 356"
        fill="none"
        stroke="#f2f8ff"
        strokeOpacity="0.6"
        strokeWidth="3"
      />
      <path
        d="M0 402 C 120 382 230 402 360 408 C 490 414 610 392 800 400 L800 420 L0 420 Z"
        fill="url(#snowFore)"
      />

      {/* Foreground framing pines */}
      <Pine x={150} y={432} scale={0.95} />
      <Pine x={676} y={436} scale={1.0} />
    </svg>
  );
}
