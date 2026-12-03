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

  // 서 있는 1초 동안 병 아래쪽이 움직인 거리 / 병 높이 가 이보다 크면 '움직이는 중'
  STILL_MAX_SHIFT: 0.15,
  // 서 있는 1초 동안 병 높이 변화 비율이 이보다 크면 '움직이는 중' (손에 가려짐 등)
  STILL_MAX_RESIZE: 0.25,

  // 디버그 표시용: bottle 외 물체 상자 표시 (false면 병만 표시)
  SHOW_OTHER_OBJECTS: false,
  DEBUG_OTHER_MIN_SCORE: 0.4,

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
