// The work context diagram: the system in the middle, every party that interacts
// with it around it, and an arrow from the party that starts each interaction.
// A party named "System" is the system.

const W = 800, H = 460;
const CX = W / 2, CY = H / 2;
const SYS_W = 160, SYS_H = 64;
const NODE_W = 120, NODE_H = 36;
const RX = 285, RY = 165;
const MAX_PARTIES = 40;

const isSystemName = (name: string) => name.toLowerCase() === 'system';

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function edgePoint(fromX: number, fromY: number, toX: number, toY: number, isSystemBox: boolean): [number, number] {
  const dx = toX - fromX;
  const dy = toY - fromY;
  if (dx === 0 && dy === 0) return [fromX, fromY];
  const [w, h] = isSystemBox ? [SYS_W / 2, SYS_H / 2] : [NODE_W / 2 + 4, NODE_H / 2 + 4];
  const t = Math.min(w / Math.abs(dx || 0.001), h / Math.abs(dy || 0.001));
  return [fromX + dx * t, fromY + dy * t];
}

// null when no party other than the system is named.
export function contextDiagramSvg(interactions: { from: string; to: string }[], systemLabel: string): { svg: string; width: number; height: number } | null {
  const pairs = interactions.map(i => ({ from: i.from.trim(), to: i.to.trim() }));
  const parties = [...new Set(pairs.flatMap(p => [p.from, p.to]).filter(n => n && !isSystemName(n)))].slice(0, MAX_PARTIES);
  if (parties.length === 0) return null;

  const positions = new Map(parties.map((name, i) => {
    const angle = (i / parties.length) * 2 * Math.PI - Math.PI / 2;
    return [name, { x: CX + RX * Math.cos(angle), y: CY + RY * Math.sin(angle) }];
  }));
  const at = (name: string) => (isSystemName(name) ? { x: CX, y: CY } : positions.get(name));

  const unique = [...new Set(pairs.filter(p => p.from && p.to).map(p => `${p.from}\u0000${p.to}`))];
  const arrows = unique.map(key => {
    const [from, to] = key.split('\u0000') as [string, string];
    const fromPos = at(from);
    const toPos = at(to);
    if (!fromPos || !toPos) return '';
    if (from === to) {
      const topY = fromPos.y - (isSystemName(from) ? SYS_H / 2 : NODE_H / 2);
      const loopH = 48, loopW = 28;
      const d = `M ${fromPos.x - loopW / 2},${topY} C ${fromPos.x - loopW},${topY - loopH} ${fromPos.x + loopW},${topY - loopH} ${fromPos.x + loopW / 2},${topY}`;
      return `<path d="${d}" fill="none" stroke="#1a5276" stroke-width="1.5" marker-end="url(#ctx-arrow)"/>`;
    }
    const [x1, y1] = edgePoint(fromPos.x, fromPos.y, toPos.x, toPos.y, isSystemName(from));
    const [x2, y2] = edgePoint(toPos.x, toPos.y, fromPos.x, fromPos.y, isSystemName(to));
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#1a5276" stroke-width="1.5" marker-end="url(#ctx-arrow)"/>`;
  }).join('');

  const boxes = [...positions].map(([name, pos]) => {
    const label = name.length > 16 ? `${name.slice(0, 15)}…` : name;
    return `<g transform="translate(${pos.x},${pos.y})">` +
      `<rect x="${-NODE_W / 2}" y="${-NODE_H / 2}" width="${NODE_W}" height="${NODE_H}" rx="5" fill="#eaf2f8" stroke="#1a5276" stroke-width="1.5"/>` +
      `<text text-anchor="middle" dominant-baseline="middle" font-family="Arial, sans-serif" font-size="10" fill="#1a5276" font-weight="600">${esc(label)}</text></g>`;
  }).join('');

  const sysLabel = systemLabel.length > 20 ? `${systemLabel.slice(0, 19)}…` : systemLabel;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">` +
    `<rect width="${W}" height="${H}" fill="white"/>` +
    '<defs><marker id="ctx-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L0,6 L8,3 z" fill="#1a5276"/></marker></defs>' +
    arrows +
    `<rect x="${CX - SYS_W / 2}" y="${CY - SYS_H / 2}" width="${SYS_W}" height="${SYS_H}" rx="8" fill="#1a5276"/>` +
    `<text x="${CX}" y="${CY - 8}" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" fill="white" font-weight="700">${esc(sysLabel)}</text>` +
    `<text x="${CX}" y="${CY + 10}" text-anchor="middle" font-family="Arial, sans-serif" font-size="9" fill="white" fill-opacity="0.6">[System Boundary]</text>` +
    boxes +
    '</svg>';
  return { svg, width: W, height: H };
}