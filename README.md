# 병 세우기 대결 (Bottle Flip Battle)

폰 한 대로 두 사람이 번갈아 병을 던져 승부를 내고 전적을 남기는 모바일 웹앱입니다.
서버 없이 정적 파일만으로 동작하며 GitHub Pages로 배포합니다.

- 순수 HTML/CSS/JS (빌드 도구 없음)
- TensorFlow.js와 COCO-SSD 라이브러리는 CDN에서 불러오고, 기기에서 병을 인식하는 모델 파일은 앱과 함께 제공합니다.
- 촬영 영상은 기기 밖으로 전송되지 않습니다.

## 한 판 하는 순서

1. 홈에서 **두 사람 대결** 또는 **혼자 도전**을 선택하고 닉네임을 입력합니다.
2. 카메라 안내를 읽고 **카메라 시작**을 누릅니다. 폰을 세로로 들고 병 전체가 화면에 들어오게 맞춥니다.
3. 차례인 사람이 병을 세워 들고 **던지기 시작**을 누른 뒤 던집니다. AI는 최대 8초 동안 병을 감지합니다. AI 판정이 실제와 같으면 **맞음**, 다르면 **아님**을 눌러 이번 시도를 확정합니다.
4. 대결은 무작위로 정해진 선공부터 번갈아 세 번씩 던집니다. 동점이면 서든데스 안내에 따라 물을 조금 버리고 한 번씩 더 던집니다. 한쪽만 성공하면 승리하고, 최대 3라운드까지 동점이면 무승부입니다. 혼자 도전은 열 번 던져 성공 횟수를 기록합니다.
5. 경기 결과에서 참가자 모두 **결과 인정**을 누르면 전적에 저장됩니다. 한 명이라도 거부하면 경기 기록은 저장되지 않습니다. **전적 · 랭킹**에서 대결 전적과 닉네임별 혼자 도전 기록을 볼 수 있습니다.

대결 랭킹은 Elo(초기 1000, K=32)를 사용합니다. 같은 두 닉네임의 대결은 기기 날짜 기준 하루에 첫 경기만 Elo에 반영되며, 인정한 경기의 승·패·무는 모두 기록됩니다.

## CSV로 AI 정확도 확인

1. **설정 → 시도 로그 CSV 다운로드**를 누르고 `bottle-attempts.csv`를 스프레드시트에서 엽니다. 한 행에 확정된 시도 하나가 들어 있습니다. 모드 값은 `duel`(대결) 또는 `solo`(혼자 도전)입니다.
2. D열 **AI 판정**과 E열 **사람 확정값**을 비교합니다. 두 열 모두 성공은 `success`, 실패는 `fail`입니다. G2에 아래 수식을 넣고 데이터의 마지막 행까지 복사합니다. 두 값이 같으면 1, 다르면 0을 표시합니다.

   ```excel
   =IF(AND(OR(D2="success",D2="fail"),OR(E2="success",E2="fail")),--(D2=E2),"")
   ```

3. 다른 셀에 `=AVERAGE(G2:G1000)`을 입력하고 백분율 형식을 적용합니다. 데이터가 1000행을 넘으면 마지막 행 번호로 범위를 늘립니다. 예를 들어 비교 가능한 20건 중 18건이 일치하면 정확도는 90%입니다. F열 **최고 score**에는 AI가 감지한 병의 최고 신뢰도가 들어 있습니다.

## 모델 로딩과 카메라 점검

앱을 열면 모델을 미리 불러오고 홈에서 진행 상태를 보여줍니다. 첫 방문에 서비스 워커가 앱과 모델 파일을 저장합니다. 캐시 준비가 끝난 뒤 다시 방문하면 저장된 파일을 사용하며, 카메라를 허용한 브라우저에서는 오프라인에서도 플레이할 수 있습니다.

- 설정 → 카메라 점검에서 엽니다.
- 후면 카메라 영상 위에 인식된 상자를 그립니다.
  - 초록: 병, 서 있음 (높이/너비 ≥ 1.5)
  - 주황: 병, 누움/기울어짐
  - 회색 점선: 병이 아닌 물체 (디버그용. 병이 컵·꽃병 등으로 잘못 인식되는지 확인)
- 아래에 병 score, 높이/너비 비율, 최고 score, 감지 시간, 해상도를 보여줍니다.

## 기록 저장 연동

- `ensurePlayers(nicknames)`는 기존 선수를 반환하거나 Elo 1000과 승·패·무 0으로 등록합니다.
- `saveMatch({ id, timestamp, nicknames, resultLabel }, updatedPlayers)`는 고유 ID가 있는 경기와 계산된 선수 전적을 한 번에 저장합니다. `timestamp`는 ISO 날짜 문자열, `nicknames`는 닉네임 배열, `resultLabel`은 화면에 표시할 결과 문구입니다. `updatedPlayers`는 갱신할 선수의 전체 레코드 배열입니다.
- `saveAttempt({ timestamp, mode, nickname, aiVerdict, confirmedVerdict, bestScore })`는 한 번의 시도를 저장합니다. 모드 값은 `duel` 또는 `solo`입니다.

## 폴더 구조

```
index.html
style.css
sw.js           앱·CDN 스크립트·모델 캐시
model/          COCO-SSD 모델과 가중치
js/
  config.js     판정 임계값 (score 0.5, 비율 1.5, 1초, 8초 등)
  camera.js     후면 카메라 열기/닫기
  detector.js   COCO-SSD 로드와 병 감지
  app.js        화면 이동, 전적·설정, 카메라 점검
  camera-view.js  카메라 영상 + 감지 루프 + 상자 그리기
  game-screen.js  턴 화면(판정·확정)과 결과 화면(인정·저장)
  ranking.js    Elo, 하루 한 판 규칙, 경기 저장
  games/bottle.js  종목 로직: 판정 상태 머신, 대결·서든데스·혼자 도전 규칙
  storage.js    선수, 경기, 시도 로그 저장 및 조회
  attempt-csv.js  시도 로그 CSV 생성 및 다운로드
docs/
  process-log.md  날짜별 작업 기록
```

## 로컬 테스트

브라우저는 **HTTPS 주소나 `localhost`에서만** 카메라를 열어 줍니다.
`index.html`을 파일로 바로 열면(`file://`) 카메라와 JS 모듈이 동작하지 않으니 꼭 로컬 서버로 여세요.

### PC에서 확인

프로젝트 폴더에서 아래 중 하나를 실행하고 `http://localhost:8000` 을 엽니다.

```bash
python -m http.server 8000
# 또는
npx serve -l 8000
```

PC에 웹캠이 있으면 그 카메라로 열립니다(후면 카메라가 없으면 있는 카메라를 씀).

### 폰에서 확인

폰에서 `http://192.168.x.x:8000` 처럼 PC의 IP로 접속하면 HTTPS가 아니라서 카메라가 **열리지 않습니다**.
아래 방법 중 하나를 쓰세요.

1. **GitHub Pages에 올려서 확인 (가장 간단)** — 아래 "배포" 항목대로 올리면 `https://...github.io/...` 주소가 생깁니다.
2. **안드로이드 + USB 포트 포워딩** — 폰에서도 `localhost`로 열 수 있습니다.
   1. 폰에서 개발자 옵션 → USB 디버깅 켜기, PC와 USB 연결
   2. PC 크롬에서 `chrome://inspect/#devices` → **Port forwarding** 에서 `8000` → `localhost:8000` 추가, 체크
   3. 폰 크롬에서 `http://localhost:8000` 열기
3. **HTTPS 터널** — PC에서 로컬 서버를 띄운 뒤 터널 도구로 임시 HTTPS 주소를 만듭니다.
   ```bash
   cloudflared tunnel --url http://localhost:8000
   # 또는
   ngrok http 8000
   ```
   출력된 `https://...` 주소를 폰에서 엽니다.

## 배포 (GitHub Pages)

1. GitHub에서 새 저장소를 만들고 이 폴더를 push 합니다.
   ```bash
   git remote add origin https://github.com/<계정>/<저장소>.git
   git push -u origin main
   ```
2. 저장소 **Settings → Pages** 에서
   - Source: **Deploy from a branch**
   - Branch: **main**, 폴더 **/ (root)** → Save
3. 1~2분 뒤 `https://<계정>.github.io/<저장소>/` 로 접속합니다. (HTTPS라 폰 카메라가 열립니다)
4. 이후에는 `main`에 push 할 때마다 자동으로 다시 배포됩니다. 앱 파일을 바꿀 때는 `sw.js`의 `VERSION`도 올립니다. 브라우저에서 새 버전 설치가 끝나면 기존 앱 탭을 모두 닫고 다시 열 때 활성화됩니다.


## 온라인 (Supabase)

- 설정값: `js/config.js`의 `SUPABASE_URL`, `SUPABASE_KEY`(publishable 키. 공개되어도 되는 값). `service_role`/`secret` 키는 절대 넣지 않는다.
- 처음 한 번: Supabase SQL Editor에서 `supabase/schema.sql` → `supabase/002_friends.sql` → `supabase/005_university.sql` → `supabase/006_university_challenge.sql` 순서로 실행, Authentication에서 **Allow anonymous sign-ins** 켜기.
- 스키마를 고치면 해당 SQL을 다시 실행하면 된다(여러 번 실행해도 안전). `schema.sql`을 다시 실행했다면 그 뒤 번호 파일(`002_friends.sql`, `005_university.sql`, `006_university_challenge.sql`)도 다시 실행한다.
- 대학교 랭킹(`005_university.sql`): 프로필에 대학교 이름만 저장한다(실명·학번·학과 없음). 대학교 칸은 `set_university` 함수로만 바뀌고(7일에 한 번), 이름 표기(공백 제거, "○○대학교"→"○○대", 자주 쓰는 별칭→대표 이름)는 `js/university.js`와 서버가 같은 규칙으로 맞춘다. 대학 대항 랭킹은 서로 다른 상대 3명 이상과 랭킹 경기를 한 학생 중 상위 5명 평균 Elo이며, 그런 학생이 3명 이상인 대학만 순위에 오른다.
- 🎯 이번 주 도전(`006_university_challenge.sql`): 혼자 도전 한 판을 `submit_challenge`로 보내면 서버가 던지기 10개를 다시 세어(AI·사람 둘 다 성공만 1점) 그때의 대학교에 더한다. 한국 시간 월요일 0시마다 새로 시작. 60초 간격, 하루 10판·50점 상한.
- 점수(Elo·승패)와 경기 결과는 서버 함수가 계산한다. 앱은 던지기 결과만 보낸다.
- 서버 없이 화면만 보려면 `js/online/service.js`를 `mock-service.js`로 바꾼다.
- Supabase 무료 프로젝트는 일주일 동안 사용이 없으면 일시정지된다. 대시보드에서 다시 켜면 된다.
