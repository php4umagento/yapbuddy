#include "ota_image_header.h"

/**
 * OTA self-description. Kept in the final image via -Wl,-u,AIBUDDY_IMAGE_MARKER
 * (see platformio.ini). Scanner in ota.cpp looks for the YAPBUDDY-IMAGE prefix.
 *
 * Printable ASCII padding: older Stick builds scanned with strstr() on a rolling
 * window — embedded NULs before the marker made them report bad_header after a
 * full download. An ASCII island keeps the header visible to those scanners.
 */
extern "C" const char AIBUDDY_IMAGE_MARKER[] =
    "<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<"
    "<<<<" AIBUDDY_IMAGE_HEADER ">>>>>>>>"
    ">>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>";
