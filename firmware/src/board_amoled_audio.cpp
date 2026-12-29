#ifdef YB_BOARD_AMOLED_216

#include "yb_amoled.h"

#include <Wire.h>
#include <driver/gpio.h>
#include <driver/i2s_std.h>
#include <freertos/task.h>
#include <math.h>
#include <string.h>

#include "amoled/audio_hal.h"
#include "amoled/es7210.h"
#include "amoled/es8311.h"

static constexpr int kBclk = 9;
static constexpr int kWs = 45;
static constexpr int kDout = 8;
static constexpr int kDin = 10;
static constexpr int kMclk = 42;
static constexpr int kPa = 46;
static constexpr uint32_t kRate = 16000;

static i2s_chan_handle_t txChan = nullptr;
static i2s_chan_handle_t rxChan = nullptr;
static bool i2sOn = false;
static bool i2sRx = false;
static bool spkOn = false;
static bool micOn = false;
static uint8_t vol255 = 217;
static es8311_handle_t es = nullptr;
static uint32_t curRate = kRate;

struct Slot {
  int16_t *pcm = nullptr;
  size_t samples = 0;
  uint32_t rate = kRate;
};
static Slot slots[3];
static volatile int qHead = 0;
static volatile int qTail = 0;
static volatile int qCount = 0;
static volatile bool writing = false;
static volatile bool abortWrite = false;
static TaskHandle_t playTask = nullptr;
static SemaphoreHandle_t playMu = nullptr;


static bool waitPlayIdle() {
  abortWrite = true;
  // The play task itself calls i2sEnd() on a rate/RX switch; it is not inside write then.
  if (playTask && xTaskGetCurrentTaskHandle() == playTask) return true;
  const unsigned long t0 = millis();
  // One chunk can retry 3×200 ms; wait past that before deleting txChan.
  while (writing && millis() - t0 < 1000) delay(1);
  return !writing;
}

static void i2sEnd() {
  if (!waitPlayIdle()) return;
  abortWrite = false;
  if (txChan) {
    i2s_channel_disable(txChan);
    i2s_del_channel(txChan);
    txChan = nullptr;
  }
  if (rxChan) {
    i2s_channel_disable(rxChan);
    i2s_del_channel(rxChan);
    rxChan = nullptr;
  }
  i2sOn = false;
  i2sRx = false;
}

static bool i2sBeginTx(uint32_t rate) {
  if (i2sOn && !i2sRx && curRate == rate) return true;
  if (i2sOn) i2sEnd();
  if (i2sOn) return false;

  i2s_chan_config_t chanCfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  chanCfg.auto_clear = true;
  if (i2s_new_channel(&chanCfg, &txChan, nullptr) != ESP_OK) {
    txChan = nullptr;
    return false;
  }

  i2s_std_config_t stdCfg = {
      .clk_cfg = {
          .sample_rate_hz = rate,
          .clk_src = I2S_CLK_SRC_DEFAULT,
          .ext_clk_freq_hz = 0,
          .mclk_multiple = I2S_MCLK_MULTIPLE_256,
      },
      .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
      .gpio_cfg = {
          .mclk = (gpio_num_t)kMclk,
          .bclk = (gpio_num_t)kBclk,
          .ws = (gpio_num_t)kWs,
          .dout = (gpio_num_t)kDout,
          .din = I2S_GPIO_UNUSED,
          .invert_flags = {.mclk_inv = false, .bclk_inv = false, .ws_inv = false},
      },
  };
  if (i2s_channel_init_std_mode(txChan, &stdCfg) != ESP_OK || i2s_channel_enable(txChan) != ESP_OK) {
    i2sEnd();
    return false;
  }
  i2sOn = true;
  i2sRx = false;
  curRate = rate;
  return true;
}

static bool i2sBeginRx(uint32_t rate) {
  if (i2sOn && i2sRx && curRate == rate) return true;
  if (i2sOn) i2sEnd();
  if (i2sOn) return false;

  i2s_chan_config_t chanCfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  if (i2s_new_channel(&chanCfg, nullptr, &rxChan) != ESP_OK) {
    rxChan = nullptr;
    return false;
  }
  // ES7210 SDOUT1 = MIC1 (L) | MIC2 (R), plain I2S.
  i2s_std_config_t stdCfg = {
      .clk_cfg = {
          .sample_rate_hz = rate,
          .clk_src = I2S_CLK_SRC_DEFAULT,
          .ext_clk_freq_hz = 0,
          .mclk_multiple = I2S_MCLK_MULTIPLE_256,
      },
      .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
      .gpio_cfg = {
          .mclk = (gpio_num_t)kMclk,
          .bclk = (gpio_num_t)kBclk,
          .ws = (gpio_num_t)kWs,
          .dout = I2S_GPIO_UNUSED,
          .din = (gpio_num_t)kDin,
          .invert_flags = {.mclk_inv = false, .bclk_inv = false, .ws_inv = false},
      },
  };
  stdCfg.slot_cfg.slot_mask = I2S_STD_SLOT_BOTH;
  if (i2s_channel_init_std_mode(rxChan, &stdCfg) != ESP_OK || i2s_channel_enable(rxChan) != ESP_OK) {
    i2sEnd();
    return false;
  }
  i2sOn = true;
  i2sRx = true;
  curRate = rate;
  return true;
}

// REG32 is 0.5 dB/step, 0xBF = 0 dB, 0xFF = +32 dB (clips full-scale TTS).
// Map vol255 as amplitude like M5 Speaker: 255 → 0 dB, 217 → -1.4 dB.
static void applyVolume() {
  if (!es) return;
  int reg = vol255 ? 191 + (int)lroundf(40.0f * log10f(vol255 / 255.0f)) : 0;
  if (reg < 0) reg = 0;
  es8311_voice_volume_set(es, (reg + 1) * 100 / 256, nullptr);  // driver: reg = pct*256/100-1
}

static bool es8311Init(uint32_t rate) {
  if (!es) es = es8311_create(0, ES8311_ADDRESS_0);
  if (!es) return false;
  es8311_clock_config_t clk = {};
  clk.mclk_inverted = false;
  clk.sclk_inverted = false;
  clk.mclk_from_mclk_pin = true;
  clk.mclk_frequency = (int)rate * 256;
  clk.sample_frequency = (int)rate;
  if (es8311_init(es, &clk, ES8311_RESOLUTION_16, ES8311_RESOLUTION_16) != ESP_OK) return false;
  es8311_sample_frequency_config(es, clk.mclk_frequency, clk.sample_frequency);
  es8311_microphone_config(es, false);
  applyVolume();
  es8311_voice_mute(es, false);
  return true;
}

static bool es7210Init() {
  audio_hal_codec_config_t cfg = {};
  cfg.adc_input = AUDIO_HAL_ADC_INPUT_ALL;
  cfg.codec_mode = AUDIO_HAL_CODEC_MODE_ENCODE;
  cfg.i2s_iface.mode = AUDIO_HAL_MODE_SLAVE;
  cfg.i2s_iface.fmt = AUDIO_HAL_I2S_NORMAL;
  cfg.i2s_iface.samples = AUDIO_HAL_16K_SAMPLES;
  cfg.i2s_iface.bits = AUDIO_HAL_BIT_LENGTH_16BITS;
  if (es7210_adc_init(&Wire, &cfg) != ESP_OK) return false;
  es7210_adc_config_i2s(cfg.codec_mode, &cfg.i2s_iface);
  // MIC1|2 reach DIN via SDOUT1; at 0 dB speech sits near -80 dBFS (reads as silence).
  es7210_adc_set_gain((es7210_input_mics_t)(ES7210_INPUT_MIC1 | ES7210_INPUT_MIC2), GAIN_37_5DB);
  es7210_adc_ctrl_state(cfg.codec_mode, AUDIO_HAL_CTRL_START);
  return true;
}

bool ybAmoledAudioEnsure(uint32_t rate) {
  if (!rate) rate = kRate;
  pinMode(kPa, OUTPUT);
  return i2sBeginTx(rate);
}

void ybAmoledAudioSetVolume(uint8_t v) {
  vol255 = v;
  applyVolume();
}

bool ybAmoledAudioStartSpeaker() {
  if (!i2sBeginTx(curRate)) {
    Serial.println("[amoled] I2S tx start failed");
    spkOn = false;
    return false;
  }
  // Waveshare brings the amp up before codec init; leaving PA low keeps playback silent.
  pinMode(kPa, OUTPUT);
  digitalWrite(kPa, HIGH);
  if (!es8311Init(curRate)) {
    Serial.println("[amoled] ES8311 init failed");
    digitalWrite(kPa, LOW);
    spkOn = false;
    return false;
  }
  spkOn = true;
  return true;
}

void ybAmoledAudioStopSpeaker() {
  ybAmoledAudioQueueStop();
  digitalWrite(kPa, LOW);
  spkOn = false;
}

bool ybAmoledAudioStartMic() {
  if (!i2sBeginRx(kRate)) return false;
  if (!es7210Init()) return false;
  micOn = true;
  return true;
}

void ybAmoledAudioStopMic() {
  if (micOn) es7210_adc_ctrl_state(AUDIO_HAL_CODEC_MODE_ENCODE, AUDIO_HAL_CTRL_STOP);
  micOn = false;
}

bool ybAmoledAudioSpeakerOn() { return spkOn; }
bool ybAmoledAudioMicOn() { return micOn; }

void ybAmoledAudioWriteMono(const int16_t *mono, size_t samples) {
  if (!i2sOn || i2sRx || !txChan || !mono || !samples) return;
  int16_t stereo[256];
  size_t done = 0;
  while (done < samples && !abortWrite) {
    size_t n = samples - done;
    if (n > 128) n = 128;
    for (size_t i = 0; i < n; i++) {
      stereo[i * 2] = mono[done + i];
      stereo[i * 2 + 1] = mono[done + i];
    }
    size_t wrote = 0;
    for (int attempt = 0; attempt < 3 && wrote != n * 4 && !abortWrite; attempt++) {
      size_t got = 0;
      if (i2s_channel_write(txChan, stereo, n * 4, &got, pdMS_TO_TICKS(200)) == ESP_OK) wrote = got;
    }
    if (abortWrite) return;
    if (wrote != n * 4) {
      Serial.printf("[amoled] i2s write %u/%u\n", (unsigned)wrote, (unsigned)(n * 4));
      return;
    }
    done += n;
  }
}

bool ybAmoledAudioReadMono(int16_t *mono, size_t samples) {
  if (!i2sOn || !i2sRx || !rxChan || !mono || !samples) return false;
  int16_t stereo[128 * 2];
  size_t done = 0;
  while (done < samples) {
    size_t n = samples - done;
    if (n > 128) n = 128;
    size_t want = n * 4;
    size_t got = 0;
    if (i2s_channel_read(rxChan, stereo, want, &got, pdMS_TO_TICKS(200)) != ESP_OK || got < want) return false;
    for (size_t i = 0; i < n; i++) {
      int mixed = ((int)stereo[i * 2] + (int)stereo[i * 2 + 1]) / 2;
      mono[done + i] = (int16_t)mixed;
    }
    done += n;
  }
  return true;
}

static void playTaskFn(void *) {
  for (;;) {
    Slot job{};
    if (playMu) xSemaphoreTake(playMu, portMAX_DELAY);
    if (qCount > 0) {
      job = slots[qTail];
      slots[qTail] = {};
      qTail = (qTail + 1) % 3;
      qCount = qCount - 1;
      writing = true;
    }
    if (playMu) xSemaphoreGive(playMu);
    if (!job.pcm) {
      vTaskDelay(pdMS_TO_TICKS(4));
      continue;
    }
    if (job.rate && (job.rate != curRate || i2sRx)) i2sBeginTx(job.rate ? job.rate : kRate);
    ybAmoledAudioWriteMono(job.pcm, job.samples);
    free(job.pcm);
    writing = false;
  }
}

static void ensurePlayTask() {
  if (!playMu) playMu = xSemaphoreCreateMutex();
  if (!playTask) xTaskCreatePinnedToCore(playTaskFn, "ybplay", 8192, nullptr, 3, &playTask, 1);
}

bool ybAmoledAudioQueueRaw(const int16_t *data, size_t samples, uint32_t rate) {
  if (!data || !samples) return false;
  ensurePlayTask();
  int16_t *copy = (int16_t *)malloc(samples * sizeof(int16_t));
  if (!copy) return false;
  memcpy(copy, data, samples * sizeof(int16_t));
  if (playMu) xSemaphoreTake(playMu, portMAX_DELAY);
  if (qCount >= 3) {
    if (playMu) xSemaphoreGive(playMu);
    free(copy);
    return false;
  }
  slots[qHead] = {copy, samples, rate ? rate : kRate};
  qHead = (qHead + 1) % 3;
  qCount = qCount + 1;
  if (playMu) xSemaphoreGive(playMu);
  return true;
}

int ybAmoledAudioQueued() { return qCount + (writing ? 1 : 0); }

void ybAmoledAudioQueueStop() {
  if (playMu) xSemaphoreTake(playMu, portMAX_DELAY);
  while (qCount > 0) {
    free(slots[qTail].pcm);
    slots[qTail] = {};
    qTail = (qTail + 1) % 3;
    qCount = qCount - 1;
  }
  if (playMu) xSemaphoreGive(playMu);
  // Cut the job being written too (PTT barge-in) and wait, so callers may tear down txChan.
  if (waitPlayIdle()) abortWrite = false;
}

#endif
