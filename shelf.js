"use strict";
const byId = id => document.getElementById(id);
const shelf = byId("shelf");
const controls = byId("filters");
const columns = byId("columns");
let catalog, selected = [];
const clean = value => String(value ?? "").normalize("NFKC").toLocaleLowerCase("ko").replace(/\s+/g, "");
const option = (select, label, value = label) => select.add(new Option(label, value));

function resizeShelf() {
  const maximum = Math.max(1, Math.min(30, Math.floor(shelf.clientWidth / 82)));
  const automatic = Math.max(1, Math.min(14, Math.round(shelf.clientWidth / 180)));
  const count = Math.min(maximum, Number(columns.value) || automatic);
  shelf.style.setProperty("--columns", String(count));
  for (let start = 0; start < selected.length; start += count) {
    const row = selected.slice(start, start + count);
    const base = 15 / 22;
    const sum = row.reduce((total, book) => total + (book.aspect || base), (count - row.length) * base);
    row.forEach((book, index) => {
      shelf.children[start + index].style.setProperty("--share", (book.aspect || base) / sum);
    });
  }
}
function makeBook(book, first) {
  const card = document.createElement("article");
  card.className = "book";
  card.style.setProperty("--aspect", book.aspect || 15 / 22);
  const content = document.createElement(book.url ? "a" : "div");
  content.className = "bookLink";
  if (book.url) {
    content.href = book.url;
    content.target = "_blank";
    content.rel = "noopener noreferrer";
    content.title = "도서 정보와 표지 출처";
  }
  if (book.cover) {
    const image = new Image();
    image.src = book.cover;
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    content.append(image);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "coverText";
    placeholder.textContent = book.title;
    placeholder.setAttribute("aria-hidden", "true");
    content.append(placeholder);
  }
  const title = document.createElement("strong");
  title.textContent = book.title;
  content.append(title);
  const credit = document.createElement("small");
  credit.textContent = [book.credit, book.publisher].filter(Boolean).join(" · ");
  content.append(credit);
  card.append(content);
  if (book.cover_source && book.cover_source !== book.url) {
    const source = document.createElement("a");
    source.className = "post";
    source.href = book.cover_source;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.textContent = "표지 출처 ↗";
    card.append(source);
  }
  if (first) {
    const stamp = document.createElement("small");
    stamp.textContent = book.session + "회 · " + book.date.replaceAll("-", ".");
    card.append(stamp);
    const session = catalog.sessions.find(item => item.session === book.session);
    if (session?.post) {
      const link = document.createElement("a");
      link.className = "post";
      link.href = session.post;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "박자세 게시글 ↗";
      card.append(link);
    }
  }
  return card;
}
function render() {
  const terms = byId("query").value.trim().split(/\s+/).filter(Boolean).map(clean);
  const year = byId("year").value;
  const subject = byId("subject").value;
  selected = catalog.books.filter(book => {
    if ((year && !book.date.startsWith(year)) || (subject && book.subject !== subject)) return false;
    const key = clean([book.title, book.credit, book.publisher, book.isbn, book.subject, book.session + "회"].join(" "));
    return terms.every(term => /^\d+회$/.test(term) ? parseInt(term) === book.session : key.includes(term));
  });
  const recent = byId("sort").value === "latest";
  selected.sort((a, b) => (recent ? b.session - a.session : a.session - b.session) || a.no - b.no);
  shelf.replaceChildren(...selected.map((book, i) => makeBook(book, selected[i - 1]?.session !== book.session)));
  byId("count").textContent = selected.length ? selected.length + "권 · " + new Set(selected.map(book => book.session)).size + "회" : "조건에 맞는 도서가 없습니다.";
  resizeShelf();
}
async function loadShelf() {
  const result = await fetch("./books.json");
  if (!result.ok) throw Error("목록을 불러올 수 없습니다.");
  catalog = await result.json();
  for (const year of [...new Set(catalog.sessions.map(item => item.date.slice(0, 4)))].sort().reverse()) option(byId("year"), year);
  for (const subject of [...new Set(catalog.books.map(item => item.subject))].filter(Boolean).sort()) option(byId("subject"), subject);
  for (let n = 1; n <= 30; n++) option(columns, n + "열", n);
  for (const session of catalog.sessions.filter(item => item.post)) {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.href = session.post;
    link.rel = "noopener noreferrer";
    link.target = "_blank";
    link.textContent = session.session + "회 · " + session.date;
    row.append(link);
    byId("posts").append(row);
  }
  controls.addEventListener("submit", event => {event.preventDefault(); render();});
  controls.addEventListener("input", render);
  new ResizeObserver(resizeShelf).observe(shelf);
  window.thursdayPrintSelection = () => ({books: selected, columns: Number(columns.value) || 8});
  render();
}
loadShelf().catch(() => {byId("count").textContent = "도서 목록을 불러오지 못했습니다. 새로고침해 주세요.";});
