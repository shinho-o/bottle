# AGENTS.md

Claude Code와 Codex가 함께 보는 작업 규칙. (CLAUDE.md는 이 파일을 불러온다)

## 프로젝트
병 세우기(바틀 플립) 대결 모바일 웹앱. 폰 한 대로 두 사람이 번갈아 병을 던지고 전적을 남긴다.
서버 없음, 정적 파일만, GitHub Pages 배포. 자세한 내용은 README.md.

## 기술 제약
- 빌드 도구 없는 순수 HTML/CSS/JS. `index.html`, `style.css`, `js/`. JS는 ES 모듈.
- TensorFlow.js + COCO-SSD(`lite_mobilenet_v2`)는 CDN으로만 로드. npm 패키지 추가 금지.
- 저장은 localStorage. 저장 코드는 `js/storage.js`에만 두고, 나중에 Supabase로 바꿀 수 있게 async 함수로.
- 종목 로직은 `js/games/bottle.js`로 분리 (종목 추가 대비).
- 판정 임계값과 시간 값은 `js/config.js` 상수로만 관리. 코드에 숫자를 직접 쓰지 않는다.
- 카메라는 후면(`facingMode: environment`). HTTPS 또는 localhost에서만 동작.

## 화면/문구
- 화면 문구는 한국어. 모바일 세로 기준, 버튼 크게.
- 카메라 시작 전 안내 문구(영상 미전송, 동의, 세로로 병 전체 촬영)는 유지한다.

## 작업 규칙
- **한 번에 한 에이전트만 파일을 수정한다.** 다른 에이전트의 작업 중에는 수정하지 않는다.
- 작업을 시작하기 전에 `git log --oneline -5`와 `docs/process-log.md`의 최신 날짜 항목을 먼저 읽는다.
- 작업 단위마다 커밋한다. 커밋 전에 `docs/process-log.md`의 오늘 날짜 아래에 **한 일 / 남은 일 / 주의할 점**을 적는다.
- 커밋 메시지는 한국어로, 첫 줄에 단계와 요약을 적는다.
- 다른 에이전트 담당 부분은 직접 구현하지 말고 `// TODO(Claude):` 또는 `// TODO(Codex):` 주석으로 자리만 남긴다.

## 작업 분담
| Claude Code | Codex |
|---|---|
| 판정 상태 머신 (`js/games/bottle.js`) | 화면 HTML/CSS (홈, 닉네임 입력, 턴, 결과·인정, 전적·랭킹, 설정) |
| 대결 / 서든데스 / 무승부 / 혼자 도전 규칙 | `js/storage.js` (선수, 경기, 시도 로그) |
| Elo(초기 1000, K=32), 같은 두 닉네임 하루 한 판 반영 규칙 | 로그 CSV 내보내기 |
| 다른 에이전트 커밋 리뷰 (diff 단위) | README 정리, 리뷰 지적 사항 반영 |
