// 집필 앱 순수 로직 — 브라우저(window.BookCore)와 Node(require) 양쪽에서 사용
(function (root) {
  const CHARS_PER_PAGE = 650; // 신국판 1쪽 추정 글자수 (공백 포함)

  function uid(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function newBook(title) {
    return {
      schema: 1,
      book: { title: title || '제목 없는 책', targetPages: 350, styleRules: '"~다" 체로 쓴다. 저자는 스스로를 "필자"라고 부른다.' },
      chapters: [],
      memos: [],
      trash: [],
      requests: [],
      sources: [],
      lock: null,
      updatedAt: null,
      updatedBy: null,
    };
  }

  function normalizeBook(obj) {
    const base = newBook();
    const b = Object.assign({}, base, obj || {});
    b.book = Object.assign({}, base.book, (obj && obj.book) || {});
    ['chapters', 'memos', 'requests', 'sources', 'trash'].forEach(k => { if (!Array.isArray(b[k])) b[k] = []; });
    b.chapters = b.chapters.map(c => Object.assign({ id: uid('c'), title: '새 챕터', status: 'memo', content: '', updatedAt: null }, c));
    if (!b.images || typeof b.images !== 'object') b.images = {};
    if (!Array.isArray(b.imageGists)) b.imageGists = [];
    b.memos = b.memos.map(m => Object.assign({ id: uid('m'), text: '', createdAt: null }, m));
    b.requests = b.requests.map(r => Object.assign({ id: uid('r'), target: { kind: 'chapter' }, type: 'custom', instruction: '', status: 'pending', result: '', createdAt: null, doneAt: null }, r));
    if (b.lock === undefined) b.lock = null;
    return b;
  }

  // ── 본문 HTML 정리 ─────────────────────────────
  const SIMPLE = { p: 'p', div: 'p', h3: 'h3', b: 'b', strong: 'b', i: 'i', em: 'i', small: 'small', table: 'table', tr: 'tr', th: 'th', td: 'td', caption: 'caption' };

  function sanitizeHtml(html) {
    if (!html) return '';
    let s = String(html)
      .replace(/<(script|style)[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');
    const stack = { span: [], sup: [] };
    let out = '';
    let last = 0;
    const re = /<(\/?)([a-zA-Z0-9]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
    let m;
    while ((m = re.exec(s))) {
      out += s.slice(last, m.index);
      last = re.lastIndex;
      const closing = m[1] === '/';
      const tag = m[2].toLowerCase();
      const attrs = m[3] || '';
      if (tag === 'br') { out += '<br>'; continue; }
      if (SIMPLE[tag]) { out += closing ? `</${SIMPLE[tag]}>` : `<${SIMPLE[tag]}>`; continue; }
      if (tag === 'figure') {
        // 사진 자리. 이미지는 따로 저장하고 본문에는 id와 설명만 남긴다
        const id = ((attrs.match(/data-img\s*=\s*["']([^"']*)["']/i) || [])[1] || '').replace(/[^\w-]/g, '');
        out += closing ? '</figure>' : `<figure data-img="${id}">`; continue;
      }
      if (tag === 'span' || tag === 'sup') {
        if (closing) {
          const keep = stack[tag].pop();
          if (keep) out += `</${tag}>`;
          continue;
        }
        const cls = (attrs.match(/class\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
        if (tag === 'span' && /\bai\b/.test(cls)) { stack.span.push(true); out += '<span class="ai">'; continue; }
        if (tag === 'span' && /\bed\b/.test(cls)) {
          // Claude가 다듬은 작가 문장. data-orig에 원래 문장을 담는다
          const om = attrs.match(/data-orig\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
          const orig = om ? decodeEntities(om[1] != null ? om[1] : om[2]) : '';
          stack.span.push(true); out += `<span class="ed" data-orig="${escapeAttr(orig)}">`; continue;
        }
        if (tag === 'sup' && /\bsrc\b/.test(cls)) {
          const ds = ((attrs.match(/data-src\s*=\s*["']([^"']*)["']/i) || [])[1] || '').replace(/[^\w-]/g, '');
          stack.sup.push(true); out += `<sup class="src" data-src="${ds}">`; continue;
        }
        stack[tag].push(false);
        continue;
      }
      // 그 외 태그는 버리고 내용만 남긴다
    }
    out += s.slice(last);
    return out;
  }

  function decodeEntities(s) {
    return s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  }

  function escapeAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function htmlToText(html) {
    const t = String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|h3|div)>(?=<\/t[dh]>)/gi, '')
      .replace(/<\/t[dh]>\s*(?=<t[dh]>)/gi, ' | ')
      .replace(/<\/(p|h3|div|tr|caption|figure)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    return decodeEntities(t).replace(/\n{2,}/g, '\n').trim();
  }

  function textToHtml(text) {
    return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      .map(l => `<p>${escapeHtml(l)}</p>`).join('');
  }

  function countChars(text) {
    return String(text || '').replace(/[\r\n]/g, '').length;
  }

  function estimatePages(chars) {
    return Math.round((chars / CHARS_PER_PAGE) * 10) / 10;
  }

  function highlightTodos(html) {
    return String(html || '').replace(/\(\(([\s\S]*?)\)\)/g, '<mark class="todo">(($1))</mark>');
  }

  // 챕터를 휴지통으로 옮긴다. 복구할 때 제자리로 돌아가도록 원래 위치와 앞 챕터 id를 기억한다
  function trashChapter(b, id, nowIso) {
    const i = b.chapters.findIndex(c => c.id === id);
    if (i < 0) return b;
    const c = b.chapters[i];
    b.trash = [Object.assign({}, c, { deletedAt: nowIso || new Date().toISOString(), prevId: i > 0 ? b.chapters[i - 1].id : null, pos: i })]
      .concat((b.trash || []).filter(t => t.id !== id));
    b.chapters = b.chapters.filter(x => x.id !== id);
    return b;
  }

  function restoreChapter(b, id) {
    const t = (b.trash || []).find(x => x.id === id);
    if (!t) return b;
    const { deletedAt, prevId, pos, ...c } = t;
    if (b.chapters.some(x => x.id === c.id)) c.id = uid('c');
    let at;
    if (prevId === null) at = 0;
    else { const p = b.chapters.findIndex(x => x.id === prevId); at = p >= 0 ? p + 1 : Math.min(pos == null ? b.chapters.length : pos, b.chapters.length); }
    b.chapters.splice(at, 0, c);
    b.trash = b.trash.filter(x => x !== t);
    return b;
  }

  function confirmAi(html) {
    return String(html || '').replace(/<span class="(?:ai|ed)"[^>]*>([\s\S]*?)<\/span>/g, '$1');
  }

  // ── 버전 / 동기화 ─────────────────────────────
  function pushVersion(versions, chapterId, content, by, max) {
    max = max || 10;
    const v = Object.assign({}, versions || {});
    const list = (v[chapterId] || []).slice();
    if (list[0] && list[0].content === content) return v;
    list.unshift({ at: new Date().toISOString(), by: by || 'me', content });
    v[chapterId] = list.slice(0, max);
    return v;
  }

  // lastSyncedAt: 마지막으로 이 기기가 Gist와 맞춘 시점의 원격 updatedAt
  function decideSync({ lastSyncedAt, remoteUpdatedAt, dirty }) {
    const remoteChanged = !!remoteUpdatedAt && remoteUpdatedAt !== lastSyncedAt;
    if (remoteChanged) return dirty ? 'conflict' : 'pull';
    return dirty ? 'push' : 'none';
  }

  const api = {
    CORE_VERSION: 5, CHARS_PER_PAGE, uid, newBook, normalizeBook, sanitizeHtml, htmlToText, textToHtml, escapeHtml,
    countChars, estimatePages, highlightTodos, decodeEntities, confirmAi, trashChapter, restoreChapter, pushVersion, decideSync,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BookCore = api;
})(this);
