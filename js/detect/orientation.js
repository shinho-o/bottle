// 폰 기울기(DeviceOrientation) 읽기. 판정·트레이스에만 쓰고 저장·전송하지 않는다.
// iOS는 사용자 동작(버튼 누름) 안에서 권한을 요청해야 한다: requestOrientation()을 카메라 시작 때 부른다.
// 권한이 없거나 센서가 없으면 getPose()가 null → 판정은 각도 보정 없이 동작한다.
import { CONFIG } from '../config.js';
import { poseFromOrientation } from './angle.js';

let listening = false;
let pose = null; // { pitch, roll, t }
let permission = 'unknown'; // unknown | granted | denied | unsupported

function onOrientation(e) {
  if (e.beta == null || e.gamma == null) return;
  const p = poseFromOrientation(e.beta, e.gamma);
  const a = CONFIG.ORIENTATION_SMOOTH;
  pose = pose && performance.now() - pose.t < CONFIG.ORIENTATION_MAX_AGE_MS
    ? { pitch: pose.pitch + a * (p.pitch - pose.pitch), roll: pose.roll + a * (p.roll - pose.roll), t: performance.now() }
    : { ...p, t: performance.now() };
}

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener('deviceorientation', onOrientation);
}

// 버튼 누름 안에서 부른다. 기다릴 필요 없음 (거부되면 기능 없이 동작)
export function requestOrientation() {
  if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
    permission = 'unsupported';
    return Promise.resolve(permission);
  }
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    return DeviceOrientationEvent.requestPermission()
      .then((r) => {
        permission = r === 'granted' ? 'granted' : 'denied';
        if (permission === 'granted') listen();
        return permission;
      })
      .catch(() => {
        permission = 'denied';
        return permission;
      });
  }
  permission = 'granted';
  listen();
  return Promise.resolve(permission);
}

// 최근 기울기 { pitch, roll } (도) 또는 null
export function getPose() {
  if (!pose || performance.now() - pose.t > CONFIG.ORIENTATION_MAX_AGE_MS) return null;
  return { pitch: pose.pitch, roll: pose.roll };
}

export function orientationPermission() {
  return permission;
}

// 촬영 안내 문구 (없으면 null)
export function poseAdvice(p) {
  if (!p) return null;
  if (p.pitch >= CONFIG.ANGLE_HOLD_PITCH) return '이 각도에선 병이 잘 안 잡혀요. 폰을 세워 옆에서 찍어 주세요 (판정 보류)';
  if (p.pitch > CONFIG.ANGLE_PITCH_WARN) return '폰을 조금 더 세워 주세요 (너무 위에서 내려다봐요)';
  if (Math.abs(p.roll) > CONFIG.ANGLE_ROLL_WARN) return '폰을 똑바로 세워 주세요 (옆으로 기울었어요)';
  return null;
}
