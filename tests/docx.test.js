const test = require('node:test');
const assert = require('node:assert');
const D = require('../docx.js');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const book = {
  title: '책 & 제목', sources: [{ id: 's1', title: '민법 <제99조>', url: 'https://a.b/?x=1&y=2' }],
  images: { i1: { dataUrl: PNG, w: 4000, h: 1000 } },
  chapters: [{ title: '첫 장', content: '<h3>첫 장</h3><p>본문 <b>강조</b><small>(작게)</small> <span class="ed" data-orig="원래 > 글">다듬음</span><sup class="src" data-src="s1">1</sup></p><p>((메모))</p><figure data-img="i1">현장</figure><table><caption>표</caption><tr><th>가</th><th>나</th></tr><tr><td>1</td></tr></table>끝 글' }],
};
test('parseBlocks는 문단·사진·표를 나눈다', () => {
  assert.deepEqual(D.parseBlocks(book.chapters[0].content).map(b => b.type), ['h3', 'p', 'p', 'figure', 'table', 'p']);
  assert.equal(D.parseBlocks(book.chapters[0].content, { dropTodos: true }).length, 5);
});
test('crc32 표준값', () => assert.equal(D.crc32(new TextEncoder().encode('123456789')), 0xCBF43926));
test('build는 본문, 각주, 사진, 표를 담고 원문·메모는 내보내지 않는다', () => {
  const s = Buffer.from(D.build(book, { dropTodos: true })).toString('utf8');
  ['책 &amp; 제목', '강조', '(작게)', '다듬음', '민법 &lt;제99조&gt; https://a.b/?x=1&amp;y=2', 'word/media/image1.png', '<w:tbl>', '끝 글', 'cx="5400000" cy="1350000"'].forEach(t => assert.ok(s.includes(t), t));
  ['원래', '메모', 'data-orig'].forEach(t => assert.ok(!s.includes(t), t));
  assert.equal(s.split('첫 장').length - 1, 1);
});
test('clipboard는 서식 있는 글과 일반 글을 만든다', () => {
  const c = D.clipboard(book, { dropTodos: true, single: true });
  assert.ok(c.html.includes('<b>강조</b>') && c.html.includes('<table') && c.text.includes('가\t나') && c.text.includes('[1] 민법'));
});
