// 후면 카메라 열기/닫기
import { requestOrientation } from './detect/orientation.js';

export class CameraError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export async function startCamera(video) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new CameraError(
      'insecure',
      '카메라는 HTTPS 주소나 localhost에서만 열립니다. README의 "로컬 테스트" 항목을 확인해 주세요.'
    );
  }

  // 폰 기울기 권한 (iOS는 버튼 누름 안에서만 물을 수 있어 카메라 요청 직전에). 거부돼도 카메라는 그대로 켠다.
  requestOrientation();

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
    });
  } catch (err) {
    if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
      throw new CameraError('denied', '카메라 권한이 거부되었습니다. 브라우저 설정에서 카메라를 허용해 주세요.');
    }
    if (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') {
      throw new CameraError('notfound', '사용할 수 있는 카메라를 찾지 못했습니다.');
    }
    if (err.name === 'NotReadableError') {
      throw new CameraError('busy', '다른 앱이 카메라를 쓰고 있습니다. 다른 앱을 닫고 다시 시도해 주세요.');
    }
    throw new CameraError('unknown', `카메라를 열지 못했습니다: ${err.message}`);
  }

  video.srcObject = stream;
  await new Promise((resolve) => {
    if (video.readyState >= 1) resolve();
    else video.addEventListener('loadedmetadata', resolve, { once: true });
  });
  await video.play();
  return stream;
}

export function stopCamera(video) {
  const stream = video.srcObject;
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
  }
  video.srcObject = null;
}
