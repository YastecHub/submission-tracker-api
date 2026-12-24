/** Pure rules for the class awards: which stage it is, the shortlist and the winners. */

export type AwardStage = 'setup' | 'nominations' | 'shortlist' | 'voting' | 'results';

export interface AwardTiming {
  nominationsOpenedAt: Date | null;
  nominationsCloseAt: Date;
  votingOpensAt: Date;
  votingClosesAt: Date;
  finalistsApprovedAt: Date | null;
}

export const FINALISTS_SUGGESTED = 4;
export const MAX_FINALISTS = 6;
export const MAX_SUGGESTIONS_EACH = 5;

/** Stages follow the clock. Voting also needs a class rep to have approved the finalists. */
export function awardStage(timing: AwardTiming, now: Date = new Date()): AwardStage {
  if (!timing.nominationsOpenedAt) return 'setup';
  if (now < timing.nominationsCloseAt) return 'nominations';
  if (!timing.finalistsApprovedAt || now < timing.votingOpensAt) return 'shortlist';
  return now < timing.votingClosesAt ? 'voting' : 'results';
}

export interface NomineeCount {
  nomineeId: string;
  name: string;
  count: number;
}

export function rankNominees<T extends NomineeCount>(nominees: T[]): T[] {
  return [...nominees].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The four most nominated, plus anyone level with the fourth (six at most). */
export function suggestFinalists(nominees: NomineeCount[]): string[] {
  const ranked = rankNominees(nominees);
  const cutoff = ranked[FINALISTS_SUGGESTED - 1]?.count ?? 0;
  return ranked.filter((nominee, index) => index < FINALISTS_SUGGESTED || nominee.count === cutoff).slice(0, MAX_FINALISTS).map((nominee) => nominee.nomineeId);
}

/** Whoever has the most votes; a tie is shared. An only finalist wins; with no votes nobody does. */
export function winnersOf(finalists: Array<{ id: string; votes: number }>): string[] {
  if (finalists.length === 1) return [finalists[0].id];
  const top = Math.max(0, ...finalists.map((finalist) => finalist.votes));
  return top === 0 ? [] : finalists.filter((finalist) => finalist.votes === top).map((finalist) => finalist.id);
}

/** "AGU, Obinna Michael" becomes "Obinna Michael Agu". */
export function friendlyName(fullName: string): string {
  const [surname, rest] = fullName.split(',', 2).map((part) => part.trim());
  if (!rest) return surname;
  return `${rest} ${surname.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_all, before: string, letter: string) => before + letter.toUpperCase())}`;
}
