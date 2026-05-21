// src/app/intake-mapping-table.tsx
//
// Controlled confirmation table for the AI column-mapping step. Renders after
// a non-canonical CSV is picked: each source column gets a "maps to" dropdown,
// pre-filled from high-confidence AI suggestions. All state lives in the
// parent IntakeForm — this component is pure presentation.

import {
  CANONICAL_FIELDS,
  REQUIRED_CANONICAL_FIELDS,
} from "@/lib/csv/canonical-fields";
import type { CsvProbe } from "@/lib/csv/probe.types";
import type { MappingSuggestion } from "@/lib/csv/suggest-mapping";

/** Source CSV header (as probed) → canonical field name. */
export type ColumnMapping = Record<string, string>;

/** AI suggestions at or above this confidence pre-fill the dropdown; below it
 *  the dropdown stays blank with an "unsure" prompt. */
const CONFIDENCE_PRESELECT = 0.7;

const IGNORE_VALUE = "";

interface IntakeMappingTableProps {
  probe: CsvProbe;
  /** Suggestions aligned to probe.headers, or null when the AI was
   *  unavailable and the user is mapping manually. */
  suggestions: MappingSuggestion[] | null;
  /** Manual-mode explanation shown when suggestions is null. */
  aiNote: string | null;
  mapping: ColumnMapping;
  onChange: (next: ColumnMapping) => void;
  disabled: boolean;
}

/** Pre-fill a mapping from high-confidence AI suggestions only. */
export function deriveInitialMapping(
  suggestions: MappingSuggestion[],
): ColumnMapping {
  const map: ColumnMapping = {};
  for (const s of suggestions) {
    if (s.targetField !== null && s.confidence >= CONFIDENCE_PRESELECT) {
      map[s.sourceHeader] = s.targetField;
    }
  }
  return map;
}

/** Required canonical fields not yet covered by the mapping. */
export function missingRequiredFields(mapping: ColumnMapping): string[] {
  const claimed = new Set(Object.values(mapping));
  return REQUIRED_CANONICAL_FIELDS.filter((f) => !claimed.has(f));
}

function columnSamples(probe: CsvProbe, colIndex: number): string {
  const values = probe.samples
    .map((row) => row[colIndex] ?? "")
    .filter((v) => v.trim() !== "");
  return values.length > 0 ? values.join("  ·  ") : "(no sample values)";
}

interface RowBadge {
  label: string;
  tone: "suggested" | "edited" | "unsure";
}

function rowBadge(
  current: string,
  suggestion: MappingSuggestion | undefined,
): RowBadge | null {
  if (!suggestion) return null;
  if (current !== IGNORE_VALUE) {
    return current === suggestion.targetField
      ? { label: "suggested", tone: "suggested" }
      : { label: "edited", tone: "edited" };
  }
  if (
    suggestion.targetField !== null &&
    suggestion.confidence < CONFIDENCE_PRESELECT
  ) {
    return { label: "AI unsure — pick one", tone: "unsure" };
  }
  return null;
}

export function IntakeMappingTable({
  probe,
  suggestions,
  aiNote,
  mapping,
  onChange,
  disabled,
}: IntakeMappingTableProps): React.ReactNode {
  const missing = missingRequiredFields(mapping);

  function setColumn(header: string, value: string): void {
    const next: ColumnMapping = { ...mapping };
    if (value === IGNORE_VALUE) {
      delete next[header];
    } else {
      next[header] = value;
    }
    onChange(next);
  }

  return (
    <div className="dc-mapping">
      <p className="dc-mapping__intro">
        {suggestions
          ? "Your CSV columns don't match our schema. We've suggested a mapping — review each row, then run your audit."
          : "Map each of your CSV columns to our schema below, then run your audit."}
      </p>
      {aiNote ? (
        <p className="dc-mapping__note" role="status">
          {aiNote}
        </p>
      ) : null}

      <div className="dc-mapping__head" aria-hidden>
        <span>Your column</span>
        <span>Maps to</span>
      </div>

      <ul className="dc-mapping__rows">
        {probe.headers.map((header, i) => {
          const current = mapping[header] ?? IGNORE_VALUE;
          const badge = rowBadge(current, suggestions?.[i]);
          return (
            <li className="dc-mapping__row" key={`${header}-${i}`}>
              <div className="dc-mapping__src">
                <span className="dc-mapping__header" title={header}>
                  {header || "(unnamed column)"}
                </span>
                <span className="dc-mapping__samples">
                  {columnSamples(probe, i)}
                </span>
              </div>
              <div className="dc-mapping__target">
                <select
                  className="dc-mapping__select"
                  aria-label={`Maps to, for column ${header || `#${i + 1}`}`}
                  value={current}
                  disabled={disabled}
                  onChange={(e) => setColumn(header, e.target.value)}
                >
                  <option value={IGNORE_VALUE}>— don&apos;t import —</option>
                  {CANONICAL_FIELDS.map((f) => {
                    const usedElsewhere = Object.entries(mapping).some(
                      ([h, v]) => h !== header && v === f.name,
                    );
                    return (
                      <option
                        key={f.name}
                        value={f.name}
                        disabled={usedElsewhere}
                      >
                        {f.name}
                        {f.required ? " (required)" : ""}
                      </option>
                    );
                  })}
                </select>
                {badge ? (
                  <span
                    className={`dc-mapping__badge dc-mapping__badge--${badge.tone}`}
                  >
                    {badge.label}
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      <p
        className={`dc-mapping__status${
          missing.length > 0 ? " dc-mapping__status--missing" : ""
        }`}
        role="status"
      >
        {missing.length > 0
          ? `Still required: ${missing.join(", ")}`
          : "All required columns mapped."}
      </p>
    </div>
  );
}
