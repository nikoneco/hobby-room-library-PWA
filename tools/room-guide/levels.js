// Resolve the same sections as the book-detail map. A free-form position
// belongs to its shelf but must never light a guessed row.
function roomLevelBooks(map, target, group, locate = LibraryDirections.locate) {
  const rows = target.shelf.levels.map((level,i) => ({
    key:level.key, books:[], scene:{...target, level, row:i+1, point:level.glb_position}
  }));
  const other = {key:'other', books:[], scene:target};
  for (const section of group.sections) {
    for (const level of section.levels) {
      const location = locate(map, {
        type:target.key === 'PC横' ? 'pcside' : 'normal',
        groupSort:target.key, sectionSort:section.sort, levelKey:level.key
      });
      const row = rows.find(row => row.key === location?.level?.key) || other;
      for (const item of level.books) row.books.push(item);
    }
  }
  if (other.books.length) rows.push(other);
  // Keep volumes in source order even when 2, ２ and 2段目 were grouped separately.
  for (const row of rows) {
    row.books = row.books.sort((a,b) => a.originalIndex-b.originalIndex).map(item => item.book);
  }
  return rows;
}

// Use the cabinet's projected front edge, including its yaw and the camera
// pitch. On narrow screens spread the labels slightly, leaving the hit area
// on the book spines at its actual height.
function roomLevelRects(target, matrix, width, height) {
  const [nx,nz] = target.direction;
  const half = target.shelf.size_mm[0]/2000;
  const extent = Math.abs(nz*matrix[0]-nx*matrix[8])*half*width/2;
  const rects = target.shelf.levels.map(level => {
    const [x,y,z] = level.glb_position;
    const u = (1+x*matrix[0]+y*matrix[4]+z*matrix[8]+matrix[12])*width/2;
    const v = (1-x*matrix[1]-y*matrix[5]-z*matrix[9]-matrix[13])*height/2;
    return {left:u-extent, right:u+extent, center:v};
  });
  const spacing = Math.min(26, (height-12)/rects.length);
  const labels = [];
  for (const {center} of rects) {
    labels.push(Math.max(center, (labels.at(-1) ?? -spacing) + spacing));
  }
  const shift = (labels.at(-1)-rects.at(-1).center)/2;
  return rects.map(({left,right,center}, i) => {
    const prev = rects[i-1]?.center ?? center-((rects[1]?.center ?? center+spacing)-center);
    const next = rects[i+1]?.center ?? center+(center-prev);
    const tagHeight = Math.min(36,Math.max(24,Math.min(center-prev,next-center)-3));
    return {left,right,top:(prev+center)/2,bottom:(next+center)/2,center,label:labels[i]-shift,tagHeight};
  });
}

function roomLevels(host, frame, map, schedule) {
  const directory = host.querySelector('.room-map-directory');
  const viewport = frame.parentElement;
  let shelf, selected, panel, layer, rows;

  function clearPanel() {
    selected = null;
    if (!panel) return;
    panel.querySelectorAll('img').forEach(cancelBookImageLoad_);
    panel.remove();
    panel = null;
    directory.classList.remove('showing-room-books');
  }
  function reset() {
    clearPanel();
    layer?.remove();
    shelf = layer = rows = null;
  }
  function make(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (tag === 'button') el.type = 'button';
    if (text != null) el.textContent = text;
    return el;
  }
  function choose(row) {
    if (selected === row) return;
    clearPanel();
    selected = row;
    rows.forEach(r => r.button.setAttribute('aria-pressed', String(r === row)));
    panel = make('section','room-level-panel');
    panel.setAttribute('aria-label',row.title + 'の蔵書');
    const header = make('div','room-level-header');
    const heading = make('strong','room-level-title',row.title);
    heading.setAttribute('role','status');
    heading.append(make('span','room-level-total',row.books.length + '冊'));
    const back = make('button','room-level-back','棚一覧へ');
    back.onclick = () => {
      clearPanel();
      row.button.setAttribute('aria-pressed','false');
      directory.querySelector('.room-map-index-button[aria-pressed="true"]')?.focus({preventScroll:true});
      schedule();
    };
    header.append(heading,back);
    const list = make('div','room-level-list');
    if (!row.books.length) {
      list.append(make('p','room-level-empty','この段に登録された本はありません'));
    }
    panel.append(header,list);
    directory.classList.add('showing-room-books');
    directory.append(panel);
    row.books.forEach((book,index) => {
      const title = String(book.title || 'タイトル未登録');
      const volume = getShelfBookVolumeLabel_(book);
      const button = make('button','room-level-book');
      button.setAttribute('aria-label',title + 'の詳細を開く');
      button.title = title;
      const cover = make('span','room-level-cover');
      const img = make('img','room-level-image');
      img.alt = '';
      cover.append(img);
      if (volume) cover.append(make('span','room-level-volume',volume));
      button.append(cover,make('span','room-level-caption',title));
      button.onclick = () => {
        button.focus({preventScroll:true});
        showPopup(row.books[index],index,row.books,null,{liftSource:button});
      };
      list.append(button);
      setupBookImageElement_(img,book,{track:false, loading:'lazy'});
    });
    // If a short viewport only shows the room, reveal the selected books.
    if (viewport.classList.contains('modal')) {
      const bounds = viewport.getBoundingClientRect();
      const need = Math.min(panel.getBoundingClientRect().bottom, list.getBoundingClientRect().top+132);
      if (need > bounds.bottom) viewport.scrollTop += need-bounds.bottom;
    }
    schedule();
  }
  function mount(target,group) {
    reset();
    shelf = target;
    rows = roomLevelBooks(map,target,group);
    layer = make('div','room-level-layer');
    layer.setAttribute('role','group');
    layer.setAttribute('aria-label',target.name + 'の段を選ぶ');
    for (const row of rows) {
      const other = row.key === 'other';
      const pc = target.key === 'PC横';
      const tag = other ? '段未定ほか' : pc ? row.key+'段' : row.key;
      const name = pc ? target.key : group.label.split(' ')[0];
      row.title = name + (other ? ' 段未定ほか' : pc ? ' '+tag+'目' : '-'+tag[0]+' '+tag.slice(1)+'段目');
      const button = make('button',other ? 'room-level-other' : 'room-level-target');
      button.dataset.level = row.key;
      button.setAttribute('aria-label',row.title + '、' + row.books.length + '冊');
      button.setAttribute('aria-pressed','false');
      const label = make('span','room-level-tag');
      label.append(make('b','',tag),make('span','',row.books.length+'冊'));
      button.append(label);
      button.onclick = () => {
        button.focus({preventScroll:true});
        choose(row);
      };
      layer.append(button);
      row.button = button;
    }
    frame.append(layer);
  }
  function layout(target,group,camera,width,height) {
    if (!group) return target;
    if (target !== shelf) mount(target,group);
    const matrix = LibraryDirections.projection(camera,width/height);
    roomLevelRects(target,matrix,width,height).forEach((rect,i) => {
      const style = rows[i].button.style;
      style.left = rect.left+'px';
      style.width = (rect.right-rect.left)+'px';
      style.top = rect.top+'px';
      style.height = (rect.bottom-rect.top)+'px';
      style.setProperty('--tag-y',(rect.label-rect.top)+'px');
      const distance = Math.min(35,(width-rect.right)*.17);
      const dy = rect.label-rect.center;
      style.setProperty('--tag-distance',distance+'px');
      style.setProperty('--line-angle',Math.atan2(dy,distance)+'rad');
      style.setProperty('--line-length',Math.hypot(distance,dy)+'px');
      style.setProperty('--tag-height',rect.tagHeight+'px');
    });
    return selected?.scene || target;
  }
  return {reset,layout};
}

if (typeof module !== 'undefined') module.exports = {roomLevelBooks, roomLevelRects};
