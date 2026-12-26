import { createHmac } from 'node:crypto';
import { AppError, badRequest, notFound } from '../../../shared/errors/AppError';
import { cacheDeletePrefix, cacheGet, cacheSet } from '../../../utils/cache';
import { emitToSignedIn } from '../../../realtime/hub';
import { destroyImage, uploadImageBuffer } from '../../../lib/cloudinary';
import logger from '../../../lib/logger';
import { detectImageType } from '../../../shared/http/imageType';
import { pushNotificationService, type PushNotificationService } from '../../notifications/pushNotificationService';
import {
  audienceFromTitle, awardStage, duplicateEntries, fitsAudience, friendlyName, MAX_FINALISTS, MAX_SUGGESTIONS_EACH, rankNominees, shownVotes, suggestFinalists, winnersOf, type AwardStage,
} from '../domain/awardRules';
import { loadClassList } from '../../elections/infrastructure/classList';
import { awardRepository, type AwardRepository } from '../infrastructure/awardRepository';

/** Where headshots are kept. */
export interface PhotoStore {
  save(photo: Buffer): Promise<{ url: string; publicId: string }>;
  remove(publicId: string): Promise<void>;
}

const cloudinaryPhotos: PhotoStore = { save: (photo) => uploadImageBuffer(photo, 'nexium-awards'), remove: destroyImage };

interface RevealedAward { names: string[]; votes: number; shown: Map<string, number> }

/** A small square centred on the face, whatever was uploaded. */
const headshot = (url: string | null) => url && url.replace('/upload/', '/upload/c_fill,g_face,w_480,h_480,q_auto,f_auto/');

type Student = { id: string; matricNumber: string };

const lagos = (date: Date) => date.toLocaleString('en-GB', { timeZone: 'Africa/Lagos', weekday: 'long', hour: 'numeric', minute: '2-digit', hour12: true });

/**
 * Stands in for the student on nominations and votes. It is the same every time, so each
 * student counts once and can see their own choices, but the tables don't say who it is.
 */
export function voterKey(studentId: string): string {
  return createHmac('sha256', process.env.JWT_SECRET ?? '').update(`awards:${studentId}`).digest('hex');
}

function text(value: unknown, label: string, max: number): string {
  const trimmed = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!trimmed) throw badRequest(`${label} is required.`);
  if (trimmed.length > max) throw badRequest(`${label} is too long (${max} characters max).`);
  return trimmed;
}

const WRONG_STAGE: Record<AwardStage, string> = {
  setup: 'Nominations have not opened yet.',
  nominations: 'Nominations are still open.',
  shortlist: 'Nominations have closed. The finalists are being picked.',
  voting: 'Voting is open now, so this can no longer change.',
  results: 'Voting has closed.',
};

export class AwardService {
  constructor(
    private readonly repo: AwardRepository = awardRepository,
    private readonly push: Pick<PushNotificationService, 'broadcastToStudents'> = pushNotificationService,
    private readonly clock: () => Date = () => new Date(),
    private readonly classList: () => string[] = () => loadClassList().map((row) => row.matricNumber),
    private readonly photos: PhotoStore = cloudinaryPhotos,
  ) {}

  private async cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = cacheGet<T>(`awards:${key}`);
    if (hit !== null) return hit;
    const value = await load();
    cacheSet(`awards:${key}`, value, ttlMs);
    return value;
  }

  /** Clears what everyone shares and tells open pages to reload. */
  private changed(): void {
    cacheDeletePrefix('awards:');
    emitToSignedIn('awards:changed', {});
  }

  private async settings() {
    const settings = await this.cached('settings', 5_000, () => this.repo.settings());
    if (!settings) throw notFound('The awards are not set up.');
    return settings;
  }

  private async stage(): Promise<AwardStage> {
    return awardStage(await this.settings(), this.clock());
  }

  private async requireStage(...allowed: AwardStage[]): Promise<void> {
    const stage = await this.stage();
    if (!allowed.includes(stage)) throw new AppError(409, WRONG_STAGE[stage]);
  }

  private categories() { return this.cached('categories', 5_000, () => this.repo.categories()); }
  private finalists() { return this.cached('finalists', 5_000, () => this.repo.finalists()); }

  /** Everyone once, with older entries for the same student pointing at their current one. */
  private directory() {
    return this.cached('people', 60_000, async () => {
      const everyone = await this.repo.people();
      const classList = new Set(this.classList());
      const same = duplicateEntries(everyone, classList);
      return {
        people: everyone.filter((person) => !same.has(person.id)).map((person) => ({ ...person, inClassList: classList.has(person.matricNumber) })),
        idFor: (id: string) => same.get(id) ?? id,
        entriesOf: (id: string) => [id, ...[...same].filter(([, current]) => current === id).map(([old]) => old)],
      };
    });
  }

  private async people() {
    return (await this.directory()).people;
  }

  private async meId(student: Student): Promise<string | null> {
    const id = await this.repo.personId(student.matricNumber);
    return id && (await this.directory()).idFor(id);
  }

  /** Who is left out or hidden, one row per student and category. */
  private async exclusions() {
    const { idFor } = await this.directory();
    const merged = new Map<string, { categoryId: string; nomineeId: string; optedOut: boolean; hidden: boolean }>();
    for (const row of await this.repo.exclusions()) {
      const nomineeId = idFor(row.nomineeId);
      const key = `${row.categoryId}:${nomineeId}`;
      const known = merged.get(key);
      merged.set(key, { categoryId: row.categoryId, nomineeId, optedOut: row.optedOut || !!known?.optedOut, hidden: row.hidden || !!known?.hidden });
    }
    return merged;
  }

  private async exclude(categoryId: string, nomineeId: string, change: { optedOut?: boolean; hidden?: boolean }) {
    for (const id of (await this.directory()).entriesOf(nomineeId)) await this.repo.setExclusion(categoryId, id, change);
  }

  /** Whether a student can be nominated in a category (male, female and DE awards). */
  private async fits(): Promise<(nomineeId: string, category: { forGender: string | null; directEntryOnly: boolean }) => boolean> {
    const people = new Map((await this.people()).map((person) => [person.id, person]));
    return (nomineeId, category) => {
      const person = people.get(nomineeId);
      return !!person && fitsAudience(person, category);
    };
  }

  private async names(): Promise<Map<string, string>> {
    return new Map((await this.people()).map((person) => [person.id, friendlyName(person.fullName)]));
  }

  private async headshots(): Promise<Map<string, string | null>> {
    return new Map((await this.people()).map((person) => [person.id, headshot(person.awardPhotoUrl)]));
  }

  private async category(id: string) {
    const category = (await this.categories()).find((item) => item.id === id);
    if (!category) throw notFound('That category no longer exists.');
    return category;
  }

  private async openCategory(id: string) {
    const category = await this.category(id);
    if (category.isHidden) throw notFound('That category no longer exists.');
    return category;
  }

  /** Winners' names and how many votes each got, only for categories that have been revealed. */
  private async revealedWinners(): Promise<Map<string, RevealedAward>> {
    return this.cached('winners', 60_000, async () => {
      const [categories, finalists, votes, names] = await Promise.all([this.categories(), this.finalists(), this.repo.voteCounts(), this.names()]);
      return new Map(categories.filter((category) => category.revealedAt).map((category) => {
        const mine = finalists.filter((finalist) => finalist.categoryId === category.id);
        const counted = mine.map((finalist) => ({ id: finalist.id, votes: votes.get(finalist.id) ?? 0 }));
        const winners = winnersOf(counted);
        const won = mine.filter((finalist) => winners.includes(finalist.id));
        // Everyone who ties has the same number of votes.
        return [category.id, { names: won.map((finalist) => names.get(finalist.nomineeId) ?? 'Unknown'), votes: won.length ? votes.get(won[0].id) ?? 0 : 0, shown: shownVotes(counted) }];
      }));
    });
  }

  private times(settings: Awaited<ReturnType<AwardService['settings']>>) {
    return { nominationsCloseAt: settings.nominationsCloseAt, votingOpensAt: settings.votingOpensAt, votingClosesAt: settings.votingClosesAt };
  }

  // ---- Students --------------------------------------------------------------

  async forStudent(student: Student) {
    const settings = await this.settings();
    const stage = awardStage(settings, this.clock());
    if (stage === 'setup') return { stage, ...this.times(settings), meId: null, myGender: undefined, categories: [] };
    const key = voterKey(student.id);
    const meId = await this.meId(student);
    const { idFor } = await this.directory();
    const [categories, nominations, exclusions, finalists, votes, names, headshots, fits, winners] = await Promise.all([
      this.categories(),
      this.repo.myNominations(key),
      this.exclusions(),
      stage === 'voting' || stage === 'results' ? this.finalists() : Promise.resolve([]),
      stage === 'voting' || stage === 'results' ? this.repo.myVotes(key) : Promise.resolve([]),
      this.names(),
      this.headshots(),
      this.fits(),
      stage === 'results' ? this.revealedWinners() : Promise.resolve(new Map<string, RevealedAward>()),
    ]);
    const nominated = new Map(nominations.map((row) => [row.categoryId, idFor(row.nomineeId)]));
    const voted = new Map(votes.map((row) => [row.categoryId, row.finalistId]));
    return {
      stage,
      ...this.times(settings),
      meId,
      /** Null: not marked yet, so the page asks once. */
      myGender: (await this.people()).find((person) => person.id === meId)?.gender,
      categories: categories.filter((category) => !category.isHidden).map((category) => {
        const picked = nominated.get(category.id) ?? null;
        const nomineeId = picked && fits(picked, category) ? picked : null;
        return {
          id: category.id,
          section: category.section,
          title: category.title,
          nominee: nomineeId ? { id: nomineeId, name: names.get(nomineeId) ?? 'Unknown' } : null,
          /** Their earlier pick is not for this award (e.g. since marked male or female). */
          pickAgain: !!picked && !nomineeId,
          forGender: category.forGender,
          directEntryOnly: category.directEntryOnly,
          forMe: !!meId && fits(meId, category),
          optedOut: !!exclusions.get(`${category.id}:${meId}`)?.optedOut,
          finalists: finalists.filter((finalist) => finalist.categoryId === category.id)
            .map((finalist) => ({ id: finalist.id, name: names.get(finalist.nomineeId) ?? 'Unknown', photoUrl: headshots.get(finalist.nomineeId) ?? null, votes: winners.get(category.id)?.shown.get(finalist.id) ?? null }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          myVote: voted.get(category.id) ?? null,
          winners: winners.get(category.id)?.names ?? null,
          winnerVotes: winners.get(category.id)?.votes ?? null,
        };
      }),
    };
  }

  /** Names to pick from. No matric numbers. */
  async classmates() {
    return (await this.people()).map((person) => ({ id: person.id, name: friendlyName(person.fullName), gender: person.gender, isDirectEntry: person.isDirectEntry })).sort((a, b) => a.name.localeCompare(b.name));
  }

  async nominate(student: Student, categoryId: string, nomineeInput: unknown) {
    await this.requireStage('nominations');
    const category = await this.openCategory(categoryId);
    const nomineeId = typeof nomineeInput === 'string' && nomineeInput ? nomineeInput : null;
    if (nomineeId && !(await this.people()).some((person) => person.id === nomineeId)) throw badRequest('Choose a name from the class list.');
    if (nomineeId && !(await this.fits())(nomineeId, category)) throw badRequest('That person is not in the group this award is for. Choose someone else.');
    await this.repo.nominate(categoryId, voterKey(student.id), nomineeId);
    // Putting yourself forward undoes an earlier "leave me out".
    if (nomineeId && nomineeId === await this.meId(student)) await this.exclude(categoryId, nomineeId, { optedOut: false });
    return { saved: true };
  }

  /** "Leave me out of this category". Nobody else is told. */
  async optOut(student: Student, categoryId: string, optedOut: boolean) {
    await this.requireStage('nominations', 'shortlist');
    await this.openCategory(categoryId);
    const meId = await this.meId(student);
    if (!meId) throw notFound('You are not on the class list.');
    await this.exclude(categoryId, meId, { optedOut });
    if (optedOut) {
      await this.repo.removeFinalist(categoryId, meId);
      cacheDeletePrefix('awards:finalists');
    }
    return { optedOut };
  }

  /** A student says whether they are male or female, once. A class rep can correct it. */
  async setMyGender(student: Student, gender: unknown) {
    await this.requireStage('nominations', 'shortlist');
    if (gender !== 'male' && gender !== 'female') throw badRequest('Choose male or female.');
    const meId = await this.meId(student);
    const me = (await this.people()).find((person) => person.id === meId);
    if (!me) throw notFound('You are not on the class list.');
    if (me.gender && me.gender !== gender) throw new AppError(409, 'This is already set. Ask a class rep to change it.');
    if (!me.gender) await this.markPerson(me.id, { gender });
    return { gender };
  }

  async vote(student: Student, categoryId: string, finalistInput: unknown) {
    await this.requireStage('voting');
    await this.openCategory(categoryId);
    const finalistId = typeof finalistInput === 'string' && finalistInput ? finalistInput : null;
    if (finalistId && !(await this.finalists()).some((finalist) => finalist.id === finalistId && finalist.categoryId === categoryId)) {
      throw badRequest('That finalist is not in this category any more. Refresh and choose again.');
    }
    await this.repo.vote(categoryId, voterKey(student.id), finalistId);
    return { saved: true };
  }

  async suggest(student: Student, input: unknown) {
    await this.requireStage('nominations');
    const suggestion = text(input, 'Your idea', 120);
    const key = voterKey(student.id);
    if ((await this.repo.suggestionCount(key)) >= MAX_SUGGESTIONS_EACH) throw new AppError(409, `You can suggest up to ${MAX_SUGGESTIONS_EACH} categories.`);
    await this.repo.addSuggestion(key, suggestion);
    return { saved: true };
  }

  // ---- Class reps ------------------------------------------------------------

  /** Counts only: neither this nor any other answer says who nominated or voted for whom. */
  private async shortlist() {
    const { idFor } = await this.directory();
    const [rows, state, names, categories, fits] = await Promise.all([this.repo.nominationCounts(), this.exclusions(), this.names(), this.categories(), this.fits()]);
    const audience = new Map(categories.map((category) => [category.id, category]));
    // Nominations for an older entry of the same student are added to theirs.
    const totals = new Map<string, { categoryId: string; nomineeId: string; count: number }>();
    for (const row of rows) {
      const nomineeId = idFor(row.nomineeId);
      const key = `${row.categoryId}:${nomineeId}`;
      totals.set(key, { categoryId: row.categoryId, nomineeId, count: (totals.get(key)?.count ?? 0) + row.count });
    }
    const counts = [...totals.values()];
    return (categoryId: string) => rankNominees(counts
      .filter((row) => row.categoryId === categoryId && fits(row.nomineeId, audience.get(categoryId)!) && !state.get(`${categoryId}:${row.nomineeId}`)?.optedOut)
      .map((row) => ({ nomineeId: row.nomineeId, name: names.get(row.nomineeId) ?? 'Unknown', count: row.count, hidden: !!state.get(`${categoryId}:${row.nomineeId}`)?.hidden })));
  }

  async forStaff() {
    const settings = await this.settings();
    const stage = awardStage(settings, this.clock());
    const [categories, nomineesOf, finalists, suggestions, nominators, voters, winners] = await Promise.all([
      this.categories(), this.shortlist(), this.finalists(), this.repo.suggestions(), this.repo.nominatorCount(), this.repo.voterCount(),
      stage === 'results' ? this.revealedWinners() : Promise.resolve(new Map<string, RevealedAward>()),
    ]);
    const rows = categories.map((category) => {
      const nominees = nomineesOf(category.id);
      const chosen = finalists.filter((finalist) => finalist.categoryId === category.id).map((finalist) => finalist.nomineeId);
      return {
        id: category.id,
        section: category.section,
        title: category.title,
        isHidden: category.isHidden,
        forGender: category.forGender,
        directEntryOnly: category.directEntryOnly,
        nominees,
        finalistIds: category.finalistsChosen ? chosen : suggestFinalists(nominees.filter((nominee) => !nominee.hidden)),
        winners: winners.get(category.id)?.names ?? null,
        winnerVotes: winners.get(category.id)?.votes ?? null,
      };
    });
    const inTheRunning = new Set(rows.filter((category) => !category.isHidden).flatMap((category) => category.finalistIds));
    return {
      stage,
      ...this.times(settings),
      finalistsApproved: !!settings.finalistsApprovedAt,
      nominators,
      voters,
      suggestions,
      categories: rows,
      /** Each finalist once, however many awards they are up for, to add headshots. */
      finalists: (await this.people()).filter((person) => inTheRunning.has(person.id))
        .map((person) => ({ id: person.id, name: friendlyName(person.fullName), photoUrl: headshot(person.awardPhotoUrl) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async openNominations() {
    const settings = await this.settings();
    if (settings.nominationsOpenedAt) throw new AppError(409, 'Nominations are already open.');
    if (settings.nominationsCloseAt <= this.clock()) throw badRequest('The closing time for nominations has passed. Change it first.');
    if (await this.repo.claimOpening(this.clock())) {
      void this.push.broadcastToStudents({
        title: 'Class Awards: nominations are open! 🏆',
        body: `Nominate yourself or a coursemate. Closes ${lagos(settings.nominationsCloseAt)}.`,
        url: '/student/awards', tag: 'awards-nominations', priority: 'important',
      }).catch(() => undefined);
    }
    this.changed();
    return this.forStaff();
  }

  async changeTimes(input: Record<string, unknown>) {
    const settings = await this.settings();
    const now = this.clock();
    const next = this.times(settings);
    for (const field of ['nominationsCloseAt', 'votingOpensAt', 'votingClosesAt'] as const) {
      if (input[field] === undefined) continue;
      const date = new Date(String(input[field]));
      if (Number.isNaN(date.getTime())) throw badRequest('Choose a valid date and time.');
      next[field] = date;
    }
    const moved = (field: keyof typeof next) => next[field].getTime() !== settings[field].getTime();
    if (moved('nominationsCloseAt') && settings.finalistsApprovedAt) throw new AppError(409, 'The finalists are approved, so nominations can no longer reopen.');
    if (moved('votingOpensAt') && settings.finalistsApprovedAt && settings.votingOpensAt <= now) throw new AppError(409, 'Voting has already opened.');
    if (moved('votingClosesAt') && (await this.categories()).some((category) => category.revealedAt)) throw new AppError(409, 'Winners have been revealed, so voting can no longer reopen.');
    if (next.votingOpensAt < next.nominationsCloseAt) throw badRequest('Voting must open after nominations close.');
    if (next.votingClosesAt <= next.votingOpensAt) throw badRequest('Voting must close after it opens.');
    await this.repo.updateSettings(next);
    this.changed();
    return this.forStaff();
  }

  async addCategory(input: Record<string, unknown>) {
    await this.requireStage('setup', 'nominations');
    const section = text(input.section, 'Section', 60);
    const title = text(input.title, 'Title', 120);
    const categories = await this.categories();
    if (categories.some((category) => category.title.toLowerCase() === title.toLowerCase())) throw badRequest('That category already exists.');
    // Placed at the end of its section.
    const inSection = categories.filter((category) => category.section === section);
    await this.repo.createCategory({ section, title, ...audienceFromTitle(title), sortOrder: (inSection.length ? inSection : categories).reduce((max, category) => Math.max(max, category.sortOrder), 0) + (inSection.length ? 0 : 1) });
    if (typeof input.suggestionId === 'string') await this.repo.removeSuggestion(input.suggestionId);
    this.changed();
    return this.forStaff();
  }

  async editCategory(id: string, input: Record<string, unknown>) {
    await this.requireStage('setup', 'nominations', 'shortlist');
    await this.category(id);
    await this.repo.updateCategory(id, {
      ...(input.title !== undefined ? { title: text(input.title, 'Title', 120) } : {}),
      ...(typeof input.isHidden === 'boolean' ? { isHidden: input.isHidden } : {}),
      ...(input.forGender === null || input.forGender === 'male' || input.forGender === 'female' ? { forGender: input.forGender } : {}),
      ...(typeof input.directEntryOnly === 'boolean' ? { directEntryOnly: input.directEntryOnly } : {}),
    });
    cacheDeletePrefix('awards:');
    await this.dropMisplacedFinalists();
    this.changed();
    return this.forStaff();
  }

  /** Class list with who is male, female or DE, for reps to mark. */
  async peopleForStaff() {
    return (await this.people()).map((person) => ({
      id: person.id, name: friendlyName(person.fullName), matricNumber: person.matricNumber, gender: person.gender, isDirectEntry: person.isDirectEntry, inClassList: person.inClassList,
    }));
  }

  /** Marks a student. Open pages are not told each time: reps mark the whole class in one go. */
  async markPerson(id: string, input: Record<string, unknown>) {
    if (!(await this.people()).some((person) => person.id === id)) throw notFound('That student is not on the class list.');
    const data: { gender?: string | null; isDirectEntry?: boolean } = {};
    if (input.gender === null || input.gender === 'male' || input.gender === 'female') data.gender = input.gender;
    if (typeof input.isDirectEntry === 'boolean') data.isDirectEntry = input.isDirectEntry;
    if (!Object.keys(data).length) throw badRequest('Choose male, female or DE.');
    await this.repo.updatePerson(id, data);
    cacheDeletePrefix('awards:');
    await this.dropMisplacedFinalists();
    return { id, ...data };
  }

  /** Adds or replaces a headshot. Like marking, open pages pick it up on their next refresh. */
  async setPhoto(id: string, file: { buffer: Buffer } | undefined) {
    const person = (await this.people()).find((item) => item.id === id);
    if (!person) throw notFound('That student is not on the class list.');
    if (!file || !detectImageType(file.buffer)) throw badRequest('Choose a photo (JPG, PNG or WEBP).');
    const saved = await this.photos.save(file.buffer);
    await this.savePhoto(id, person.awardPhotoId, saved.url, saved.publicId);
    return { id, photoUrl: headshot(saved.url) };
  }

  async removePhoto(id: string) {
    const person = (await this.people()).find((item) => item.id === id);
    if (!person) throw notFound('That student is not on the class list.');
    await this.savePhoto(id, person.awardPhotoId, null, null);
    return { id, photoUrl: null };
  }

  private async savePhoto(id: string, oldPhotoId: string | null, awardPhotoUrl: string | null, awardPhotoId: string | null) {
    await this.repo.updatePerson(id, { awardPhotoUrl, awardPhotoId });
    cacheDeletePrefix('awards:');
    if (oldPhotoId) await this.photos.remove(oldPhotoId);
  }

  /** Before voting, finalists who turn out not to be in an award's group come off its list. */
  private async dropMisplacedFinalists(): Promise<void> {
    if ((await this.stage()) !== 'shortlist') return;
    const [categories, finalists, fits] = await Promise.all([this.categories(), this.finalists(), this.fits()]);
    const audience = new Map(categories.map((category) => [category.id, category]));
    const misplaced = finalists.filter((finalist) => !fits(finalist.nomineeId, audience.get(finalist.categoryId)!));
    for (const finalist of misplaced) await this.repo.removeFinalist(finalist.categoryId, finalist.nomineeId);
    if (misplaced.length) cacheDeletePrefix('awards:finalists');
  }

  async dismissSuggestion(id: string) {
    await this.repo.removeSuggestion(id);
    return this.forStaff();
  }

  /** Hides a nomination (e.g. it looks like mockery). Also takes them out of the finalists. */
  async hideNominee(categoryId: string, nomineeId: string, hidden: boolean) {
    const category = await this.category(categoryId);
    if (category.revealedAt) throw new AppError(409, 'This award has already been revealed.');
    if (!(await this.people()).some((person) => person.id === nomineeId)) throw notFound('That student is not on the class list.');
    await this.exclude(categoryId, nomineeId, { hidden });
    if (hidden) await this.repo.removeFinalist(categoryId, nomineeId);
    this.changed();
    return this.forStaff();
  }

  async setFinalists(categoryId: string, input: unknown) {
    await this.requireStage('shortlist');
    await this.category(categoryId);
    const ids = Array.isArray(input) ? [...new Set(input.filter((id): id is string => typeof id === 'string'))] : null;
    if (!ids) throw badRequest('Choose the finalists.');
    if (ids.length > MAX_FINALISTS) throw badRequest(`Choose at most ${MAX_FINALISTS} finalists.`);
    const allowed = new Set((await this.shortlist())(categoryId).filter((nominee) => !nominee.hidden).map((nominee) => nominee.nomineeId));
    if (ids.some((id) => !allowed.has(id))) throw badRequest('Finalists must have been nominated in this category.');
    await this.repo.chooseFinalists(categoryId, ids);
    this.changed();
    return this.forStaff();
  }

  async approveFinalists() {
    await this.requireStage('shortlist');
    if ((await this.settings()).finalistsApprovedAt) throw new AppError(409, 'The finalists are already approved.');
    const [categories, nomineesOf, finalists] = await Promise.all([this.categories(), this.shortlist(), this.finalists()]);
    const suggested = categories.filter((category) => !category.isHidden && !category.finalistsChosen)
      .flatMap((category) => suggestFinalists(nomineesOf(category.id).filter((nominee) => !nominee.hidden)).map((nomineeId) => ({ categoryId: category.id, nomineeId })));
    if (!suggested.length && !finalists.length) throw badRequest('Nobody has been nominated yet.');
    await this.repo.approve(suggested, this.clock());
    this.changed();
    return this.forStaff();
  }

  /** Reveals one award, or all the remaining ones, on every open page at once. */
  async reveal(categoryId: string | null) {
    await this.requireStage('results');
    if (categoryId) await this.openCategory(categoryId);
    const ids = categoryId ? [categoryId] : (await this.categories()).filter((category) => !category.isHidden).map((category) => category.id);
    await this.repo.reveal(ids, this.clock());
    this.changed();
    return this.forStaff();
  }

  /** Tells students once when voting opens. */
  async announceVoting(): Promise<void> {
    const settings = await this.repo.settings();
    if (!settings || settings.votingNotifiedAt || awardStage(settings, this.clock()) !== 'voting') return;
    if (!(await this.repo.claimVotingNotice(this.clock()))) return;
    this.changed();
    await this.push.broadcastToStudents({
      title: 'Class Awards: voting is open! 🗳️',
      body: `Pick your winners. Voting closes ${lagos(settings.votingClosesAt)}.`,
      url: '/student/awards', tag: 'awards-voting', priority: 'important',
    });
  }
}

export const awardService = new AwardService();

export function startAwardScheduler(intervalMs = 30_000): () => void {
  const timer = setInterval(() => {
    awardService.announceVoting().catch((error: unknown) => logger.warn('[awards] voting notice failed', { error }));
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
