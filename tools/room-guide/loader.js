// Small Pages entry point. The GAS UI can keep using the original flat map.
(() => {
  const files = __ROOM_FILES__;
  const sessions = new Map();
  const asset = {
    room: () => room,
    mini: () => librarian,
    hasReader: () => !!librarian,
    portrait: () => librarian?.portrait
  };
  let directory, room, librarian, release;
  // A failed import can remain in the document's module map after reconnecting.
  // Retry only on a subsequent open. The worker still keys by fingerprint.
  let moduleLoad, attempt = 0;
  function loadModule(url) {
    return moduleLoad ||= import(attempt ? url + '?retry=' + attempt : url).catch(error => {
      moduleLoad = null;
      attempt++;
      throw error;
    });
  }

  async function unpack(url, signal, asJSON) {
    const response = await fetch(url, {signal});
    if (!response.ok || !response.body) throw Error('Map resource unavailable');
    const data = new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
    return asJSON ? data.json() : new Uint8Array(await data.arrayBuffer());
  }

  function close(host) {
    const current = sessions.get(host);
    if (!current) return;
    sessions.delete(host);
    if (directory === host) directory = null;
    current.cancel();
    if (!sessions.size) release = setTimeout(() => {room = librarian = null}, 45000);
  }

  function start(host, book, groups) {
    if (!host || !window.DecompressionStream || !(window.WebGLRenderingContext || window.WebGL2RenderingContext)) return false;
    if (sessions.has(host)) return true;
    clearTimeout(release);
    const controller = new AbortController();
    const {signal} = controller;
    let view;
    const waiting = document.createElement('button');
    waiting.type = 'button';
    waiting.className = 'room-load';
    waiting.textContent = '平面図で見る';
    waiting.title = '立体図の読み込みを中止して平面図を使う';
    const parent = book ? host : host.closest('.shelf-room-map-overlay');
    const anchor = parent?.querySelector('.shelf-room-map-modal-close') || host.querySelector('.room-map-directory-title');
    const show = setTimeout(() => {
      if (anchor && host.isConnected) anchor.before(waiting);
    }, 160);
    const timeout = setTimeout(fallback, 15000);
    function clean() {
      clearTimeout(show);
      clearTimeout(timeout);
      if (document.activeElement === waiting) anchor?.focus({preventScroll:true});
      waiting.remove();
    }
    function fallback() {
      if (signal.aborted) return;
      close(host);
      if (book && host.open && host.isConnected) {
        const meta = host.querySelector('.shelf-room-map-modal-meta');
        if (!meta.textContent.endsWith('平面図で表示中')) meta.textContent += '　平面図で表示中';
        showRoomMapLibrarian_(host, book.config.key, book.config.librarian);
      }
    }
    const session = {
      cancel() {
        controller.abort();
        clean();
        view?.close(host);
      },
      select: id => view?.select?.(id)
    };
    sessions.set(host,session);
    waiting.onclick = fallback;
    const presence = document.body.classList.contains('pwa-librarian-presence');
    const resource = name => new URL(files[name], document.baseURI).href;
    const code = loadModule(resource('code'));
    const shelves = room || unpack(resource('shelves'), signal, false);
    const reader = !presence ? null : librarian || unpack(resource('librarian'), signal, true).catch(() => null);
    Promise.all([code,shelves,reader]).then(([module,geometry,model]) => {
      if (signal.aborted) return;
      if (!host.isConnected || (book && !host.open)) return close(host);
      clean();
      room = geometry;
      if (model) librarian = model;
      asset.map = module.map;
      if (book) {
        view = module.guide;
        if (!view.open(host,book.book,book.config,book.position,asset)) fallback();
      } else {
        view = module.directory(host,asset,fallback,groups);
      }
    }).catch(fallback);
    return true;
  }

  window.LibraryRoom = {
    book: (host,book,config,position) => start(host,{book,config,position}),
    directory(host, groups) {
      if (directory && directory !== host) close(directory);
      if (start(host, null, groups)) directory = host;
    },
    select: (host,id) => sessions.get(host)?.select(id),
    closeDirectory: () => close(directory),
    close
  };
})();
