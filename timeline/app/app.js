// 通鑑網頁層 App 功能；僅由 TONGJIAN_APP=1 的正式版載入。
(function () {
  'use strict';
  var KEY = 'tongjian:fav';
  var favorites = [];
  var enabled = false;
  var onlyFavorites = false;
  var detailFiles = window.tongjianDetailFiles || {};
  var catalog = null;
  var buttons = new Map();

  function readFavorites() {
    try {
      localStorage.setItem('tongjian:fav:probe', '1');
      localStorage.removeItem('tongjian:fav:probe');
      var value = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(value)) throw new Error('收藏格式不正確');
      favorites = value.filter(function (id) { return typeof id === 'string'; });
      enabled = true;
    } catch (error) {
      enabled = false;
      favorites = [];
      hideFavorites();
    }
  }

  function hideFavorites() {
    document.querySelectorAll('.tj-favorite,.tj-favorite-entry,.tj-favorite-empty').forEach(function (el) {
      el.hidden = true;
    });
    onlyFavorites = false;
    window.tongjianFavoritesOnly = false;
    window.tongjianFavoriteFilter = null;
    if (window.tongjianSearch) window.tongjianSearch.run();
  }

  function detailURL(id) {
    var slug = detailFiles[id] || (catalog && catalog[id] && catalog[id].slug);
    return slug ? new URL('d/' + encodeURIComponent(slug) + '.html', location.href).href : null;
  }

  function loadCatalog() {
    if (catalog) return Promise.resolve(catalog);
    return fetch('app/catalog.json').then(function (response) {
      if (!response.ok) throw new Error('收藏索引載入失敗');
      return response.json();
    }).then(function (value) { catalog = value; sendFavoritesToWorker(); refresh(); return catalog; })
      .catch(function () { return null; });
  }

  function renderList() {
    var holder = document.querySelector('.tj-favorite-results');
    if (!holder) return;
    holder.replaceChildren();
    holder.hidden = !onlyFavorites;
    var original = document.getElementById('search-list');
    if (original) original.hidden = onlyFavorites && !!catalog;
    if (!onlyFavorites || !catalog) return;
    var title = document.createElement('p');
    title.textContent = favorites.length ? '我的收藏 ' + favorites.length + ' 則' : '還沒有收藏。看到想留著讀的卡片，按「收藏」就會出現在這裡。';
    holder.appendChild(title);
    var list = document.createElement('ul');
    favorites.forEach(function (id) {
      var row = catalog[id];
      if (!row) return;
      var li = document.createElement('li');
      var link = document.createElement('a');
      link.href = row.page + '#' + (row.slug ? 'd-' : '') + encodeURIComponent(id);
      link.textContent = row.name;
      li.appendChild(link);
      list.appendChild(li);
    });
    holder.appendChild(list);
  }

  function sendFavoritesToWorker() {
    if (!enabled || !navigator.serviceWorker) return;
    var urls = {};
    favorites.forEach(function (id) { var url = detailURL(id); if (url) urls[id] = url; });
    function send(worker) {
      if (worker) worker.postMessage({ type: 'favorites', ids: favorites, urls: urls });
    }
    send(navigator.serviceWorker.controller);
    navigator.serviceWorker.ready.then(function (registration) { send(registration.active); }).catch(function () {});
  }

  // 收藏先不送統計（12/23 架構長）：收集端白名單還沒有這兩步，一則不認得就整批退掉，連「首次打開」也會不見。
  // 順序：隱私說明先補回統計那句（字在法遵定稿檔最後）→ 收集端部署好 → 才加回「用過收藏」「用過取消收藏」，步驟清單（site/build.py）同時補，絕不帶卡號。

  function refresh() {
    buttons.forEach(function (group, id) {
      group.forEach(function (button) {
        var saved = favorites.indexOf(id) >= 0;
        button.textContent = saved ? '★ 已收藏' : '☆ 收藏';
        button.setAttribute('aria-pressed', saved ? 'true' : 'false');
        button.setAttribute('aria-label', saved ? '取消收藏' : '收藏');
      });
    });
    document.querySelectorAll('.tj-favorite-entry').forEach(function (entry) {
      entry.setAttribute('aria-pressed', onlyFavorites ? 'true' : 'false');
    });
    window.tongjianFavoritesOnly = onlyFavorites;
    window.tongjianFavoriteFilter = onlyFavorites ? function (card) { return favorites.indexOf(card.id) >= 0; } : null;
    if (window.tongjianSearch) window.tongjianSearch.run();
    renderList();
    var empty = document.querySelector('.tj-favorite-empty');
    if (empty) empty.hidden = !onlyFavorites || favorites.length !== 0;
    document.body.classList.toggle('tj-only-favorites', onlyFavorites && !!catalog);
    renderList();
  }

  function toggle(id) {
    if (!enabled) return;
    var wasSaved = favorites.indexOf(id) >= 0;
    var next = wasSaved ? favorites.filter(function (x) { return x !== id; }) : favorites.concat(id);
    try { localStorage.setItem(KEY, JSON.stringify(next)); }
    catch (error) { hideFavorites(); return; }
    favorites = next;
    refresh();
    loadCatalog();
    sendFavoritesToWorker();
  }

  function addButton(parent, id) {
    if (!enabled || !parent || parent.querySelector('.tj-favorite')) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'tj-favorite';
    button.dataset.favoriteId = id;
    button.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      toggle(id);
    });
    if (parent.classList.contains('dintro')) {
      var heading = parent.querySelector('h2');
      if (heading) {
        var row = document.createElement('div');
        row.className = 'tj-detail-title';
        heading.parentNode.insertBefore(row, heading);
        row.appendChild(heading);
        row.appendChild(button);
      } else parent.appendChild(button);
    } else parent.appendChild(button);
    if (!buttons.has(id)) buttons.set(id, []);
    buttons.get(id).push(button);
  }

  function decorate() {
    if (!enabled) return;
    document.querySelectorAll('#list details.card[id]').forEach(function (card) {
      addButton(card.querySelector(':scope > summary'), card.id);
    });
    document.querySelectorAll('#detail-host article.detail[id]').forEach(function (article) {
      addButton(article.querySelector('.dintro'), article.id.slice(2));
      addButton(article.querySelector('.dnext'), article.id.slice(2));   // 12/18 讀完的位置也能收藏
    });
    refresh();
  }

  function addEntry() {
    var panel = document.getElementById('panel-today');
    if (!panel || !enabled) return;
    var entry = document.createElement('button');
    entry.type = 'button';
    entry.className = 'tj-favorite-entry';
    entry.textContent = '★ 我的收藏';
    entry.setAttribute('aria-pressed', 'false');
    entry.addEventListener('click', function () {
      onlyFavorites = !onlyFavorites;
      refresh();
      if (onlyFavorites) {
        location.hash = 'search';
        loadCatalog();
        requestAnimationFrame(function () { if (window.tongjianSearch) window.tongjianSearch.run(); });
      }
    });
    // 12/27：放在頭條卡下面。放最上面會把「看詳細分析」擠出小手機第一屏（375×635、360×640 實量）。
    var headline = panel.querySelector('.headline');
    panel.insertBefore(entry, headline ? headline.nextSibling : panel.firstChild);
    var empty = document.createElement('p');
    empty.className = 'tj-favorite-empty';
    empty.textContent = '還沒有收藏。看到想留著讀的卡片，按「收藏」就會出現在這裡。';
    empty.hidden = true;
    panel.insertBefore(empty, entry.nextSibling);
    var search = document.querySelector('#panel-search .months');
    if (search) {
      var filter = entry.cloneNode(true);
      filter.addEventListener('click', function () {
        onlyFavorites = !onlyFavorites;
        refresh();
        if (onlyFavorites) loadCatalog();
      });
      search.insertBefore(filter, search.firstChild);
      var results = document.createElement('div');
      results.className = 'tj-favorite-results';
      results.hidden = true;
      search.parentNode.insertBefore(results, document.getElementById('search-list'));
    }
  }

  function setupAlerts() {
    var about = document.getElementById('panel-about');
    if (about) {
      var privacy = document.createElement('p');
      // 12/23 法遵長定稿。用不了離線存檔的地方（現在的 iPhone App）不會自動抓收藏頁，那句就不顯示。
      privacy.textContent = '收藏清單只存在這台裝置。' +
        ('serviceWorker' in navigator ? '為了離線閱讀，會自動向網站讀取收藏的頁面。' : '');
      about.appendChild(privacy);
    }
    if (!about) return;
    // 11/25 架構長：window.shell 在頁面載入完才注入，要等 fvshell-ready 事件，不能只查一次。
    function ready() {
      return window.shell && typeof window.shell.setNewCardAlerts === 'function' &&
        typeof window.shell.getNewCardAlerts === 'function';
    }
    if (ready()) buildAlerts(about);
    else window.addEventListener('fvshell-ready', function once() {
      if (!ready() || about.querySelector('.tj-alerts')) return;
      window.removeEventListener('fvshell-ready', once);
      buildAlerts(about);
    });
  }

  function buildAlerts(about) {
    var label = document.createElement('label');
    label.className = 'tj-alerts';
    var input = document.createElement('input');
    input.type = 'checkbox';
    label.appendChild(input);
    label.appendChild(document.createTextNode(' 新卡通知'));
    about.appendChild(label);
    var notice = document.createElement('p');
    notice.textContent = '打開新卡通知後，App 會定時讀取公開的新卡清單，不帶識別碼，也不送出你看過或收藏哪些卡。通知預設關閉。';
    about.appendChild(notice);
    Promise.resolve().then(function () { return window.shell.getNewCardAlerts(); })
      .then(function (value) { input.checked = value === true || (value && value.enabled === true); })
      .catch(function () { input.checked = false; });
    input.addEventListener('change', function () {
      input.disabled = true;
      Promise.resolve().then(function () { return window.shell.setNewCardAlerts({ enabled: input.checked }); })
        .then(function (value) { if (value === false || (value && value.enabled === false)) input.checked = false; })
        .catch(function () { input.checked = !input.checked; })
        .finally(function () { input.disabled = false; });
    });
    window.addEventListener('fvshell-alerts', function (event) {
      input.checked = !!(event.detail && event.detail.enabled === true);
    });
  }

  readFavorites();
  addEntry();
  decorate();
  if (favorites.length) loadCatalog();
  var host = document.getElementById('detail-host');
  if (host) new MutationObserver(decorate).observe(host, { childList: true });
  setupAlerts();
  if ('serviceWorker' in navigator && location.pathname.startsWith('/timeline/')) {
    navigator.serviceWorker.register('/timeline/sw.js', { scope: '/timeline/' })
      .then(sendFavoritesToWorker).catch(function () {});
  }
  window.addEventListener('storage', function (event) {
    if (event.key === KEY) { readFavorites(); decorate(); sendFavoritesToWorker(); }
  });
})();
