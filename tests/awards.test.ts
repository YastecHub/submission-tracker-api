import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { AwardService, voterKey } from '../src/modules/awards/application/awardService';
import { audienceFromTitle, awardStage, duplicateEntries, fitsAudience, friendlyName, shownVotes, suggestFinalists, winnersOf } from '../src/modules/awards/domain/awardRules';
import { cacheDeletePrefix } from '../src/utils/cache';

const at = (iso: string) => new Date(iso);
const NOMINATING = at('2026-12-24T18:00:00Z');
const SHORTLISTING = at('2026-12-25T12:00:00Z');
const VOTING = at('2026-12-26T09:00:00Z');
const RESULTS = at('2026-12-26T23:30:00Z');

/** Awards data in memory. People p1..p6 have matric numbers m1..m6. */
function setup() {
  const db = {
    settings: { id: 'current', nominationsOpenedAt: null as Date | null, nominationsCloseAt: at('2026-12-25T11:00:00Z'), votingOpensAt: at('2026-12-25T23:00:00Z'), votingClosesAt: at('2026-12-26T23:00:00Z'), finalistsApprovedAt: null as Date | null, votingNotifiedAt: null as Date | null },
    categories: ['c1', 'c2'].map((id, sortOrder) => ({ id, section: 'Fun', title: id, sortOrder, isHidden: false, forGender: null as string | null, directEntryOnly: false, finalistsChosen: false, revealedAt: null as Date | null, createdAt: new Date() })),
    people: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `p${n}`, fullName: `SURNAME${n}, First${n}`, matricNumber: `m${n}`, gender: null as string | null, isDirectEntry: false, awardPhotoUrl: null as string | null, awardPhotoId: null as string | null })),
    classList: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'],
    nominations: [] as any[], exclusions: [] as any[], finalists: [] as any[], votes: [] as any[], suggestions: [] as any[],
  };
  const put = (rows: any[], match: (row: any) => boolean, value: any) => { const found = rows.find(match); if (found) Object.assign(found, value); else rows.push({ ...value }); };
  const drop = (rows: any[], match: (row: any) => boolean) => { for (const row of rows.filter(match)) rows.splice(rows.indexOf(row), 1); };
  const removeFinalist = async (categoryId: string, nomineeId: string) => {
    const gone = db.finalists.filter((row) => row.categoryId === categoryId && row.nomineeId === nomineeId).map((row) => row.id);
    drop(db.finalists, (row) => gone.includes(row.id)); drop(db.votes, (row) => gone.includes(row.finalistId));
  };
  const addFinalist = (categoryId: string, nomineeId: string) => { if (!db.finalists.some((row) => row.categoryId === categoryId && row.nomineeId === nomineeId)) db.finalists.push({ id: `f-${categoryId}-${nomineeId}`, categoryId, nomineeId }); };
  const repo: any = {
    settings: async () => ({ ...db.settings }), updateSettings: async (data: any) => Object.assign(db.settings, data),
    claimOpening: async (now: Date) => { if (db.settings.nominationsOpenedAt) return false; db.settings.nominationsOpenedAt = now; return true; },
    claimVotingNotice: async (now: Date) => { if (db.settings.votingNotifiedAt) return false; db.settings.votingNotifiedAt = now; return true; },
    categories: async () => db.categories.map((row) => ({ ...row })),
    createCategory: async (data: any) => db.categories.push({ id: `c${db.categories.length + 1}`, isHidden: false, finalistsChosen: false, revealedAt: null, createdAt: new Date(), ...data }),
    updateCategory: async (id: string, data: any) => Object.assign(db.categories.find((row) => row.id === id)!, data),
    reveal: async (ids: string[], now: Date) => db.categories.filter((row) => ids.includes(row.id)).forEach((row) => { row.revealedAt ??= now; }),
    people: async () => db.people.map((person) => ({ ...person })),
    updatePerson: async (id: string, data: any) => Object.assign(db.people.find((person) => person.id === id)!, data),
    personId: async (matric: string) => db.people.find((person) => person.matricNumber === matric)?.id ?? null,
    myNominations: async (key: string) => db.nominations.filter((row) => row.voterKey === key),
    nominate: async (categoryId: string, key: string, nomineeId: string | null) => { const match = (row: any) => row.categoryId === categoryId && row.voterKey === key; if (nomineeId) put(db.nominations, match, { categoryId, voterKey: key, nomineeId }); else drop(db.nominations, match); },
    nominationCounts: async () => { const counts = new Map<string, any>(); for (const row of db.nominations) { const id = `${row.categoryId}:${row.nomineeId}`; counts.set(id, { categoryId: row.categoryId, nomineeId: row.nomineeId, count: (counts.get(id)?.count ?? 0) + 1 }); } return [...counts.values()]; },
    nominatorCount: async () => new Set(db.nominations.map((row) => row.voterKey)).size,
    exclusions: async () => db.exclusions,
    setExclusion: async (categoryId: string, nomineeId: string, data: any) => put(db.exclusions, (row) => row.categoryId === categoryId && row.nomineeId === nomineeId, { categoryId, nomineeId, ...data }),
    finalists: async () => [...db.finalists], removeFinalist,
    chooseFinalists: async (categoryId: string, ids: string[]) => { drop(db.finalists, (row) => row.categoryId === categoryId && !ids.includes(row.nomineeId)); ids.forEach((id) => addFinalist(categoryId, id)); db.categories.find((row) => row.id === categoryId)!.finalistsChosen = true; },
    approve: async (rows: any[], now: Date) => { rows.forEach((row) => addFinalist(row.categoryId, row.nomineeId)); db.categories.forEach((row) => { row.finalistsChosen = true; }); db.settings.finalistsApprovedAt = now; },
    myVotes: async (key: string) => db.votes.filter((row) => row.voterKey === key),
    vote: async (categoryId: string, key: string, finalistId: string | null) => { const match = (row: any) => row.categoryId === categoryId && row.voterKey === key; if (finalistId) put(db.votes, match, { categoryId, voterKey: key, finalistId }); else drop(db.votes, match); },
    voteCounts: async () => { const counts = new Map<string, number>(); db.votes.forEach((row) => counts.set(row.finalistId, (counts.get(row.finalistId) ?? 0) + 1)); return counts; },
    voterCount: async () => new Set(db.votes.map((row) => row.voterKey)).size,
    suggestions: async () => db.suggestions.map(({ id, text }) => ({ id, text })), suggestionCount: async (key: string) => db.suggestions.filter((row) => row.voterKey === key).length,
    addSuggestion: async (key: string, text: string) => db.suggestions.push({ id: `s${db.suggestions.length}`, voterKey: key, text }), removeSuggestion: async (id: string) => drop(db.suggestions, (row) => row.id === id),
  };
  let now = NOMINATING;
  const pushes: any[] = [];
  const removed: string[] = [];
  let saved = 0;
  const service = new AwardService(repo, { broadcastToStudents: async (message: any) => { pushes.push(message); return 1; } }, () => now, () => db.classList, {
    save: async () => { const publicId = `photo${++saved}`; return { url: `https://res.cloudinary.com/x/image/upload/v1/${publicId}.jpg`, publicId }; },
    remove: async (publicId) => { removed.push(publicId); },
  });
  return { db, service, pushes, removed, go: (next: Date) => { now = next; cacheDeletePrefix('awards:'); } };
}
const student = (n: number) => ({ id: `s${n}`, matricNumber: `m${n}` });

beforeEach(() => cacheDeletePrefix('awards:'));

test('stages follow the clock, and voting waits for the finalists to be approved', () => {
  const timing = { nominationsOpenedAt: null as Date | null, nominationsCloseAt: at('2026-12-25T11:00:00Z'), votingOpensAt: at('2026-12-25T23:00:00Z'), votingClosesAt: at('2026-12-26T23:00:00Z'), finalistsApprovedAt: null as Date | null };
  assert.equal(awardStage(timing, NOMINATING), 'setup');
  timing.nominationsOpenedAt = NOMINATING;
  assert.equal(awardStage(timing, NOMINATING), 'nominations');
  assert.equal(awardStage(timing, at('2026-12-25T11:00:00Z')), 'shortlist');
  assert.equal(awardStage(timing, VOTING), 'shortlist');
  timing.finalistsApprovedAt = SHORTLISTING;
  assert.equal(awardStage(timing, VOTING), 'voting');
  assert.equal(awardStage(timing, RESULTS), 'results');
});

test('shortlist, winners and names', () => {
  const nominee = (nomineeId: string, count: number) => ({ nomineeId, name: nomineeId, count });
  assert.deepEqual(suggestFinalists([nominee('a', 1), nominee('b', 5), nominee('c', 2), nominee('d', 3), nominee('e', 4)]), ['b', 'e', 'd', 'c']);
  assert.equal(suggestFinalists('abcdefgh'.split('').map((id) => nominee(id, 1))).length, 6);
  assert.deepEqual(winnersOf([{ id: 'a', votes: 2 }, { id: 'b', votes: 2 }, { id: 'c', votes: 1 }]), ['a', 'b']);
  assert.deepEqual(winnersOf([{ id: 'a', votes: 0 }, { id: 'b', votes: 0 }]), []);
  assert.deepEqual(winnersOf([{ id: 'a', votes: 0 }]), ['a']);
  assert.equal(friendlyName('AHUNWAN-SOLOMON, Rejoice Imade'), 'Rejoice Imade Ahunwan-Solomon');
  assert.equal(friendlyName('Deborah'), 'Deborah');
});

test('the whole run: open, nominate, approve, vote, reveal', async () => {
  const { db, service, pushes, go } = setup();
  await assert.rejects(service.nominate(student(1), 'c1', 'p2'), /not opened yet/);
  await service.openNominations();
  await assert.rejects(service.openNominations(), /already open/);
  assert.equal(pushes.length, 1);

  await service.nominate(student(1), 'c1', 'p2');
  await service.nominate(student(1), 'c1', 'p3');
  await service.nominate(student(2), 'c1', 'p3');
  await service.nominate(student(3), 'c1', 'p3');
  await service.nominate(student(4), 'c1', 'p4');
  await assert.rejects(service.nominate(student(1), 'c1', 'nobody'), /class list/);
  assert.equal(db.nominations.length, 4, 'one nomination per student per category');
  await assert.rejects(service.vote(student(1), 'c1', 'x'), /still open/);
  await assert.rejects(service.approveFinalists(), /still open/);

  go(SHORTLISTING);
  await assert.rejects(service.nominate(student(5), 'c1', 'p2'), /Nominations have closed/);
  const board = await service.forStaff();
  assert.deepEqual(board.categories[0].nominees.map((row) => [row.name, row.count]), [['First3 Surname3', 3], ['First4 Surname4', 1]]);
  await service.approveFinalists();
  assert.deepEqual((await service.forStudent(student(1))).categories[0].finalists, [], 'finalists stay secret until voting');
  await service.announceVoting();
  assert.equal(pushes.length, 1);

  go(VOTING);
  await service.announceVoting();
  await service.announceVoting();
  assert.equal(pushes.length, 2, 'voting is announced once');
  await service.vote(student(1), 'c1', 'f-c1-p3');
  await service.vote(student(1), 'c1', 'f-c1-p4');
  await service.vote(student(2), 'c1', 'f-c1-p4');
  await service.vote(student(3), 'c1', 'f-c1-p3');
  await assert.rejects(service.vote(student(1), 'c2', 'f-c1-p4'), /not in this category/);
  assert.equal(db.votes.length, 3);
  await assert.rejects(service.reveal('c1'), /Voting is open/);

  go(RESULTS);
  assert.equal((await service.forStudent(student(1))).categories[0].winners, null);
  assert.ok((await service.forStudent(student(1))).categories[0].finalists.every((row) => row.votes === null), 'no votes before the reveal');
  assert.equal((await service.forStaff()).categories[0].winners, null, 'reps do not see winners early either');
  await service.reveal('c1');
  assert.deepEqual((await service.forStudent(student(1))).categories.map((row) => [row.winners, row.winnerVotes]), [[['First4 Surname4'], 2], [null, null]]);
  assert.equal((await service.forStaff()).categories[0].winnerVotes, 2);
  assert.deepEqual((await service.forStudent(student(1))).categories[0].finalists.map((row) => [row.name, row.votes]), [['First3 Surname3', 1], ['First4 Surname4', 2]]);
});

test('answers and stored rows never say who nominated whom', async () => {
  const { db, service } = setup();
  await service.openNominations();
  await service.nominate(student(1), 'c1', 'p2');
  assert.equal(db.nominations[0].voterKey, voterKey('s1'));
  assert.ok(!JSON.stringify(db.nominations).includes('s1') && !JSON.stringify(await service.forStaff()).includes(voterKey('s1')));
  assert.ok(!JSON.stringify(await service.classmates()).includes('m2'), 'no matric numbers in the name list');
});

test('leaving yourself out is quiet and works until voting; nominating yourself undoes it', async () => {
  const { service, go } = setup();
  await service.openNominations();
  await service.optOut(student(3), 'c1', true);
  await service.nominate(student(1), 'c1', 'p3');
  assert.deepEqual((await service.forStaff()).categories[0].nominees, []);
  assert.equal((await service.forStudent(student(1))).categories[0].nominee?.id, 'p3', 'the nominator is not told');
  await service.nominate(student(3), 'c1', 'p3');
  assert.equal((await service.forStaff()).categories[0].nominees[0].count, 2);

  go(SHORTLISTING);
  await service.approveFinalists();
  await service.optOut(student(3), 'c1', true);
  go(VOTING);
  assert.deepEqual((await service.forStudent(student(1))).categories[0].finalists, []);
  await assert.rejects(service.optOut(student(3), 'c1', true), /can no longer change/);
});

test('reps can hide a nominee, choose finalists and change times safely', async () => {
  const { service, go } = setup();
  await service.openNominations();
  for (const n of [1, 2, 3]) await service.nominate(student(n), 'c1', `p${n}`);
  go(SHORTLISTING);
  await service.hideNominee('c1', 'p1', true);
  assert.deepEqual((await service.forStaff()).categories[0].finalistIds, ['p2', 'p3']);
  await assert.rejects(service.setFinalists('c1', ['p1']), /must have been nominated/);
  await service.setFinalists('c1', ['p3']);
  await assert.rejects(service.changeTimes({ votingClosesAt: '2026-12-25T10:00:00Z' }), /must close after it opens/);
  await service.approveFinalists();
  await assert.rejects(service.changeTimes({ nominationsCloseAt: '2026-12-25T20:00:00Z' }), /can no longer reopen/);
  go(VOTING);
  await service.changeTimes({ votingClosesAt: '2026-12-27T10:00:00Z' });
  go(RESULTS);
  assert.equal((await service.forStaff()).stage, 'voting');
});

test('suggestions: a few each, and one can become a category', async () => {
  const { service } = setup();
  await service.openNominations();
  for (let n = 0; n < 5; n += 1) await service.suggest(student(1), `Idea ${n}`);
  await assert.rejects(service.suggest(student(1), 'One more'), /up to 5/);
  const board = await service.addCategory({ section: 'Fun', title: 'Best Laugh', suggestionId: 's0' });
  assert.equal(board.categories.at(-1)?.title, 'Best Laugh');
  assert.equal(board.suggestions.length, 4);
  await assert.rejects(service.addCategory({ section: 'Fun', title: 'best laugh' }), /already exists/);
});

test('who an award is for: from its title, and unmarked students fit both lists', () => {
  assert.deepEqual(audienceFromTitle('Most Fashionable Female'), { forGender: 'female', directEntryOnly: false });
  assert.deepEqual(audienceFromTitle('Most Involved and Influential DE Student (Male)'), { forGender: 'male', directEntryOnly: true });
  assert.deepEqual(audienceFromTitle('Class Ghost'), { forGender: null, directEntryOnly: false });
  const deFemale = { forGender: 'female', directEntryOnly: true };
  assert.ok(fitsAudience({ gender: 'female', isDirectEntry: true }, deFemale));
  assert.ok(fitsAudience({ gender: null, isDirectEntry: true }, deFemale));
  assert.ok(!fitsAudience({ gender: 'male', isDirectEntry: true }, deFemale));
  assert.ok(!fitsAudience({ gender: 'female', isDirectEntry: false }, deFemale));
});

test('a female award only takes girls; earlier picks that do not fit stop counting and ask again', async () => {
  const { db, service, go } = setup();
  db.categories[0].forGender = 'female';
  await service.openNominations();
  await service.nominate(student(1), 'c1', 'p2');
  await service.nominate(student(2), 'c1', 'p3');
  await service.markPerson('p2', { gender: 'male' });
  await service.markPerson('p3', { gender: 'female' });
  assert.deepEqual((await service.forStaff()).categories[0].nominees.map((row) => row.nomineeId), ['p3']);
  const mine = (await service.forStudent(student(1))).categories[0];
  assert.equal(mine.nominee, null);
  assert.equal(mine.pickAgain, true);
  assert.equal((await service.forStudent(student(2))).categories[0].forMe, false);
  await assert.rejects(service.nominate(student(4), 'c1', 'p2'), /not in the group/);
  await service.nominate(student(4), 'c2', 'p2');
  await assert.rejects(service.markPerson('p2', { gender: 'other' }), /Choose male, female or DE/);

  // Marking someone after approval takes them off the wrong list.
  await service.markPerson('p3', { gender: null });
  go(SHORTLISTING);
  await service.approveFinalists();
  assert.equal(db.finalists.filter((row) => row.categoryId === 'c1').length, 1);
  await service.markPerson('p3', { gender: 'male' });
  assert.equal(db.finalists.filter((row) => row.categoryId === 'c1').length, 0);
});

test('an older entry for the same student is recognised only when the name clearly matches one person', () => {
  const people = [
    { id: 'real', fullName: 'AMISU, Ayomide Malik', matricNumber: '251106012' },
    { id: 'old', fullName: 'Amisu Ayomide', matricNumber: '999' },
    { id: 'a', fullName: 'BANKOLE, Opemipo Alex', matricNumber: '1' }, { id: 'b', fullName: 'BANKOLE, Opemipo Ada', matricNumber: '2' },
    { id: 'unclear', fullName: 'Bankole Opemipo', matricNumber: '998' },
    { id: 'single', fullName: 'Ayomide', matricNumber: '997' },
    { id: 'other', fullName: 'Someone Else', matricNumber: '996' },
  ];
  assert.deepEqual([...duplicateEntries(people, new Set(['251106012', '1', '2']))], [['old', 'real']]);
});

test('a student listed twice shows once, with the nominations added together', async () => {
  const { db, service } = setup();
  db.people.push({ id: 'old', fullName: 'Surname2 First2', matricNumber: 'old-number', gender: null, isDirectEntry: false, awardPhotoUrl: null, awardPhotoId: null });
  db.people.find((person) => person.id === 'p2')!.fullName = 'SURNAME2, First2 Middle';
  await service.openNominations();
  db.nominations.push({ categoryId: 'c1', voterKey: voterKey('s1'), nomineeId: 'old' }, { categoryId: 'c1', voterKey: 'x', nomineeId: 'old' }, { categoryId: 'c1', voterKey: 'y', nomineeId: 'p2' });
  assert.deepEqual((await service.forStaff()).categories[0].nominees.map((row) => [row.nomineeId, row.count]), [['p2', 3]]);
  assert.equal((await service.classmates()).filter((person) => person.name.includes('First2')).length, 1);
  assert.equal((await service.forStudent(student(1))).categories[0].nominee?.id, 'p2');
  // Signing in under the old number is still the same person, for leaving yourself out too.
  const oldLogin = { id: 's9', matricNumber: 'old-number' };
  assert.equal((await service.forStudent(oldLogin)).meId, 'p2');
  await service.optOut(oldLogin, 'c1', true);
  assert.deepEqual((await service.forStaff()).categories[0].nominees, []);
  await service.optOut(student(2), 'c1', false);
  assert.equal((await service.forStaff()).categories[0].nominees[0].count, 3);
});

test('students mark themselves male or female once, and are asked only until then', async () => {
  const { db, service } = setup();
  await assert.rejects(service.setMyGender(student(1), 'male'), /not opened yet/);
  db.categories[0].forGender = 'female';
  await service.openNominations();
  assert.equal((await service.forStudent(student(1))).myGender, null);
  await service.nominate(student(2), 'c1', 'p1');
  await assert.rejects(service.setMyGender(student(1), 'x'), /Choose male or female/);
  await service.setMyGender(student(1), 'male');
  const mine = await service.forStudent(student(1));
  assert.equal(mine.myGender, 'male');
  assert.equal(mine.categories[0].forMe, false);
  assert.equal((await service.forStudent(student(2))).categories[0].pickAgain, true);
  await service.setMyGender(student(1), 'male');
  await assert.rejects(service.setMyGender(student(1), 'female'), /Ask a class rep/);
});

test('headshots: reps add one per finalist, voters see it, and a replaced one is deleted', async () => {
  const { service, removed, go } = setup();
  await service.openNominations();
  await service.nominate(student(1), 'c1', 'p2');
  await service.nominate(student(1), 'c2', 'p2');
  await service.nominate(student(2), 'c1', 'p3');
  go(SHORTLISTING);
  await service.approveFinalists();
  assert.deepEqual((await service.forStaff()).finalists.map((person) => person.id), ['p2', 'p3'], 'once each, even in two awards');
  const jpeg = { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) };
  await assert.rejects(service.setPhoto('nobody', jpeg), /class list/);
  await assert.rejects(service.setPhoto('p2', undefined), /Choose a photo/);
  await assert.rejects(service.setPhoto('p2', { buffer: Buffer.from('<svg/>') }), /Choose a photo/);
  await service.setPhoto('p2', jpeg);
  await service.setPhoto('p2', jpeg);
  assert.deepEqual(removed, ['photo1']);
  go(VOTING);
  const finalists = async () => (await service.forStudent(student(1))).categories[0].finalists.map((finalist) => finalist.photoUrl);
  assert.deepEqual(await finalists(), ['https://res.cloudinary.com/x/image/upload/c_fill,g_face,w_480,h_480,q_auto,f_auto/v1/photo2.jpg', null]);
  await service.removePhoto('p2');
  assert.deepEqual(await finalists(), [null, null]);
  assert.deepEqual(removed, ['photo1', 'photo2']);
});

test('students see the votes of the top three only, never a low or zero count', () => {
  const shown = (...votes: number[]) => [...shownVotes(votes.map((count, index) => ({ id: `f${index}`, votes: count })))].map(([id]) => id).join();
  assert.equal(shown(9, 7, 5, 1), 'f0,f1,f2');
  assert.equal(shown(9, 7, 5, 5, 2), 'f0,f1,f2,f3', 'level with the third');
  assert.equal(shown(9, 0, 0), 'f0');
  assert.equal(shown(0, 0), '');
});
