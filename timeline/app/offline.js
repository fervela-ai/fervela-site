// 離線清單只從此裝置的快取讀取，不送出資料。
(async function () {
  var count = document.getElementById('offline-count');
  var list = document.getElementById('offline-list');
  try {
    var catalogResponse = await caches.match('/timeline/app/catalog.json');
    var catalog = catalogResponse ? await catalogResponse.json() : {};
    var bySlug = {};
    Object.keys(catalog).forEach(function (id) {
      if (catalog[id].slug) bySlug[catalog[id].slug] = { id: id, page: catalog[id].page };
    });
    var keys = (await caches.keys()).filter(function (key) { return key.startsWith('tongjian-pages-'); });
    var entries = [];
    for (var key of keys) {
      var cache = await caches.open(key);
      for (var request of await cache.keys()) {
        var url = new URL(request.url);
        if (!/^\/timeline\/d\/[a-zA-Z0-9_-]+\.html$/.test(url.pathname)) continue;
        var response = await cache.match(request);
        if (!response) continue;
        var html = await response.text();
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var heading = doc.querySelector('article.detail h2');
        var slug = url.pathname.split('/').pop().replace(/\.html$/, '');
        var target = bySlug[slug];
        entries.push({ url: target ? '/timeline/' + target.page + '#d-' + encodeURIComponent(target.id) : url.href,
          title: heading ? heading.textContent.trim() : slug });
      }
    }
    count.textContent = '目前離線，已存 ' + entries.length + ' 篇可讀。';
    entries.forEach(function (entry) {
      var li = document.createElement('li');
      var link = document.createElement('a');
      link.href = entry.url;
      link.textContent = entry.title;
      li.appendChild(link);
      list.appendChild(li);
    });
  } catch (error) {
    count.textContent = '目前離線，暫時無法讀取已存文章。';
  }
})();
