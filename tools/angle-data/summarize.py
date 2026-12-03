"""Combine measured detections and generate the angle calibration report."""

import argparse
from collections import defaultdict
import json
from math import inf, log2
from pathlib import Path
from statistics import median, quantiles

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt


PITCHES = range(0, 76, 5)
STATES = ("standing", "lying", "falling", "held")
SCORE = .5
RATIO = 1.5


def top(row, score=SCORE):
    return next((box for box in row["boxes"] if box["score"] >= score and box["w"] > 0 and box["h"] > 0), None)


def features(row):
    box = top(row)
    if box:
        return box["h"] / box["w"], min(1., box["h"] * box["w"] / (row["width"] * row["height"]))
    return None


def rate(n, d):
    return n / d if d else float("nan")


def fmt_rate(value):
    return f"{value:.1%}" if value == value else "—"


def distribution(values):
    if not values:
        return "—"
    q = quantiles(values, n=4, method="inclusive") if len(values) > 1 else values * 3
    return f"{q[0]:.2f} / {median(values):.2f} / {q[2]:.2f}"


def accepted(rows):
    return [(row["state"] == "standing", *pair) for row in rows if (pair := features(row))]


def predict(ratio, area, threshold, slope=0):
    return ratio >= threshold + slope * log2(area / .08)


def accuracy(data, threshold, slope=0):
    return rate(sum(predict(ratio, area, threshold, slope) == label for label, ratio, area in data), len(data))


def fit(data, slopes):
    positives = sum(label for label, _, _ in data)
    negatives = len(data) - positives
    if min(positives, negatives) < 5:
        return None
    best = (-inf, -inf, -inf)
    best_model = None
    for slope in slopes:
        scores = sorted((ratio - slope * log2(area / .08), label) for label, ratio, area in data)
        true_positive, false_positive = positives, negatives
        i = 0
        while i <= len(scores):
            if i == 0:
                threshold = scores[0][0] - .001
            elif i == len(scores):
                threshold = scores[-1][0] + .001
            else:
                threshold = (scores[i - 1][0] + scores[i][0]) / 2
            bal = (true_positive / positives + (negatives - false_positive) / negatives) / 2
            objective = (bal, -abs(slope), -abs(threshold - RATIO))
            if objective > best:
                best = objective
                best_model = (threshold, slope, bal)
            if i == len(scores):
                break
            separate = scores[i][0]
            while i < len(scores) and scores[i][0] == separate:
                if scores[i][1]:
                    true_positive -= 1
                else:
                    false_positive -= 1
                i += 1
    return best_model


def cross_validate(rows, slopes):
    correct = count = fitted = 0
    for bottle in sorted({row["bottle"] for row in rows}):
        train = accepted(row for row in rows if row["bottle"] != bottle)
        test = accepted(row for row in rows if row["bottle"] == bottle)
        model = fit(train, slopes)
        threshold, slope = model[:2] if model else (RATIO, 0)
        fitted += len(test) if model else 0
        correct += sum(predict(r, a, threshold, slope) == label for label, r, a in test)
        count += len(test)
    return rate(correct, count), fitted


def metrics(rows):
    raw = [top(row, .4) for row in rows]
    scores = [box["score"] for box in raw if box]
    pairs = [pair for row in rows if (pair := features(row))]
    ratios = [ratio for ratio, _ in pairs]
    areas = [area for _, area in pairs]
    positive = sum(ratio >= RATIO for ratio in ratios)
    return len(scores), scores, ratios, areas, positive


def iou(a, b):
    width = max(0., min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"]))
    height = max(0., min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"]))
    intersection = width * height
    return intersection / (a["w"] * a["h"] + b["w"] * b["h"] - intersection)


def render_report(synthetic, real, stats, out):
    by_pitch = defaultdict(list)
    for row in synthetic:
        by_pitch[row["pitch"]].append(row)
    base = accepted(row for row in synthetic if row["state"] in ("standing", "lying"))
    standing = [row for row in synthetic if row["state"] == "standing"]
    lying = [row for row in synthetic if row["state"] == "lying"]
    standing_success = sum((pair := features(row)) is not None and pair[0] >= RATIO for row in standing)
    lying_false = sum((pair := features(row)) is not None and pair[0] >= RATIO for row in lying)
    lines = ["# 각도별 COCO-SSD 병 감지", "",
             f"합성 {len(synthetic):,}프레임, Objectron {stats['video_count']}개 다운로드 중 "
             f"{stats['qualifying_clips']}개 영상에서 {len(real)}프레임. "
             f"원본 영상·주석 {stats['downloaded_bytes']:,}바이트, "
             f"인덱스·스키마 포함 {stats['downloaded_bytes'] + stats['index_schema_bytes']:,}바이트를 다운로드했다.",
             "", "모델은 앱의 `model/` 가중치와 TF.js 4.22.0·COCO-SSD 2.2.3을 사용했다. "
             "표의 기준은 최고 score 병 상자, score ≥ 0.5와 h/w ≥ 1.5이며 실제 앱의 시간 상태 머신은 평가 범위 밖이다. "
             "미감지는 score ≥ 0.5인 상자가 없거나 크기가 잘못된 경우다. "
             "score 분포는 앱의 raw 반환 범위(≥0.4)에서 계산한다.", "",
             "## 핵심 결론", "",
             f"- 기존 성공 조건은 합성 서 있음 {standing_success}/{len(standing)} "
             f"({fmt_rate(rate(standing_success, len(standing)))})에서 통과했고, "
             f"누움 {lying_false}/{len(lying)}에서 오통과했다.",
             ]
    detail = []
    fits = []
    false_standing_angles = []
    cv_correct = [0., 0.]
    for pitch in PITCHES:
        rows = [row for row in by_pitch[pitch] if row["state"] in ("standing", "lying")]
        data = accepted(rows)
        baseline = accuracy(data, RATIO)
        coverage = rate(len(data), len(rows))
        correct = sum((r >= RATIO) == label for label, r, _ in data)
        best = fit(data, [0])
        size = fit(data, [0, -.4, -.2, .2, .4])
        cv_ratio, n_ratio = cross_validate(rows, [0])
        cv_size, n_size = cross_validate(rows, [0, -.4, -.2, .2, .4])
        st = [row for row in rows if row["state"] == "standing"]
        ly = [row for row in rows if row["state"] == "lying"]
        st_detect = rate(sum(top(row) is not None for row in st), len(st))
        ly_detect = rate(sum(top(row) is not None for row in ly), len(ly))
        st_pass = rate(sum((f := features(row)) is not None and f[0] >= RATIO for row in st), len(st))
        if any((pair := features(row)) is not None and pair[0] >= RATIO for row in ly):
            false_standing_angles.append(pitch)
        if data:
            cv_correct[0] += cv_ratio * len(data)
            cv_correct[1] += cv_size * len(data)
        fits.append((pitch, st_detect, ly_detect, st_pass, baseline, best[0] if best else float("nan")))
        detail.append(f"| {pitch} | {len(data)}/{len(rows)} ({fmt_rate(coverage)}) | {fmt_rate(baseline)} | "
                      f"{fmt_rate(rate(correct, len(rows)))} | {fmt_rate(st_pass)} | "
                      + (f"{best[0]:.2f} ({fmt_rate(best[2])})" if best else "—") + " | "
                      + (f"{size[0]:.2f}, {size[1]:+.2f} ({fmt_rate(size[2])})" if size else "—") + " | "
                      f"{fmt_rate(cv_ratio)}, {fmt_rate(cv_size)} ({n_ratio}/{len(data)}, {n_size}/{len(data)}) |")
    worst = min(fits, key=lambda f: f[3])
    least = min(fits, key=lambda f: f[1])
    no_standing = ", ".join(f"{p}°" for p, d, *_ in fits if d == 0)
    no_lying = ", ".join(f"{p}°" for p, _, d, *_ in fits if d == 0)
    false_standing = ", ".join(f"{p}°" for p in false_standing_angles)
    fit_description = ", ".join(f"{p}°→{t:.2f}" for p, *_, t in fits if t == t)
    lines += [
        f"- 서 있음의 기존 성공률 최저는 {worst[0]}°에서 {fmt_rate(worst[3])}였다. "
        f"서 있음의 감지율 최저는 {least[0]}°에서 {fmt_rate(least[1])}였다. "
        f"누움 오통과가 발생한 피치는 {false_standing or '없음'}이다.",
        f"- 감지율 0%인 피치는 서 있음 {no_standing or '없음'}, 누움 {no_lying or '없음'}이다. "
        "미감지는 누움의 근거로 쓰기 어렵다.",
        f"- 합성에서 학습 표본을 충족한 피치의 비율 경계는 {fit_description or '없음'}이었다. "
        f"병 종류별 교차검증에서 비율 경계와 크기 포함 경계의 정확도는 각각 "
        f"{fmt_rate(rate(cv_correct[0], len(base)))}, {fmt_rate(rate(cv_correct[1], len(base)))}였다. "
        "감지 커버리지가 낮으면 판정을 보류하고 촬영 각도나 거리를 안내하는 방식을 우선 검증한다. "
        "피치별 경계는 각도를 얻을 수 있는 경우에 한해 실사 누움·서 있음 자료로 재검증한다.",
    ]
    if real:
        real_det = rate(sum(top(row) is not None for row in real), len(real))
        real_matched = [r for r in real if -2.5 <= r["pitch"] < 77.5 and abs(r["roll"]) <= 30]
        matching_pitches = {round(row["pitch"] / 5) * 5 for row in real_matched}
        synth_matched = [r for r in standing if r["pitch"] in matching_pitches]
        synth_det = rate(sum(top(row) is not None for row in synth_matched), len(synth_matched))
        real_pass = rate(sum((pair := features(row)) is not None and pair[0] >= RATIO for row in real), len(real))
        lines.append(f"- Objectron 서 있음 감지율은 {fmt_rate(real_det)}, 기존 기준 통과율은 {fmt_rate(real_pass)}였다. 공통 피치 구간의 "
                     f"합성 서 있음은 {fmt_rate(synth_det)}, 실사 |롤| ≤ 30° 표본은 "
                     f"{fmt_rate(rate(sum(top(r) is not None for r in real_matched), len(real_matched)))} "
                     f"(n={len(real_matched)})였다. 실사 누움 검증은 남아 있다.")
    else:
        lines.append("- 수집된 Objectron 프레임이 없어 합성·실사 일치 정도는 계산할 수 없었다.")
    lines += ["", "## 합성 자세별 분포", "",
              "비율·면적(Q1 / 중앙값 / Q3)은 score ≥ 0.5 상자 기준이다. 면적은 영상 전체로 정규화했다. "
              "기준 통과율은 전체 상태별 프레임이 분모다.", "",
              "| 피치° | 상태 | n | 감지율 ≥.4 / ≥.5 | score | h/w | 면적 비율 | 기준 통과율 |",
              "|---:|:---|---:|:---|:---|:---|:---|---:|"]
    def distribution_table(groups, destination):
        for pitch_text, state, rows in groups:
            raw_n, scores, ratios, areas, positive = metrics(rows)
            destination.append(f"| {pitch_text} | {state} | {len(rows)} | {fmt_rate(rate(raw_n, len(rows)))} / "
                               f"{fmt_rate(rate(len(ratios), len(rows)))} | {distribution(scores)} | "
                               f"{distribution(ratios)} | {distribution(areas)} | {fmt_rate(rate(positive, len(rows)))} |")

    distribution_table(((pitch, state, [r for r in by_pitch[pitch] if r["state"] == state])
                        for pitch in PITCHES for state in STATES), lines)
    lines += ["", "## 합성 롤·거리별 분포", "",
              "| 조건 | 상태 | n | 감지율 ≥.4 / ≥.5 | score | h/w | 면적 비율 | 기준 통과율 |",
              "|:---|:---|---:|:---|:---|:---|:---|---:|"]
    distribution_table(((f"{val} {unit}", state, [r for r in synthetic if r[key] == val and r["state"] == state])
                        for key, unit in (("roll", "° 롤"), ("distance_m", "m 거리"))
                        for val in sorted({r[key] for r in synthetic}) for state in STATES), lines)
    lines += ["", "## 합성 서 있음과 누움의 분류", "",
              f"기존 기준의 전체 감지 조건부 정확도는 {fmt_rate(accuracy(base, RATIO))} (n={len(base)})였다. "
              f"병 종류를 제외한 교차검증의 합산 조건부 정확도는 피치별 비율 경계 "
              f"{fmt_rate(rate(cv_correct[0], len(base)))}와 크기 포함 경계 {fmt_rate(rate(cv_correct[1], len(base)))}다. "
              "전체 정확도에서는 미감지를 어느 쪽도 분류하지 못한 오류로 센다. "
              "비율 경계는 자세당 5개 이상의 검출을 확보한 피치에서 균형 정확도(두 재현율의 평균)를 최대화했다. "
              "크기 포함 경계는 h/w ≥ 절편 + 기울기 × log₂(정규화 면적 / 0.08)이다. "
              "교차검증은 병 종류를 하나씩 제외해 나머지에서 경계를 찾은 뒤 제외한 종류에 적용했다. "
              "훈련 표본 부족 시 1.5로 되돌리며 괄호에 적합 경계를 실제로 적용한 검증 표본 수를 적었다.", "",
              "| 피치° | 검출 수 (커버리지) | 기존 조건부 정확도 | 기존 전체 정확도 | 서 있음 통과율 | 최적 h/w (균형 정확도) | 크기 포함 절편, 기울기 (균형 정확도) | 교차검증 비율 / 크기 정확도 (적합 표본) |",
              "|---:|:---|---:|---:|---:|:---|:---|:---|", *detail,
              "", "![합성 피치별 감지율, 성공률, 경계](angles.png)", "",
              "## Objectron 실사 비교", "",
              "카메라 주석으로 계산한 5° 중심 피치 구간을 사용했다. 표본 수가 적고 같은 영상 프레임 간 상관이 있다. "
              "롤·거리·장면 분포, 병 재질, 실제 배경의 복잡도, 합성 투명도·반사와 실제 광학 차이 때문에 "
              "두 출처의 비율과 score는 직접 전이하기 어렵다. 합성 held/falling은 정지 렌더이므로 동작 흐림이나 감지 끊김 지속 시간을 측정하지 않는다.", "",
              "| 피치° | 상태 | n | 감지율 ≥.4 / ≥.5 | score | h/w | 면적 비율 | 기준 통과율 |",
              "|---:|:---|---:|:---|:---|:---|:---|---:|"]
    buckets = defaultdict(list)
    for row in real:
        buckets[5 * int((row["pitch"] + 2.5) // 5)].append(row)
    distribution_table(((pitch, "standing", rows) for pitch, rows in sorted(buckets.items())), lines)
    matched_ious = [iou(box, row["gt_box"]) for row in real if (box := top(row))]
    overlap_pitches = sorted(set(buckets) & set(PITCHES))
    lines += ["", f"score 기준을 통과한 실사의 최고 score 상자와 주석 투영 상자 간 IoU(Q1 / 중앙값 / Q3)는 "
              f"{distribution(matched_ious)}이며, IoU ≥ 0.5는 "
              f"{sum(value >= .5 for value in matched_ious)}/{len(matched_ious)}였다. "
              "주석 상자는 3D를 투영한 상자라 실제 병 실루엣보다 넓을 수 있다.", "",
              "아래 비교는 피치 구간별 서 있음의 감지율과 감지된 h/w 중앙값이다. "
              "실사에서 |롤| ≤ 30°이며 합성과 공통 피치에 속하는 프레임을 사용했다.", "",
              "| 피치° | 합성 n / 감지율 / h/w 중앙값 | 실사 n / 감지율 / h/w 중앙값 |",
              "|---:|:---|:---|"]
    for pitch in overlap_pitches:
        synth_group = [r for r in by_pitch[pitch] if r["state"] == "standing"]
        real_group = [r for r in buckets[pitch] if abs(r["roll"]) <= 30]
        parts = []
        for group in (synth_group, real_group):
            _, _, ratios, _, _ = metrics(group)
            middle = f"{median(ratios):.2f}" if ratios else "—"
            parts.append(f"{len(group)} / {fmt_rate(rate(len(ratios), len(group)))} / {middle}")
        lines.append(f"| {pitch} | {parts[0]} | {parts[1]} |")
    lines += ["", "Objectron 원본은 공개 Google Cloud Storage의 bottle 영상과 주석이다. "
              "[데이터 출처](https://github.com/google-research-datasets/Objectron) · "
              "[C-UDA 1.0](https://github.com/google-research-datasets/Objectron/blob/master/LICENSE)", ""]
    (out / "summary.md").write_text("\n".join(lines), encoding="utf-8")
    fig, axes = plt.subplots(2, figsize=(9, 7), sharex=True, layout="constrained")
    x, st_detect, ly_detect, st_pass, baseline, boundaries = zip(*fits)
    axes[0].plot(x, st_detect, "o-", label="Synthetic standing detection")
    axes[0].plot(x, ly_detect, "s-", label="Synthetic lying detection")
    axes[0].plot(x, st_pass, "^--", label="Standing passes baseline")
    axes[0].plot(x, baseline, ".:", label="Baseline accuracy on detected standing/lying")
    if buckets:
        axes[0].scatter(list(buckets), [rate(sum(top(r) is not None for r in rows), len(rows))
                                       for rows in buckets.values()], marker="x", color="black", label="Objectron standing detection")
    axes[0].set(ylabel="Fraction", ylim=(-.05, 1.05))
    axes[1].axhline(RATIO, ls="--", color="black", label="Baseline h/w")
    axes[1].plot(x, boundaries, "o-", label="Exploratory synthetic h/w boundary")
    axes[1].set(xlabel="Camera pitch down from horizontal (degrees)", ylabel="Height / width", xticks=list(x))
    for ax in axes:
        ax.grid(alpha=.25)
        ax.legend(fontsize=8)
    fig.savefig(out / "angles.png", dpi=130)
    plt.close(fig)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workdir", type=Path)
    args = parser.parse_args()
    work = args.workdir.resolve()
    out = Path(__file__).resolve().parent / "out"
    out.mkdir(exist_ok=True)
    synthetic, real = ([json.loads(line) for line in (work / f"{src}.jsonl").read_text(encoding="utf-8").splitlines()]
                       for src in ("synthetic", "objectron"))
    stats = json.loads((work / "objectron/stats.json").read_text(encoding="utf-8"))
    if len(real) != stats["frame_count"]:
        raise ValueError("Objectron detection file and extraction manifest disagree")
    expected_synthetic = 4 * 4 * len(PITCHES) * 3 * 3 * 2
    if len(synthetic) != expected_synthetic:
        raise ValueError(f"Expected {expected_synthetic} synthetic frames, got {len(synthetic)}")
    for source, dataset in (("synthetic", synthetic), ("objectron", real)):
        if any(row["source"] != source or row["index"] != i for i, row in enumerate(dataset)):
            raise ValueError(f"Missing, duplicated or mislabeled {source} frame")
    rows = "".join(json.dumps(row, separators=(",", ":")) + "\n" for row in synthetic + real).encode()
    output = out / "detections.jsonl"
    if len(rows) <= 20_000_000:
        output.write_bytes(rows)
    else:
        output.unlink(missing_ok=True)
        print("Summary only: detections exceeded 20 MB.")
    render_report(synthetic, real, stats, out)


if __name__ == "__main__":
    main()
