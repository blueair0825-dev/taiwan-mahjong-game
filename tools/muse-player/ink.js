'use strict';
/* 筆畫編解碼與 PNG 渲染。編碼直接用遊戲的 draw-engine.js，不自創格式。
   Muse 給的 strokes 格式：[{ color: 0-8 或 '#rrggbb', width: 0-2 或實際粗細 10/24/54, points: [[x,y],...] }]，座標 0-999。 */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const GAME_DIR = process.env.MUSE_PLAYER_GAME_DIR || process.env.RIN_GAME_DIR || path.join(__dirname, '..', '..');
const D = require(path.join(GAME_DIR, 'draw-engine.js'));

function colorIndex(c) {
  if (Number.isInteger(c) && c >= 0 && c < D.COLORS.length) return c;
  const i = D.COLORS.indexOf(String(c || '').toLowerCase());
  return i >= 0 ? i : 0;
}
function widthIndex(w) {
  if (Number.isInteger(w) && w >= 0 && w < D.WIDTHS.length) return w;
  let best = 1, bd = 1e9;
  D.WIDTHS.forEach((v, i) => { const d = Math.abs(v - Number(w || 24)); if (d < bd) { bd = d; best = i; } });
  return best;
}
/* strokes（Muse 的格式）→ 遊戲 ink [[顏色, 粗細, 座標字串], ...]，並用遊戲 pack() 壓到 INK_MAX 內 */
function strokesToInk(strokes) {
  if (!Array.isArray(strokes) || !strokes.length) throw new Error('strokes 是空的');
  const ink = strokes.map(s => {
    const pts = (s.points || s.pts || []).map(p => [Math.max(0, Math.min(999, Math.round(p[0]))), Math.max(0, Math.min(999, Math.round(p[1])))]);
    if (!pts.length) throw new Error('有一筆沒有 points');
    if (pts.length === 1) pts.push(pts[0].slice()); // 一個點也要能畫（圓點）
    return [colorIndex(s.color), widthIndex(s.width), D.enc(D.thin(pts, 2))];
  });
  const packed = D.pack(ink);
  if (!D.goodInk(packed)) throw new Error('筆畫不符合遊戲格式（goodInk 不過）');
  if (!D.hasInk(packed)) throw new Error('整張只有橡皮擦，交出去會算沒畫');
  return packed;
}
function inkToStrokes(ink) {
  return (ink || []).map(s => ({ color: D.COLORS[s[0]], width: D.WIDTHS[s[1]], points: D.dec(s[2]) }));
}

/* ---------- PNG：自己寫編碼器，不靠外部套件 ---------- */
const CRC_TABLE = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(w, h, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; // 8bit RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (1 + w * 3) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
function hexRgb(hex) { return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]; }
/* ink → PNG 檔。白底、圓頭筆畫，跟遊戲畫布一樣 0-999 正方形。回傳非白像素數（檢查不是空白圖用） */
function renderInkPNG(ink, file, size) {
  size = size || 720;
  const img = Buffer.alloc(size * size * 3, 255), scale = size / 1000;
  for (const s of ink || []) {
    const pts = D.dec(s[2]).map(p => [p[0] * scale, p[1] * scale]);
    const r = Math.max(1, D.WIDTHS[s[1]] * scale / 2), col = hexRgb(D.COLORS[s[0]]);
    const segs = [];
    if (pts.length === 1) segs.push([pts[0], pts[0]]);
    for (let i = 0; i + 1 < pts.length; i++) segs.push([pts[i], pts[i + 1]]);
    for (const [a, b] of segs) {
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r - 1)), x1 = Math.min(size - 1, Math.ceil(Math.max(a[0], b[0]) + r + 1));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r - 1)), y1 = Math.min(size - 1, Math.ceil(Math.max(a[1], b[1]) + r + 1));
      const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        let t = len2 ? ((x - a[0]) * dx + (y - a[1]) * dy) / len2 : 0; t = Math.max(0, Math.min(1, t));
        const px = a[0] + t * dx - x, py = a[1] + t * dy - y, d = Math.sqrt(px * px + py * py);
        if (d > r + 0.5) continue;
        const o = (y * size + x) * 3, alpha = d <= r - 0.5 ? 1 : Math.max(0, r + 0.5 - d);
        for (let k = 0; k < 3; k++) img[o + k] = Math.round(col[k] * alpha + img[o + k] * (1 - alpha));
      }
    }
  }
  let nonWhite = 0;
  for (let i = 0; i < img.length; i += 3) if (img[i] < 245 || img[i + 1] < 245 || img[i + 2] < 245) nonWhite++;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, encodePNG(size, size, img));
  return nonWhite;
}
module.exports = { D, strokesToInk, inkToStrokes, renderInkPNG };
