const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

test('newBook은 기본 구조를 만든다', () => {
  const b = C.newBook('경매 실전');
  assert.equal(b.schema, 1);
  assert.equal(b.book.title, '경매 실전');
  assert.deepEqual(b.chapters, []);
  assert.deepEqual(b.memos, []);
  assert.deepEqual(b.requests, []);
  assert.deepEqual(b.sources, []);
  assert.equal(b.lock, null);
});

test('normalizeBook은 빠진 필드를 채우고 기존 값은 유지한다', () => {
  const b = C.normalizeBook({ book: { title: 'X' }, chapters: [{ id: 'c1', title: '1장' }] });
  assert.equal(b.book.title, 'X');
  assert.equal(b.book.targetPages, 350);
  assert.equal(b.chapters[0].content, '');
  assert.equal(b.chapters[0].status, 'memo');
  assert.deepEqual(b.memos, []);
});

test('sanitizeHtml은 허용 태그만 남긴다', () => {
  const dirty = '<p style="x">안녕<script>alert(1)</script><span class="ai">보충</span>' +
    '<span class="evil">글</span><sup class="src" data-src="s1">1</sup><a href="x">링크</a></p>';
  assert.equal(C.sanitizeHtml(dirty),
    '<p>안녕<span class="ai">보충</span>글<sup class="src" data-src="s1">1</sup>링크</p>');
});

test('sanitizeHtml은 mark와 div를 벗겨내고 div는 문단으로 바꾼다', () => {
  assert.equal(C.sanitizeHtml('<div>가<mark class="todo">((메모))</mark></div>'), '<p>가((메모))</p>');
});

test('textToHtml과 htmlToText는 서로 되돌린다', () => {
  const html = C.textToHtml('첫 줄\n둘째 <줄>\n\n셋째');
  assert.equal(html, '<p>첫 줄</p><p>둘째 &lt;줄&gt;</p><p>셋째</p>');
  assert.equal(C.htmlToText(html), '첫 줄\n둘째 <줄>\n셋째');
});

test('countChars와 estimatePages', () => {
  assert.equal(C.countChars('가 나\n다'), 4);
  assert.equal(C.estimatePages(1300), 2);
  assert.equal(C.estimatePages(0), 0);
});

test('highlightTodos는 (( ))를 강조한다', () => {
  assert.equal(C.highlightTodos('<p>a ((찾아보기)) b</p>'),
    '<p>a <mark class="todo">((찾아보기))</mark> b</p>');
});

test('confirmAi는 ai 표시를 제거한다', () => {
  assert.equal(C.confirmAi('<p>가<span class="ai">나</span>다</p>'), '<p>가나다</p>');
});

test('pushVersion은 챕터당 최대 개수를 유지한다', () => {
  let v = {};
  for (let i = 0; i < 12; i++) v = C.pushVersion(v, 'c1', 'v' + i, 'me', 10);
  assert.equal(v.c1.length, 10);
  assert.equal(v.c1[0].content, 'v11');
  assert.equal(v.c1[9].content, 'v2');
});

test('pushVersion은 직전과 같은 내용이면 추가하지 않는다', () => {
  let v = C.pushVersion({}, 'c1', 'a', 'me');
  v = C.pushVersion(v, 'c1', 'a', 'me');
  assert.equal(v.c1.length, 1);
});

test('decideSync', () => {
  assert.equal(C.decideSync({ lastSyncedAt: 't1', remoteUpdatedAt: 't1', dirty: false }), 'none');
  assert.equal(C.decideSync({ lastSyncedAt: 't1', remoteUpdatedAt: 't1', dirty: true }), 'push');
  assert.equal(C.decideSync({ lastSyncedAt: 't1', remoteUpdatedAt: 't2', dirty: false }), 'pull');
  assert.equal(C.decideSync({ lastSyncedAt: 't1', remoteUpdatedAt: 't2', dirty: true }), 'conflict');
  assert.equal(C.decideSync({ lastSyncedAt: null, remoteUpdatedAt: null, dirty: true }), 'push');
  assert.equal(C.decideSync({ lastSyncedAt: null, remoteUpdatedAt: 't2', dirty: false }), 'pull');
});

test('sanitizeHtml은 다듬은 문장(span.ed)과 원문을 보존한다', () => {
  const html = '<p><span class="ed" data-orig="낙찰가가 &quot;높아짐&quot; <b>">낙찰가가 높아진다.</span></p>';
  const out = C.sanitizeHtml(html);
  assert.equal(out, '<p><span class="ed" data-orig="낙찰가가 &quot;높아짐&quot; &lt;b&gt;">낙찰가가 높아진다.</span></p>');
  assert.equal(C.sanitizeHtml(out), out);
  // 브라우저가 속성 안의 > 를 그대로 내보내도 깨지지 않는다
  assert.equal(C.sanitizeHtml('<p><span class="ed" data-orig="a > b">c</span></p>'), '<p><span class="ed" data-orig="a &gt; b">c</span></p>');
});

test('confirmAi는 다듬은 문장 표시도 제거한다', () => {
  assert.equal(C.confirmAi('<p><span class="ed" data-orig="가">가.</span><span class="ai">나</span></p>'), '<p>가.나</p>');
});

test('trashChapter/restoreChapter는 챕터를 휴지통에 넣고 제자리로 되돌린다', () => {
  const b = C.normalizeBook({ chapters: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B', content: '<p>본문</p>' }, { id: 'c', title: 'C' }] });
  assert.deepEqual(b.trash, []);
  C.trashChapter(b, 'b', 't1');
  assert.deepEqual(b.chapters.map(c => c.id), ['a', 'c']);
  assert.equal(b.trash[0].content, '<p>본문</p>');
  assert.equal(b.trash[0].deletedAt, 't1');
  C.restoreChapter(b, 'b');
  assert.deepEqual(b.chapters.map(c => c.id), ['a', 'b', 'c']);
  assert.equal(b.trash.length, 0);
  assert.equal(b.chapters[1].deletedAt, undefined);
  // 앞 챕터도 지워졌으면 원래 순번 근처로 돌아간다
  C.trashChapter(b, 'a'); C.trashChapter(b, 'b');
  C.restoreChapter(b, 'b');
  assert.deepEqual(b.chapters.map(c => c.id), ['b', 'c']);
  // 첫 챕터는 맨 앞으로
  C.restoreChapter(b, 'a');
  assert.deepEqual(b.chapters.map(c => c.id), ['a', 'b', 'c']);
});

test('sanitizeHtml은 작은 글씨(small)를 보존한다', () => {
  assert.equal(C.sanitizeHtml('<p>정착물<small style="x">(이하 건물)</small></p>'), '<p>정착물<small>(이하 건물)</small></p>');
});

test('sanitizeHtml은 표와 사진 자리를 보존하고 부속 태그는 버린다', () => {
  const t = '<table class="x"><caption>표 1</caption><tbody><tr><th>가</th><td style="a">1<br>2</td></tr></tbody></table>';
  assert.equal(C.sanitizeHtml(t), '<table><caption>표 1</caption><tr><th>가</th><td>1<br>2</td></tr></table>');
  assert.equal(C.sanitizeHtml('<figure data-img="i1" contenteditable="false"><img src="data:x"><figcaption>설명</figcaption></figure>'), '<figure data-img="i1">설명</figure>');
  assert.equal(C.htmlToText('<p>앞</p><table><tr><th>가</th><th>나</th></tr><tr><td>1</td><td>2</td></tr></table><figure data-img="i">설명</figure>'), '앞\n가 | 나\n1 | 2\n설명');
});
