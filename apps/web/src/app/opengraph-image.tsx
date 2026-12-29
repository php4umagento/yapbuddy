import { ImageResponse } from "next/og";

export const alt = "YapBuddy, a pocket AI buddy with attitude";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Default OG / Twitter card — toy-box brand. */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 72,
          background: "#f6f1e6",
          color: "#3d322c",
          border: "16px solid #3d322c",
        }}
      >
        <div
          style={{
            fontSize: 88,
            fontWeight: 700,
            letterSpacing: "-0.03em",
            color: "#a83c28",
            marginBottom: 20,
          }}
        >
          YapBuddy
        </div>
        <div style={{ fontSize: 36, maxWidth: 820, lineHeight: 1.3, color: "#3d322c" }}>
          A pocket AI buddy with attitude. Stick in your hand, same brain in the browser.
        </div>
        <div
          style={{
            marginTop: 48,
            width: 96,
            height: 72,
            background: "#c44a32",
            borderRadius: 18,
            border: "4px solid #3d322c",
          }}
        />
      </div>
    ),
    { ...size },
  );
}
