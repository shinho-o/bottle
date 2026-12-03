"""Extract a bounded sample of Objectron bottle clips into external storage."""

import argparse
import json
import random
import re
import subprocess
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import cv2
import numpy as np

REPO = "https://raw.githubusercontent.com/google-research-datasets/Objectron/46daaa0aca5b2e704bbc8deb99b0863bc9bf19a7/"
BUCKET = "https://storage.googleapis.com/objectron/"
CAP = 2_000_000_000


def download(url, path, remaining):
    if path.exists():
        size = path.stat().st_size
        return size if size <= remaining else None
    with urlopen(Request(url, method="HEAD"), timeout=45) as response:
        size = int(response.headers["Content-Length"])
    if size > remaining:
        return None
    partial = path.with_suffix(path.suffix + ".part")
    with urlopen(url, timeout=45) as response, partial.open("wb") as target:
        received = 0
        while chunk := response.read(min(1024 * 1024, size - received + 1)):
            received += len(chunk)
            if received > size:
                raise ValueError(f"Unexpected download size for {url}")
            target.write(chunk)
    if received != size:
        raise ValueError(f"Incomplete download for {url}")
    partial.replace(path)
    return received


def schema(cache):
    folder = cache / "schema"
    folder.mkdir(exist_ok=True)
    names = ["a_r_capture_metadata.proto", "object.proto", "annotation_data.proto"]
    for name in names:
        download(REPO + "objectron/schema/" + name, folder / name, 1_000_000)
    subprocess.run([sys.executable, "-m", "grpc_tools.protoc", "-I", str(folder),
                    "--python_out=" + str(folder), *[str(folder / name) for name in names]], check=True)
    sys.path.insert(0, str(folder))
    from annotation_data_pb2 import Sequence
    return Sequence


def extract(sequence, video, frames_dir, clip):
    if len(sequence.objects) != 1:
        return []
    obj = sequence.objects[0]
    rotation = np.asarray(obj.rotation).reshape(3, 3)
    up_alignment = abs(rotation[1, 1])
    if up_alignment < np.cos(np.radians(20)):
        return []
    vid = cv2.VideoCapture(str(video))
    vid.set(cv2.CAP_PROP_ORIENTATION_AUTO, 1)
    try:
        available = []
        for ann in sequence.frame_annotations:
            if not ann.annotations or len(ann.camera.transform) != 16:
                continue
            keypoints = ann.annotations[0].keypoints
            if len(keypoints) < 9:
                continue
            xyz = np.array([(k.point_3d.x, k.point_3d.y, k.point_3d.z) for k in keypoints])
            uv = np.array([(k.point_2d.x, k.point_2d.y) for k in keypoints])
            if np.any(xyz[:, 2] >= -.001) or not np.all((uv >= 0) & (uv <= 1)):
                continue
            # Official annotation transform maps world coordinates to camera coordinates.
            # Validate direction per frame against the annotated center.
            pose = np.array(ann.camera.transform).reshape(4, 4)
            center = np.array([*obj.translation, 1.])
            if np.linalg.norm((pose @ center)[:3] - xyz[0]) > .035:
                pose = np.linalg.inv(pose)
            if np.linalg.norm((pose @ center)[:3] - xyz[0]) > .035:
                continue
            up = pose[:3, 1]
            pitch = np.degrees(np.arcsin(np.clip(up[2], -1, 1)))
            rays = np.column_stack([xyz[:, :2] / -xyz[:, 2, None], np.ones(len(xyz))])
            mapping = np.linalg.lstsq(rays, uv, rcond=None)[0]
            if np.max(np.abs(rays @ mapping - uv)) > .008:
                continue
            available.append((ann.frame_id, pitch, up, mapping, xyz, uv))
        indices = np.unique(np.round(np.linspace(0, len(available) - 1, 8)).astype(int)) if available else []
        rows = []
        for idx in indices:
            frame, pitch, up, mapping, xyz, uv = available[idx]
            vid.set(cv2.CAP_PROP_POS_FRAMES, frame)
            ok, pixels = vid.read()
            if not ok or abs(vid.get(cv2.CAP_PROP_POS_FRAMES) - frame - 1) > .1:
                continue
            h0, w0 = pixels.shape[:2]
            # The 2D annotations are in the upright video orientation. OpenCV applies MOV display rotation.
            xup, yup = (up[:2] @ mapping[:2]) * [w0, h0]
            roll = np.degrees(np.arctan2(xup, -yup))
            if abs(roll) > 90:
                continue
            height = round(h0 * 426 / max(h0, w0))
            width = round(w0 * 426 / max(h0, w0))
            name = f"{clip}-{frame}.jpg"
            pixels = cv2.resize(pixels, (width, height), interpolation=cv2.INTER_AREA)
            if not cv2.imwrite(str(frames_dir / name), pixels, [cv2.IMWRITE_JPEG_QUALITY, 95]):
                raise OSError(f"Could not write {name}")
            lo = uv.min(axis=0) * [width, height]
            hi = uv.max(axis=0) * [width, height]
            rows.append(dict(source="objectron", bottle="bottle", state="standing",
                             clip=clip, frame=frame, pitch=round(float(pitch), 3),
                             roll=round(float(roll), 3), distance_m=round(float(np.linalg.norm(xyz[0])), 4),
                             width=width, height=height, image=name,
                             gt_box=dict(zip(("x", "y", "w", "h"), [*lo, *(hi - lo)]))))
        return rows
    finally:
        vid.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workdir", type=Path)
    parser.add_argument("--videos", type=int, default=24)
    args = parser.parse_args()
    work = args.workdir.resolve()
    if work.is_relative_to(Path(__file__).resolve().parents[2]) or not 1 <= args.videos <= 40:
        parser.error("Use an external workdir and 1–40 videos")
    cache = work / "objectron-cache"
    frames_dir = work / "objectron"
    cache.mkdir(parents=True, exist_ok=True)
    frames_dir.mkdir(exist_ok=True)
    Sequence = schema(cache)
    index = cache / "bottle_annotations"
    download(REPO + "index/bottle_annotations", index, 1_000_000)
    support_bytes = index.stat().st_size + sum(path.stat().st_size for path in (cache / "schema").glob("*.proto"))
    candidates = [line for line in index.read_text().splitlines() if re.fullmatch(r"bottle/batch-\d+/\d+", line)]
    random.Random(312).shuffle(candidates)
    rows = []
    downloaded = 0
    videos = 0
    for entry in candidates[:args.videos]:
        clip = entry.removeprefix("bottle/").replace("/", "-")
        annotation = cache / (clip + ".pbdata")
        video = cache / (clip + ".mov")
        try:
            size = download(BUCKET + f"annotations/{entry}.pbdata", annotation, CAP - downloaded - support_bytes)
            if size is None:
                break
            downloaded += size
            size = download(BUCKET + f"videos/{entry}/video.MOV", video, CAP - downloaded - support_bytes)
            if size is None:
                break
            downloaded += size
        except HTTPError as error:
            if error.code != 404:
                raise
            print(f"{entry}: missing", flush=True)
            continue
        videos += 1
        sequence = Sequence.FromString(annotation.read_bytes())
        new_rows = extract(sequence, video, frames_dir, clip)
        rows.extend(new_rows)
        print(f"{entry}: {len(new_rows)} frames, {downloaded:,} bytes cumulative", flush=True)
    (frames_dir / "frames.json").write_text(json.dumps(rows), encoding="utf-8")
    stats = dict(downloaded_bytes=downloaded, index_schema_bytes=support_bytes, video_count=videos,
                 frame_count=len(rows), qualifying_clips=len({row["clip"] for row in rows}), license="C-UDA-1.0")
    (frames_dir / "stats.json").write_text(json.dumps(stats), encoding="utf-8")
    print(stats, flush=True)


if __name__ == "__main__":
    main()
