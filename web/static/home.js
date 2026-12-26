// 首页：最新条目无限滚动 + 粘贴按钮。
// 点卡片标题行（类型图标 + 时间）进详情页；点其他处复制
// （文本/链接复制全文，图片/文件复制下载链接），
// 点图片缩略图打开查看器；左滑卡片露出删除按钮。
// 手动输入文本与文件上传已移到 /new（new.js）。

let recentItems = [];

initTopbar();

// ---------- 最近条目：无限滚动（同 ReceiptBin v2.1） ----------
// 每页 10 条，往下滚快到底时自动加载下一页，直到全部拉完。
// 加载动画与结束标记用 .show 类控制显示，不要用 hidden 属性——
// .loadmore 的 display:flex 会盖掉 hidden。
const RECENT_PER_PAGE = 10;
// 用 offset 而不是页码：首页左滑删掉一条后，下一页起点跟着少一条，不会跳过条目。
let recentOffset = 0, recentTotal = -1, recentLoading = false, recentDone = false;
// 世代号：粘贴保存刷新时 +1，飞行中的旧请求回包后发现世代变了就作废，
// 避免旧的一页追加到已清空的列表里；recentNeedsRefresh 保证刷新不丢。
let recentGen = 0, recentNeedsRefresh = false;

async function loadRecent() {
  if (recentLoading || recentDone) return;
  recentLoading = true;
  const gen = recentGen;
  const offset = recentOffset;
  const list = document.getElementById('recentList');
  const spin = document.getElementById('recentSpin');
  spin.classList.add('show');
  let data;
  try {
    data = await api('/api/v1/items?offset=' + offset + '&per_page=' + RECENT_PER_PAGE + '&sort=newest');
  } catch (e) {
    spin.classList.remove('show');
    recentLoading = false;
    if (offset === 0) list.innerHTML = '<p class="muted">加载失败：' + esc(e.message) + '</p>';
    else toast(e.message);
    if (recentNeedsRefresh) { recentNeedsRefresh = false; loadRecent(); }
    return;
  }
  if (gen !== recentGen) {
    spin.classList.remove('show');
    recentLoading = false;
    if (recentNeedsRefresh) { recentNeedsRefresh = false; loadRecent(); }
    return;
  }
  recentTotal = data.total;
  const items = data.items || [];
  recentOffset = offset + items.length;
  // 滚动期间别处新增条目会让 offset 窗口重叠，去重避免同一张卡出现两次。
  const known = new Set(recentItems.map(i => i.id));
  const fresh = items.filter(it => !known.has(it.id));
  recentItems.push(...fresh);
  if (offset === 0 && items.length === 0) {
    list.innerHTML = '<p class="muted">还没有任何条目，点右下角的按钮粘贴第一条吧。</p>';
  } else {
    if (offset === 0) list.innerHTML = '';
    list.insertAdjacentHTML('beforeend', fresh.map(cardHTML).join(''));
    bindNewCards(fresh);
  }
  spin.classList.remove('show');
  recentLoading = false;
  if (items.length < RECENT_PER_PAGE || recentOffset >= recentTotal) {
    recentDone = true;
    if (recentTotal > 0) document.getElementById('recentEnd').classList.add('show');
  }
}

// 给新加载的一批卡片绑点击，并提前取回超长文本的全文存内存里，
// 点卡片时直接同步复制，不用现取丢手势（只有超长文本才多一次请求）。
function bindNewCards(items) {
  items.forEach(it => {
    if ((it.type === 'text' || it.type === 'link') && !it.body) {
      api('/api/v1/items/' + it.id).then(full => { it.body = full.body; }).catch(() => {});
    }
  });
  document.getElementById('recentList').querySelectorAll('.swipe-wrap:not([data-bound])').forEach(wrap => {
    wrap.dataset.bound = '1';
    const card = wrap.querySelector('.latest-card');
    const it = recentItems.find(i => i.id === wrap.dataset.id);
    card.addEventListener('click', e => onCardClick(e, it, wrap));
    bindSwipeDelete(wrap, card, it);
  });
}

new IntersectionObserver(entries => {
  if (entries[0].isIntersecting) loadRecent();
}, { rootMargin: '200px' }).observe(document.getElementById('recentSentinel'));
loadRecent();

// 粘贴保存后刷新：回到第一页重新拉
function refreshRecent() {
  recentGen++;
  recentOffset = 0;
  recentTotal = -1;
  openSwipeWrap = null;
  recentDone = false;
  recentItems = [];
  document.getElementById('recentEnd').classList.remove('show');
  document.getElementById('recentList').innerHTML = '<p class="muted">加载中…</p>';
  if (recentLoading) { recentNeedsRefresh = true; return; }
  loadRecent();
}

function cardHTML(it) {
  let html = '<div class="muted card-title">' + typeIcon(it.type) + ' ' + typeLabel(it.type) +
    ' · ' + fmtTime(it.created_at) + '</div>';
  if (it.shared_from_username) {
    html += '<div class="row-from">来自 ' + esc(it.shared_from_username) + ' 的分享</div>';
  }
  if (it.type === 'text' || it.type === 'link') {
    html += '<p class="snippet">' + esc(it.snippet || it.body || '') + '</p>';
  } else if (it.type === 'image') {
    html += '<img class="thumb" src="/api/v1/items/' + it.id + '/blob" alt="' + esc(it.title) + '">';
    html += '<p class="snippet">' + esc(it.filename) + ' · ' + fmtSize(it.size) + '</p>';
  } else {
    // 预览在上、文件名和大小在下，和图片卡（缩略图在上、文件名在下）一致
    if (it.snippet) html += '<p class="snippet">' + esc(it.snippet) + '</p>';
    html += '<p class="snippet">' + esc(it.filename) + ' · ' + fmtSize(it.size) + '</p>';
  }
  return '<div class="swipe-wrap" data-id="' + it.id + '">' +
    '<button class="swipe-delete" type="button" aria-label="删除这条">删除</button>' +
    '<div class="latest-card clickable" data-id="' + it.id + '">' + html + '</div></div>';
}

// 点卡片：点标题行进详情页，点其他处复制
// （文本/链接复制全文，图片/文件复制下载链接）；
// 图片点缩略图才打开查看器。左滑露删除时点卡片只收回，不触发原动作。
async function onCardClick(e, it, wrap) {
  if (wrap.dataset.suppressClick) {
    delete wrap.dataset.suppressClick;
    return;
  }
  if (wrap.classList.contains('open')) {
    closeSwipe(wrap);
    return;
  }
  try {
    if (e.target.closest('.card-title')) {
      location.href = '/item/' + it.id;
      return;
    }
    if (it.type === 'image' && e.target.closest('img.thumb')) {
      if (window.SimpleBinViewer) window.SimpleBinViewer.openById(it.id);
      return;
    }
    await copyItem(it); // 超长文本 body 不在列表里时现取全文
  } catch (err) { toast(err.message); }
}

// ---------- 左滑删除 ----------
// iOS 列表的习惯手势：左滑露出红色删除按钮，再点删除；不全滑直接删，
// 避免误触。同一时间只开一张；竖向滑动仍是正常滚动。
const SWIPE_DELETE_WIDTH = 88;
let openSwipeWrap = null;

function setSwipeX(wrap, x) {
  wrap.style.setProperty('--swipe-x', x + 'px');
  wrap.classList.toggle('revealed', x < 0);
}

function closeSwipe(wrap) {
  if (!wrap) return;
  wrap.classList.remove('open');
  setSwipeX(wrap, 0);
  if (openSwipeWrap === wrap) openSwipeWrap = null;
}

function openSwipe(wrap) {
  if (openSwipeWrap && openSwipeWrap !== wrap) closeSwipe(openSwipeWrap);
  wrap.classList.add('open');
  setSwipeX(wrap, -SWIPE_DELETE_WIDTH);
  openSwipeWrap = wrap;
}

function bindSwipeDelete(wrap, card, it) {
  const delBtn = wrap.querySelector('.swipe-delete');
  delBtn.addEventListener('click', async e => {
    e.stopPropagation();
    if (recentLoading) { toast('加载中，稍后再删'); return; }
    delBtn.disabled = true;
    try {
      await deleteItem(it.id);
    } catch (err) {
      delBtn.disabled = false;
      toast(err.message);
      return;
    }
    recentItems = recentItems.filter(i => i.id !== it.id);
    recentOffset = Math.max(0, recentOffset - 1);
    if (recentTotal > 0) recentTotal--;
    if (openSwipeWrap === wrap) openSwipeWrap = null;
    wrap.style.height = wrap.offsetHeight + 'px';
    requestAnimationFrame(() => wrap.classList.add('deleting'));
    setTimeout(() => {
      wrap.remove();
      if (!recentItems.length && recentTotal === 0) {
        document.getElementById('recentList').innerHTML =
          '<p class="muted">还没有任何条目，点右下角的按钮粘贴第一条吧。</p>';
        document.getElementById('recentEnd').classList.remove('show');
        recentDone = true;
      } else if (!recentItems.length) {
        // 已加载的删完了但后面还有：接着拉下一批，不要误报为空。
        document.getElementById('recentList').innerHTML = '';
        recentDone = false;
        loadRecent();
      }
    }, 230);
  });

  let pointerId = null, startX = 0, startY = 0, baseX = 0, axis = '', lastX = 0, lastT = 0, velocity = 0;
  card.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (openSwipeWrap && openSwipeWrap !== wrap) closeSwipe(openSwipeWrap);
    pointerId = e.pointerId;
    startX = lastX = e.clientX;
    startY = e.clientY;
    lastT = performance.now();
    velocity = 0;
    axis = '';
    baseX = wrap.classList.contains('open') ? -SWIPE_DELETE_WIDTH : 0;
  });
  card.addEventListener('pointermove', e => {
    if (e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!axis && Math.hypot(dx, dy) > 8) axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (axis !== 'x') return;
    e.preventDefault();
    try { card.setPointerCapture(e.pointerId); } catch { /* Safari 旧版可能不支持 */ }
    const now = performance.now();
    if (now > lastT) velocity = (e.clientX - lastX) / (now - lastT);
    lastX = e.clientX;
    lastT = now;
    let x = baseX + dx;
    if (x < -SWIPE_DELETE_WIDTH) x = -SWIPE_DELETE_WIDTH + (x + SWIPE_DELETE_WIDTH) * 0.25;
    x = Math.max(-104, Math.min(0, x));
    wrap.classList.add('dragging');
    setSwipeX(wrap, x);
  });
  const endSwipe = e => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    wrap.classList.remove('dragging');
    if (axis !== 'x') return;
    wrap.dataset.suppressClick = '1';
    setTimeout(() => { delete wrap.dataset.suppressClick; }, 350);
    const x = parseFloat(wrap.style.getPropertyValue('--swipe-x')) || 0;
    if (x < -SWIPE_DELETE_WIDTH / 2 || (velocity < -0.45 && x < -20)) openSwipe(wrap);
    else closeSwipe(wrap);
  };
  card.addEventListener('pointerup', endSwipe);
  card.addEventListener('pointercancel', endSwipe);
}

// 保存文本（防重复提交：一次只跑一个保存）
let saving = false;
async function saveTextContent(text) {
  if (!text.trim()) { toast('内容不能为空'); return; }
  if (saving) return;
  saving = true;
  try {
    await api('/api/v1/items', { method: 'POST', body: JSON.stringify({ text }) });
    toast('已保存');
    refreshRecent();
  } catch (e) { toast(e.message); }
  finally { saving = false; }
}

// 粘贴：直接读系统剪贴板，读到就保存。
// iOS Safari 的坑：首次弹“允许粘贴”时，用户点了允许，当次 readText 照样失败，
// 授权只对后续调用生效——所以失败时自动重试一次，用户不用再点一回。
// 读不到时提示去新建页手动粘贴。
async function doPaste() {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch (e) {
    try {
      await new Promise(r => setTimeout(r, 120));
      text = await navigator.clipboard.readText();
    } catch (e2) {
      toast('读不到剪贴板，请到新建页手动粘贴');
      return;
    }
  }
  if (text && text.trim()) { saveTextContent(text); return; }
  toast('剪贴板里没有文本');
}

// 粘贴按钮保持普通 button + click：touchstart 里 preventDefault 会吃掉手势，
// readText 直接失败（2026-11-14 实测）。点 bin 图标弹出的 Paste/Speak 菜单
// CSS 拦不住，用户已接受，不用再折腾；粘贴面板（大窗口）试过，要点 3 次
// 还影响体验，用户明确要求取消，不要再提。
document.getElementById('pasteSaveBtn').addEventListener('click', () => doPaste());
