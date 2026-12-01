# 병 세우기 대결 (Bottle Flip Battle)

폰 한 대로 두 사람이 번갈아 병을 던져 승부를 내고 전적을 남기는 모바일 웹앱입니다.
서버 없이 정적 파일만으로 동작하며 GitHub Pages로 배포합니다.

- 순수 HTML/CSS/JS (빌드 도구 없음)
- TensorFlow.js + COCO-SSD(`lite_mobilenet_v2`)를 CDN으로 불러와 기기 안에서 병을 인식합니다.
- 촬영 영상은 기기 밖으로 전송되지 않습니다.

## 현재 단계

**2단계 — 화면과 기록 저장**

- 홈에서 두 사람 대결 또는 혼자 도전을 선택하고 닉네임을 입력하면 턴 준비로 이동합니다. 턴 준비에서 결과 화면을 미리 볼 수 있습니다. 자동 판정, 결과 확정, 경기 규칙은 연결 예정입니다.
- 전적 · 랭킹에서 등록 선수와 저장된 경기를 확인할 수 있습니다. 기록은 현재 브라우저의 localStorage에 저장됩니다.
- 설정에서 시도 로그 CSV를 다운로드할 수 있습니다. 시도가 없으면 열 제목만 담깁니다.

**카메라 점검**

- 설정 또는 턴 준비에서 카메라 점검을 엽니다.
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
js/
  config.js     판정 임계값 (score 0.5, 비율 1.5, 1초, 8초 등)
  camera.js     후면 카메라 열기/닫기
  detector.js   COCO-SSD 로드와 병 감지
  app.js        화면 제어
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
4. 이후에는 `main`에 push 할 때마다 자동으로 다시 배포됩니다.
   폰에서 예전 버전이 보이면 새로고침하거나 잠시 기다려 주세요(캐시).
