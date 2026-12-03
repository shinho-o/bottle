# 각도별 병 감지 데이터

앱이 쓰는 `lite_mobilenet_v2` 가중치로 브라우저에서 얻은 프레임별 병 상자다. [보고서](out/summary.md)와 [JSONL](out/detections.jsonl)은 바로 분석에 쓸 수 있다.

## 재현

저장소 루트에서 실행하는 PowerShell 예시다. Node.js 22+, Python 3.12, Chrome이 필요하다. 의존성과 Objectron 원본, 추출 이미지, 중간 데이터는 모두 저장소 밖에 둔다. Chrome 대신 Chrome for Testing 또는 Edge를 사용하는 경우 Playwright의 채널 이름을 `ANGLE_BROWSER`에 지정한다(예: `msedge`).

```powershell
$angleDir = Join-Path $env:TEMP 'bottle-angle-data'
New-Item -ItemType Directory -Force $angleDir | Out-Null
npm.cmd install --prefix $angleDir three@0.180.0 playwright@1.57.0 @tensorflow/tfjs@4.22.0 @tensorflow/tfjs-backend-wasm@4.22.0 @tensorflow-models/coco-ssd@2.2.3
python -m pip install --target "$angleDir/py" numpy==2.5.5 opencv-python-headless==5.1.0.95 protobuf==7.36.2 grpcio-tools==1.86.0 matplotlib==3.11.2
$env:PYTHONPATH = "$angleDir/py"
node tools/angle-data/collect.mjs synthetic $angleDir wasm
python tools/angle-data/objectron.py $angleDir --videos 24
node tools/angle-data/collect.mjs objectron $angleDir wasm
python tools/angle-data/summarize.py $angleDir
```

수집은 로컬 HTTP 서버와 헤드리스 Chrome으로 실행한다. 앱의 `js/detector.js`로 모델을 로드하고, 앱과 동일한 COCO-SSD API 인수(최대 상자 20개, raw score 바닥 0.4)로 추론한다. 두 데이터 출처에 TF.js WASM 백엔드를 썼다. 모바일 브라우저가 사용하는 백엔드에 따라 특히 score 경계 부근의 결과가 달라질 수 있다. 세 번째 인수를 `webgl`로 지정해 별도 작업 폴더에서 재측정할 수 있다. 네 번째 인수에 최대 전체 프레임 수를 지정해 시험 실행할 수 있다. 같은 설정으로 재실행하면 외부 폴더의 JSONL 마지막 완료 프레임 다음부터 재개한다. 렌더, 추출 설정, 입력 모델을 바꿀 때는 새 외부 작업 폴더를 사용한다.

수집에 사용한 앱의 기준 커밋은 `ff9b455`이고, `model/model.json`의 SHA-256은 `6b628411e88829d90334c4c87f8c9c811b30c688058d31b1bf6f1304a292eb3f`다.

## 표본

- 합성 4,608장. 병 4종(500mL, 2L, 콜라형, 텀블러형), 4가지 상태, 피치 0–75° 5° 간격, 롤 −30°·0°·30°, 3거리, 조합마다 2장면이다. 전체 표본에서 조명·배경·라벨·내용물·병의 방위를 바꿨다. 4개 장면 중 두 장면을 피치와 롤에 따라 교대로 선택했으므로 피치별 장면 비중이 달라질 수 있다. 장면 번호에 따라 함께 변하는 요소는 개별 효과를 분리할 수 없다. 자세는 병 모형의 실제 회전과 배치로 정했다. Held는 상자로 손 가림을 근사한다.
- Objectron은 공식 bottle 인덱스를 고정 난수 시드로 섞어 최대 40개 영상, 영상과 주석 총 2GB 이내에서 받는다. 화면에서 벗어난 3D 상자는 제외하고, 월드 수직과 병 장축의 각도가 20° 이내인 영상에서 시간 순서로 균등하게 최대 8프레임을 뽑는다. 카메라 행렬로 월드 수직을 카메라 좌표로 변환한다. 영상의 롤은 주석의 3D→2D 투영 방향을 이용해 표시 영상의 축으로 계산한다. 거리는 카메라 원점에서 주석 상자 중심까지의 유클리드 거리다. 긴 변을 426px로 리사이즈하며 원본 종횡비를 보존한다. [공식 데이터·스키마](https://github.com/google-research-datasets/Objectron) · [C-UDA 1.0](https://github.com/google-research-datasets/Objectron/blob/master/LICENSE)

## JSONL 형식

한 줄에 프레임 하나. 좌표 원점은 이미지 왼쪽 위, 좌표 단위는 원래 추론 입력의 픽셀이다. 변환 없이 COCO-SSD가 반환한 좌표라 이미지 경계 밖 값도 가능하다.

| 필드 | 의미 |
|---|---|
| `source`, `index`, `backend` | 데이터 출처 `synthetic` / `objectron`, 출처별 0부터 시작하는 행 번호, TF.js 백엔드 |
| `bottle`, `state` | 병 모형 또는 Objectron의 일반 병 레이블, `standing` / `lying` / `falling` / `held` |
| `pitch`, `roll`, `distance_m` | 카메라 하향 피치(수평 0°), 롤(영상에서 월드 수직이 오른쪽으로 기울면 양수), 카메라와 병 중심 거리(m) |
| `width`, `height` | 추론 이미지 너비와 높이(px) |
| `boxes` | score 내림차순인 병 상자 배열. 각 상자는 `{x,y,w,h,score}`. 빈 배열은 COCO-SSD가 raw 기준 이상의 병을 반환하지 않은 프레임 |
| `scene_id`, `fill`, `label` | 합성에서만 등장. 장면 번호, 높이에 대한 내용물 비율, 라벨 유무. 불투명 텀블러의 내용물은 영상에서 보이지 않는다 |
| `clip`, `frame`, `gt_box` | Objectron에서만 등장. clip은 공식 `bottle/batch-i/j`를 `batch-i-j`로 표기한 값, frame은 영상 프레임 인덱스, gt_box는 주석 3D 상자 꼭짓점의 2D 투영을 모두 감싸는 `{x,y,w,h}` |

기존 프레임 판정을 재현하려면 최고 score 병 상자에 score ≥ 0.5와 h/w ≥ 1.5를 적용한다. 누움과 미감지를 따로 보고, Objectron 분할은 프레임이 아닌 `clip` 단위로 한다. `summarize.py`는 합성의 이상화된 정지 자세에 대한 탐색적 경계와 병 종류를 분리한 교차검증을 제공한다.
