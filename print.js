/* The PDF uses a small embedded Korean font and one image object per cover.
   Page coordinates are in points. No full-page bitmap is allocated, even at A0. */
(() => {
  'use strict';
  const paperSizes = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189] };
  const points = (mm) => (mm * 72) / 25.4;
  const fixed = (n) => n.toFixed(3);
  const hex = (value) => value.toString(16).padStart(4, '0');
  const fontURL = new URL(document.currentScript.src);
  fontURL.pathname = fontURL.pathname.replace(/print\.js$/, 'print-font.json');
  const logoURL = new URL(document.currentScript.src);
  logoURL.pathname = logoURL.pathname.replace(/print\.js$/, 'print-logo.png');
  const baseRatio = 15 / 22;
  const imageDPI = 300;

  function aspect(book) {
    if (book.aspect > 0) return book.aspect;
    if (book.cover_box?.length === 6) {
      const [, , left, top, right, bottom] = book.cover_box;
      if (right > left && bottom > top) return (right - left) / (bottom - top);
    }
    return baseRatio;
  }

  function dimensions(paper, direction) {
    const size = paperSizes[paper];
    return direction === 'landscape' ? [size[1], size[0]] : size;
  }

  function layout(books, columns, size, singlePage) {
    const [width, height] = size.map(points);
    const short = Math.min(width, height);
    const margin = Math.max(points(9), short * 0.023);
    const heading = Math.max(14, short * 0.0175);
    const top = margin + heading * 1.75;
    const usableWidth = width - margin * 2;
    const logoWidth = Math.min(points(190), usableWidth * 0.235, short * 0.29);
    const logoHeight = logoWidth * 352 / 2357;
    const footer = logoHeight + Math.max(points(4), short * 0.012);
    const usableHeight = height - top - margin - footer;
    const gap = Math.min((usableWidth / columns) * 0.09, short * 0.006);
    const innerWidth = usableWidth - gap * (columns - 1);
    const columnWidth = innerWidth / columns;
    const rows = Math.ceil(books.length / columns);
    const labelSize = Math.min(columnWidth / 9.4, Math.max(8.6, short * 0.0058));
    const captionSpace = labelSize * 1.72;
    const naturalHeight = columnWidth / baseRatio;
    const rowCount = singlePage
      ? rows
      : Math.max(1, Math.floor((usableHeight + gap) / (naturalHeight + captionSpace + gap)));
    const rowHeight = Math.min(naturalHeight, (usableHeight + gap) / rowCount - captionSpace - gap);
    const rowPitch = rowHeight + captionSpace + gap;
    const capacity = rowCount * columns;
    return {
      width,
      height,
      margin,
      heading,
      logoWidth,
      logoHeight,
      top,
      gap,
      columnWidth,
      labelSize,
      rowHeight,
      rowPitch,
      innerWidth,
      columns,
      capacity,
      pageCount: Math.ceil(books.length / capacity),
    };
  }

  function poster(books, size) {
    // Choose the largest common cover height that keeps the whole selection together.
    let best;
    for (let n = 1; n <= Math.min(books.length, 120); n++) {
      const candidate = layout(books, n, size, true);
      if (!best || candidate.rowHeight > best.rowHeight) best = candidate;
    }
    return best;
  }

  class PDF {
    constructor() {
      this.objects = [null, null, null]; // object 1 is the page tree, 2 the document
      this.pages = [];
    }

    add(dictionary, stream) {
      const object =
        stream === undefined
          ? new Blob(['<< ', dictionary, ' >>'])
          : new Blob([
              '<< ',
              dictionary,
              ' /Length ',
              String(stream.size),
              ' >>\nstream\n',
              stream,
              '\nendstream',
            ]);
      this.objects.push(object);
      return this.objects.length - 1 + ' 0 R';
    }

    addFont(data) {
      const bytes = Uint8Array.from(atob(data.ttf), (ch) => ch.charCodeAt(0));
      const fontFile = this.add('/Length1 ' + bytes.length, new Blob([bytes]));
      const name = '/ThursdayLabels-Regular';
      const descriptor = this.add(
        '/Type /FontDescriptor /FontName ' +
          name +
          ' /Flags 4 /FontBBox [' +
          data.bbox.join(' ') +
          '] /ItalicAngle 0 /Ascent ' +
          data.ascent +
          ' /Descent ' +
          data.descent +
          ' /CapHeight 720 /StemV 85 /FontFile2 ' +
          fontFile,
      );
      const widths = Object.values(data.glyphs)
        .sort(([a], [b]) => a - b)
        .map(([id, w]) => id + ' [' + w + ']')
        .join(' ');
      const descendant = this.add(
        '/Type /Font /Subtype /CIDFontType2 /BaseFont ' +
          name +
          ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity' +
          ' /FontDescriptor ' +
          descriptor +
          ' /W [' +
          widths +
          ']',
      );
      const codes = Object.entries(data.glyphs).map(
        ([ch, [id]]) => '<' + hex(id) + '> <' + hex(ch.codePointAt(0)) + '>',
      );
      const cmap = [
        '/CIDInit /ProcSet findresource begin',
        '12 dict begin',
        'begincmap',
        '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
        '/CMapName /ThursdayLabels-UCS def',
        '/CMapType 2 def',
        '1 begincodespacerange',
        '<0000> <FFFF>',
        'endcodespacerange',
        codes.length + ' beginbfchar',
        ...codes,
        'endbfchar',
        'endcmap',
        'CMapName currentdict /CMap defineresource pop',
        'end',
        'end',
        '',
      ].join('\n');
      const unicode = this.add('', new Blob([cmap]));
      this.font = this.add(
        '/Type /Font /Subtype /Type0 /BaseFont ' +
          name +
          ' /Encoding /Identity-H /DescendantFonts [' +
          descendant +
          '] /ToUnicode ' +
          unicode,
      );
      this.glyphs = data.glyphs;
    }

    label(text, x, y, size, alignment = 0, limit = Infinity) {
      const glyphs = Array.from(text, (ch) => this.glyphs[ch]);
      const em = glyphs.reduce((sum, glyph) => sum + glyph[1], 0) / 1000;
      const actual = Math.min(size, limit / em);
      const left = x - em * actual * alignment;
      return (
        'BT /F ' +
        fixed(actual) +
        ' Tf ' +
        fixed(left) +
        ' ' +
        fixed(y) +
        ' Td <' +
        glyphs.map((glyph) => hex(glyph[0])).join('') +
        '> Tj ET'
      );
    }

    page(plan, commands, images) {
      const stream = this.add('', new Blob([commands.join('\n')]));
      const mediaBox = [0, 0, fixed(plan.width), fixed(plan.height)].join(' ');
      const ref = this.add(
        '/Type /Page /Parent 1 0 R /MediaBox [' +
          mediaBox +
          '] /Resources << /Font << /F ' +
          this.font +
          ' >> /XObject << ' +
          images.join(' ') +
          ' >> >> /Contents ' +
          stream,
      );
      this.pages.push(ref);
    }

    finish() {
      this.objects[1] = new Blob([
        '<< /Type /Pages /Count ',
        String(this.pages.length),
        ' /Kids [',
        this.pages.join(' '),
        '] >>',
      ]);
      this.objects[2] = new Blob(['<< /Type /Catalog /Pages 1 0 R >>']);
      const pieces = [new Blob(['%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'])];
      let offset = pieces[0].size;
      const crossRef = ['xref', '0 ' + this.objects.length, '0000000000 65535 f '];
      for (let id = 1; id < this.objects.length; id++) {
        crossRef.push(String(offset).padStart(10, '0') + ' 00000 n ');
        const object = new Blob([String(id), ' 0 obj\n', this.objects[id], '\nendobj\n']);
        pieces.push(object);
        offset += object.size;
      }
      pieces.push(
        crossRef.join('\n') +
          '\ntrailer\n<< /Size ' +
          this.objects.length +
          ' /Root 2 0 R >>\nstartxref\n' +
          offset +
          '\n%%EOF\n',
      );
      return new Blob(pieces, { type: 'application/pdf' });
    }
  }

  async function coverImage(book, width, height) {
    const canvas = document.createElement('canvas');
    const source = book.cover ? new Image() : null;
    if (source) {
      source.src = book.cover;
      try {
        await source.decode();
      } catch {
        throw Error(
          '《' + book.title + '》 표지를 불러오지 못했습니다. 연결 상태를 확인한 후 다시 시도하세요.',
        );
      }
    }
    try {
      const bounds = book.cover_box;
      const crop =
        source && bounds && bounds[0] === source.naturalWidth && bounds[1] === source.naturalHeight;
      const [x, y, right, bottom] = crop
        ? bounds.slice(2)
        : [0, 0, source?.naturalWidth || 600, source?.naturalHeight || 880];
      const sourceWidth = right - x,
        sourceHeight = bottom - y;
      const scale = Math.min(
        1,
        (width * imageDPI) / (72 * sourceWidth),
        (height * imageDPI) / (72 * sourceHeight),
      );
      canvas.width = Math.max(1, Math.round(sourceWidth * scale));
      canvas.height = Math.max(1, Math.round(sourceHeight * scale));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = source ? '#fff' : '#ecf3ef';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (source) {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(source, x, y, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
      } else {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#19473e';
        ctx.font = '600 ' + canvas.width / 10 + 'px sans-serif';
        const lines = book.title.match(/.{1,8}/gu) || [];
        lines
          .slice(0, 8)
          .forEach((line, i) =>
            ctx.fillText(
              line,
              canvas.width / 2,
              canvas.height / 2 + (i - (Math.min(lines.length, 8) - 1) / 2) * canvas.width * 0.14,
              canvas.width * 0.88,
            ),
          );
      }
      const data = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.96));
      if (!data) throw Error('표지 변환에 실패했습니다. 다시 시도하세요.');
      return { data, width: canvas.width, height: canvas.height };
    } finally {
      canvas.width = canvas.height = 1;
    }
  }

  async function logoObject(pdf) {
    const logo = new Image();
    logo.src = logoURL.href;
    await logo.decode();
    const canvas = document.createElement('canvas');
    canvas.width = logo.naturalWidth;
    canvas.height = logo.naturalHeight;
    const ctx = canvas.getContext('2d', {alpha:false});
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(logo, 0, 0);
    const description = '/Type /XObject /Subtype /Image /Width ' + canvas.width + ' /Height ' +
      canvas.height + ' /ColorSpace /DeviceRGB /BitsPerComponent 8';
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const rgb = new Uint8Array(canvas.width * canvas.height * 3);
    for (let src = 0, dest = 0; src < pixels.length; src += 4) {
      rgb[dest++] = pixels[src];
      rgb[dest++] = pixels[src+1];
      rgb[dest++] = pixels[src+2];
    }
    canvas.width = canvas.height = 1;
    const raw = new Blob([rgb]);
    if (typeof CompressionStream === 'undefined') return pdf.add(description, raw);
    const compressed = raw.stream().pipeThrough(new CompressionStream('deflate'));
    return pdf.add(description + ' /Filter /FlateDecode', await new Response(compressed).blob());
  }

  async function render(books, plan, signal, progress) {
    const font = await fetch(fontURL, { signal });
    if (!font.ok) throw Error('인쇄 글꼴을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.');
    const pdf = new PDF();
    pdf.addFont(await font.json());
    const logo = await logoObject(pdf);
    const logoX = plan.width - plan.margin - plan.logoWidth;
    for (let start = 0; start < books.length; start += plan.capacity) {
      const page = pdf.pages.length + 1;
      const headingY = plan.height - plan.margin - plan.heading * 0.8;
      const commands = [
        `q ${fixed(plan.logoWidth)} 0 0 ${fixed(plan.logoHeight)} ${fixed(logoX)} ${fixed(plan.margin)} cm /Logo Do Q`,
        '0.08 0.19 0.17 rg',
        pdf.label('목요특강 추천도서', plan.margin, headingY, plan.heading),
        pdf.label(
          books.length + '권   ·   ' + page + ' / ' + plan.pageCount,
          plan.width - plan.margin,
          headingY,
          plan.heading * 0.67,
          1,
        ),
        '0.17 0.26 0.24 rg',
      ];
      const images = ['/Logo ' + logo];
      const end = Math.min(books.length, start + plan.capacity);
      for (let first = start; first < end; first += plan.columns) {
        const row = books.slice(first, Math.min(first + plan.columns, end));
        const ratios = row.map(aspect);
        const total = ratios.reduce((sum, ratio) => sum + ratio, (plan.columns - row.length) * baseRatio);
        const rowNumber = (first - start) / plan.columns;
        const height = Math.min(plan.rowHeight, plan.innerWidth / total);
        const bottom = plan.height - plan.top - rowNumber * plan.rowPitch - height;
        let x = plan.margin;
        // Limit concurrent source decodes on phones and when printing originals.
        for (let offset = 0; offset < row.length; offset += 3) {
          if (signal.aborted) throw signal.reason;
          const batch = row.slice(offset, offset + 3);
          const bitmaps = await Promise.all(
            batch.map((book, i) => coverImage(book, ratios[offset + i] * height, height)),
          );
          for (const [i, bitmap] of bitmaps.entries()) {
            const index = first + offset + i;
            const book = books[index];
            const image = pdf.add(
              '/Type /XObject /Subtype /Image /Width ' +
                bitmap.width +
                ' /Height ' +
                bitmap.height +
                ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
              bitmap.data,
            );
            const cell = (plan.innerWidth * ratios[offset + i]) / total;
            const width = height * ratios[offset + i];
            const name = '/I' + index;
            images.push(name + ' ' + image);
            commands.push(
              'q ' +
                fixed(width) +
                ' 0 0 ' +
                fixed(height) +
                ' ' +
                fixed(x + (cell - width) / 2) +
                ' ' +
                fixed(bottom) +
                ' cm ' +
                name +
                ' Do Q',
            );
            if (books[index - 1]?.session !== book.session) {
              const label = String(book.session).padStart(3, '0') + '회  ' + book.date.replaceAll('-', '.');
              commands.push(
                pdf.label(label, x + cell / 2, bottom - 1.17 * plan.labelSize, plan.labelSize, 0.5, cell),
              );
            }
            x += cell + plan.gap;
          }
          progress(first + offset + batch.length, page);
        }
      }
      pdf.page(plan, commands, images);
    }
    if (signal.aborted) throw signal.reason;
    return pdf.finish();
  }

  function install() {
    const button = document.querySelector('[data-thursday-pdf]');
    if (!button) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'thursdayPrintDialog';
    dialog.setAttribute('aria-labelledby', 'pdfHeading');
    dialog.innerHTML = `<form>
      <h2 id="pdfHeading">추천도서 PDF 다운로드</h2>
      <fieldset>
        <label>용지<select name="paper"><option>A4</option><option>A3</option><option>A2</option><option>A1</option><option>A0</option></select></label>
        <label>방향<select name="direction"><option value="landscape">가로</option><option value="portrait">세로</option></select></label>
        <label>한 줄의 열 수<input name="columns" type="number" inputmode="numeric" min="1" max="32" required></label>
        <label class="fit"><input name="poster" type="checkbox">한 장에 맞춰 열 수 자동 조절</label>
      </fieldset>
      <div class="printPreview" aria-live="polite">
        <div class="paper"><span></span></div>
        <div><strong data-pdf-count></strong><p data-dimensions></p></div>
      </div>
      <progress max="100" hidden></progress>
      <p data-pdf-status role="status"></p>
      <a data-pdf-file target="_blank" rel="noopener" hidden>만든 PDF 열기</a>
      <div class="printActions"><button type="button" data-close>닫기</button><button type="submit">PDF 저장</button></div>
    </form>`;
    document.body.append(dialog);
    const form = dialog.querySelector('form');
    const fields = form.elements;
    const status = form.querySelector('[data-pdf-status]');
    const progress = form.querySelector('progress');
    const submit = form.querySelector('[type=submit]');
    const close = form.querySelector('[data-close]');
    const openFile = form.querySelector('[data-pdf-file]');
    let books = [],
      plan,
      controller,
      manualColumns = 8;

    function clearFile() {
      if (!openFile.hidden) {
        const url = openFile.href;
        openFile.hidden = true;
        openFile.removeAttribute('href');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    }

    function preview() {
      clearFile();
      const size = dimensions(fields.paper.value, fields.direction.value);
      const single = fields.poster.checked;
      fields.columns.disabled = single;
      const manual = Math.max(1, Math.min(32, Math.round(Number(fields.columns.value))));
      plan = books.length && single ? poster(books, size) : layout(books, manual, size, false);
      if (single) fields.columns.value = plan.columns;
      form.querySelector('[data-pdf-count]').textContent =
        books.length + '권 · ' + plan.columns + '열 · ' + plan.pageCount + '쪽';
      form.querySelector('[data-dimensions]').textContent = size.join(' × ') + ' mm';
      const paper = form.querySelector('.paper');
      paper.style.aspectRatio = size[0] / size[1];
      paper.style.width = size[0] > size[1] ? '64px' : '45px';
      const lines = Math.max(
        1,
        Math.min(Math.ceil(books.length / plan.columns), plan.capacity / plan.columns),
      );
      paper.firstElementChild.style.backgroundSize = 100 / plan.columns + '% ' + 100 / lines + '%';
      status.textContent = books.length ? '' : '현재 조건에 맞는 도서가 없습니다.';
      submit.disabled = !books.length;
    }

    button.addEventListener('click', () => {
      const selection = window.thursdayPrintSelection?.();
      books = [...(selection?.books || [])];
      manualColumns = Math.max(1, Math.min(32, selection?.columns || 8));
      fields.columns.value = manualColumns;
      fields.poster.checked = false;
      preview();
      dialog.showModal();
    });
    form.addEventListener('input', (event) => {
      if (event.target === fields.columns) manualColumns = fields.columns.value;
      if (event.target === fields.poster && !fields.poster.checked) fields.columns.value = manualColumns;
      preview();
    });
    close.addEventListener('click', () => {
      if (controller) controller.abort();
      else dialog.close();
    });
    dialog.addEventListener('close', clearFile);
    dialog.addEventListener('cancel', (event) => {
      if (controller) {
        event.preventDefault();
        controller.abort();
      }
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (controller || !books.length) return;
      preview();
      controller = new AbortController();
      submit.disabled = true;
      form.querySelector('fieldset').disabled = true;
      close.textContent = '생성 취소';
      progress.max = books.length;
      progress.value = 0;
      progress.hidden = false;
      status.textContent = '표지를 준비하고 있습니다.';
      try {
        const blob = await render(books, plan, controller.signal, (done, page) => {
          progress.value = done;
          status.textContent = done + ' / ' + books.length + '권  ·  ' + page + ' / ' + plan.pageCount + '쪽';
        });
        const url = URL.createObjectURL(blob);
        const file = document.createElement('a');
        file.href = url;
        const direction = fields.direction.value === 'landscape' ? '가로' : '세로';
        file.download =
          ['목요특강-추천도서', books.length + '권', plan.columns + '열', fields.paper.value, direction].join(
            '-',
          ) + '.pdf';
        document.body.append(file);
        file.click();
        file.remove();
        openFile.href = url;
        openFile.hidden = false;
        status.textContent = plan.pageCount + '쪽 PDF를 만들었습니다.';
      } catch (error) {
        status.textContent = controller.signal.aborted
          ? 'PDF 생성을 취소했습니다.'
          : error.message || 'PDF를 만들지 못했습니다. 다시 시도하세요.';
      } finally {
        controller = null;
        progress.hidden = true;
        form.querySelector('fieldset').disabled = false;
        submit.disabled = false;
        close.textContent = '닫기';
      }
    });
  }
  install();
})();
