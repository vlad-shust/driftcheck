// src/app/compare/_lib/types.ts — shapes for the /compare/* comparison pages.

export interface ComparisonRow {
  dimension: string;
  driftcheck: string;
  competitor: string;
}

export interface ComparisonFaq {
  q: string;
  a: string;
}

export interface ComparisonSource {
  label: string;
  url: string;
}

export interface ComparisonData {
  /** URL segment under /compare/. */
  slug: string;
  /** Short label for the competitor table column + related links. */
  competitorLabel: string;
  title: string;
  metaDescription: string;
  eyebrow: string;
  h1: string;
  intro: readonly string[];
  whatTheyDoLabel: string;
  whatTheyDo: string;
  keyDifference: string;
  rows: readonly ComparisonRow[];
  whenCompetitorHeading: string;
  whenCompetitor: string;
  whenDriftcheckHeading: string;
  whenDriftcheck: string;
  faqs: readonly ComparisonFaq[];
  sources: readonly ComparisonSource[];
}
