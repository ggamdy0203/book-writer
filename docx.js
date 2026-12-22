// 원고 → 워드(.docx) / 서식 있는 복사용 HTML. 외부 라이브러리 없이 브라우저와 Node에서 함께 쓴다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.BookDocx = factory(root.BookCore);
})(typeof self !== 'undefined' ? self : this, function (C) {
  const x = s => C.escapeHtml(String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')).replace(/"/g, '&quot;');

  // ── 본문 HTML → 블록 목록 ─────────────────────
  // {type:'p'|'h3', runs} · {type:'figure', img, runs} · {type:'table', caption, rows:[[{head, paras:[runs]}]]}
  function parseBlocks(html, opt) {
    let s = C.sanitizeHtml(html);
    if (opt && opt.dropTodos) s = s.replace(/\(\((?:(?!<\/(?:p|h3|td|th|figure|caption)>)[\s\S])*?\)\)/g, '');
    const blocks = [];
    let runs = null, table = null, cell = null, caption = null, sup = null;
    const f = { b: 0, i: 0, small: 0 };
    const target = () => {
      if (caption) return caption;
      if (cell) { if (!cell.paras.length) cell.paras.push([]); return cell.paras[cell.paras.length - 1]; }
      if (table) return null;
      if (!runs) { runs = []; blocks.push({ type: 'p', runs }); }
      return runs;
    };
    const re = /<(\/?)([a-z0-9]+)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+|<)/gi;
    let m;
    while ((m = re.exec(s))) {
      if (m[4] !== undefined) {
        if (sup) continue;
        const t = C.decodeEntities(m[4]).replace(/[\r\n]+/g, ' ');
        if (!t.trim() && (table && !cell && !caption || !table && !runs)) continue;
        const r = target();
        if (r) r.push({ t, b: f.b > 0, i: f.i > 0, small: f.small > 0 });
        continue;
      }
      const close = m[1] === '/', tag = m[2].toLowerCase();
      if (tag in f) f[tag] = Math.max(0, f[tag] + (close ? -1 : 1));
      else if (tag === 'br') { const r = target(); if (r) r.push({ br: true }); }
      else if (tag === 'sup') {
        if (close) sup = null;
        else { sup = (m[3].match(/data-src="([^"]*)"/) || [])[1] || '-'; const r = target(); if (r) r.push({ src: sup }); }
      } else if (tag === 'p' || tag === 'h3') {
        if (cell) { if (!close && cell.paras.length && cell.paras[cell.paras.length - 1].length) cell.paras.push([]); }
        else if (!table) { if (close) runs = null; else { runs = []; blocks.push({ type: tag, runs }); } }
      } else if (tag === 'figure') {
        if (close) runs = null;
        else { runs = []; blocks.push({ type: 'figure', img: (m[3].match(/data-img="([^"]*)"/) || [])[1] || '', runs }); }
      } else if (tag === 'table') {
        runs = null; cell = caption = null;
        if (close) table = null; else { table = { type: 'table', caption: [], rows: [] }; blocks.push(table); }
      } else if (table && tag === 'caption') caption = close ? null : table.caption;
      else if (table && tag === 'tr') { cell = null; if (!close) table.rows.push([]); }
      else if (table && (tag === 'td' || tag === 'th')) {
        if (close) cell = null;
        else { if (!table.rows.length) table.rows.push([]); cell = { head: tag === 'th', paras: [] }; table.rows[table.rows.length - 1].push(cell); }
      }
    }
    const filled = r => r.some(q => q.src || (q.t && q.t.replace(/\u00a0/g, ' ').trim()));
    return blocks.filter(b => b.type === 'figure' || (b.type === 'table' ? b.rows.some(r => r.length) : filled(b.runs)));
  }

  // ── ZIP (무압축) ────────────────────────────
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let off = 0;
    const head = (sig, size, fill) => { const b = new Uint8Array(size), v = new DataView(b.buffer); v.setUint32(0, sig, true); fill(v); return b; };
    files.forEach(([name, body]) => {
      const n = enc.encode(name), d = typeof body === 'string' ? enc.encode(body) : body, crc = crc32(d);
      const common = (v, o) => {
        v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 8, 0x21, true); // 날짜 1980-01-01
        v.setUint32(o + 10, crc, true); v.setUint32(o + 14, d.length, true); v.setUint32(o + 18, d.length, true); v.setUint16(o + 22, n.length, true);
      };
      const at = off;
      const h = head(0x04034b50, 30, v => common(v, 4));
      parts.push(h, n, d); off += 30 + n.length + d.length;
      central.push(head(0x02014b50, 46, v => { v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, at, true); }), n);
    });
    const size = central.reduce((s, u) => s + u.length, 0);
    const end = head(0x06054b50, 22, v => { v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, off, true); });
    const all = [...parts, ...central, end], out = new Uint8Array(all.reduce((s, u) => s + u.length, 0));
    let p = 0; all.forEach(u => { out.set(u, p); p += u.length; });
    return out;
  }

  function dataUrlBytes(url) {
    const m = String(url).match(/^data:image\/(png|jpe?g);base64,(.*)$/);
    if (!m) return null;
    const bin = atob(m[2]), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return { ext: m[1] === 'png' ? 'png' : 'jpeg', bytes: u };
  }

  // ── DOCX ────────────────────────────────────
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const MAX_W = 5400000, MAX_H = 6480000; // 본문 폭 150mm, 높이 180mm (EMU)

  // book: {title, chapters:[{title, content}], sources, images:{id:{dataUrl,w,h}}}, opt: {dropTodos, single}
  function build(book, opt) {
    opt = opt || {};
    const notes = [], media = [], srcs = book.sources || [];
    const font = f => `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}" w:cs="${f}"/>`;
    const run = q => {
      if (q.br) return '<w:r><w:br/></w:r>';
      if (q.src) {
        const s = srcs.find(k => k.id === q.src); if (!s) return '';
        notes.push(s.title + (s.url ? ' ' + s.url : ''));
        return `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${notes.length}"/></w:r>`;
      }
      const pr = (q.b ? '<w:b/>' : '') + (q.i ? '<w:i/>' : '') + (q.small ? '<w:sz w:val="16"/>' : '');
      return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${x(q.t)}</w:t></w:r>`;
    };
    const para = (style, runs, extra) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra || ''}</w:pPr>${runs.map(run).join('')}</w:p>`;
    const text = t => [{ t }];
    const image = b => {
      const im = (book.images || {})[b.img], d = im && dataUrlBytes(im.dataUrl);
      if (!d) return para('Caption', [{ t: '[사진을 불러오지 못했습니다] ' }, ...b.runs]);
      media.push(d); const n = media.length;
      let w = (im.w || 800) * 9525, h = (im.h || 600) * 9525;
      const k = Math.min(1, MAX_W / w, MAX_H / h); w = Math.round(w * k); h = Math.round(h * k);
      return `<w:p><w:pPr><w:pStyle w:val="Figure"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${n}" name="사진 ${n}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.${d.ext}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
        + (b.runs.length ? para('Caption', b.runs) : '');
    };
    const table = b => {
      const cols = Math.max(...b.rows.map(r => r.length)), W = 8504, cw = Math.floor(W / cols);
      const side = n => `<w:${n} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`;
      const cell = c => `<w:tc><w:tcPr><w:tcW w:w="${cw}" w:type="dxa"/>${c.head ? '<w:shd w:val="clear" w:color="auto" w:fill="EDEDED"/>' : ''}<w:vAlign w:val="center"/></w:tcPr>${(c.paras.length ? c.paras : [[]]).map(r => para(c.head ? 'TableHead' : 'TableText', r)).join('')}</w:tc>`;
      return (b.caption.length ? para('Caption', b.caption, '<w:keepNext/>') : '')
        + `<w:tbl><w:tblPr><w:tblW w:w="${W}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${cw}"/>`.repeat(cols)}</w:tblGrid>`
        + b.rows.filter(r => r.length).map(r => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${Array.from({ length: cols }, (_, i) => cell(r[i] || { paras: [] })).join('')}</w:tr>`).join('')
        + '</w:tbl><w:p><w:pPr><w:pStyle w:val="Figure"/></w:pPr></w:p>';
    };
    let body = opt.single ? '' : para('Title', text(book.title));
    book.chapters.forEach((c, i) => {
      body += para('Heading1', text(opt.single ? c.title : `${i + 1}장  ${c.title}`), opt.single ? '' : '<w:pageBreakBefore/>');
      const bl = parseBlocks(c.content, opt);
      // 챕터 제목과 똑같은 첫 소제목은 한 번만 쓴다
      if (bl[0] && bl[0].type === 'h3' && bl[0].runs.map(r => r.t || '').join('').trim() === c.title.trim()) bl.shift();
      body += bl.map(b => b.type === 'figure' ? image(b) : b.type === 'table' ? table(b) : para(b.type === 'h3' ? 'Heading2' : '', b.runs)).join('');
    });
    const document = `${HEAD}<w:document ${NS}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rFooter"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1701" w:right="1701" w:bottom="1701" w:left="1701" w:header="851" w:footer="851" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const st = (id, name, ppr, rpr, more) => `<w:style w:type="paragraph" ${id === 'Normal' ? 'w:default="1" ' : ''}w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}${more || ''}<w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
    const ind0 = '<w:ind w:firstLine="0"/>', sz = n => `<w:sz w:val="${n}"/><w:szCs w:val="${n}"/>`, G = font('맑은 고딕'), next = '<w:next w:val="Normal"/>';
    const styles = `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${font('바탕')}${sz(21)}<w:lang w:val="en-US" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault></w:docDefaults>`
      + st('Normal', 'Normal', '<w:spacing w:after="80" w:line="384" w:lineRule="auto"/><w:ind w:firstLine="210"/><w:jc w:val="both"/>', '')
      + st('Title', 'Title', `<w:spacing w:before="4000" w:after="400"/>${ind0}<w:jc w:val="center"/>`, `${G}<w:b/>${sz(48)}`, next)
      + st('Heading1', 'heading 1', `<w:keepNext/><w:spacing w:before="240" w:after="480"/>${ind0}<w:jc w:val="left"/><w:outlineLvl w:val="0"/>`, `${G}<w:b/>${sz(34)}`, next)
      + st('Heading2', 'heading 2', `<w:keepNext/><w:spacing w:before="400" w:after="160"/>${ind0}<w:jc w:val="left"/><w:outlineLvl w:val="1"/>`, `${G}<w:b/>${sz(25)}`, next)
      + st('Figure', 'Figure', `<w:keepNext/><w:spacing w:before="120" w:after="60" w:line="240" w:lineRule="auto"/>${ind0}<w:jc w:val="center"/>`, '')
      + st('Caption', 'caption', `<w:spacing w:before="60" w:after="160" w:line="280" w:lineRule="auto"/>${ind0}<w:jc w:val="center"/>`, `${G}${sz(18)}`)
      + st('TableText', 'Table Text', `<w:spacing w:before="40" w:after="40" w:line="280" w:lineRule="auto"/>${ind0}<w:jc w:val="center"/>`, `${G}${sz(18)}`)
      + st('TableHead', 'Table Head', `<w:spacing w:before="40" w:after="40" w:line="280" w:lineRule="auto"/>${ind0}<w:jc w:val="center"/>`, `${G}<w:b/>${sz(18)}`)
      + st('FootnoteText', 'footnote text', `<w:spacing w:after="0" w:line="260" w:lineRule="auto"/>${ind0}<w:jc w:val="left"/>`, sz(17))
      + '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style></w:styles>';
    const footnotes = `${HEAD}<w:footnotes ${NS}><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>`
      + notes.map((t, i) => `<w:footnote w:id="${i + 1}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> ${x(t)}</w:t></w:r></w:p></w:footnote>`).join('') + '</w:footnotes>';
    const footer = `${HEAD}<w:ftr ${NS}><w:p><w:pPr><w:pStyle w:val="Figure"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
    const settings = `${HEAD}<w:settings ${NS}><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr></w:settings>`;
    const ct = n => `<Override PartName="/word/${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${n === 'document' ? 'document.main' : n}+xml"/>`;
    const rel = (id, type, to) => `<Relationship Id="${id}" Type="${REL}${type}" Target="${to}"/>`;
    const RP = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
    return zip([
      ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>${['document', 'styles', 'footnotes', 'settings', 'footer'].map(ct).join('')}</Types>`],
      ['_rels/.rels', `${HEAD}${RP}${rel('rId1', 'officeDocument', 'word/document.xml')}</Relationships>`],
      ['word/document.xml', document],
      ['word/_rels/document.xml.rels', `${HEAD}${RP}${rel('rStyles', 'styles', 'styles.xml')}${rel('rNotes', 'footnotes', 'footnotes.xml')}${rel('rSettings', 'settings', 'settings.xml')}${rel('rFooter', 'footer', 'footer.xml')}${media.map((d, i) => rel('rImg' + (i + 1), 'image', `media/image${i + 1}.${d.ext}`)).join('')}</Relationships>`],
      ['word/styles.xml', styles], ['word/footnotes.xml', footnotes], ['word/settings.xml', settings], ['word/footer.xml', footer],
      ...media.map((d, i) => [`word/media/image${i + 1}.${d.ext}`, d.bytes]),
    ]);
  }

  // ── 복사용 HTML / 글 ──────────────────────────
  function clipboard(book, opt) {
    opt = opt || {};
    const used = [], srcs = book.sources || [];
    const no = id => { if (!srcs.some(s => s.id === id)) return ''; if (!used.includes(id)) used.push(id); return `[${used.indexOf(id) + 1}]`; };
    const H = runs => runs.map(q => q.br ? '<br>' : q.src ? `<sup>${no(q.src)}</sup>` : (h => { if (q.small) h = `<span style="font-size:8pt">${h}</span>`; if (q.i) h = `<i>${h}</i>`; return q.b ? `<b>${h}</b>` : h; })(x(q.t))).join('');
    const T = runs => runs.map(q => q.br ? '\n' : q.src ? no(q.src) : q.t).join('');
    let html = '', text = '';
    const add = (h, t) => { html += h; text += t + '\n'; };
    const P = 'margin:0 0 6pt;line-height:160%;text-indent:10pt;font-family:바탕;font-size:10.5pt';
    book.chapters.forEach((c, i) => {
      const title = opt.single ? c.title : `${i + 1}장  ${c.title}`;
      add(`<h1 style="font-family:'맑은 고딕';font-size:17pt">${x(title)}</h1>`, (i ? '\n\n' : '') + title + '\n');
      const bl = parseBlocks(c.content, opt);
      if (bl[0] && bl[0].type === 'h3' && T(bl[0].runs).trim() === c.title.trim()) bl.shift();
      bl.forEach(b => {
        if (b.type === 'h3') add(`<h2 style="font-family:'맑은 고딕';font-size:12.5pt">${H(b.runs)}</h2>`, '\n' + T(b.runs));
        else if (b.type === 'figure') add(`<p style="text-align:center;font-size:9pt">[사진] ${H(b.runs)}</p>`, `[사진] ${T(b.runs)}`);
        else if (b.type === 'table') add((b.caption.length ? `<p style="text-align:center;font-size:9pt">${H(b.caption)}</p>` : '')
          + `<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;width:100%">${b.rows.map(r => `<tr>${r.map(k => { const g = k.head ? 'th' : 'td'; return `<${g} style="border:1px solid #808080;padding:4pt;text-align:center;font-family:'맑은 고딕';font-size:9pt${k.head ? ';background:#ededed' : ''}">${k.paras.map(H).join('<br>') || '&nbsp;'}</${g}>`; }).join('')}</tr>`).join('')}</table><p>&nbsp;</p>`,
          (b.caption.length ? T(b.caption) + '\n' : '') + b.rows.map(r => r.map(k => k.paras.map(T).join(' ')).join('\t')).join('\n'));
        else add(`<p style="${P}">${H(b.runs)}</p>`, T(b.runs));
      });
    });
    if (used.length) {
      const refs = used.map((id, i) => { const s = srcs.find(k => k.id === id); return `[${i + 1}] ${s.title}${s.url ? ' ' + s.url : ''}`; });
      add(`<p><b>참고 자료</b></p>${refs.map(r => `<p style="font-size:9pt;margin:0">${x(r)}</p>`).join('')}`, '\n참고 자료\n' + refs.join('\n'));
    }
    return { html, text: text.trim() };
  }

  return { parseBlocks, build, clipboard, zip, crc32, dataUrlBytes };
});
