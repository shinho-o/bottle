// 촬영 각도 모델 (순수 함수, Node에서도 씀)
//
// 병을 원기둥(높이 H, 지름 D)으로 보고 정사영으로 화면에 비친 상자 크기를 계산한다.
//   pitch θ: 카메라가 수평에서 아래로 내려다보는 각 (0 = 정면, 90 = 바로 위)
//   roll ψ: 폰이 옆으로 기운 각 (영상이 ψ만큼 돌아감)
//   yaw φ: 누운 병이 탁자 위에서 향한 방향 (0 = 화면 좌우, 90 = 카메라 쪽)
// 원기둥 = 축 선분 ⊕ 원판 이므로, 화면 방향 e로의 반폭 = |H/2 (a·e)| + D/2 √(1 − (a·e)²)  (a = 병 축 단위벡터)
//
// 결론 (A = H/D = 2.6, 500ml 생수병):
//   - 서 있는 병 비율 = A cosθ + sinθ: 위에서 내려다봐도 잘 안 줄어든다 (60°에서 2.17)
//   - 누운 병이 카메라 쪽을 향하면 비율 ≈ A sinθ + cosθ: 30°에서 2.17 (고정 기준 1.5로는 '서 있음')
//   - θ ≳ 45°면 누운 병(카메라 쪽)이 서 있는 병보다 세로로 길어 상자만으로는 구분 불가
//   - 롤 30°면 서 있는 병 비율이 1.27까지 떨어진다 (고정 기준 1.5로는 '누움')
const DEG = Math.PI / 180;

// 화면 오른쪽(x)·위쪽(y) 방향의 세계 좌표 단위벡터. 세계: X 오른쪽, Y 위, Z 앞(카메라에서 멀어짐)
function screenAxes(pitch, roll) {
  const t = pitch * DEG;
  const p = roll * DEG;
  const r = [1, 0, 0];
  const u = [0, Math.cos(t), Math.sin(t)];
  const ex = r.map((v, i) => v * Math.cos(p) - u[i] * Math.sin(p));
  const ey = r.map((v, i) => v * Math.sin(p) + u[i] * Math.cos(p));
  return { ex, ey };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// 상자 { w, h } (D = 1 단위). lying이면 yaw 방향으로 누운 병
export function projectBottle(A, pose, { lying = false, yaw = 0 } = {}) {
  const { ex, ey } = screenAxes(pose.pitch ?? 0, pose.roll ?? 0);
  const f = yaw * DEG;
  const axis = lying ? [Math.cos(f), 0, Math.sin(f)] : [0, 1, 0];
  const half = (e) => {
    const c = Math.min(1, Math.abs(dot(axis, e)));
    return (A / 2) * c + 0.5 * Math.sqrt(1 - c * c);
  };
  return { w: 2 * half(ex), h: 2 * half(ey) };
}

export function boxRatio(A, pose, opts) {
  const { w, h } = projectBottle(A, pose, opts);
  return h / w;
}

// 누운 병이 이 자세에서 가질 수 있는 가장 큰 비율 (모든 방향 중)
export function lyingMaxRatio(A, pose, step = 5) {
  let m = 0;
  for (let yaw = 0; yaw < 180; yaw += step) m = Math.max(m, boxRatio(A, pose, { lying: true, yaw }));
  return m;
}

// 보정 때 본 비율 r0와 자세에서 병의 높이/지름 A를 거꾸로 구한다 (이분법)
export function solveAspect(r0, pose, lo = 0.8, hi = 8) {
  const f = (A) => boxRatio(A, pose) - r0;
  if (f(lo) > 0) return lo;
  if (f(hi) < 0) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

// 각도를 알 때의 서 있음 기준.
//   r0: 시작 때 세워 든 병 비율, poseCal: 그때 자세, poseNow: 지금 자세
// 반환 { threshold, ambiguous, aspect, standExpected, lyingMax }
//   ambiguous: 이 각도에서는 누운 병(카메라 쪽)과 서 있는 병을 상자로 구분하기 어려움
export function angleThreshold(r0, poseCal, poseNow, cfg) {
  const A = solveAspect(r0, poseCal);
  const standExpected = boxRatio(A, poseNow);
  const lyingMax = lyingMaxRatio(A, poseNow);
  const ambiguous = lyingMax >= standExpected * (1 - cfg.ANGLE_AMBIG_MARGIN);
  // 누운 병 최대값과 서 있는 병 예상값의 기하 평균 = 양쪽 여유를 같은 비율로.
  // 구분이 안 되는 각도면 서 있는 병을 놓치지 않는 쪽(보정 배율 기준)으로 두고 ambiguous로 알린다.
  // (CALIB_MIN_RATIO 하한은 두지 않는다: 롤이 크면 서 있는 병도 1.1보다 낮게 보인다)
  const threshold = ambiguous
    ? standExpected * cfg.CALIB_RATIO_FACTOR
    : Math.sqrt(lyingMax * standExpected);
  return { threshold, ambiguous, aspect: A, standExpected, lyingMax };
}

// 폰 기울기(DeviceOrientation beta·gamma, 도)에서 카메라 pitch·roll(도)
// 기기 좌표에서 세계 위쪽 = (−sinγ cosβ, sinβ, cosγ cosβ). 후면 카메라는 −z를 본다.
export function poseFromOrientation(beta, gamma) {
  const b = beta * DEG;
  const g = gamma * DEG;
  const ux = -Math.sin(g) * Math.cos(b);
  const uy = Math.sin(b);
  const uz = Math.cos(g) * Math.cos(b);
  const pitch = Math.asin(Math.max(-1, Math.min(1, uz))) / DEG;
  const roll = Math.atan2(ux, uy) / DEG;
  return { pitch, roll };
}
