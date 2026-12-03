# Y(편의점 팝) 정제판 디자인 토큰 — 그림·아이콘 레이어 (`assets-agy`)

레이아웃 담당(`design-refine`)과 그림·아이콘 레이어(`assets-agy`)가 완벽히 맞물리도록 정리한 색상·선 두께·모서리·티어·자산 규격입니다.
핵심 톤: **토스처럼 정돈된 여백과 매끈한 마감 + 나이키 런처럼 스포티한 에너지**. 기존 시안 Y의 굵은 검정 외곽선(`2.8px`)과 밀린 하드 그림자(`4px 4px 0`)를 덜어내고, 깔끔한 톤 레이어링과 균일한 선 두께로 정제했습니다.

---

## 1. 색상 팔레트 (Refined Y)

> **형광 라임(`#D9F91B`) 사용 원칙**: 화면당 **핵심 강조 1곳**(주 CTA, 마스코트 칼라/스파크, 마스터 왕관 등)에만 절제해 사용합니다. 나머지 UI와 그림의 90% 이상은 코발트·잉크·흰색·소다 화이트로 구성합니다.

### 브랜드 & 표면
| 토큰 | HEX | 용도 | 대비 참고 |
|---|---|---|---|
| `--color-cobalt` | `#0A45D1` | 브랜드 메인(히어로, 앱 아이콘, 활성 탭) | 흰색 대비 `7.54:1` |
| `--color-cobalt-deep` | `#073199` | 코발트 눌림/상단 스트립 | 흰색 대비 `11.1:1` |
| `--color-cobalt-tint` | `#1152E8` | 코발트 위 미세 기하학 배경면 | 장식면 전용 |
| `--color-soda-white` | `#F5F9FD` | 앱 기본 밝은 배경 | 잉크 대비 `16.2:1` |
| `--color-white` | `#FFFFFF` | 카드 표면, 마스코트 병 몸체 | 잉크 대비 `17.3:1` |
| `--color-sky-soft` | `#E9F2FF` | 병 내부 음영, 연한 배지/인풋 배경 | 잉크 대비 `15.4:1` |
| `--color-line` | `#D5E3F7` | 1px 헤어라인 구분선, 카드 보더 | 구조선 |

### 잉크 & 텍스트
| 토큰 | HEX | 용도 | 대비 참고 |
|---|---|---|---|
| `--color-ink` | `#0E1D40` | 본문 제목, 마스코트 뚜껑·표정 | 소다 화이트 대비 `16.2:1` |
| `--color-contour` | `#12275A` | 마스코트·티어 배지 균일 외곽선 (검정 대체) | 부드럽고 또렷한 딥 네이비 |
| `--color-ink-sub` | `#46587D` | 보조 텍스트, 비활성 아이콘 | 소다 화이트 대비 `6.8:1` |

### 포인트 & 상태
| 토큰 | HEX | 용도 | 대비 참고 |
|---|---|---|---|
| `--color-lime` | `#D9F91B` | **단일 강조 포인트**(CTA, 성공 스파크, 칼라 링) | 잉크 대비 `14.1:1`, 코발트 대비 `6.29:1` |
| `--color-water` | `#1E7CF5` | 마스코트 물 채움 | 코발트 계열 통일 |
| `--color-water-crest` | `#5BC0FF` | 물 표면 하이라이트, 대기 점, 땀방울 | 밝은 청량감 |
| `--color-mint` | `#087F5B` | 서 있음/성공 판정 텍스트·배지 | 흰색 대비 `5.04:1` |
| `--color-cherry` | `#C81441` | 실패/이의/기권 경고 | 흰색 대비 `5.78:1` |

---

## 2. 선 두께 & 모서리 규칙

### 선 두께 (Stroke)
- **UI 아이콘 (24×24 격자)**: `1.75px` 고정, `stroke-linecap="round"`, `stroke-linejoin="round"`, `stroke="currentColor"`, `fill="none"`.
- **마스코트 생수병 (120×120 viewBox)**: `2.2px` 균일 외곽선 (`#12275A`), `stroke-linejoin="round"`, `stroke-linecap="round"`. 굵은 검정 외곽선과 오프셋 하드 그림자 금지. 하이라이트는 왼쪽 상단 1줄만 사용.
- **티어 배지 (40×40 viewBox)**: `1.8px` 외곽선 (`#12275A`), 내부 면 분할은 플랫 2~3톤(과한 그라데이션·광택 금지).
- **UI 구분선/카드 테두리 권장**: `1px`~`1.5px` (`#D5E3F7`), 카드 그림자는 하드 오프셋 대신 `0 4px 16px rgba(14, 29, 64, 0.06)` 수준의 미세 소프트 섀도 권장.

### 모서리 반경 (Border Radius)
- 칩/배지/칼라 링: `999px` (pill) 또는 `8px`
- 아이콘 내부 도형: `2px` ~ `2.8px` (24px 격자 기준)
- 카드/버튼 권장: 버튼 `14px`, 일반 카드 `18px`, 히어로/뷰파인더 `22px`
- 파비콘(32px): `8px` (`25%`)

---

## 3. 티어 배지 색상 매핑 (`js/tiers.js` 기준)

| ID | 이름 | 기준 Elo | 메인 면 | 밝은 면 | 강조 | 파일 |
|---|---|---|---|---|---|---|
| `bronze` | 브론즈 | 0+ | `#B4774A` | `#D49566` | `#FFF7F0` | `tiers/tier-bronze.svg` |
| `silver` | 실버 | 950+ | `#9FB0C4` | `#DCE6F2` | `#12275A` / `#FFFFFF` | `tiers/tier-silver.svg` |
| `gold` | 골드 | 1050+ | `#E8A800` | `#FFD43B` | `#FFFFFF` | `tiers/tier-gold.svg` |
| `platinum` | 플래티넘 | 1150+ | `#18B0A0` | `#7BF0E1` | `#E9FFFC` | `tiers/tier-platinum.svg` |
| `diamond` | 다이아 | 1250+ | `#1E74EE` | `#9ED2FF` | `#FFFFFF` | `tiers/tier-diamond.svg` |
| `master` | 마스터 | 1400+ | `#6F38D6` | `#B285FF` | `#D9F91B` (왕관) | `tiers/tier-master.svg` |

---

## 4. 자산 규격 & 사용법

- **마스코트 6종 (`mascot/*.svg`)**: `120×120` 정사각 viewBox. `48px` · `96px` · `200px` 모두 또렷하게 보이도록 뼈대·눈/입 두께를 통일.
  - `bottle-default.svg` (기본), `bottle-cheer.svg` (응원/성공), `bottle-fallen.svg` (넘어짐/실패), `bottle-waiting.svg` (기다림/매칭 대기), `bottle-surprised.svg` (놀람/1초 판정 중), `bottle-celebrate.svg` (축하/순위 상승)
- **아이콘 21종 (`icons/*.svg` + `icons/icons-sprite.svg`)**: `currentColor` 적용으로 CSS `color` 속성만으로 색상 변경 가능.
- **티어 배지 6종 (`tiers/tier-*.svg`)**: `16px`(인라인 텍스트 옆), `24px`(리스트·프로필), `40px`(랭킹 단상·티어 안내) 대응.
- **브랜드 PNG/SVG (`brand/`)**:
  - 앱 아이콘: `app-icon.svg`, `app-icon-512.png`, `app-icon-192.png`
  - Maskable 앱 아이콘(안전 여백 72% 내 배치): `app-icon-maskable.svg`, `app-icon-maskable-512.png`
  - 파비콘: `favicon.svg`, `favicon-32.png`
  - 공유 미리보기(1200×630): `og-share.svg`, `og-share-1200x630.png`

---

## 5. 글꼴 출처 (OG 이미지·프리뷰 사용)

- **배달의민족 도현체 (`Do Hyeon`)**: 우아한형제들 / Google Fonts — **SIL OFL 1.1** (상업 이용 무료)
- **Pretendard Variable**: orioncactus / jsDelivr (`pretendard@v1.3.9`) — **SIL OFL 1.1** (상업 이용 무료)
