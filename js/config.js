// 판정에 쓰는 임계값과 설정을 한곳에 모아 둔다.
// 값을 바꿔 가며 정확도를 맞출 때 이 파일만 고치면 된다.
export const CONFIG = {
  // COCO-SSD 모델 종류 (가벼운 모바일용)
  MODEL_BASE: 'lite_mobilenet_v2',
  MODEL_URL: new URL('../model/model.json', import.meta.url).href,

  // detect 실행 간격 (ms)
  DETECT_INTERVAL_MS: 150,

  // 이 score 이상인 bottle만 사용
  MIN_SCORE: 0.5,

  // 상자 높이/너비가 이 값 이상이면 '서 있음'
  STANDING_RATIO: 1.5,

  // '서 있음'이 이 시간(ms) 연속 유지되면 성공 후보
  STANDING_HOLD_MS: 1000,

  // 던지기 시작 후 감지하는 시간 (ms)
  THROW_WINDOW_MS: 8000,

  // 시작 후 병이 사라지거나 누운 상태가 이 시간(ms) 이어져야 "던졌다"로 본다
  LEAVE_MIN_MS: 250,

  // 서 있는 동안 AI가 병을 이 시간(ms) 이하로 놓치는 건 연속으로 친다
  DROPOUT_GRACE_MS: 350,
  // 느린 기기에서 감지 간격이 길어지면 놓침 허용을 (프레임 간격 중앙값 × 이 값)까지 늘린다 (150ms면 330 < 350이라 그대로)
  DROPOUT_GRACE_FRAMES: 2.2,

  // 서 있는 1초 동안 병 아래쪽이 움직인 거리 / 병 높이 가 이보다 크면 '움직이는 중'
  STILL_MAX_SHIFT: 0.15,
  // 서 있는 1초 동안 병 높이 변화 비율이 이보다 크면 '움직이는 중' (손에 가려짐 등)
  STILL_MAX_RESIZE: 0.25,

  // 디버그 표시용: bottle 외 물체 상자 표시 (false면 병만 표시)
  SHOW_OTHER_OBJECTS: false,
  DEBUG_OTHER_MIN_SCORE: 0.4,

  // ── 병 인식 심화 (13단계). 각 기능은 켜고 끌 수 있고, tools/detect/replay.mjs로 효과를 잰다.
  // 병 추적: 던지기 시작 때 잡은 병을 IoU·위치로 따라간다 (다른 병·물체로 갈아타지 않게)
  TRACK_ENABLED: true,
  TRACK_MIN_IOU: 0.3,          // 이전 상자와 IoU가 이 이상이면 같은 병
  TRACK_MAX_JUMP: 0.6,         // IoU가 낮아도 중심 이동이 (병 긴 변 × 이 값) 이내면 같은 병
  TRACK_LOST_MS: 600,          // 이 시간 넘게 못 찾으면 다른 자리에서 다시 찾는다 (던져서 날아간 경우)
  TRACK_DISTRACTOR_IOU: 0.5,   // 시작 때 이미 있던 다른 병 자리와 IoU가 이 이상이면 그 병으로 본다
  TRACK_SIZE_MIN: 0.5,         // 다시 찾을 때 병 긴 변이 보정 높이의 이 배율 ~ 아래 배율 안이어야 함
  TRACK_SIZE_MAX: 2.0,
  TRACK_ALIAS_CLASSES: ['vase', 'cup'], // 추적 중인 병 자리에서 이 이름으로 잡히면 병으로 친다
  TRACK_ALIAS_MIN_IOU: 0.5,
  TRACK_ALIAS_MIN_SCORE: 0.4,
  // 병을 잠깐 놓쳤다 다시 잡았을 때 아래쪽이 (병 높이 × 이 값) 이상 옮겨졌으면 "던졌다"로 본다
  // (빨리 던져 바로 앞에 서서 사라진 시간이 LEAVE_MIN_MS보다 짧은 경우)
  TRACK_MOVED_FRAC: 0.35,

  // 내 병 기준 보정: "던지기 시작" 때 세워 든 병의 높이/너비를 기억해 서 있음 기준으로 쓴다
  CALIBRATE_ENABLED: true,
  CALIB_FRAMES: 3,             // 시작 후 이 프레임 수만큼의 비율 중앙값을 기준으로
  CALIB_RATIO_FACTOR: 0.75,    // 서 있음 기준 = 보정 비율 × 이 값 (0.65는 실사 서 있는 병 프레임 96→98%지만 누운 병 오판이 늘어 0.75 유지)
  CALIB_MIN_RATIO: 1.1,        // 기준의 하한 (낮고 넓은 병도 이보다 낮게는 안 내림)
  CALIB_VALID_MIN_RATIO: 1.2,  // 보정 비율이 이보다 낮으면(세워 들지 않음) 보정하지 않고 STANDING_RATIO 사용

  // 촬영 각도 보정 (js/detect/angle.js 원기둥 모델). 폰 기울기(DeviceOrientation)를 알 때만 쓴다.
  ANGLE_ENABLED: true,          // 폰 기울기를 판정에 씀 (안내·보류·높은 각도 기준·자동 보정 구간)
  ANGLE_MODEL_ENABLED: false,   // 원기둥 모델 경계. 실사(Objectron) 데이터에서 단순 보정보다 못해 끔
  CALIB_HIGH_PITCH: 45,         // 이 이상 내려다보면 누운 병도 길쭉해 보여서 기준을 높인다 (합성 렌더: 50~70°에서 누움 오판)
  CALIB_HIGH_PITCH_FLOOR: 1.9,  //   그때 기준 하한 (보정 비율 × CALIB_HIGH_PITCH_CAP를 넘지 않게)
  CALIB_HIGH_PITCH_CAP: 0.9,
  ANGLE_HOLD_PITCH: 60,         // 이 이상이면 병 감지가 거의 안 됨(합성 65°↑ 0%, 실사 60°↑ 2/7) → 실패 대신 판정 보류 + 안내
  HAND_SAME_IOU: 0.6,           // 던진 뒤 서 있는 병이 세워 든 자리와 이만큼 겹치면 손에 든 것으로 (1초에 안 셈)
  ANGLE_AMBIG_MARGIN: 0.12,    // 누운 병 최대 비율이 서 있는 병 예상의 (1 − 이 값) 이상이면 "구분 어려움"
  ANGLE_VALID_MIN_ASPECT: 1.1, // 자세를 알 때: 모델로 구한 병 높이/지름이 이보다 낮으면 세워 들지 않은 것으로 (보정 안 함)
  ANGLE_PITCH_WARN: 45,        // 이보다 위에서 내려다보면 "폰을 조금 더 세워 주세요"
  ANGLE_ROLL_WARN: 20,         // 이보다 옆으로 기울면 "폰을 똑바로 세워 주세요"
  ORIENTATION_MAX_AGE_MS: 1000, // 기울기 값이 이보다 오래되면 모르는 것으로
  ORIENTATION_SMOOTH: 0.3,     // 기울기 값 지수 평균 가중치

  // 자동 보정: 사람 확정(맞음/아님)으로 그 기기·그 각도(피치 구간)의 기준 배율을 조금씩 맞춘다 (js/detect/adapt.js)
  ADAPT_ENABLED: false,         // 사람 확정으로 기준 자동 조정. 단순 보정 기준에선 효과 없음(80.7→80.6%), 조작 시 −5%p라 끔
  ADAPT_BUCKET_DEG: 15,        // 보정 때 피치를 이 간격으로 묶음
  ADAPT_BUCKET_MAX: 75,
  ADAPT_STEP: 0.04,            // 한 번에 기준을 최대 약 4%만 움직임
  ADAPT_MAX: 0.2,              // 기준 배율 한계 ±약 20% (과적합·조작 방지)
  ADAPT_MARGIN: 0.03,          // 근거 비율에서 이만큼(약 3%) 여유
  ADAPT_MAX_STEPS_PER_DAY: 6,  // 하루에 움직이는 횟수 한도

  // 점수 안정화: 던진 뒤 따라가는 병 높이/너비의 최근 N 프레임 중앙값으로 서 있음 판단 (1이면 끔)
  // 합성 트레이스 재생에서 효과가 없어(보정 기준이 25% 여유를 두므로) 꺼 둔다. 실제 트레이스로 다시 재 볼 것.
  SMOOTH_FRAMES: 1,

  // 관심 영역 확대 감지: 병이 작으면 마지막 위치 주변을 잘라 한 번 더 감지
  ROI_ENABLED: true,
  ROI_SMALL_FRAC: 0.5,         // 병 높이가 화면 높이의 이 비율보다 작으면 확대 감지 (측정: 높이 31%·150px 병도 전체 감지로는 못 찾음)
  ROI_SCALE: 2.0,              // 잘라 낼 정사각형 한 변 = 병 긴 변 × 이 값 (3.0보다 2.0이 찾는 비율 높음)
  ROI_MIN_SIDE_FRAC: 0.3,      // 잘라 낼 한 변의 최소 (화면 짧은 변 대비)
  ROI_INPUT_SIZE: 300,         // 잘라 낸 영역을 이 크기로 늘려 감지 (모델 입력 크기)
  ROI_HINT_TTL_MS: 2000,       // 마지막으로 본 병 위치를 이 시간까지 확대 위치로 쓴다
  ROI_EDGE_PX: 3,              // 잘라 낸 가장자리에 걸친 상자는 잘린 병이라 버린다
  ROI_MERGE_IOU: 0.5,          // 전체·확대 감지 결과가 이 IoU 이상이면 같은 병
  ROI_RETRY_SCALES: [1.6, 2.5, 2.0], // 확대해도 못 찾으면 이 배율로 바꿔 가며 다시 (칸 훑기와 번갈아)
  // 병 위치를 모를 때(한 번도 못 봄) 화면을 칸으로 나눠 프레임마다 한 칸씩 확대 감지
  ROI_SCAN_ENABLED: true,
  ROI_SCAN_SIDE_FRAC: 0.6,     // 칸 한 변 (화면 짧은 변 대비)
  ROI_SCAN_STEP: 0.75,         // 칸 사이 간격 (칸 한 변 대비, 1보다 작으면 겹침)

  // 성능: 모델 예열, 감지 시간 기록, 느린 기기에서 감지 간격 자동 조절
  WARMUP_ENABLED: true,
  PERF_WINDOW: 20,             // 평균 감지 시간을 낼 최근 프레임 수
  ADAPT_INTERVAL: true,
  ADAPT_HEADROOM: 1.25,        // 간격 = max(DETECT_INTERVAL_MS, 평균 감지 ms × 이 값)
  DETECT_INTERVAL_MAX_MS: 400, // 자동 조절 상한 (이보다 느려지면 판정 1초 안에 프레임이 너무 적다)

  // 트레이스(감지 기록): 숫자만 남긴다. 영상·이미지는 넣지 않는다.
  TRACE_MAX_FRAMES: 4000,      // 약 10분 (150ms 간격)

  // 상자 글자 글꼴. 캔버스에 CSS 변수 --overlay-font가 있으면 그걸 쓴다 (style.css에서 본문 글꼴 토큰으로 정함).
  OVERLAY_FONT_FAMILY: 'sans-serif',

  // 화면 움직임: 점수 숫자가 올라가는 시간 (ms). 그 밖의 움직임 시간은 style.css 토큰(--d-*)
  COUNT_UP_MS: 700,

  // 랭킹 점수 (Elo)
  ELO_INITIAL: 1000,
  ELO_K: 32,

  // 빠른 매칭 대기 화면과 재검색 (범위 변경 시점은 004_skill_match.sql과 맞춘다)
  MATCHING_CLOCK_MS: 1000,
  QUICK_MATCH_RETRY_MS: 5000,
  QUICK_MATCH_HEARTBEAT_MS: 15000,
  QUICK_MATCH_MAX_RETRY_ERRORS: 3,
  QUICK_MATCH_INITIAL_GAP: 100,
  QUICK_MATCH_GAP_STEP: 100,
  QUICK_MATCH_WIDEN_MS: 10000,
  QUICK_MATCH_UNLIMITED_MS: 60000,
  QUICK_MATCH_ALTERNATIVES_MS: 20000,
  QUICK_MATCH_TIMEOUT_MS: 600000,

  // 온라인 (Supabase). 이 두 값은 브라우저에 공개되는 값이다. 보안은 DB의 RLS와 서버 함수가 맡는다.
  // service_role / secret 키는 절대 여기에 넣지 않는다.
  SUPABASE_URL: 'https://oeiayozvhzyzkojzmsbs.supabase.co',
  SUPABASE_KEY: 'sb_publishable_rtWxLdFK2rX0GkPGj-p7iw_G8METiwX',
};
