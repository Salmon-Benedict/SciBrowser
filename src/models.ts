export interface Problem {
  repo: string;
  number: number;
  title: string;
  body: string;
  url: string;
  difficulty?: number;
  rationale?: string;
  completed?: boolean;
}

export type SolutionSource = 'auto' | 'asked' | 'user';

export interface Solution {
  id: string;
  title: string;
  summary: string;
  details: string;
  verified: boolean;
  source: SolutionSource;
}

/** One entry in the curated project allowlist. */
export interface ProjectEntry {
  repo: string;
  description: string;
  active: boolean;
}

export interface RepoSearchResult {
  fullName: string;
  description: string;
  stars: number;
  /** Claude's one-sentence note on why/how this fits the scientific-software theme. */
  note?: string;
}
