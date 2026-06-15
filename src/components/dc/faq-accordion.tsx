// src/components/dc/faq-accordion.tsx — mono-styled numbered accordion.
// Q.NN labels, multi-open behavior, +/× toggle, first item open by default.
// Client component because we control open-state and rotation animation.

"use client";

import { useId, useState } from "react";

export interface FaqItem {
  q: string;
  a: React.ReactNode;
}

interface Props {
  items: ReadonlyArray<FaqItem>;
  /** Indices open on first render. Defaults to the first item; pass `[]` to
   *  start fully collapsed (e.g. the compact modal fine-print FAQ). */
  initialOpen?: ReadonlyArray<number>;
}

function pad(n: number): string {
  return String(n + 1).padStart(2, "0");
}

export function FaqAccordion({
  items,
  initialOpen = [0],
}: Props): React.ReactNode {
  const [open, setOpen] = useState<ReadonlySet<number>>(
    () => new Set(initialOpen),
  );
  const idBase = useId();

  function toggle(i: number): void {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  }

  return (
    <ul className="dc-acc">
      {items.map((item, i) => {
        const isOpen = open.has(i);
        const panelId = `${idBase}-panel-${i}`;
        const buttonId = `${idBase}-button-${i}`;
        return (
          <li key={item.q} className={`dc-acc__item${isOpen ? " is-open" : ""}`}>
            <button
              type="button"
              id={buttonId}
              aria-expanded={isOpen}
              aria-controls={panelId}
              className="dc-acc__trigger"
              onClick={() => toggle(i)}
            >
              <span className="dc-acc__num">Q.{pad(i)}</span>
              <span className="dc-acc__q">{item.q}</span>
              <span className="dc-acc__toggle" aria-hidden>
                {isOpen ? "×" : "+"}
              </span>
            </button>
            <div
              id={panelId}
              role="region"
              aria-labelledby={buttonId}
              hidden={!isOpen}
              className="dc-acc__panel"
            >
              <div className="dc-acc__a">{item.a}</div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
