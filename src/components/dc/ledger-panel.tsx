"use client";

import { useEffect, useRef, useState } from "react";

interface Finding {
  amount: string;
  type: string;
  age: string;
  meta: string;
}

const FINDINGS: ReadonlyArray<Finding> = [
  { amount: "$2,317.00", type: "silent webhook fail", age: "11 mo", meta: "acct_1Q••••3K · cus_4f••••7n" },
  { amount: "$847.00", type: "ghost customer", age: "3 mo", meta: "acct_1L••••8M · cus_9k••••2x" },
  { amount: "$1,204.00", type: "stuck dunning", age: "6 mo", meta: "acct_1P••••2N · cus_8t••••5d" },
  { amount: "$623.00", type: "plan / price drift", age: "2 mo", meta: "acct_1S••••9X · cus_3r••••1q" },
  { amount: "$3,910.00", type: "trial never converted", age: "8 mo", meta: "acct_1R••••7B · cus_6h••••4p" },
  { amount: "$412.00", type: "webhook delivery fail", age: "1 mo", meta: "acct_1T••••4P · cus_2v••••0w" },
  { amount: "$1,560.00", type: "sub state mismatch", age: "4 mo", meta: "acct_1U••••6Q · cus_5m••••3y" },
  { amount: "$298.00", type: "plan / price drift", age: "21 d", meta: "acct_1V••••8R · cus_7n••••0z" },
];

const VISIBLE_COUNT = 6;
const TICK_MS = 4000;

export function LedgerPanel(): React.ReactNode {
  const [start, setStart] = useState(0);
  const reducedMotionRef = useRef(false);

  useEffect(() => {
    reducedMotionRef.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotionRef.current) return;
    const id = setInterval(() => {
      setStart((s) => (s + 1) % FINDINGS.length);
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);

  const rows: Finding[] = [];
  for (let i = 0; i < VISIBLE_COUNT; i++) {
    const idx = (start + i) % FINDINGS.length;
    const f = FINDINGS[idx];
    if (f) rows.push(f);
  }

  return (
    <aside className="dc-ledger" aria-label="Recent findings ledger">
      <div className="dc-ledger__header">
        <span className="dc-ledger__title">Recent findings · last 24h</span>
        <span className="dc-ledger__live" aria-hidden="true">Live</span>
      </div>
      <div aria-live="polite" aria-atomic="false">
        {rows.map((f, i) => (
          <div key={`${start}-${i}`} className="dc-row">
            <div className="dc-row__line1">
              <span className="dc-row__amount">{f.amount}</span>
              <span className="dc-row__type">{f.type}</span>
              <span className="dc-row__sep" aria-hidden="true">·</span>
              <span className="dc-row__when">{f.age}</span>
            </div>
            <div className="dc-row__line2">{f.meta}</div>
          </div>
        ))}
      </div>
    </aside>
  );
}
