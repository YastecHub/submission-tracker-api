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

export type Gender = 'male' | 'female';

export interface Audience {
  forGender: string | null;
  directEntryOnly: boolean;
}

/** Someone not marked male or female yet fits both, so nobody is missing from the lists. */
export function fitsAudience(person: { gender: string | null; isDirectEntry: boolean }, audience: Audience): boolean {
  if (audience.directEntryOnly && !person.isDirectEntry) return false;
  return !audience.forGender || !person.gender || person.gender === audience.forGender;
}

/** Who a new award is for, going by its title. */
export function audienceFromTitle(title: string): { forGender: Gender | null; directEntryOnly: boolean } {
  return {
    forGender: /\bfemale\b/i.test(title) ? 'female' : /\bmale\b/i.test(title) ? 'male' : null,
    directEntryOnly: /\bDE student\b/i.test(title),
  };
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

export const VOTES_SHOWN = 3;

/** The votes students may see: the top three finalists (and anyone level with the third), never a zero. */
export function shownVotes(finalists: Array<{ id: string; votes: number }>): Map<string, number> {
  return new Map(finalists
    .filter((finalist) => finalist.votes > 0 && finalists.filter((other) => other.votes > finalist.votes).length < VOTES_SHOWN)
    .map((finalist) => [finalist.id, finalist.votes]));
}

const nameWords = (name: string) => new Set(name.toLowerCase().split(/[^\p{L}\p{N}'-]+/u).filter(Boolean));

/**
 * The student list keeps old entries, so one person can be on it twice ("Amisu Ayomide" and
 * "AMISU, Ayomide Malik"). An entry that is not in the class list file stands for the one
 * student in the file whose name has all of its words (two at least). Anyone else is left as is.
 */
export function duplicateEntries(people: Array<{ id: string; fullName: string; matricNumber: string }>, classList: Set<string>): Map<string, string> {
  const listed = people.filter((person) => classList.has(person.matricNumber)).map((person) => ({ id: person.id, words: nameWords(person.fullName) }));
  const same = new Map<string, string>();
  for (const person of people) {
    if (classList.has(person.matricNumber)) continue;
    const words = [...nameWords(person.fullName)];
    if (words.length < 2) continue;
    const matches = listed.filter((other) => words.every((word) => other.words.has(word)));
    if (matches.length === 1) same.set(person.id, matches[0].id);
  }
  return same;
}

/** "AGU, Obinna Michael" becomes "Obinna Michael Agu". */
export function friendlyName(fullName: string): string {
  const [surname, rest] = fullName.split(',', 2).map((part) => part.trim());
  if (!rest) return surname;
  return `${rest} ${surname.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_all, before: string, letter: string) => before + letter.toUpperCase())}`;
}
