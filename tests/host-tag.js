/* 「房主」「代打」牌子的版面檢查，傳情畫意、超級猜一猜的測試共用（整段送進瀏覽器執行）：
   在頭像正下方，不蓋頭像、名字、骰子，不超出格子 */
module.exports = function (root, m, out) {
  var r = function (e) { return e.getBoundingClientRect(); };
  [].forEach.call(root.querySelectorAll('.host-av'), function (h) {
    var cell = h.parentNode, c = r(cell), last = r(h.querySelector('.avatar')).bottom; if (!c.width) return; if (r(h.querySelector('.avatar')).width < 18) out.push('頭像太小');
    var em = cell.querySelector('em'), av = r(h.querySelector('.avatar')); if (em && Math.min(r(em).right, av.right) - av.left > av.width * 0.35) out.push('名次蓋到頭像 ' + em.textContent);
    [].forEach.call(h.querySelectorAll('.host-tag'), function (t) { var q = r(t); if (q.top < last - 0.5 || q.height < 15) out.push('牌子蓋到上面 ' + t.textContent); last = q.bottom; if (q.left < c.left - 1 || q.right > c.right + 1 || q.bottom > c.bottom + 1) out.push('牌子出格 ' + t.textContent);
      [].forEach.call(cell.querySelectorAll('b,small,em,.dw-die,span:not(.host-av)'), function (e) { var z = r(e); if (z.width && Math.min(z.right, q.right) - Math.max(z.left, q.left) > 1 && Math.min(z.bottom, q.bottom) - Math.max(z.top, q.top) > 1) out.push('牌子蓋到 ' + e.textContent.slice(0, 6)); }); });
  });
  if (/^(room|wait|roll|over)$/.test(m) && !root.querySelector('.host-tag')) out.push('沒有房主牌子');
};
