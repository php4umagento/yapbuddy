#pragma once

// Stick UI is authored for 135×240. AMOLED 480×480 cannot use that layout ×3:
// 240×3 = 720, taller than the panel, and the scaled footer covers caption rows.
// Core still pages speech at Stick lengths (~44 / ~66 chars), so the wide panel
// needs enough wrapped rows to show a whole page above the clock/version line.

struct YbUiLayout {
  int statusH;
  int captionH;
  int faceDrawW;
  int faceDrawH;
  int captionRows;
  int captionPitch;
};

// The bundled Latin and Devanagari fonts have 16px and 17px line boxes.
inline int ybUiFooterH(int scale) { return 21 * scale; }

inline int ybUiFooterTextY(int screenH, int scale, int lineHeight) {
  return screenH - 2 * scale - lineHeight;
}

inline YbUiLayout ybUiLayout(int screenW, int screenH, int scale, bool captionHeavy,
                             bool pairing = false) {
  YbUiLayout lay{};
  if (scale <= 1) {
    if (captionHeavy) {
      lay = {18, 68 + ybUiFooterH(1), 135, 0, 3, 16};
    } else {
      lay = {18, 30 + ybUiFooterH(1), 135, 0, 2, 14};
    }
    lay.faceDrawH = screenH - lay.statusH - lay.captionH;
    return lay;
  }

  const int footerH = ybUiFooterH(scale);
  const int pitch = pairing ? 18 * (scale - 1) : 14 * scale;
  const int rows = pairing ? 2 : (captionHeavy ? 4 : 3);
  const int topPad = 4 * scale;
  lay.statusH = 18 * scale;
  lay.captionRows = rows;
  lay.captionPitch = pitch;
  lay.captionH = topPad + rows * pitch + footerH;
  lay.faceDrawW = screenW;
  lay.faceDrawH = screenH - lay.statusH - lay.captionH;
  if (lay.faceDrawH < 40) lay.faceDrawH = 40;
  return lay;
}
