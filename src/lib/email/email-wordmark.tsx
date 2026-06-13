// src/lib/email/email-wordmark.tsx
//
// Shared brand lockup for transactional emails: the indigo brandmark tile +
// the "Driftcheck" wordmark, laid out as a Row/Column table so it survives
// the email clients that ignore flexbox. Each template wraps this in its own
// header <Section> (the section padding/hairline varies per template), so this
// renders only the inner lockup and takes the template's own wordmark text
// style. The wordmark text is kept as real text — when a client blocks the
// image, the brand name still reads.

import { Column, Img, Row, Text } from "@react-email/components";
import type { CSSProperties } from "react";
import { BRAND_MARK_URL, BRAND_NAME } from "@/lib/brand";

export function EmailWordmark({ textStyle }: { textStyle?: CSSProperties }) {
  return (
    <Row>
      <Column style={markCell}>
        <Img
          src={BRAND_MARK_URL}
          width="32"
          height="32"
          alt=""
          style={markImg}
        />
      </Column>
      <Column style={textCell}>
        <Text style={textStyle}>{BRAND_NAME}</Text>
      </Column>
    </Row>
  );
}

const markCell = { width: "40px", verticalAlign: "middle" } as const;
const markImg = { display: "block", borderRadius: "7px" } as const;
const textCell = { verticalAlign: "middle", paddingLeft: "10px" } as const;
