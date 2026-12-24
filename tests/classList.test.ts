import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncClassList } from '../src/modules/elections/infrastructure/classList';
import { emailOnlyId } from '../src/modules/elections/domain/voterList';

/** Just enough of PrismaClient for syncClassList, kept in memory. */
function fakeDb() {
  const state = {
    roster: [
      { matricNumber: '251106026', fullName: 'Yasir Oyebo', email: null as string | null },
      { matricNumber: '251106999', fullName: 'Not In File', email: 'taken@x.test' as string | null },
    ],
    accounts: [{ id: 'a1', matricNumber: '251106026', fullName: 'Yasir Oyebo' }],
    elections: [
      { id: 'open', status: 'open', closesAt: new Date(Date.now() + 3_600_000) },
      { id: 'closed', status: 'closed', closesAt: new Date(Date.now() - 3_600_000) },
    ],
    roll: [{ electionId: 'open', matricNumber: '251106026', fullName: 'Yasir Oyebo' }],
  };
  const inList = (where: any, key: string) => (row: any) => !where?.[key]?.in || where[key].in.includes(row[key]);
  const db: any = {
    studentRoster: {
      findMany: async ({ where }: any) => state.roster.filter(inList(where, where.email ? 'email' : 'matricNumber')),
      upsert: async ({ where, create, update }: any) => {
        const found = state.roster.find((row) => row.matricNumber === where.matricNumber);
        if (found) Object.assign(found, update); else state.roster.push({ ...create });
      },
    },
    studentAccount: {
      findMany: async ({ where }: any) => state.accounts.filter(inList(where, 'matricNumber')),
      update: async ({ where, data }: any) => Object.assign(state.accounts.find((row) => row.id === where.id)!, data),
    },
    election: {
      findMany: async ({ where }: any) => state.elections.filter((e) => where.status.in.includes(e.status) && e.closesAt > where.closesAt.gt),
    },
    electionVoterRoll: {
      createMany: async ({ data }: any) => {
        let count = 0;
        for (const row of data) if (!state.roll.some((r) => r.electionId === row.electionId && r.matricNumber === row.matricNumber)) { state.roll.push(row); count += 1; }
        return { count };
      },
      updateMany: async ({ where, data }: any) => {
        for (const row of state.roll) if (row.electionId === where.electionId && row.matricNumber === where.matricNumber) Object.assign(row, data);
      },
    },
    $transaction: async (fn: (tx: any) => Promise<void>) => fn(db),
  };
  return { db, state };
}

function file(contents: string) {
  const path = join(mkdtempSync(join(tmpdir(), 'class-list-')), 'class-list.csv');
  writeFileSync(path, contents);
  return path;
}

test('class list sync: seeds the student list, renames accounts, fills open voter lists only', async () => {
  const { db, state } = fakeDb();
  const csv = file('matricNumber,fullName,email\n251106026,"OYEBO, Yasir Oladimeji",\n251106001,"ADEGOKE, Adebusola Faith",\n,Jupeb Student,jupeb@x.test\n');
  const result = await syncClassList(db, csv);
  assert.deepEqual(result, { students: 3, rosterUpdated: 3, accountsRenamed: 1, votersAdded: 2, numbersAssigned: 0, unmatched: [] });
  assert.equal(state.accounts[0].fullName, 'OYEBO, Yasir Oladimeji');
  assert.equal(state.roster.find((row) => row.matricNumber === emailOnlyId('jupeb@x.test'))?.email, 'jupeb@x.test');
  assert.equal(state.roll.filter((row) => row.electionId === 'open').length, 3);
  assert.equal(state.roll.find((row) => row.matricNumber === '251106026')?.fullName, 'OYEBO, Yasir Oladimeji');
  assert.equal(state.roll.filter((row) => row.electionId === 'closed').length, 0);
  assert.ok(state.roster.some((row) => row.matricNumber === '251106999'), 'nothing is removed');

  const again = await syncClassList(db, csv);
  assert.deepEqual(again, { students: 3, rosterUpdated: 0, accountsRenamed: 0, votersAdded: 0, numbersAssigned: 0, unmatched: [] });
});

test('class list sync refuses an email that already belongs to another student', async () => {
  const { db } = fakeDb();
  await assert.rejects(syncClassList(db, file('matricNumber,fullName,email\n,Jupeb Student,taken@x.test\n')), /already belong/);
});

/** In-memory tables with the real unique rules, for the move from a placeholder ID to a number. */
function tableDb(tables: Record<string, any[]>) {
  const unique: Record<string, string[][]> = {
    studentAccount: [['matricNumber']], studentRoster: [['matricNumber'], ['email']], studentRegistrationOtp: [['matricNumber']],
    submission: [['matricNumber', 'eventId']], paymentReceipt: [['matricNumber', 'eventId']],
    electionVoterRoll: [['electionId', 'matricNumber']], electionVoteRecord: [['electionId', 'matricNumber']],
    electionCandidate: [], election: [],
    awardNomination: [['categoryId', 'voterKey']], awardFinalist: [['categoryId', 'nomineeId']], awardExclusion: [['categoryId', 'nomineeId']],
  };
  const matches = (where: any) => (row: any) => Object.entries(where ?? {}).every(([key, rule]: [string, any]) => {
    if (rule === null || typeof rule !== 'object') return row[key] === rule;
    return (!rule.in || rule.in.includes(row[key])) && (!rule.notIn || !rule.notIn.includes(row[key])) && (!rule.gt || row[key] > rule.gt);
  });
  const db: any = { $transaction: async (fn: (tx: any) => Promise<void>) => fn(db) };
  for (const name of Object.keys(unique)) {
    const rows = (tables[name] ??= []);
    const check = () => {
      for (const keys of unique[name]) {
        const seen = rows.filter((row) => keys.every((key) => row[key] != null)).map((row) => keys.map((key) => row[key]).join('|'));
        assert.equal(new Set(seen).size, seen.length, `duplicate ${keys.join('+')} in ${name}`);
      }
    };
    const change = (where: any, data: any) => { const found = rows.filter(matches(where)); found.forEach((row) => Object.assign(row, data)); check(); return { count: found.length }; };
    db[name] = {
      findMany: async ({ where }: any) => rows.filter(matches(where)).map((row) => ({ ...row })),
      findUnique: async ({ where }: any) => rows.find(matches(where)) ?? null,
      update: async ({ where, data }: any) => change(where, data),
      updateMany: async ({ where, data }: any) => change(where, data),
      deleteMany: async ({ where }: any) => { for (const row of rows.filter(matches(where))) rows.splice(rows.indexOf(row), 1); },
      upsert: async ({ where, create, update }: any) => { if (rows.some(matches(where))) change(where, update); else { rows.push({ ...create }); check(); } },
      createMany: async ({ data }: any) => {
        const fresh = data.filter((row: any) => !rows.some((other) => unique[name][0].every((key) => other[key] === row[key])));
        rows.push(...fresh); check();
        return { count: fresh.length };
      },
    };
  }
  return db;
}

const OLD_ID = emailOnlyId('mariam@x.test');
const NUMBERED = 'matricNumber,fullName,email\n202661639145BGU,"SHIRO, Mariam Oluwatobi",mariam@x.test\n';

test('class list sync: an email-only student given a number keeps one record with everything on it', async () => {
  const tables: Record<string, any[]> = {
    studentRoster: [{ id: 'r1', matricNumber: OLD_ID, fullName: 'Mariam', email: 'mariam@x.test' }],
    studentAccount: [{ id: 'a1', matricNumber: OLD_ID, fullName: 'Mariam', passwordChangedAt: null }],
    studentRegistrationOtp: [{ matricNumber: OLD_ID }],
    // She typed her number on a public form once, so that event already has an entry for it.
    submission: [{ eventId: 'e1', matricNumber: '202661639145BGU' }, { eventId: 'e1', matricNumber: OLD_ID }, { eventId: 'e2', matricNumber: OLD_ID }],
    paymentReceipt: [{ eventId: 'p1', matricNumber: OLD_ID }],
    election: [{ id: 'open', status: 'open', closesAt: new Date(Date.now() + 3_600_000) }, { id: 'closed', status: 'closed', closesAt: new Date(0) }],
    electionVoterRoll: [{ electionId: 'open', matricNumber: OLD_ID, fullName: 'Mariam' }, { electionId: 'closed', matricNumber: OLD_ID, fullName: 'Mariam' }],
    electionVoteRecord: [{ electionId: 'open', matricNumber: OLD_ID }],
    electionCandidate: [{ electionId: 'open', matricNumber: OLD_ID }],
  };
  const db = tableDb(tables);
  const csv = file(NUMBERED);
  const result = await syncClassList(db, csv);
  assert.deepEqual(result, { students: 1, rosterUpdated: 1, accountsRenamed: 1, votersAdded: 0, numbersAssigned: 1, unmatched: [] });
  assert.deepEqual(tables.studentRoster, [{ id: 'r1', matricNumber: '202661639145BGU', fullName: 'SHIRO, Mariam Oluwatobi', email: 'mariam@x.test' }]);
  assert.equal(tables.studentAccount.length, 1);
  assert.equal(tables.studentAccount[0].matricNumber, '202661639145BGU');
  assert.equal(tables.studentAccount[0].fullName, 'SHIRO, Mariam Oluwatobi');
  assert.ok(tables.studentAccount[0].passwordChangedAt instanceof Date, 'old sessions end');
  for (const name of ['paymentReceipt', 'electionVoterRoll', 'electionVoteRecord', 'electionCandidate']) {
    assert.ok(tables[name].every((row) => row.matricNumber === '202661639145BGU'), name);
  }
  assert.equal(tables.electionVoterRoll.length, 2);
  assert.equal(tables.submission.find((row) => row.eventId === 'e2').matricNumber, '202661639145BGU');

  assert.deepEqual(await syncClassList(db, csv), { students: 1, rosterUpdated: 0, accountsRenamed: 0, votersAdded: 0, numbersAssigned: 0, unmatched: [] });
});

test('class list sync: a number already on the student list and voter list is merged, not duplicated', async () => {
  const tables: Record<string, any[]> = {
    studentRoster: [{ id: 'r1', matricNumber: OLD_ID, fullName: 'Mariam', email: 'mariam@x.test' }, { id: 'r2', matricNumber: '202661639145BGU', fullName: 'SHIRO, Mariam Oluwatobi', email: null }],
    election: [{ id: 'open', status: 'open', closesAt: new Date(Date.now() + 3_600_000) }],
    electionVoterRoll: [{ electionId: 'open', matricNumber: OLD_ID, fullName: 'Mariam' }, { electionId: 'open', matricNumber: '202661639145BGU', fullName: 'SHIRO, Mariam Oluwatobi' }],
  };
  tables.awardNomination = [{ categoryId: 'c1', voterKey: 'k1', nomineeId: 'r1' }];
  await syncClassList(tableDb(tables), file(NUMBERED));
  assert.equal(tables.awardNomination[0].nomineeId, 'r2', 'award nominations follow the student');
  assert.deepEqual(tables.studentRoster.map((row) => [row.matricNumber, row.email]), [['202661639145BGU', 'mariam@x.test']]);
  assert.equal(tables.electionVoterRoll.length, 1);
});

test('class list sync refuses to merge two accounts for the same student', async () => {
  const db = tableDb({
    studentRoster: [{ id: 'r1', matricNumber: OLD_ID, fullName: 'Mariam', email: 'mariam@x.test' }],
    studentAccount: [{ id: 'a1', matricNumber: OLD_ID, fullName: 'Mariam' }, { id: 'a2', matricNumber: '202661639145BGU', fullName: 'Mariam' }],
  });
  await assert.rejects(syncClassList(db, file(NUMBERED)), /two accounts/);
});

const JAMB = '202661027065IIU';
const jambTables = (): Record<string, any[]> => ({
  studentRoster: [{ id: 'r1', matricNumber: JAMB, fullName: 'AGU, Obinna Michael', email: null }],
  studentAccount: [{ id: 'a1', matricNumber: JAMB, fullName: 'AGU, Obinna Michael', passwordChangedAt: null }],
  paymentReceipt: [{ eventId: 'p1', matricNumber: JAMB }],
  election: [{ id: 'open', status: 'open', closesAt: new Date(Date.now() + 3_600_000) }],
  electionVoterRoll: [{ electionId: 'open', matricNumber: JAMB, fullName: 'AGU, Obinna Michael' }],
  electionVoteRecord: [{ electionId: 'open', matricNumber: JAMB }],
});

test('class list sync: replacing a JAMB number in the file moves the student to the matric number', async () => {
  const tables = jambTables();
  const csv = file('matricNumber,fullName,email\n261106530,"AGU, Obinna Michael",\n');
  const result = await syncClassList(tableDb(tables), csv);
  assert.equal(result.numbersAssigned, 1);
  assert.deepEqual(result.unmatched, []);
  for (const name of ['studentRoster', 'studentAccount', 'paymentReceipt', 'electionVoterRoll', 'electionVoteRecord']) {
    assert.deepEqual(tables[name].map((row) => row.matricNumber), ['261106530'], name);
  }
  assert.equal((await syncClassList(tableDb(tables), csv)).numbersAssigned, 0);
});

test('class list sync: a JAMB student with an email can change number too', async () => {
  const tables = jambTables();
  tables.studentRoster[0].email = 'agu@x.test';
  const result = await syncClassList(tableDb(tables), file('matricNumber,fullName,email\n261106530,"AGU, Obinna Michael",agu@x.test\n'));
  assert.equal(result.numbersAssigned, 1);
  assert.deepEqual(tables.studentRoster.map((row) => [row.matricNumber, row.email]), [['261106530', 'agu@x.test']]);
});

test('class list sync: a JAMB number that cannot be matched by name is left alone and reported', async () => {
  const tables = jambTables();
  const result = await syncClassList(tableDb(tables), file('matricNumber,fullName,email\n261106531,"SOMEONE, Else",\n'));
  assert.equal(result.numbersAssigned, 0);
  assert.deepEqual(result.unmatched, [`AGU, Obinna Michael (${JAMB})`]);
  assert.equal(tables.studentAccount[0].matricNumber, JAMB);
});

test('class list sync: students still listed with a JAMB number are not touched', async () => {
  const tables = jambTables();
  const result = await syncClassList(tableDb(tables), file(`matricNumber,fullName,email\n${JAMB},"AGU, Obinna Michael",\n`));
  assert.equal(result.numbersAssigned, 0);
  assert.equal(tables.studentAccount[0].passwordChangedAt, null);
});
