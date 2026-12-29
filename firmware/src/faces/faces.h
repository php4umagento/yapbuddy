#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "face_cat_female_blink.h"
#include "face_cat_female_happy.h"
#include "face_cat_female_idle.h"
#include "face_cat_female_sad.h"
#include "face_cat_female_sleepy.h"
#include "face_cat_female_talk.h"
#include "face_cat_male_blink.h"
#include "face_cat_male_happy.h"
#include "face_cat_male_idle.h"
#include "face_cat_male_sad.h"
#include "face_cat_male_sleepy.h"
#include "face_cat_male_talk.h"
#include "face_caveman_female_blink.h"
#include "face_caveman_female_happy.h"
#include "face_caveman_female_idle.h"
#include "face_caveman_female_sad.h"
#include "face_caveman_female_sleepy.h"
#include "face_caveman_female_talk.h"
#include "face_caveman_male_blink.h"
#include "face_caveman_male_happy.h"
#include "face_caveman_male_idle.h"
#include "face_caveman_male_sad.h"
#include "face_caveman_male_sleepy.h"
#include "face_caveman_male_talk.h"
#include "face_dog_female_blink.h"
#include "face_dog_female_happy.h"
#include "face_dog_female_idle.h"
#include "face_dog_female_sad.h"
#include "face_dog_female_sleepy.h"
#include "face_dog_female_talk.h"
#include "face_dog_male_blink.h"
#include "face_dog_male_happy.h"
#include "face_dog_male_idle.h"
#include "face_dog_male_sad.h"
#include "face_dog_male_sleepy.h"
#include "face_dog_male_talk.h"
#include "face_fox_blink.h"
#include "face_fox_happy.h"
#include "face_fox_idle.h"
#include "face_fox_male_blink.h"
#include "face_fox_male_happy.h"
#include "face_fox_male_idle.h"
#include "face_fox_male_sad.h"
#include "face_fox_male_sleepy.h"
#include "face_fox_male_talk.h"
#include "face_fox_sad.h"
#include "face_fox_sleepy.h"
#include "face_fox_talk.h"
#include "face_panda_female_blink.h"
#include "face_panda_female_happy.h"
#include "face_panda_female_idle.h"
#include "face_panda_female_sad.h"
#include "face_panda_female_sleepy.h"
#include "face_panda_female_talk.h"
#include "face_panda_male_blink.h"
#include "face_panda_male_happy.h"
#include "face_panda_male_idle.h"
#include "face_panda_male_sad.h"
#include "face_panda_male_sleepy.h"
#include "face_panda_male_talk.h"

enum FacePose {
  FACE_POSE_IDLE = 0,
  FACE_POSE_TALK = 1,
  FACE_POSE_BLINK = 2,
  FACE_POSE_SLEEPY = 3,
  FACE_POSE_HAPPY = 4,
  FACE_POSE_SAD = 5
};

/** Opaque JPEG (rounded card); wallpaper is drawn behind by UI. */
struct FaceJpg {
  const uint8_t *data;
  size_t len;
};

inline FaceJpg faceJpgPose(const char *stem, FacePose pose) {
  if (stem && strcmp(stem, "cat_female") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_CAT_FEMALE_TALK_JPG, FACE_CAT_FEMALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_CAT_FEMALE_BLINK_JPG, FACE_CAT_FEMALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_CAT_FEMALE_SLEEPY_JPG, FACE_CAT_FEMALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_CAT_FEMALE_HAPPY_JPG, FACE_CAT_FEMALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_CAT_FEMALE_SAD_JPG, FACE_CAT_FEMALE_SAD_JPG_LEN};
    return FaceJpg{FACE_CAT_FEMALE_IDLE_JPG, FACE_CAT_FEMALE_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "cat_male") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_CAT_MALE_TALK_JPG, FACE_CAT_MALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_CAT_MALE_BLINK_JPG, FACE_CAT_MALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_CAT_MALE_SLEEPY_JPG, FACE_CAT_MALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_CAT_MALE_HAPPY_JPG, FACE_CAT_MALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_CAT_MALE_SAD_JPG, FACE_CAT_MALE_SAD_JPG_LEN};
    return FaceJpg{FACE_CAT_MALE_IDLE_JPG, FACE_CAT_MALE_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "caveman_female") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_CAVEMAN_FEMALE_TALK_JPG, FACE_CAVEMAN_FEMALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_CAVEMAN_FEMALE_BLINK_JPG, FACE_CAVEMAN_FEMALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_CAVEMAN_FEMALE_SLEEPY_JPG, FACE_CAVEMAN_FEMALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_CAVEMAN_FEMALE_HAPPY_JPG, FACE_CAVEMAN_FEMALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_CAVEMAN_FEMALE_SAD_JPG, FACE_CAVEMAN_FEMALE_SAD_JPG_LEN};
    return FaceJpg{FACE_CAVEMAN_FEMALE_IDLE_JPG, FACE_CAVEMAN_FEMALE_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "caveman_male") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_CAVEMAN_MALE_TALK_JPG, FACE_CAVEMAN_MALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_CAVEMAN_MALE_BLINK_JPG, FACE_CAVEMAN_MALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_CAVEMAN_MALE_SLEEPY_JPG, FACE_CAVEMAN_MALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_CAVEMAN_MALE_HAPPY_JPG, FACE_CAVEMAN_MALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_CAVEMAN_MALE_SAD_JPG, FACE_CAVEMAN_MALE_SAD_JPG_LEN};
    return FaceJpg{FACE_CAVEMAN_MALE_IDLE_JPG, FACE_CAVEMAN_MALE_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "dog_female") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_DOG_FEMALE_TALK_JPG, FACE_DOG_FEMALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_DOG_FEMALE_BLINK_JPG, FACE_DOG_FEMALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_DOG_FEMALE_SLEEPY_JPG, FACE_DOG_FEMALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_DOG_FEMALE_HAPPY_JPG, FACE_DOG_FEMALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_DOG_FEMALE_SAD_JPG, FACE_DOG_FEMALE_SAD_JPG_LEN};
    return FaceJpg{FACE_DOG_FEMALE_IDLE_JPG, FACE_DOG_FEMALE_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "dog_male") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_DOG_MALE_TALK_JPG, FACE_DOG_MALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_DOG_MALE_BLINK_JPG, FACE_DOG_MALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_DOG_MALE_SLEEPY_JPG, FACE_DOG_MALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_DOG_MALE_HAPPY_JPG, FACE_DOG_MALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_DOG_MALE_SAD_JPG, FACE_DOG_MALE_SAD_JPG_LEN};
    return FaceJpg{FACE_DOG_MALE_IDLE_JPG, FACE_DOG_MALE_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "fox") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_FOX_TALK_JPG, FACE_FOX_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_FOX_BLINK_JPG, FACE_FOX_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_FOX_SLEEPY_JPG, FACE_FOX_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_FOX_HAPPY_JPG, FACE_FOX_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_FOX_SAD_JPG, FACE_FOX_SAD_JPG_LEN};
    return FaceJpg{FACE_FOX_IDLE_JPG, FACE_FOX_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "fox_male") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_FOX_MALE_TALK_JPG, FACE_FOX_MALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_FOX_MALE_BLINK_JPG, FACE_FOX_MALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_FOX_MALE_SLEEPY_JPG, FACE_FOX_MALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_FOX_MALE_HAPPY_JPG, FACE_FOX_MALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_FOX_MALE_SAD_JPG, FACE_FOX_MALE_SAD_JPG_LEN};
    return FaceJpg{FACE_FOX_MALE_IDLE_JPG, FACE_FOX_MALE_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "panda_female") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_PANDA_FEMALE_TALK_JPG, FACE_PANDA_FEMALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_PANDA_FEMALE_BLINK_JPG, FACE_PANDA_FEMALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_PANDA_FEMALE_SLEEPY_JPG, FACE_PANDA_FEMALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_PANDA_FEMALE_HAPPY_JPG, FACE_PANDA_FEMALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_PANDA_FEMALE_SAD_JPG, FACE_PANDA_FEMALE_SAD_JPG_LEN};
    return FaceJpg{FACE_PANDA_FEMALE_IDLE_JPG, FACE_PANDA_FEMALE_IDLE_JPG_LEN};
  }
  if (stem && strcmp(stem, "panda_male") == 0) {
    if (pose == FACE_POSE_TALK) return FaceJpg{FACE_PANDA_MALE_TALK_JPG, FACE_PANDA_MALE_TALK_JPG_LEN};
    if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_PANDA_MALE_BLINK_JPG, FACE_PANDA_MALE_BLINK_JPG_LEN};
    if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_PANDA_MALE_SLEEPY_JPG, FACE_PANDA_MALE_SLEEPY_JPG_LEN};
    if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_PANDA_MALE_HAPPY_JPG, FACE_PANDA_MALE_HAPPY_JPG_LEN};
    if (pose == FACE_POSE_SAD) return FaceJpg{FACE_PANDA_MALE_SAD_JPG, FACE_PANDA_MALE_SAD_JPG_LEN};
    return FaceJpg{FACE_PANDA_MALE_IDLE_JPG, FACE_PANDA_MALE_IDLE_JPG_LEN};
  }
  if (pose == FACE_POSE_TALK) return FaceJpg{FACE_CAT_MALE_TALK_JPG, FACE_CAT_MALE_TALK_JPG_LEN};
  if (pose == FACE_POSE_BLINK) return FaceJpg{FACE_CAT_MALE_BLINK_JPG, FACE_CAT_MALE_BLINK_JPG_LEN};
  if (pose == FACE_POSE_SLEEPY) return FaceJpg{FACE_CAT_MALE_SLEEPY_JPG, FACE_CAT_MALE_SLEEPY_JPG_LEN};
  if (pose == FACE_POSE_HAPPY) return FaceJpg{FACE_CAT_MALE_HAPPY_JPG, FACE_CAT_MALE_HAPPY_JPG_LEN};
  if (pose == FACE_POSE_SAD) return FaceJpg{FACE_CAT_MALE_SAD_JPG, FACE_CAT_MALE_SAD_JPG_LEN};
  return FaceJpg{FACE_CAT_MALE_IDLE_JPG, FACE_CAT_MALE_IDLE_JPG_LEN};
}

inline const char *faceStem(const char *animal, const char *gender) {
  if (animal && strcmp(animal, "cat") == 0 && gender && strcmp(gender, "male") == 0) return "cat_male";
  if (animal && strcmp(animal, "cat") == 0 && gender && strcmp(gender, "female") == 0) return "cat_female";
  if (animal && strcmp(animal, "dog") == 0 && gender && strcmp(gender, "male") == 0) return "dog_male";
  if (animal && strcmp(animal, "dog") == 0 && gender && strcmp(gender, "female") == 0) return "dog_female";
  if (animal && strcmp(animal, "fox") == 0 && gender && strcmp(gender, "male") == 0) return "fox_male";
  if (animal && strcmp(animal, "fox") == 0 && gender && strcmp(gender, "female") == 0) return "fox";
  if (animal && strcmp(animal, "panda") == 0 && gender && strcmp(gender, "male") == 0) return "panda_male";
  if (animal && strcmp(animal, "panda") == 0 && gender && strcmp(gender, "female") == 0) return "panda_female";
  if (animal && strcmp(animal, "caveman") == 0 && gender && strcmp(gender, "male") == 0) return "caveman_male";
  if (animal && strcmp(animal, "caveman") == 0 && gender && strcmp(gender, "female") == 0) return "caveman_female";
  return "cat_male";
}

inline FaceJpg faceJpg(const char *animal, const char *gender, FacePose pose) {
  return faceJpgPose(faceStem(animal, gender), pose);
}

inline FaceJpg faceJpg(const char *animal, const char *gender, bool talking) {
  return faceJpg(animal, gender, talking ? FACE_POSE_TALK : FACE_POSE_IDLE);
}
