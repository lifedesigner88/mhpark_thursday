/* Static book and session catalogue. */
(() => {
  'use strict';
  const node = (id) => document.getElementById(id);
  const esc = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const clean = (s) =>
    String(s ?? '')
      .normalize('NFKC')
      .toLocaleLowerCase('ko-KR')
      .replace(/\s+/g, '');
  const ko = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
  const when = (s) =>
    String(s ?? '')
      .slice(0, 10)
      .replace(/-/g, '.');
  const ordinal = (n) => String(n).padStart(3, '0') + '회';
  const pageTitle = document.title;
  const int = (s) => (/^\d+$/.test(String(s)) && Number.isSafeInteger(+s) && +s > 0 ? +s : null);
  const clock = (s) => `<time datetime="${esc(s)}">${esc(when(s))}</time>`;
  const stamp = (s) => `${ordinal(s.session)} ${clock(s.date)}`;
  const asArray = (v) => (Array.isArray(v) ? v : []);
  const filters = ['q', 'year', 'subject', 'sort', 'view'];
  const props = [...filters, 'book', 'session'];
  const options = ['first', 'recent', 'subject', 'title', 'release', 'relevance'];
  const compact = window.matchMedia('(max-width: 768px), (max-width: 1040px) and (pointer: coarse)');
  const catalog = { books: [], sessions: [], subjects: [] },
    byNo = new Map(),
    bySession = new Map(),
    sessionBooks = new Map();
  let state = {},
    matches = null,
    views = { books: [], sessions: [] },
    cols = 0,
    active = null,
    lastFocus = null,
    searchTimer;
  const layoutKey = () => compact.matches ? 'thursday.layout.mobile.v1' : 'thursday.layout.v1',
    maxRows = 20,
    mobileMaxColumns = 6,
    maxColumns = 32;
  let layout = readLayout(),
    pages = [],
    pageIndex = 0,
    zoomAnchor = null;
  function external(url, label, css = 'ext') {
    if (!url) return '';
    let page;
    try {
      page = new URL(url);
    } catch {
      return '';
    }
    if (page.protocol !== 'https:' || page.username || page.password) return '';
    if (
      ![
        'product.kyobobook.co.kr',
        'ebook-product.kyobobook.co.kr',
        'www.aladin.co.kr',
        'new.mhpark.or.kr',
        'www.yes24.com',
        'store.kyobobook.co.kr',
        'www.nobelprize.org',
        'www.worldscience.co.kr',
        'ci.nii.ac.jp',
        'www.bandinlunis.com',
        'www.physics.ucsb.edu',
        '100books.kr',
        'www.nl.go.kr',
        'assets.cambridge.org',
        'minumsa.minumsa.com',
        'earth.chosun.ac.kr',
      ].includes(page.hostname)
    )
      return '';
    return (
      '<a class="' +
      css +
      '" target="_blank" rel="noopener noreferrer" href="' +
      esc(page.href) +
      '">' +
      esc(label) +
      ' ↗</a>'
    );
  }
  function readURL() {
    const p = new URLSearchParams(location.search),
      out = {};
    for (const name of props) out[name] = (p.get(name) || '').trim().slice(0, 160);
    // Older keyword links now open a regular search. Repeated subjects form a union.
    if (!out.q) out.q = (p.get('tag') || '').trim().slice(0, 160);
    const requested = new Set(p.getAll('subject'));
    out.subject = catalog.subjects.filter((label) => requested.has(label));
    out.view = out.view === 'sessions' ? 'sessions' : 'books';
    if (!options.includes(out.sort)) out.sort = out.q ? 'relevance' : 'first';
    if (!out.q && out.sort === 'relevance') out.sort = 'first';
    for (const name of ['book', 'session']) out[name] = int(out[name]);
    return out;
  }
  function link(change = {}) {
    const val = { ...state, book: '', session: '', ...change };
    const url = new URLSearchParams();
    for (const name of props) {
      const v = val[name];
      if (name === 'subject') {
        for (const label of v) url.append(name, label);
        continue;
      }
      if (
        !v ||
        (name === 'view' && v === 'books') ||
        (name === 'sort' && v === (val.q ? 'relevance' : 'first'))
      )
        continue;
      url.set(name, String(v));
    }
    return location.pathname + (url.size ? '?' + url.toString() : '');
  }
  function historyTo(changes = {}, mode = 'replace', panel = false) {
    const route = link(changes);
    if (location.pathname + location.search !== route) history[mode + 'State']({ shelf: panel }, '', route);
    state = readURL();
  }
  const focusLink = (key, n, label, attrs = '') =>
    `<a href="${esc(link({ [key]: n }))}" data-${key}="${n}" ${attrs}>${label}</a>`;
  function mark(text, q) {
    text = String(text ?? '');
    if (!q) return esc(text);
    const expr = q
      .slice(0, 160)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8)
      .map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!expr.length) return esc(text);
    return text
      .split(new RegExp('(' + expr.join('|') + ')', 'ig'))
      .map((v, i) => (i % 2 ? '<mark>' + esc(v) + '</mark>' : esc(v)))
      .join('');
  }
  const sections = { intro: '책 소개', toc: '목차', bio: '저자 소개' };
  let detailRequest;
  let details;
  let searchVersion = 0;
  const searchFields = new Map();

  async function getDetails() {
    if (!detailRequest) {
      detailRequest = fetch('./details.json', { cache: 'no-cache' })
        .then((response) => {
          if (!response.ok) throw new Error('도서 정보 로딩 실패');
          return response.json();
        })
        .then((data) => {
          details = data;
          searchFields.clear();
          return data;
        })
        .catch((error) => {
          detailRequest = null;
          throw error;
        });
    }
    return detailRequest;
  }

  function fieldsFor(book) {
    if (searchFields.has(book.no)) return searchFields.get(book.no);
    const info = details?.[book.no] || {};
    const fields = [
      ['title', book.title, 12],
      ['credit', book.credit, 8],
      ['publisher', book.publisher, 7],
      ['subject', book.subject, 6],
      ['tags', asArray(book.tags).join(' '), 6],
      ['isbn', book.isbn, 10],
      ['date', [book.date, when(book.date)].join(' '), 5],
      ['toc', info.toc, 4],
      ['intro', [info.intro, info.reader_guide, info.notice_intro].join(' '), 3],
      ['bio', info.bio, 2],
    ].map(([field, raw, weight]) => ({ field, text: clean(raw), weight }));
    searchFields.set(book.no, fields);
    return fields;
  }

  function searchBooks(query) {
    const terms = query.trim().split(/\s+/).map(clean).filter(Boolean);
    const ranked = [];
    for (const book of catalog.books) {
      const fields = fieldsFor(book);
      let score = 0;
      let section = '';
      for (const term of terms) {
        const session = term.match(/^(?:제)?(\d{1,4})회(?:차)?$/);
        if (session || /^\d{1,3}$/.test(term)) {
          if (Number(session ? session[1] : term) !== book.session) {
            score = 0;
            break;
          }
          score += 15;
          continue;
        }
        const hit = fields.find(({ text, field }) =>
          text.includes(field === 'isbn' ? term.replaceAll('-', '') : term),
        );
        if (!hit) {
          score = 0;
          break;
        }
        if (sections[hit.field] && !section) section = hit.field;
        score += hit.weight;
      }
      if (score) ranked.push({ no: book.no, score, section });
    }
    ranked.sort((a, b) => b.score - a.score || a.no - b.no);
    return new Map(ranked.map(({ no, section }, order) => [no, { order, section }]));
  }
  function scoreBooks(items, s, found) {
    const rank = (b) => found?.get(b.no)?.order ?? Infinity;
    const compare = (a, b) => {
      switch (s.sort) {
        case 'recent':
          return b.session - a.session || a.no - b.no;
        case 'title':
          return ko.compare(a.title, b.title) || a.no - b.no;
        case 'release':
          return String(b.released || '').localeCompare(String(a.released || '')) || a.no - b.no;
        case 'subject':
          return ko.compare(a.subject, b.subject) || a.no - b.no;
        case 'relevance':
          return rank(a) - rank(b) || a.no - b.no;
        default:
          return a.session - b.session || a.no - b.no;
      }
    };
    return items
      .filter(
        (b) =>
          (!s.year || String(b.date).startsWith(s.year + '-')) &&
          (!s.subject.length || s.subject.includes(b.subject)) &&
          (!found || found.has(b.no)),
      )
      .sort(compare);
  }
  function selectViews() {
    const books = scoreBooks(catalog.books, state, matches);
    const available = new Map();
    for (const b of books) {
      if (!available.has(b.session)) available.set(b.session, []);
      available.get(b.session).push(b);
    }
    const values = catalog.sessions.filter(
      (s) =>
        available.has(s.session) ||
        (!sessionBooks.has(s.session) &&
          !state.subject.length &&
          (!state.year || String(s.date).startsWith(state.year + '-')) &&
          (!state.q || sessionHit(s, state.q))),
    );
    if (state.sort === 'recent') values.sort((a, b) => b.session - a.session);
    else if (state.sort === 'first') values.sort((a, b) => a.session - b.session);
    else {
      const order = new Map(Array.from(available.keys(), (k, i) => [k, i]));
      values.sort(
        (a, b) =>
          (order.get(a.session) ?? Infinity) - (order.get(b.session) ?? Infinity) || a.session - b.session,
      );
    }
    return { books, sessions: values, available };
  }
  function sessionHit(session, query) {
    const term = clean(query);
    const number = term.match(/^(?:제)?(\d{1,4})(?:회차?)?$/);
    if (number) return +number[1] === session.session;
    return session.date.includes(term) || when(session.date).includes(term);
  }
  // Zero means the default column count and continuous scrolling. Desktop
  // preferences must not override the initial three-column mobile layout.
  function readLayout() {
    let value;
    try {
      value = JSON.parse(localStorage.getItem(layoutKey()));
    } catch {}
    const valid = (n, limit) => (Number.isInteger(n) && n > 0 && n <= limit ? n : 0);
    return { columns: valid(value?.columns, compact.matches ? mobileMaxColumns : maxColumns), rows: valid(value?.rows, maxRows) };
  }
  function columnLimit(width) {
    if (compact.matches) return mobileMaxColumns;
    return Math.max(1, Math.min(maxColumns, Math.floor((width + 10) / 99)));
  }
  function columns(width, preferred = 0) {
    const automatic = compact.matches ? 3 : Math.min(12, Math.round((width + 14) / 210));
    return Math.min(columnLimit(width), preferred || automatic);
  }
  // Every subject heading starts a new row, even if the preceding row is short.
  function shelfPages(books, n, rows, subjects) {
    if (!rows || !books.length) return [books];
    const result = [];
    let used = 0,
      col = 0,
      subject;
    for (const book of books) {
      if (subjects && book.subject !== subject) col = 0;
      if (col === 0) {
        if (used % rows === 0) result.push([]);
        used++;
      }
      result[result.length - 1].push(book);
      col = (col + 1) % n;
      subject = book.subject;
    }
    return result;
  }
  function artwork(b, css = '') {
    const src = /^\.\/covers\/[0-9]+\.webp$/.test(b.cover) ? b.cover : '';
    return src
      ? `<img class="${css}" src="${esc(src)}" alt="${esc(b.title)}" loading="${css === 'jacket' ? 'eager' : 'lazy'}" decoding="async">`
      : `<span class="noCover">${esc(b.title)}</span>`;
  }
  const ordinaryAspect = 15 / 22;
  function coverFrame(book) {
    const ratio = Number(book.aspect);
    return '--aspect:' + (Number.isFinite(ratio) && ratio > 0 ? ratio : ordinaryAspect);
  }
  function fitRows() {
    // Share each row's available width in proportion to the visible cover widths
    // at unit height. A short last row reserves space for its missing neighbours.
    for (const shelf of node('results').querySelectorAll('.shelf')) {
      const cards = Array.from(shelf.children);
      for (let i = 0; i < cards.length; i += cols) {
        const row = cards.slice(i, i + cols);
        const total = row.reduce(
          (sum, card) => sum + (+card.style.getPropertyValue('--aspect') || ordinaryAspect),
          (cols - row.length) * ordinaryAspect,
        );
        for (const card of row) card.style.setProperty('--row-aspects', total);
      }
    }
  }
  // Attach the date to the first cover in the run. Wrapping and page changes
  // must not move it to the middle or repeat it on the continuation.
  function gallery(books, previous) {
    return `<div class="shelf">${books
      .map((b, i) => {
        const first = (i ? books[i - 1] : previous)?.session !== b.session;
        const label = b.title + ' · ' + ordinal(b.session) + ' · ' + when(b.date);
        const cover = focusLink(
          'book',
          b.no,
          artwork(b),
          `class="cover" title="${esc(label + ' · ' + b.credit)}" aria-label="${esc(label)}"`,
        );
        return `<div class="bookCard" style="${coverFrame(b)}">${cover}${first ? focusLink('session', b.session, stamp(b), 'class="caption"') : ''}</div>`;
      })
      .join('')}</div>`;
  }
  function grouped(books, previous) {
    const groups = new Map();
    for (const b of books) {
      const subject = b.subject || '기타';
      if (!groups.has(subject)) groups.set(subject, []);
      groups.get(subject).push(b);
    }
    return [...groups]
      .map(
        ([subject, group]) =>
          `<h2 class="chapter">${esc(subject)} <small>${group.length}권</small></h2>${gallery(group, previous?.subject === subject ? previous : null)}`,
      )
      .join('');
  }
  function reviewLinks(session, detailed = false) {
    function links(values, name) {
      const urls = asArray(values).filter((url) =>
        /^https:\/\/new\.mhpark\.or\.kr\/board\/reviewBoard\/[1-9]\d*$/.test(url),
      );
      return urls
        .map((url, i) => {
          const label = name + (urls.length > 1 ? ' ' + (i + 1) : detailed ? ' 읽기' : '');
          return external(url, label, 'ext reviewLink');
        })
        .join('');
    }
    return links(session.reviews, '수업후기') + links(session.book_reviews, '도서 후기');
  }
  function list({ sessions, available }) {
    return (
      '<ol class="sessionGrid">' +
      sessions
        .map((session) => {
          const titles = (available.get(session.session) || [])
            .map((book) =>
              focusLink(
                'book',
                book.no,
                mark(book.title, state.q) + '<small>' + esc(book.credit) + '</small>',
              ),
            )
            .join('');
          const links = reviewLinks(session) + external(session.post, '정회원 게시글');
          return (
            '<li>' +
            focusLink('session', session.session, stamp(session), 'class="stamp"') +
            '<div class="titles">' +
            (titles || '<span>선정도서 기록 없음</span>') +
            '</div>' +
            (links ? '<div class="sessionActions">' + links + '</div>' : '') +
            '</li>'
          );
        })
        .join('') +
      '</ol>'
    );
  }
  function option(value, text) {
    return `<option value="${esc(value)}">${esc(text)}</option>`;
  }
  function syncLayout() {
    const target = node('results'),
      limit = columnLimit(target.clientWidth);
    const select = node('columns'),
      slider = node('zoom');
    cols = columns(target.clientWidth, layout.columns);
    target.style.setProperty('--cols', cols);
    target.classList.toggle('dense', compact.matches && cols >= 5);
    if (select.options.length !== limit)
      select.innerHTML = Array.from({ length: limit }, (_, i) => option(i + 1, i + 1 + '열')).join('');
    select.value = cols;
    node('rows').value = layout.rows;
    // Moving the thumb to the right enlarges covers, so the column scale runs backwards.
    slider.max = limit;
    slider.value = limit + 1 - cols;
    slider.setAttribute('aria-valuetext', '한 줄에 ' + cols + '권');
    node('zoomIn').disabled = cols === 1;
    node('zoomOut').disabled = cols === limit;
    node('autoLayout').disabled = !layout.columns && !layout.rows;
  }
  function drawPage(index, keepCards = false) {
    zoomAnchor = null;
    pageIndex = index;
    const items = pages[index];
    if (!keepCards) {
      const previous = pages[index - 1]?.at(-1);
      node('results').innerHTML =
        state.sort === 'subject' ? grouped(items, previous) : gallery(items, previous);
    }
    fitRows();
    node('pager').hidden = pages.length <= 1;
    if (pages.length <= 1) return;
    const first = views.books.indexOf(items[0]) + 1;
    node('pageRange').textContent =
      first + '–' + (first + items.length - 1) + ' / ' + views.books.length + '권';
    node('prevPage').disabled = index === 0;
    node('nextPage').disabled = index === pages.length - 1;
    const select = node('page');
    if (select.options.length !== pages.length)
      select.innerHTML = pages.map((_, i) => option(i, i + 1 + ' / ' + pages.length)).join('');
    select.value = index;
  }
  function paginate(bookNo, keepCards = false) {
    const old = pages[pageIndex];
    pages = shelfPages(views.books, cols, layout.rows, state.sort === 'subject');
    const index = bookNo ? Math.max(0, pageOf(bookNo)) : 0;
    // A continuous shelf only needs a CSS change. Keep its decoded images, focus
    // and links in place while the slider moves.
    drawPage(index, keepCards && old === pages[index]);
  }
  function pageOf(no) {
    return pages.findIndex((p) => p.some((b) => b.no === no));
  }
  function changePage(index) {
    if (index < 0 || index >= pages.length || index === pageIndex) return;
    drawPage(index);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function readingPosition(target, focus, top) {
    // Re-selecting the first visible cover on every slider tick causes a long
    // shelf to creep back by as much as a row per tick.
    if (!focus && zoomAnchor && Math.abs(window.scrollY - zoomAnchor.scroll) < 1.5) return zoomAnchor;
    const centered = window.scrollY > 1;
    let cover = focus || target.querySelector('.cover');
    if (!focus && centered) {
      const x = window.innerWidth / 2,
        y = (top + window.innerHeight) / 2;
      let closest = Infinity;
      for (const item of target.querySelectorAll('.cover')) {
        const r = item.getBoundingClientRect();
        if (r.bottom <= top) continue;
        if (r.top >= window.innerHeight) break;
        const distance = (r.x + r.width / 2 - x) ** 2 + (r.y + r.height / 2 - y) ** 2;
        if (distance < closest) {
          cover = item;
          closest = distance;
        }
      }
    }
    return { no: +cover.dataset.book, centered };
  }
  function changeLayout(changes) {
    const target = node('results'),
      toolbar = node('toolbar');
    const focus = document.activeElement?.closest('.cover');
    const top = compact.matches ? 0 : Math.max(0, toolbar.getBoundingClientRect().bottom);
    const anchor = readingPosition(target, focus, top);
    if (changes) {
      layout = { ...layout, ...changes };
      try {
        localStorage.setItem(layoutKey(), JSON.stringify(layout));
      } catch {}
    }
    syncLayout();
    paginate(anchor.no, true);
    const updated = target.querySelector('.cover[data-book="' + anchor.no + '"]');
    if (updated) {
      if (focus && !active && focus !== updated) updated.focus({ preventScroll: true });
      if (!active) {
        const rect = updated.getBoundingClientRect();
        if (anchor.centered)
          window.scrollBy({
            top: rect.top + (rect.height - top - window.innerHeight) / 2,
            behavior: 'instant',
          });
        else if (rect.bottom > window.innerHeight && rect.top > top + 1)
          window.scrollBy({ top: rect.top - top, behavior: 'instant' });
        zoomAnchor = { ...anchor, scroll: window.scrollY };
      }
    }
  }
  function paint() {
    const target = node('results');
    views = selectViews();
    const { books, sessions } = views;
    node('counts').textContent = books.length + '권 · ' + sessions.length + '회';
    const showCovers = state.view === 'books' && books.length > 0;
    node('showResults').textContent = !sessions.length
      ? '결과 없음 · 닫기'
      : showCovers ? books.length + '권 보기' : sessions.length + '개 회차 보기';
    node('layoutBar').hidden = !showCovers;
    syncLayout();
    if (showCovers) paginate(state.book);
    else {
      pageIndex = 0;
      pages = [];
      node('pager').hidden = true;
      target.innerHTML = sessions.length
        ? list(views)
        : '<p class="empty">조건에 맞는 자료가 없습니다. <button type="button" data-reset>전체 보기</button></p>';
    }
    target.setAttribute('aria-busy', 'false');
    if (active) panelNav();
  }
  function setupFilters() {
    const years = new Set(catalog.sessions.map((s) => String(s.date).slice(0, 4)));
    node('year').innerHTML = option('', '전체 연도') + [...years].sort().map((y) => option(y, y)).join('');
    const subjects = [...catalog.subjects, ...catalog.books.map((b) => b.subject)];
    catalog.subjects = [...new Set(subjects.filter(Boolean))].sort(ko.compare);
    node('subjectOptions').innerHTML = catalog.subjects
      .map((label) => `<label><input type="checkbox" value="${esc(label)}"><span>${esc(label)}</span></label>`)
      .join('');
  }
  function sync() {
    for (const name of ['year', 'sort']) {
      const select = node(name);
      select.value = state[name] || '';
      if (select.selectedIndex < 0) {
        select.value = '';
        state[name] = '';
      }
      select.toggleAttribute('data-chosen', !!state[name] && name !== 'sort');
    }
    const labels = state.subject;
    const names = labels.join(', ') || '전체 분야';
    node('subjectSummary').textContent = labels.length > 1 ? labels.length + '개 분야 · ' + names : names;
    node('subject').title = names;
    node('subject').setAttribute('aria-label', '분야 선택, ' + names);
    node('subject').toggleAttribute('data-chosen', labels.length > 0);
    node('sort').querySelector('[value="relevance"]').disabled = !state.q;
    if (node('q').value !== state.q) node('q').value = state.q;
    for (const id of ['books', 'sessions']) node(id).setAttribute('aria-pressed', String(id === state.view));
  }
  async function refresh() {
    const version = ++searchVersion;
    sync();
    node('notice').hidden = true;
    if (state.q && !details) {
      node('results').setAttribute('aria-busy', 'true');
      node('showResults').textContent = '검색 중…';
      try {
        await getDetails();
      } catch {
        if (version !== searchVersion) return;
        node('notice').textContent = '상세 자료를 불러오지 못해 기본 도서 정보에서 검색했습니다.';
        node('notice').hidden = false;
      }
      if (version !== searchVersion) return;
    }
    const selected = state.subject.length + Number(!!state.year);
    node('filterCount').textContent = selected ? ' ' + selected : '';
    const count = selected + Number(!!state.q);
    node('activeFilters').textContent = count || '';
    node('settingsButton').setAttribute('aria-label', count ? '책장 설정, 검색 조건 ' + count + '개' : '책장 설정');
    matches = state.q ? searchBooks(state.q) : null;
    paint();
  }
  function apply(changes = {}) {
    clearTimeout(searchTimer);
    if (node('drawer').open) closeNow();
    const q = node('q').value.trim();
    if (changes.sort === undefined && q !== state.q) changes.sort = q ? 'relevance' : 'first';
    historyTo({ q, ...changes });
    window.scrollTo({ top: 0, behavior: 'instant' });
    refresh();
  }
  function reset() {
    apply({ q: '', subject: [], year: '', sort: 'first' });
  }
  function relatedCards(nos) {
    return `<div class="related">${nos
      .map((n) => byNo.get(n))
      .filter(Boolean)
      .map((b) =>
        focusLink(
          'book',
          b.no,
          `${artwork(b)}<span>${esc(b.title)}</span><small>${ordinal(b.session)}</small>`,
        ),
      )
      .join('')}</div>`;
  }
  function sessionDetails(session, standalone = false) {
    const link = external(session.post, '정회원 게시글 열기', 'boardLink');
    const reviews = reviewLinks(session, true);
    const heading = standalone
      ? '<h2 id="heading">' + ordinal(session.session) + ' 목요특강 ' + clock(session.date) + '</h2>'
      : '<h3>강의 자료</h3>';
    let hint = link
      ? '강의 영상은 박자세 정회원 전용입니다.'
      : '이 회차는 연결된 정회원 게시글이 없습니다.';
    if (session.estimated) hint = '정회원 게시글은 선정도서와 게시 시기로 회차를 추정했습니다. ' + hint;
    if (reviews) hint = '후기는 로그인 없이 읽을 수 있습니다. ' + hint;
    return (
      '<section class="sessionDetails">' +
      heading +
      (reviews || link ? '<div class="sessionActions">' + reviews + link + '</div>' : '') +
      '<p class="quiet">' +
      hint +
      '</p></section>'
    );
  }
  function facet(k, value) {
    return `<button type="button" data-filter="${k}" data-value="${esc(value)}">${k === 'tag' ? '#' : ''}${esc(value)}</button>`;
  }
  function bookHeader(b) {
    const isbn = String(b.isbn || '').replace(/[- ]/g, '');
    return `<div class="intro">${artwork(b, 'jacket')}<div>
  <span class="stampText">목요특강 ${ordinal(b.session)} · ${esc(when(b.date))}</span>
  <h2 id="heading">${mark(b.title, state.q)}</h2>
  <p class="credits">${mark(b.credit, state.q)}</p>
  <p class="edition">${esc(b.publisher)} ${b.released ? ' · ' + clock(b.released) : ''}</p>
  ${/^97[89]\d{10}$/.test(isbn) ? `<p class="meta">ISBN ${isbn}</p>` : ''}
  <div class="references">
    ${external(b.url, '교보문고에서 보기')}
    ${b.cover_source !== b.url ? external(b.cover_source, '표지 출처') : ''}
  </div>
 </div></div>
 <div class="facets">${b.subject ? facet('subject', b.subject) : ''}${asArray(b.tags)
   .map((tag) => facet('tag', tag))
   .join('')}</div>`;
  }
  function detailSection(info, key, open) {
    const title = sections[key];
    const content = info[key];
    if (!content) return '';
    const subtitle = key === 'intro' && info.intro_type ? '<small>' + esc(info.intro_type) + '</small>' : '';
    const origin = external(info.field_sources?.[key], title + ' 출처');
    const guide =
      key === 'intro' && info.reader_guide
        ? '<aside><strong>목차를 바탕으로 정리한 독서 안내</strong><p>' +
          mark(info.reader_guide, state.q) +
          '</p></aside>'
        : '';
    const notice =
      key === 'intro' && info.notice_intro
        ? '<aside><p>' +
          mark(info.notice_intro, state.q) +
          '</p>' +
          external(info.notice_intro_source, '박자세 소개 출처') +
          '</aside>'
        : '';
    return (
      '<details id="info-' +
      key +
      '"' +
      (open ? ' open' : '') +
      '><summary>' +
      title +
      subtitle +
      '</summary><div class="summaryBody">' +
      mark(content, state.q) +
      '</div>' +
      origin +
      guide +
      notice +
      '</details>'
    );
  }

  function bookInfo(book, info) {
    const available = Object.keys(sections).filter((key) => info[key]);
    const first = matches?.get(book.no)?.section || available[0];
    const body = available.map((key) => detailSection(info, key, key === first)).join('');
    const sources = asArray(info.sources)
      .map((src) => external(src.url, src.label || '자료 출처'))
      .join('');
    const note = info.edition_note ? '<p class="quiet">' + esc(info.edition_note) + '</p>' : '';
    const related = asArray(book.related).filter((id) => id !== book.no && byNo.has(id));
    const guide = available.map(
      (key) => '<button type="button" data-jump="info-' + key + '">' + sections[key] + '</button>',
    );
    if (related.length) guide.push('<button type="button" data-jump="neighbours">연관 도서</button>');
    if (sources || note) guide.push('<button type="button" data-jump="sources">출처</button>');
    const shortcuts =
      guide.length > 1
        ? '<nav class="quick" aria-label="도서 정보 바로가기">' + guide.join('') + '</nav>'
        : '';
    const neighbours = related.length
      ? '<section id="neighbours"><h3>함께 읽을 책</h3>' + relatedCards(related) + '</section>'
      : '';
    const credits =
      sources || note
        ? '<section id="sources"><h3>자료 출처</h3>' +
          note +
          '<div class="references">' +
          sources +
          '</div></section>'
        : '';
    return shortcuts + body + neighbours + credits;
  }

  async function fillBook(book, target) {
    try {
      const data = await getDetails();
      if (target.isConnected) target.innerHTML = bookInfo(book, data[book.no] || {});
    } catch {
      if (target.isConnected)
        target.innerHTML =
          '<p class="quiet">도서 정보를 불러오지 못했습니다. <button type="button" data-retry>다시 시도</button></p>';
    }
  }

  function jumpTo(id) {
    const target = node(id);
    if (!target) return;
    if (target.tagName === 'DETAILS') target.open = true;
    const focus = target.querySelector('summary,h3');
    focus.tabIndex = 0;
    focus.focus({ preventScroll: true });
    const dialog = node('drawer');
    const bar = dialog.querySelector('.bar');
    const nav = dialog.querySelector('.quick');
    dialog.scrollTop +=
      target.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - nav.offsetHeight;
  }
  function relatedSection(title, codes) {
    return codes.length ? '<section><h3>' + title + '</h3>' + relatedCards(codes) + '</section>' : '';
  }
  function panelOrder() {
    const books = active?.type === 'book';
    const keys = books ? views.books.map((b) => b.no) : views.sessions.map((s) => s.session);
    if (keys.includes(active?.n)) return keys;
    return books ? catalog.books.map((b) => b.no) : catalog.sessions.map((s) => s.session);
  }
  function panelNav() {
    const order = panelOrder(),
      i = order.indexOf(active.n);
    node('position').textContent =
      (active.type === 'book' ? '추천도서' : '목요특강') +
      (i < 0 ? '' : '　' + (i + 1) + ' / ' + order.length);
    node('previous').disabled = i <= 0;
    node('next').disabled = i < 0 || i + 1 >= order.length;
  }
  function closeNow() {
    const book = active?.type === 'book' ? active.n : null;
    active = null;
    node('drawer').close();
    node('detail').replaceChildren();
    // Moving between details can take the reader across a page boundary.
    const page = book && pages.length > 1 ? pageOf(book) : -1;
    if (page >= 0 && page !== pageIndex) {
      drawPage(page);
      lastFocus = node('results').querySelector('.cover[data-book="' + book + '"]');
      lastFocus?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
    if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
    document.title = pageTitle;
  }
  function closePanel() {
    if (history.state?.shelf) history.back();
    else {
      historyTo();
      closeNow();
    }
  }
  function showPanel(type, n, write = true) {
    if (write) {
      const editing = node('drawer').open;
      historyTo({ [type]: n }, editing ? 'replace' : 'push', !editing || !!history.state?.shelf);
    }
    const dialog = node('drawer');
    if (!dialog.open) lastFocus = document.activeElement;
    active = { type, n };
    panelNav();
    const book = type === 'book' ? byNo.get(n) : null;
    const session = bySession.get(book ? book.session : n);
    let content = '<h2 id="heading">등록되지 않은 자료입니다.</h2>';
    if (session && (book || type === 'session')) {
      const group = sessionBooks.get(session.session) || [];
      if (book) {
        const siblings = group.filter((item) => item.no !== book.no).map((item) => item.no);
        content =
          bookHeader(book) +
          sessionDetails(session) +
          relatedSection('같은 회차의 다른 책', siblings) +
          '<div id="more"><p class="quiet" role="status">도서 정보를 불러오는 중입니다.</p></div>';
      } else {
        content =
          sessionDetails(session, true) +
          (group.length
            ? relatedSection(
                '선정도서 · ' + group.length + '권',
                group.map((item) => item.no),
              )
            : '<p class="quiet">이 회차에는 기록된 선정도서가 없습니다.</p>');
      }
    }
    node('detail').innerHTML = content;
    if (book && node('more')) fillBook(book, node('more'));
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    node('heading').tabIndex = -1;
    node('heading').focus({ preventScroll: true });
    document.title = node('heading').textContent + ' · 목요특강 추천도서';
  }
  function navigate(delta) {
    if (!active) return;
    const order = panelOrder(),
      i = order.indexOf(active.n);
    if (i >= 0 && order[i + delta]) showPanel(active.type, order[i + delta]);
  }

  async function fromURL() {
    const prev = state;
    state = readURL();
    if (!state.book && !state.session && active) closeNow();
    if (!cols || filters.some((k) => k === 'subject'
      ? asArray(prev.subject).join('\n') !== state.subject.join('\n') : prev[k] !== state[k])) {
      const route = location.search;
      await refresh();
      if (route !== location.search) return;
    }
    if (state.book) showPanel('book', state.book, false);
    else if (state.session) showPanel('session', state.session, false);
  }
  function galleryKeys(e) {
    const anchor = e.target.closest('.cover');
    if (!anchor) return;
    const all = views.books,
      i = all.findIndex((b) => b.no === +anchor.dataset.book);
    const direction = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowUp: -cols,
      ArrowDown: cols,
      Home: -i,
      End: all.length - 1 - i,
    }[e.key];
    const book = all[i + direction];
    if (direction === undefined || !book) return;
    e.preventDefault();
    const page = pageOf(book.no);
    if (page !== pageIndex) drawPage(page);
    node('results')
      .querySelector('.cover[data-book="' + book.no + '"]')
      ?.focus();
  }
  // Use the same controls in both layouts so changing orientation, resizing,
  // or following a shared URL never creates a second set of selections.
  function placeControls() {
    const toolbar = node('toolbar');
    toolbar.classList.remove('expanded');
    node('tune').setAttribute('aria-expanded', 'false');
    node('autoLayout').textContent = compact.matches ? '기본 배치' : '자동 배치';
    node('autoLayout').title = compact.matches ? '3열과 연속 보기로 돌아가기' : '화면 너비에 맞춰 열 수를 정하고 연속 보기로 돌아가기';
    if (compact.matches) {
      node('settingsBody').append(toolbar);
      node('settingsFooter').prepend(node('clear'));
      node('results').after(node('pager'));
    } else {
      node('shelfSettings').close();
      node('notice').before(toolbar);
      node('facets').append(node('clear'));
      node('layoutBar').append(node('pager'));
    }
    measureToolbar();
  }
  function measureToolbar() {
    const height = compact.matches ? 0 : node('toolbar').offsetHeight;
    node('results').style.setProperty('--tools-height', height + 'px');
  }
  function openSettings() {
    const dialog = node('shelfSettings');
    if (dialog.open || !compact.matches || active) return;
    dialog.showModal();
    node('settingsBody').scrollTop = 0;
    node('settingsButton').setAttribute('aria-expanded', 'true');
    fitSettings();
  }
  function fitSettings() {
    const dialog = node('shelfSettings');
    const viewport = window.visualViewport;
    if (!dialog.open || !viewport) return;
    // The on-screen keyboard can resize the visible area without changing dvh.
    dialog.style.setProperty('--visible-height', viewport.height + 'px');
    dialog.style.setProperty('--visible-bottom', Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px');
  }
  function finishSettings() {
    clearTimeout(searchTimer);
    if (node('q').value.trim() !== state.q) apply();
    node('shelfSettings').close();
  }
  function bindSettings() {
    const dialog = node('shelfSettings');
    placeControls();
    compact.addEventListener('change', () => {
      node('subjectDialog').close();
      placeControls();
      layout = readLayout();
      if (pages.length) changeLayout();
      else syncLayout();
    });
    window.visualViewport?.addEventListener('resize', fitSettings);
    window.visualViewport?.addEventListener('scroll', fitSettings);
    node('settingsButton').disabled = false;
    node('settingsButton').addEventListener('click', openSettings);
    node('settingsClose').addEventListener('click', finishSettings);
    node('showResults').addEventListener('click', finishSettings);
    dialog.addEventListener('close', () => node('settingsButton').setAttribute('aria-expanded', 'false'));
    onBackdrop(dialog, finishSettings);
  }
  function onBackdrop(dialog, dismiss) {
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const { left, top, right, bottom } = dialog.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom)
        dismiss();
    });
  }
  function bindSubjects() {
    const dialog = node('subjectDialog');
    const boxes = Array.from(node('subjectOptions').querySelectorAll('input'));
    const checked = () => boxes.filter((box) => box.checked).map((box) => box.value);
    function update() {
      const count = checked().length;
      node('subjectClear').disabled = !count;
      node('subjectApply').textContent = count ? count + '개 분야 적용' : '전체 분야 적용';
    }
    node('subject').addEventListener('click', () => {
      for (const box of boxes) box.checked = state.subject.includes(box.value);
      update();
      dialog.showModal();
      node('subjectOptions').scrollTop = 0;
    });
    node('subjectOptions').addEventListener('change', update);
    node('subjectClear').addEventListener('click', () => {
      for (const box of boxes) box.checked = false;
      update();
    });
    node('subjectApply').addEventListener('click', () => {
      dialog.close();
      apply({ subject: checked() });
    });
    node('subjectClose').addEventListener('click', () => dialog.close());
    onBackdrop(dialog, () => dialog.close());
  }
  function bind() {
    bindSettings();
    bindSubjects();
    node('tune').addEventListener('click', () => {
      const open = node('toolbar').classList.toggle('expanded');
      node('tune').setAttribute('aria-expanded', String(open));
    });
    node('rows').insertAdjacentHTML(
      'beforeend',
      Array.from({ length: maxRows }, (_, i) => option(i + 1, i + 1 + '행씩')).join(''),
    );
    node('rows').addEventListener('change', (e) => changeLayout({ rows: +e.target.value }));
    node('columns').addEventListener('change', (e) => changeLayout({ columns: +e.target.value }));
    node('zoom').addEventListener('input', (e) =>
      changeLayout({ columns: +e.target.max + 1 - Number(e.target.value) }),
    );
    node('zoomIn').addEventListener('click', () => changeLayout({ columns: cols - 1 }));
    node('zoomOut').addEventListener('click', () => changeLayout({ columns: cols + 1 }));
    node('autoLayout').addEventListener('click', () => changeLayout({ columns: 0, rows: 0 }));
    node('prevPage').addEventListener('click', () => changePage(pageIndex - 1));
    node('nextPage').addEventListener('click', () => changePage(pageIndex + 1));
    node('page').addEventListener('change', (e) => changePage(+e.target.value));
    node('filters').addEventListener('submit', (e) => {
      e.preventDefault();
      if (node('shelfSettings').open) finishSettings();
      else apply();
    });
    node('q').addEventListener('input', (e) => {
      if (e.isComposing) return;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => apply(), 200);
    });
    node('q').addEventListener('compositionend', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => apply(), 160);
    });
    for (const key of ['sort', 'year'])
      node(key).addEventListener('change', () => apply({ [key]: node(key).value }));
    for (const key of ['books', 'sessions']) node(key).addEventListener('click', () => apply({ view: key }));
    node('clear').addEventListener('click', reset);
    node('close').addEventListener('click', closePanel);
    node('previous').addEventListener('click', () => navigate(-1));
    node('next').addEventListener('click', () => navigate(1));
    node('drawer').addEventListener('cancel', (e) => {
      e.preventDefault();
      closePanel();
    });
    node('drawer').addEventListener('click', (e) => {
      if (e.target === node('drawer') && e.clientX < e.target.getBoundingClientRect().left) closePanel();
    });
    document.addEventListener('click', (e) => {
      const el = e.target.closest('button,a');
      if (!el || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      const d = el.dataset;
      if (d.book || d.session) {
        e.preventDefault();
        clearTimeout(searchTimer);
        showPanel(d.book ? 'book' : 'session', Number(d.book || d.session));
      } else if (d.filter)
        apply({
          year: '',
          q: d.filter === 'tag' ? d.value : '',
          view: 'books',
          subject: d.filter === 'subject' ? [d.value] : [],
          sort: 'first',
        });
      else if (d.reset != null) reset();
      else if (d.jump) jumpTo(d.jump);
      else if (d.retry != null && active?.type === 'book') fillBook(byNo.get(active.n), node('more'));
    });
    document.addEventListener('keydown', (e) => {
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.isComposing ||
        node('subjectDialog').open ||
        document.querySelector('.thursdayPrintDialog[open]')
      )
        return;
      if (active) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          navigate(e.key === 'ArrowLeft' ? -1 : 1);
        }
        return;
      }
      if (e.key === '/' && !e.target.matches('input,select,textarea')) {
        e.preventDefault();
        if (compact.matches) openSettings();
        node('q').focus();
        node('q').select();
      } else galleryKeys(e);
    });
    let touch;
    node('drawer').addEventListener(
      'touchstart',
      (e) => {
        touch = e.touches.length === 1 ? e.touches[0] : null;
      },
      { passive: true },
    );
    node('drawer').addEventListener(
      'touchend',
      (e) => {
        if (!touch) return;
        const x = touch.clientX - e.changedTouches[0].clientX,
          y = touch.clientY - e.changedTouches[0].clientY;
        touch = null;
        if (Math.abs(x) > 65 && Math.abs(x) > Math.abs(y) * 2 && !String(window.getSelection()))
          navigate(x > 0 ? 1 : -1);
      },
      { passive: true },
    );
    document.addEventListener(
      'error',
      (e) => {
        if (e.target.tagName !== 'IMG') return;
        const missing = document.createElement('span');
        missing.className = 'noCover';
        missing.textContent = e.target.alt;
        e.target.replaceWith(missing);
      },
      true,
    );
    window.addEventListener('popstate', fromURL);
    // Reflowing the covers changes the height of the observed shelf. Do it
    // after the observer has finished reporting the current frame's sizes.
    let pendingFrame;
    const resize = new ResizeObserver(() => {
      if (pendingFrame) return;
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = null;
        measureToolbar();
        const width = node('results').clientWidth;
        if (!cols || !pages.length || !width) return;
        if (columns(width, layout.columns) !== cols) changeLayout();
        else if (columnLimit(width) !== +node('zoom').max) syncLayout();
      });
    });
    resize.observe(node('results'));
    resize.observe(node('toolbar'));
  }
  async function start() {
    window.thursdayPrintSelection = () => ({ books: views.books, columns: cols });
    const response = await fetch('./books.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('목록을 불러오지 못했습니다.');
    const data = await response.json();
    catalog.books = asArray(data.books);
    catalog.sessions = asArray(data.sessions);
    catalog.subjects = asArray(data.subjects);
    for (const s of catalog.sessions) bySession.set(s.session, s);
    for (const b of catalog.books) {
      byNo.set(b.no, b);
      if (!sessionBooks.has(b.session)) sessionBooks.set(b.session, []);
      sessionBooks.get(b.session).push(b);
    }
    setupFilters();
    bind();
    await fromURL();
  }
  start().catch(() => {
    node('results').setAttribute('aria-busy', 'false');
    node('results').innerHTML =
      '<p class="empty">목요특강 목록을 불러오지 못했습니다. <a href="./">다시 열기</a></p>';
  });
})();
