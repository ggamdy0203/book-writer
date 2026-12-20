# 집필 앱 구현 계획

**Goal:** 설계 문서(`2026-12-20-book-writer-design.md`)의 1차 버전 구현.
**Architecture:** 단일 `index.html`(UI) + 순수 로직 `core.js`(Node 테스트 가능, 앱에서도 로드) + Claude 쪽 `tools/book.py`.
**Tech Stack:** Vanilla JS, localStorage, GitHub Gist REST API, Python 3 + `gh` CLI.

## 파일
- `core.js`: 데이터 생성/정규화(`newBook`, `normalizeBook`), 본문 정리(`sanitizeHtml`, `htmlToText`), 통계(`countChars`, `estimatePages`), 버전 관리(`pushVersion`), 동기화 판단(`decideSync`)
- `tests/core.test.js`: `node --test`로 실행
- `index.html`: UI 전부(사이드바, 편집기, 메모함, 요청, 버전, 출처, 설정, 내보내기)
- `tools/book.py`: `status|pull|push|lock|unlock`
- `CLAUDE.md`: 저녁 처리 절차

## 작업
1. `core.js` 테스트 작성, 실패 확인
2. `core.js` 구현, 테스트 통과, 커밋
3. `index.html` 화면 뼈대와 상태 관리, localStorage 저장
4. 챕터 CRUD, 드래그 순서 변경, 편집기(붙여넣기 정리, `(( ))` 강조, AI 확정)
5. 메모함, 요청 작성과 목록, 버전 기록, 출처, 가져오기와 내보내기
6. Gist 연결, 자동 저장, 충돌 처리, 잠금 배너
7. 브라우저 검증(데스크톱과 모바일 크기), 커밋
8. `tools/book.py` 작성, 실제 Gist로 `status` 확인
9. `CLAUDE.md` 처리 절차, 작가 메모 파일을 초기 데이터로 가져오기, 커밋
