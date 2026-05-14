import { ImageResponse } from "next/og";

export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#3D3D85",
          color: "#FAF8F3",
          fontSize: 22,
          fontWeight: 700,
          letterSpacing: -1,
          fontFamily: "ui-serif, Georgia, serif",
          borderRadius: 4,
        }}
      >
        D
      </div>
    ),
    { ...size },
  );
}
