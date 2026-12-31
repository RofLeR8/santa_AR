/**
 * A cozy illustrated living room shown behind the 3D scene in demo mode
 * (`?mode=demo`). It lets desktop visitors and reviewers experience the full
 * choreography without a camera. In real AR modes this component is not mounted.
 */

const GARLAND_BULBS = 14;

function Tree() {
  const ornaments: Array<[number, number, string, number]> = [
    [98, 112, '#ffd27a', 5],
    [128, 142, '#ff7d7d', 4.5],
    [74, 152, '#9fe3ff', 4.5],
    [112, 178, '#ffd27a', 5.5],
    [152, 186, '#ff9d7a', 4.5],
    [60, 204, '#ff7d7d', 4.5],
    [96, 224, '#9fe3ff', 5],
    [140, 232, '#ffd27a', 5.5],
    [178, 244, '#ff7d7d', 4.5],
    [78, 262, '#ffd27a', 5],
    [122, 276, '#9fe3ff', 5],
    [160, 290, '#ffd27a', 4.5],
    [54, 292, '#ff9d7a', 4.5],
  ];
  return (
    <svg className="demo-room__tree" viewBox="0 0 220 380" aria-hidden="true">
      <defs>
        <linearGradient id="treeGreen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#123c3a" />
          <stop offset="1" stopColor="#061c22" />
        </linearGradient>
        <radialGradient id="ornGlow">
          <stop offset="0" stopColor="#fff" stopOpacity="0.9" />
          <stop offset="0.35" stopColor="#ffd27a" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ffd27a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="112" cy="356" rx="78" ry="14" fill="#050b17" opacity="0.55" />
      <rect x="102" y="330" width="20" height="34" rx="3" fill="#2a170d" />
      <path d="M110 28 C 136 70 150 98 160 122 C 140 118 128 124 110 118 C 150 152 168 186 180 216 C 156 210 140 218 122 214 C 164 250 190 288 204 326 C 148 342 72 342 16 326 C 32 288 58 250 98 214 C 82 218 66 210 42 216 C 54 186 72 152 110 118 C 94 124 80 118 62 122 C 72 98 86 70 110 28 Z" fill="url(#treeGreen)" />
      {/* snow-dusted branch edges */}
      <path d="M110 28 C 96 52 88 70 84 84 C 96 78 104 74 110 70 C 116 74 124 78 136 84 C 132 70 124 52 110 28 Z" fill="#dce9fb" opacity="0.72" />
      <path d="M42 216 C 58 206 78 200 96 198 C 84 206 76 212 72 214 C 80 220 92 218 100 214 Z" fill="#dce9fb" opacity="0.5" />
      <path d="M16 326 C 40 312 66 306 88 304 C 72 312 62 318 58 322 C 74 330 92 324 106 320 Z" fill="#dce9fb" opacity="0.5" />
      {ornaments.map(([cx, cy, color, r], index) => (
        <g key={index}>
          <circle cx={cx} cy={cy} r={r * 2.6} fill={color} opacity="0.16" />
          <circle cx={cx} cy={cy} r={r} fill={color} />
          <circle cx={cx - r * 0.3} cy={cy - r * 0.3} r={r * 0.3} fill="#fff" opacity="0.75" />
        </g>
      ))}
      <circle cx="110" cy="26" r="26" fill="url(#ornGlow)" />
      <path d="M110 8 L113.5 20 L126 22 L116 29 L119 41 L110 34 L101 41 L104 29 L94 22 L106.5 20 Z" fill="#ffd27a" />
    </svg>
  );
}

export function DemoRoom() {
  return (
    <div className="demo-room" aria-hidden="true">
      <div className="demo-room__wall" />
      <div className="demo-room__beam" />

      <div className="demo-room__window">
        <div className="demo-room__sky">
          <span className="demo-room__moon" />
          <span className="demo-room__star demo-room__star--a" />
          <span className="demo-room__star demo-room__star--b" />
          <span className="demo-room__star demo-room__star--c" />
          <span className="demo-room__star demo-room__star--d" />
          <svg viewBox="0 0 200 100" preserveAspectRatio="none">
            <path d="M0 76 C 40 56 80 72 120 60 C 155 50 180 62 200 58 L200 100 L0 100 Z" fill="#0d2142" />
            <path d="M0 84 C 50 72 110 86 160 76 C 180 72 192 76 200 74 L200 100 L0 100 Z" fill="#a9c5ec" opacity="0.82" />
          </svg>
        </div>
        <div className="demo-room__pane demo-room__pane--v" />
        <div className="demo-room__pane demo-room__pane--h" />
        <div className="demo-room__curtain demo-room__curtain--l" />
        <div className="demo-room__curtain demo-room__curtain--r" />
        <div className="demo-room__sill" />
        <div className="demo-room__sill-snow" />
      </div>

      <div className="demo-room__garland">
        {Array.from({ length: GARLAND_BULBS }, (_, index) => {
          const t = index / (GARLAND_BULBS - 1);
          const sag = Math.sin(Math.PI * t);
          const colors = ['#ffd27a', '#ff8d7a', '#9fe3ff', '#ffe9b0'];
          return (
            <span
              key={index}
              className="demo-room__bulb"
              style={{
                left: `${4 + t * 92}%`,
                top: `${18 + sag * 5.5}%`,
                color: colors[index % colors.length],
                animationDelay: `${(index % 5) * 0.45}s`,
              }}
            />
          );
        })}
      </div>

      <div className="demo-room__wreath">
        <span className="demo-room__wreath-ring" />
        <span className="demo-room__wreath-bow" />
      </div>

      <div className="demo-room__fireplace">
        <div className="demo-room__fire-glow" />
        <div className="demo-room__mantel" />
        <div className="demo-room__stocking demo-room__stocking--a" />
        <div className="demo-room__stocking demo-room__stocking--b" />
        <div className="demo-room__stocking demo-room__stocking--c" />
        <div className="demo-room__candle demo-room__candle--a" />
        <div className="demo-room__candle demo-room__candle--b" />
        <div className="demo-room__fireplace-body">
          <div className="demo-room__hearth">
            <div className="demo-room__logs" />
            <div className="demo-room__flame demo-room__flame--a" />
            <div className="demo-room__flame demo-room__flame--b" />
            <div className="demo-room__flame demo-room__flame--c" />
          </div>
        </div>
      </div>

      <Tree />

      <div className="demo-room__floor">
        <div className="demo-room__rug" />
      </div>
      <div className="demo-room__baseboard" />
      <div className="demo-room__vignette" />
    </div>
  );
}
