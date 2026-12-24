// Deterministic repo "card" — a shareable SVG poster derived from the spec.
// Doubles as the image for R2N/NFT metadata so tokens are self-describing.

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed) {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function repoCardSvg(spec, { width = 1200, height = 630 } = {}) {
  const seed = hashSeed(`${spec.id}:${spec.ref}:${spec.tree.fileCount}`);
  const rand = rng(seed);
  const hue = Math.floor(rand() * 360);
  const accent = `hsl(${hue} 90% 62%)`;
  const accent2 = `hsl(${(hue + 68) % 360} 88% 58%)`;
  const cols = 22;
  const rows = 12;
  const cells = [];
  const density = Math.max(0.12, Math.min(0.62, spec.tree.codeFiles / Math.max(1, spec.tree.fileCount)));
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (rand() > density) continue;
      const w = 6 + Math.floor(rand() * 3);
      cells.push(
        `<rect x="${40 + x * 22}" y="${70 + y * 22}" width="${w}" height="${w}" rx="1.5" fill="${rand() > 0.72 ? accent : "#2a3040"}" opacity="${0.35 + rand() * 0.65}"/>`,
      );
    }
  }

  const name = spec.name.length > 26 ? `${spec.name.slice(0, 25)}…` : spec.name;
  const stats = [
    ["runtime", spec.stack.runtime],
    ["files", spec.tree.fileCount],
    ["deps", spec.dependencies.length],
    ["routes", spec.apiSurface.length],
    ["talk", `${spec.talkability}/100`],
  ];

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(spec.fullName)} reverse-engineered card">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#07080b"/><stop offset="1" stop-color="#0d1220"/>
  </linearGradient>
  <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="${accent2}"/>
  </linearGradient>
  <filter id="glow"><feGaussianBlur stdDeviation="18" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<rect width="${width}" height="${height}" fill="url(#bg)"/>
<circle cx="${width - 120}" cy="90" r="150" fill="${accent}" opacity="0.10" filter="url(#glow)"/>
${cells.join("\n")}
<rect x="0" y="${height - 210}" width="${width}" height="210" fill="#06070a" opacity="0.86"/>
<text x="40" y="${height - 150}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="18" letter-spacing="3" fill="${accent}">R2N · GITREVERSE</text>
<text x="40" y="${height - 96}" font-family="ui-sans-serif,system-ui,-apple-system,sans-serif" font-size="58" font-weight="700" letter-spacing="-1.5" fill="#f2f5fa">${esc(name)}</text>
<text x="40" y="${height - 56}" font-family="ui-monospace,monospace" font-size="19" fill="#8b93a7">${esc(spec.fullName)} · ${esc((spec.pushedAt || "").slice(0, 10))} · ${esc(spec.license || "unlicensed")}</text>
${stats
  .map(
    ([k, v], i) =>
      `<text x="${40 + i * 128}" y="${height - 20}" font-family="ui-monospace,monospace" font-size="15" fill="#616a80">${k} <tspan fill="#e9ecf1">${esc(v)}</tspan></text>`,
  )
  .join("\n")}
<rect x="0" y="0" width="${width}" height="6" fill="url(#accent)"/>
</svg>`;
}
