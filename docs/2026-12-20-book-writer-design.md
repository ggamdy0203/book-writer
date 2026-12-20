# 집필 앱 (book-writer) 설계

## 목적
처음 책을 쓰는 작가(부동산 경매 실용서, 300~400쪽 목표)가 틈틈이 메모하고 원고를 고치는 무료 집필 도구.
AI 보충과 검토는 앱 안에서 하지 않는다. 앱에 **요청을 쌓아 두면** 저녁에 집 PC의 Claude Code가 한꺼번에 처리한다.

## 사용 흐름
1. 낮: 폰이나 회사 PC에서 앱(GitHub Pages)을 연다. 메모를 남기고, 원고를 고치고, 요청을 등록한다. 요청에는 대상과 작가 의견을 적는다.
2. 저녁: 집 PC에서 Claude Code에 "요청 처리해줘"라고 한다.
3. Claude: Gist를 불러와 잠금을 건 뒤 요청을 하나씩 처리한다. 결과를 저장하고 잠금을 푼 다음 요약을 보고한다.
4. 작가: 다음 날 결과를 읽고 지우고 고친다. 그리고 새 요청을 등록한다. 이 과정을 반복한다.

## 구성
- `index.html`: 앱 전체를 담은 단일 파일. 순수 HTML, CSS, JS로 만든다.
- 저장: localStorage(즉시) + 비공개 GitHub Gist(동기화). Gist description은 `집필앱_데이터`.
  - `book_data.json`: 책 정보, 챕터, 메모, 요청, 출처
  - `book_versions.json`: 챕터별 이전 버전. 챕터당 최근 10개만 둔다.
- `tools/book.py`: Claude 쪽 도구. `gh api`를 사용하며 `pull`, `push`, `lock`, `unlock`, `status` 명령을 제공한다.
- `CLAUDE.md`: "요청 처리해줘" 처리 절차와 문체 규칙.

## 데이터 (book_data.json)
```js
{
  schema: 1,
  book: { title, targetPages: 350, styleRules: "~다 체, 필자" },
  chapters: [{ id, title, status: 'memo'|'draft'|'editing'|'done', content /*제한 HTML*/, updatedAt }],
  memos: [{ id, text, createdAt }],
  requests: [{ id, target: { kind: 'selection'|'chapter'|'book'|'memos', chapterId, text },
               type: 'order'|'expand'|'review'|'research'|'continue'|'classify'|'custom',
               instruction, status: 'pending'|'done', result, createdAt, doneAt }],
  sources: [{ id, title, url, note, checkedAt }],
  lock: null | { by: 'claude', at },
  updatedAt, updatedBy /*기기 id 또는 'claude'*/
}
```
챕터 배열의 순서가 곧 책의 순서다.

### 본문 형식 (제한 HTML)
- 허용하는 태그: `p`, `h3`, `b`, `i`, `br`, `span.ai`, `sup.src[data-src]`
- `span.ai`: Claude가 보충한 글. 연한 파란 배경으로 보인다. 작가가 "확정"하면 span이 제거된다.
- `sup.src`: 출처 번호. `sources[].id`와 연결된다.
- `(( ... ))`: 작가가 적는 할 일 메모. 화면에서 노란색으로 보이며, Claude가 처리할 때 요청으로 간주한다.
- 붙여넣기는 일반 텍스트로만 받는다.

## 앱 화면
- **왼쪽 사이드바**: 책 제목, 전체 글자수와 예상 쪽수(650자=1쪽 추정), 메모함, 챕터 목록, 요청 목록.
  - 챕터 목록: 추가, 이름 변경, 삭제, 끌어서 순서 변경, 상태 뱃지, 챕터별 쪽수.
- **가운데**: 선택한 챕터 편집기(contenteditable)와 자동 저장. 메모함을 고르면 메모 목록과 빠른 메모 입력창이 나온다. 각 메모는 "챕터로 보내기"와 "삭제"가 된다.
- **요청 작성 창**: 대상(선택한 글, 챕터, 책 전체, 메모함), 자주 쓰는 요청 버튼, 의견 입력, 등록.
- **요청 목록**: 대기와 완료로 나눈다. 완료된 요청은 Claude의 결과 메모를 보여 주고 "확인함"으로 정리한다.
- **버전 기록**: 챕터의 이전 버전을 보고 복원한다.
- **기타**: 출처 목록, 텍스트 가져오기(메모함 또는 새 챕터로), 내보내기(.txt / .md), GitHub 연결 설정.
- **휴대폰**: 사이드바가 서랍 메뉴로 바뀐다.

## 동기화와 충돌
- 편집 후 1초 뒤 localStorage에 저장하고, 4초 뒤 Gist에 저장한다.
- 앱을 열 때와 창으로 돌아올 때 Gist를 확인한다. 다른 기기나 Claude가 더 최근에 저장했으면 자동으로 불러온다. 단, 로컬에 아직 올리지 않은 수정이 있으면 어느 쪽을 쓸지 묻는다.
- Gist에 `lock`이 있으면 "Claude 작업 중" 배너를 띄우고 편집을 막는다.
- 1MB를 넘는 파일은 Gist 응답이 잘리므로 `raw_url`로 다시 받는다.

## 범위 밖 (나중에)
앱 내 즉시 AI 호출(API 비용), Word 내보내기, 공동 작업.
