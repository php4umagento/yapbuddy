#pragma once

// Board selector. StickS3 keeps M5Unified; AMOLED 2.16 uses the M5-compat shim.
#ifdef YB_BOARD_AMOLED_216
#include "yb_amoled.h"
#ifndef YB_UI_S
#define YB_UI_S 3
#endif
#ifndef YB_BTN_A_GPIO
#define YB_BTN_A_GPIO 18
#endif
#else
#include <M5Unified.h>
#ifndef YB_UI_S
#define YB_UI_S 1
#endif
#ifndef YB_BTN_A_GPIO
#define YB_BTN_A_GPIO 11
#endif
#endif
