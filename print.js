/* Download an image-based PDF with one 300 dpi canvas per landscape page. */
(() => {
  "use strict";
  const dpi = 300;
  const papers = {A4: [297, 210], A3: [420, 297]};
  const mm = value => Math.round(value * dpi / 25.4);
  const encoder = new TextEncoder();

  function makePDF(images, paper) {
    const [width, height] = papers[paper].map(value => (value * 72 / 25.4).toFixed(3));
    const pieces = [], offsets = [0];
    let length = 0;
    function append(chunk) {
      const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
      pieces.push(bytes);
      length += bytes.byteLength;
    }
    function object(number, dictionary, stream) {
      offsets[number] = length;
      append(number + " 0 obj\n" + dictionary);
      if (stream) {
        append("\nstream\n");
        append(stream);
        append("\nendstream");
      }
      append("\nendobj\n");
    }
    append("%PDF-1.4\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    const refs = images.map((_, index) => (3 + index * 3) + " 0 R");
    object(2, "<< /Type /Pages /Count " + refs.length + " /Kids [" + refs.join(" ") + "] >>");
    for (const [index, image] of images.entries()) {
      const page = 3 + index * 3, drawing = page + 1, picture = page + 2;
      object(page, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + width + " " + height +
        "] /Resources << /XObject << /CoverPage " + picture + " 0 R >> >> /Contents " + drawing + " 0 R >>");
      const commands = encoder.encode("q " + width + " 0 0 " + height + " 0 0 cm /CoverPage Do Q");
      object(drawing, "<< /Length " + commands.length + " >>", commands);
      object(picture, "<< /Type /XObject /Subtype /Image /Width " + image.width + " /Height " + image.height +
        " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + image.data.length + " >>", image.data);
    }
    const startxref = length;
    append("xref\n0 " + offsets.length + "\n0000000000 65535 f \n");
    for (const offset of offsets.slice(1)) append(String(offset).padStart(10, "0") + " 00000 n \n");
    append("trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + startxref + "\n%%EOF\n");
    return new Blob(pieces, {type: "application/pdf"});
  }

  async function loadCover(book) {
    if (!book.cover) return null;
    const image = new Image();
    image.src = book.cover;
    try {
      await image.decode();
      return image;
    } catch {
      return null;
    }
  }
  function drawCover(ctx, book, image, x, y, w, h) {
    if (!image) {
      ctx.fillStyle = "#eaf0ec";
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "#426457";
      ctx.font = "500 " + Math.min(48, w / 8) + 'px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
      ctx.fillText(book.title, x + w / 2, y + h / 2, w * .86);
      return;
    }
    const box = book.cover_box;
    const [left, top, right, bottom] = box?.length === 6 && box[0] === image.naturalWidth && box[1] === image.naturalHeight
      ? box.slice(2) : [0, 0, image.naturalWidth, image.naturalHeight];
    const scale = Math.min(w / (right - left), h / (bottom - top));
    const width = (right - left) * scale, height = (bottom - top) * scale;
    ctx.drawImage(image, left, top, right - left, bottom - top, x + (w - width) / 2, y + (h - height), width, height);
  }
  function aspectFor(book) {
    if (book.aspect > 0) return book.aspect;
    if (book.cover_box?.length === 6) {
      const [, , left, top, right, bottom] = book.cover_box;
      if (right > left && bottom > top) return (right - left) / (bottom - top);
    }
    return 15 / 22;
  }
  function jpeg(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(async blob => {
        if (!blob) return reject(Error("PDF 페이지를 만들 수 없습니다."));
        try { resolve(new Uint8Array(await blob.arrayBuffer())); } catch (error) { reject(error); }
      }, "image/jpeg", .94);
    });
  }
  async function renderPDF(books, columns, paper, progress) {
    const [width, height] = papers[paper].map(mm);
    const margin = mm(10), header = mm(16), footer = mm(9);
    const gap = Math.round(Math.min(mm(3), width / columns * .12));
    const cell = Math.floor((width - margin * 2 - gap * (columns - 1)) / columns);
    const typeSize = Math.max(16, Math.min(mm(3.2), Math.floor(cell / 6.2)));
    const caption = typeSize * 3, available = height - margin * 2 - header - footer;
    const coverHeight = Math.min(Math.round(cell * 22 / 15), available - caption);
    const rowHeight = coverHeight + caption + gap;
    const rows = Math.max(1, Math.floor((available + gap) / rowHeight));
    const perPage = columns * rows, totalPages = Math.ceil(books.length / perPage);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", {alpha: false});
    ctx.imageSmoothingQuality = "high";
    const pages = [];
    let unavailable = 0;
    try {
      for (let start = 0; start < books.length; start += perPage) {
        const page = Math.floor(start / perPage) + 1;
        progress(page + " / " + totalPages + "쪽 만드는 중…");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "#15312a";
        ctx.textAlign = "left";
        ctx.font = '700 ' + mm(5) + 'px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
        ctx.fillText("목요특강 추천도서", margin, margin + mm(6));
        ctx.font = '500 ' + mm(3.1) + 'px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
        ctx.fillText(books.length + "권 · " + columns + "열", margin, margin + mm(11));
        ctx.textAlign = "right";
        ctx.fillText(page + " / " + totalPages, width - margin, height - margin);
        ctx.textAlign = "center";
        for (let rowStart = start; rowStart < Math.min(books.length, start + perPage); rowStart += columns) {
          const row = books.slice(rowStart, Math.min(rowStart + columns, start + perPage));
          const y = margin + header + Math.floor((rowStart - start) / columns) * rowHeight;
          const ratios = row.map(aspectFor);
          const total = ratios.reduce((sum, ratio) => sum + ratio, (columns - row.length) * 15 / 22);
          const rowWidth = width - 2 * margin - (columns - 1) * gap;
          const imageHeight = Math.min(coverHeight, rowWidth / total);
          const cellWidths = ratios.map(ratio => rowWidth * ratio / total);
          let x = margin;
          for (let batch = 0; batch < row.length; batch += 8) {
            const images = await Promise.all(row.slice(batch, batch + 8).map(loadCover));
            for (const [index, image] of images.entries()) {
              const position = batch + index, book = row[position], global = rowStart + position;
              const boxWidth = cellWidths[position];
              if (book.cover && !image) unavailable++;
              drawCover(ctx, book, image, x, y, boxWidth, imageHeight);
              ctx.fillStyle = "#1f302d";
              ctx.font = '600 ' + typeSize + 'px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
              ctx.fillText(book.title, x + boxWidth / 2, y + imageHeight + typeSize * 1.2, boxWidth);
              if (books[global - 1]?.session !== book.session) {
                ctx.fillStyle = "#415b51";
                ctx.font = '500 ' + Math.max(14, typeSize * .9) + 'px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
                ctx.fillText(book.session + "회 · " + book.date.replaceAll("-", "."), x + boxWidth / 2, y + imageHeight + typeSize * 2.45, boxWidth);
              }
              x += boxWidth + gap;
            }
          }
        }
        pages.push({data: await jpeg(canvas), width, height});
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      return {blob: makePDF(pages, paper), unavailable, pages: pages.length};
    } finally {
      canvas.width = canvas.height = 1;
    }
  }

  function install() {
    const button = document.querySelector("[data-thursday-pdf]");
    if (!button) return;
    const dialog = document.createElement("dialog");
    dialog.className = "thursdayPrintDialog";
    dialog.setAttribute("aria-label", "추천도서 PDF 다운로드");
    dialog.innerHTML = `<form>
      <h2>추천도서 PDF 다운로드</h2>
      <p data-pdf-count></p>
      <label>한 줄의 열 수 <input name="columns" type="number" min="1" max="30" required></label>
      <label>용지 <select name="paper"><option>A4</option><option>A3</option></select></label>
      <p class="printHint">가로 방향 · 300dpi</p>
      <p data-pdf-status role="status"></p>
      <div><button type="button" data-close>닫기</button><button type="submit">PDF 저장</button></div>
    </form>`;
    document.body.append(dialog);
    const form = dialog.querySelector("form");
    const count = dialog.querySelector("[data-pdf-count]");
    const status = dialog.querySelector("[data-pdf-status]");
    const submit = form.querySelector('[type="submit"]');
    const close = form.querySelector("[data-close]");
    let books = [];
    button.addEventListener("click", () => {
      const selection = window.thursdayPrintSelection?.();
      books = selection?.books ? [...selection.books] : [];
      form.elements.columns.value = Math.max(1, Math.min(30, selection?.columns || 8));
      count.textContent = books.length + "권";
      status.textContent = books.length ? "" : "현재 조건에 맞는 도서가 없습니다.";
      submit.disabled = !books.length;
      dialog.showModal();
    });
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => { if (close.disabled) event.preventDefault(); });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!books.length || submit.disabled) return;
      submit.disabled = close.disabled = true;
      try {
        const columns = Number(form.elements.columns.value), paper = form.elements.paper.value;
        const {blob, unavailable, pages} = await renderPDF(books, columns, paper, message => {status.textContent = message;});
        const url = URL.createObjectURL(blob);
        const file = document.createElement("a");
        file.href = url;
        file.download = "목요특강-추천도서-" + columns + "열-" + paper + ".pdf";
        document.body.append(file);
        file.click();
        file.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        status.textContent = pages + "쪽 저장 요청을 보냈습니다." + (unavailable ? " 표지 " + unavailable + "개는 제목으로 표시했습니다." : "");
      } catch {
        status.textContent = "PDF를 만들지 못했습니다. 다시 시도해 주세요.";
      } finally {
        submit.disabled = close.disabled = false;
      }
    });
  }
  install();
})();
