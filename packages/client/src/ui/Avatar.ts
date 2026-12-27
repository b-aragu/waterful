const PALETTES = [
  ['#ff477e', '#ff9e7d', '#fff0f5'],
  ['#0ea5e9', '#38bdf8', '#e0f2fe'],
  ['#10b981', '#6ee7b7', '#ecfdf5'],
  ['#f59e0b', '#fcd34d', '#fffbeb'],
  ['#8b5cf6', '#c4b5fd', '#f5f3ff'],
  ['#ec4899', '#f9a8d4', '#fdf2f8'],
  ['#06b6d4', '#67e8f9', '#ecfeff'],
  ['#ef4444', '#fca5a5', '#fef2f2'],
];

/**
 * Generates a deterministic retro arcade SVG avatar badge from an avatarSeed.
 */
export function renderAvatarSvg(seed: number, size = 44): string {
  const s = Math.abs(Math.floor(seed)) || 1;
  const [c1, c2, fg] = PALETTES[s % PALETTES.length];
  const pattern = s % 4;
  const ringR = 12 + (s % 4);
  const cx = 24;
  const cy = 24;
  const gradId = `av-${s}-${size}`;

  const eyes =
    pattern === 0
      ? `<circle cx="19" cy="21" r="2.2" fill="${fg}"/><circle cx="29" cy="21" r="2.2" fill="${fg}"/><path d="M18 28q6 5 12 0" stroke="${fg}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`
      : pattern === 1
      ? `<rect x="16" y="19" width="5" height="4" rx="2" fill="${fg}"/><rect x="27" y="19" width="5" height="4" rx="2" fill="${fg}"/><path d="M19 29h10" stroke="${fg}" stroke-width="2.4" stroke-linecap="round"/>`
      : pattern === 2
      ? `<circle cx="19" cy="22" r="2.4" fill="${fg}"/><path d="M26 22l6-2" stroke="${fg}" stroke-width="2.4" stroke-linecap="round"/><path d="M18 28q6 4 12 1" stroke="${fg}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`
      : `<circle cx="24" cy="24" r="${ringR * 0.52}" fill="none" stroke="${fg}" stroke-width="4.5"/><circle cx="24" cy="14" r="2" fill="${fg}" opacity="0.85"/>`;

  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c2}"/>
        <stop offset="100%" stop-color="${c1}"/>
      </linearGradient>
    </defs>
    <circle cx="${cx}" cy="${cy}" r="22" fill="url(#${gradId})" stroke="rgba(255,255,255,0.65)" stroke-width="2.5"/>
    <ellipse cx="18" cy="12" rx="7" ry="3.2" fill="rgba(255,255,255,0.35)" transform="rotate(-18 18 12)"/>
    ${eyes}
  </svg>`;
}
