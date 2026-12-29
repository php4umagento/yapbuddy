#!/usr/bin/env python3
"""Generate Stick face assets as opaque JPEG C headers.

Cover-crop the character to fill 135×178 (no letterbox bars), with rounded
corners baked on black so wallpaper shows around the card on device.
"""

from __future__ import annotations

import io
from pathlib import Path

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
CHAR_DIR = REPO_ROOT / "apps" / "web" / "public" / "characters"
OUT_DIR = REPO_ROOT / "firmware" / "src" / "faces"

SIZE_W = 135
SIZE_H = 178
CORNER_RADIUS = 16
JPEG_QUALITY = 82

POSES = ("idle", "talk", "blink", "sleepy", "happy", "sad")

CHARACTERS: list[tuple[str, str]] = [
    ("cat", "cat_male"),
    ("cat-female", "cat_female"),
    ("fox", "fox"),
    ("fox-male", "fox_male"),
    ("caveman-male", "caveman_male"),
    ("caveman-female", "caveman_female"),
    ("dog-male", "dog_male"),
    ("dog-female", "dog_female"),
    ("panda-male", "panda_male"),
    ("panda-female", "panda_female"),
]

FACE_LOOKUP: list[tuple[str, str, str]] = [
    ("cat", "male", "cat_male"),
    ("cat", "female", "cat_female"),
    ("dog", "male", "dog_male"),
    ("dog", "female", "dog_female"),
    ("fox", "male", "fox_male"),
    ("fox", "female", "fox"),
    ("panda", "male", "panda_male"),
    ("panda", "female", "panda_female"),
    ("caveman", "male", "caveman_male"),
    ("caveman", "female", "caveman_female"),
]


def cover_crop_center(img: Image.Image, tw: int, th: int) -> Image.Image:
    """Scale to cover tw×th then center-crop — fills the card, no black bars."""
    img = img.convert("RGB")
    w, h = img.size
    scale = max(tw / w, th / h)
    nw = max(1, round(w * scale))
    nh = max(1, round(h * scale))
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
    left = (nw - tw) // 2
    top = (nh - th) // 2
    return resized.crop((left, top, left + tw, top + th))


def round_corners_on_black(img: Image.Image, radius: int) -> Image.Image:
    """Black outside a rounded rect so wallpaper shows around the card."""
    rgb = img.convert("RGB")
    if radius <= 0:
        return rgb
    w, h = rgb.size
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), radius=radius, fill=255)
    out = Image.new("RGB", (w, h), (0, 0, 0))
    out.paste(rgb, (0, 0), mask)
    return out


def to_jpeg_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=JPEG_QUALITY, optimize=True)
    return buf.getvalue()


def c_symbol(stem: str, pose: str) -> tuple[str, str]:
    base = f"FACE_{stem.upper().replace('-', '_')}_{pose.upper()}_JPG"
    return base, f"{base}_LEN"


def emit_header(stem: str, pose: str, jpeg: bytes) -> Path:
    header_name = f"face_{stem}_{pose}.h"
    arr_sym, len_sym = c_symbol(stem, pose)
    lines = [
        "#pragma once",
        "#include <stddef.h>",
        "#include <stdint.h>",
        "",
        f"static const uint8_t {arr_sym}[] = {{",
    ]
    row: list[str] = []
    for i, b in enumerate(jpeg):
        row.append(f"0x{b:02X}")
        if len(row) == 16:
            lines.append("  " + ", ".join(row) + ",")
            row = []
    if row:
        lines.append("  " + ", ".join(row))
    lines.append("};")
    lines.append(f"static const size_t {len_sym} = {len(jpeg)};")
    lines.append("")
    out_path = OUT_DIR / header_name
    out_path.write_text("\n".join(lines), encoding="utf-8")
    return out_path


def load_pose(webp_prefix: str, pose: str) -> Image.Image:
    src = CHAR_DIR / f"{webp_prefix}-{pose}.webp"
    if not src.is_file():
        raise FileNotFoundError(src)
    with Image.open(src) as im:
        fitted = cover_crop_center(im, SIZE_W, SIZE_H)
    return round_corners_on_black(fitted, CORNER_RADIUS)


def emit_faces_h(stems: set[str]) -> Path:
    includes = sorted(f'#include "face_{s}_{p}.h"' for s in stems for p in POSES)
    lines = [
        "#pragma once",
        "",
        "#include <stddef.h>",
        "#include <stdint.h>",
        "#include <string.h>",
        "",
        *includes,
        "",
        "enum FacePose {",
        "  FACE_POSE_IDLE = 0,",
        "  FACE_POSE_TALK = 1,",
        "  FACE_POSE_BLINK = 2,",
        "  FACE_POSE_SLEEPY = 3,",
        "  FACE_POSE_HAPPY = 4,",
        "  FACE_POSE_SAD = 5",
        "};",
        "",
        "/** Opaque JPEG (rounded card); wallpaper is drawn behind by UI. */",
        "struct FaceJpg {",
        "  const uint8_t *data;",
        "  size_t len;",
        "};",
        "",
        "inline FaceJpg faceJpgPose(const char *stem, FacePose pose) {",
    ]
    for stem in sorted(stems):
        idle_a, idle_l = c_symbol(stem, "idle")
        talk_a, talk_l = c_symbol(stem, "talk")
        blink_a, blink_l = c_symbol(stem, "blink")
        sleepy_a, sleepy_l = c_symbol(stem, "sleepy")
        happy_a, happy_l = c_symbol(stem, "happy")
        sad_a, sad_l = c_symbol(stem, "sad")
        lines += [
            f'  if (stem && strcmp(stem, "{stem}") == 0) {{',
            "    if (pose == FACE_POSE_TALK) return FaceJpg{" + f"{talk_a}, {talk_l}" + "};",
            "    if (pose == FACE_POSE_BLINK) return FaceJpg{" + f"{blink_a}, {blink_l}" + "};",
            "    if (pose == FACE_POSE_SLEEPY) return FaceJpg{" + f"{sleepy_a}, {sleepy_l}" + "};",
            "    if (pose == FACE_POSE_HAPPY) return FaceJpg{" + f"{happy_a}, {happy_l}" + "};",
            "    if (pose == FACE_POSE_SAD) return FaceJpg{" + f"{sad_a}, {sad_l}" + "};",
            "    return FaceJpg{" + f"{idle_a}, {idle_l}" + "};",
            "  }",
        ]
    cat_idle_a, cat_idle_l = c_symbol("cat_male", "idle")
    cat_talk_a, cat_talk_l = c_symbol("cat_male", "talk")
    cat_blink_a, cat_blink_l = c_symbol("cat_male", "blink")
    cat_sleepy_a, cat_sleepy_l = c_symbol("cat_male", "sleepy")
    cat_happy_a, cat_happy_l = c_symbol("cat_male", "happy")
    cat_sad_a, cat_sad_l = c_symbol("cat_male", "sad")
    lines += [
        "  if (pose == FACE_POSE_TALK) return FaceJpg{" + f"{cat_talk_a}, {cat_talk_l}" + "};",
        "  if (pose == FACE_POSE_BLINK) return FaceJpg{" + f"{cat_blink_a}, {cat_blink_l}" + "};",
        "  if (pose == FACE_POSE_SLEEPY) return FaceJpg{" + f"{cat_sleepy_a}, {cat_sleepy_l}" + "};",
        "  if (pose == FACE_POSE_HAPPY) return FaceJpg{" + f"{cat_happy_a}, {cat_happy_l}" + "};",
        "  if (pose == FACE_POSE_SAD) return FaceJpg{" + f"{cat_sad_a}, {cat_sad_l}" + "};",
        "  return FaceJpg{" + f"{cat_idle_a}, {cat_idle_l}" + "};",
        "}",
        "",
        "inline const char *faceStem(const char *animal, const char *gender) {",
    ]
    for animal, gender, stem in FACE_LOOKUP:
        lines.append(
            f'  if (animal && strcmp(animal, "{animal}") == 0 && gender && strcmp(gender, "{gender}") == 0) return "{stem}";'
        )
    lines += [
        '  return "cat_male";',
        "}",
        "",
        "inline FaceJpg faceJpg(const char *animal, const char *gender, FacePose pose) {",
        "  return faceJpgPose(faceStem(animal, gender), pose);",
        "}",
        "",
        "inline FaceJpg faceJpg(const char *animal, const char *gender, bool talking) {",
        "  return faceJpg(animal, gender, talking ? FACE_POSE_TALK : FACE_POSE_IDLE);",
        "}",
        "",
    ]
    path = OUT_DIR / "faces.h"
    path.write_text("\n".join(lines), encoding="utf-8")
    return path


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    by_stem: dict[str, dict[str, Image.Image]] = {}
    stems: set[str] = set()
    total = 0

    for webp_prefix, out_stem in CHARACTERS:
        poses: dict[str, Image.Image] = {}
        for pose in POSES:
            img = load_pose(webp_prefix, pose)
            jpeg = to_jpeg_bytes(img)
            path = emit_header(out_stem, pose, jpeg)
            written.append(path)
            poses[pose] = img
            total += len(jpeg)
            print(f"{path.name}: {len(jpeg)} bytes JPEG card ({SIZE_W}x{SIZE_H})")
        by_stem[out_stem] = poses
        stems.add(out_stem)

    preview = REPO_ROOT / ".tmp-agent" / "faces-gen"
    preview.mkdir(parents=True, exist_ok=True)
    for stem, poses in sorted(by_stem.items()):
        sheet = Image.new("RGB", (SIZE_W * 6 + 40, SIZE_H), (40, 60, 90))
        for i, pose in enumerate(POSES):
            sheet.paste(poses[pose], (i * (SIZE_W + 8), 0))
        sheet.save(preview / f"{stem}_poses.jpg", quality=90)

    faces_h = emit_faces_h(stems)
    print(f"\nWrote {len(written)} headers + {faces_h.name} under {OUT_DIR}")
    print(f"Total JPEG payload: {total} bytes ({total/1024:.0f} KiB)")
    print(f"Preview sheets: {preview}")


if __name__ == "__main__":
    main()
