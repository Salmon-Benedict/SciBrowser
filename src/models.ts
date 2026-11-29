export interface Problem {
  number: number;
  title: string;
  body: string;
  url: string;
  difficulty?: number;
  rationale?: string;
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
