# Stick caption fonts

| Kind | Source | Used for |
|---|---|---|
| `font_latin12.h` | Noto Sans 12px LVGL BFF | en / pl / fr / es / ca |
| M5GFX `fonts::efontJA_12` | built-in | `ja` |
| M5GFX `fonts::efontCN_12` | built-in | `zh-CN` |
| `font_deva12.h` | Noto Sans Devanagari 12px LVGL BFF | `hi` (Devanagari + ASCII) |

Both are [Noto](https://github.com/notofonts) fonts under the SIL Open Font License ([OFL.txt](OFL.txt)).

## Regenerate Devanagari

```bash
cd firmware/src/fonts
npx lv_font_conv \
  --font NotoSansDevanagari-Regular.ttf \
  --size 12 --bpp 4 --no-compress --format bin \
  --range 0x20-0x7E,0x0900-0x097F \
  -o font_deva12.bin
# then embed bin → font_deva12.h (see prior generation script in git history)
```

Latin regenerate notes live in `font_latin12.h` header comment.

Complex Hindi conjuncts may look imperfect (no OpenType shaping on Stick).
