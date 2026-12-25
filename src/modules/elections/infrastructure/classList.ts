import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Prisma, PrismaClient } from '@prisma/client';
import { emailOnlyId, readVoterList, type VoterRow } from '../domain/voterList';

/** Elections whose voter list still follows the class list (anything not yet closed). */
const ACTIVE_STATUSES = ['draft', 'ready', 'open', 'paused'] as const;

/** prisma/data/class-list.csv, whether running from source (tsx) or from dist/. */
export function defaultClassListFile(): string {
  const candidates = [
    join(process.cwd(), 'prisma', 'data', 'class-list.csv'),
    join(__dirname, '..', '..', '..', '..', 'prisma', 'data', 'class-list.csv'),
    join(__dirname, '..', '..', '..', '..', '..', 'prisma', 'data', 'class-list.csv'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

/**
 * The class list: every student who can vote (matric number, full name, and an email for
 * students without a matric number, e.g. JUPEB). Throws if the file has problems.
 */
export function loadClassList(file = defaultClassListFile()): VoterRow[] {
  const { rows, errors } = readVoterList(readFileSync(file, 'utf8'));
  if (errors.length) throw new Error(`Class list file has problems: ${errors.join('; ')}`);
  return rows;
}

/** JAMB registration number (e.g. 202661027065IIU), used until a student gets a matric number. */
const JAMB_PATTERN = /^20\d{10}[A-Z]{2,3}$/;

/** DE students of the 2026 intake: 2611... matric numbers, or a JAMB number until they get one. */
const isDirectEntryNumber = (matricNumber: string) => matricNumber.startsWith('2611') || JAMB_PATTERN.test(matricNumber);

const nameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Awards point at the class-list entry, so they follow when two entries for one student are joined. */
async function moveAwards(tx: Prisma.TransactionClient, from: string, to: string): Promise<void> {
  await tx.awardNomination.updateMany({ where: { nomineeId: from }, data: { nomineeId: to } });
  const finals = await tx.awardFinalist.findMany({ where: { nomineeId: to }, select: { categoryId: true } });
  await tx.awardFinalist.updateMany({ where: { nomineeId: from, categoryId: { notIn: finals.map((row) => row.categoryId) } }, data: { nomineeId: to } });
  const excluded = await tx.awardExclusion.findMany({ where: { nomineeId: to }, select: { categoryId: true } });
  await tx.awardExclusion.updateMany({ where: { nomineeId: from, categoryId: { notIn: excluded.map((row) => row.categoryId) } }, data: { nomineeId: to } });
}

/**
 * Moves everything saved under a student's temporary ID (email placeholder or JAMB number) to their real number.
 * Where the number already has an entry for the same event or election, that entry is kept.
 */
async function moveToNumber(tx: Prisma.TransactionClient, from: string, to: string): Promise<void> {
  // Tokens carry the old ID, so the student signs in again (same email and password).
  await tx.studentAccount.updateMany({ where: { matricNumber: from }, data: { matricNumber: to, passwordChangedAt: new Date() } });

  const target = await tx.studentRoster.findUnique({ where: { matricNumber: to }, select: { id: true } });
  if (target) {
    const old = await tx.studentRoster.findUnique({ where: { matricNumber: from }, select: { id: true, gender: true, isDirectEntry: true, awardPhotoUrl: true, awardPhotoId: true } });
    if (old) {
      await moveAwards(tx, old.id, target.id);
      if (old.gender) await tx.studentRoster.updateMany({ where: { id: target.id, gender: null }, data: { gender: old.gender } });
      if (old.isDirectEntry) await tx.studentRoster.updateMany({ where: { id: target.id }, data: { isDirectEntry: true } });
      if (old.awardPhotoUrl) await tx.studentRoster.updateMany({ where: { id: target.id, awardPhotoUrl: null }, data: { awardPhotoUrl: old.awardPhotoUrl, awardPhotoId: old.awardPhotoId } });
    }
    await tx.studentRoster.deleteMany({ where: { matricNumber: from } });
  } else {
    await tx.studentRoster.updateMany({ where: { matricNumber: from }, data: { matricNumber: to } });
  }
  await tx.studentRegistrationOtp.deleteMany({ where: { matricNumber: from } });

  const submitted = await tx.submission.findMany({ where: { matricNumber: to }, select: { eventId: true } });
  await tx.submission.updateMany({ where: { matricNumber: from, eventId: { notIn: submitted.map((row) => row.eventId) } }, data: { matricNumber: to } });
  const paid = await tx.paymentReceipt.findMany({ where: { matricNumber: to }, select: { eventId: true } });
  await tx.paymentReceipt.updateMany({ where: { matricNumber: from, eventId: { notIn: paid.map((row) => row.eventId) } }, data: { matricNumber: to } });

  const listed = await tx.electionVoterRoll.findMany({ where: { matricNumber: to }, select: { electionId: true } });
  await tx.electionVoterRoll.deleteMany({ where: { matricNumber: from, electionId: { in: listed.map((row) => row.electionId) } } });
  await tx.electionVoterRoll.updateMany({ where: { matricNumber: from }, data: { matricNumber: to } });
  await tx.electionVoteRecord.updateMany({ where: { matricNumber: from }, data: { matricNumber: to } });
  await tx.electionCandidate.updateMany({ where: { matricNumber: from }, data: { matricNumber: to } });
}

/**
 * Makes the database follow the class list. Runs on every server start (like the course
 * catalog), so adding a student to the file and deploying is all it takes:
 *  - the student list gets every row, with the names and seeded emails from the file;
 *  - existing accounts take the file's spelling of their name;
 *  - every election that hasn't closed gets any new students on its voter list.
 *  - a student who was listed by email only and now has a number in the file keeps the same
 *    record: everything saved under their placeholder ID moves to the number;
 *  - a student whose JAMB number was replaced in the file keeps the same record too. They are
 *    recognised by their name, so change the number and the name in separate deploys.
 * No student is ever removed. Writes only what changed, so repeating it is cheap and safe.
 */
export async function syncClassList(db: PrismaClient, file = defaultClassListFile()) {
  const rows = loadClassList(file);
  const matrics = rows.map((row) => row.matricNumber);

  // Students listed by email only until now, whose row has since been given a number.
  const numberByPlaceholder = new Map(rows.filter((row) => row.email && !row.emailOnly).map((row) => [emailOnlyId(row.email!), row.matricNumber]));
  const placeholders = [...numberByPlaceholder.keys()];
  const oldEntries = placeholders.length ? await db.studentRoster.findMany({ where: { matricNumber: { in: placeholders } }, select: { matricNumber: true } }) : [];
  const moves = oldEntries.map((entry) => ({ from: entry.matricNumber, to: numberByPlaceholder.get(entry.matricNumber)! }));

  // Students whose JAMB number is no longer in the file: the row with the same name has their new number.
  const replaced = (await db.studentRoster.findMany({ where: { matricNumber: { notIn: matrics } }, select: { matricNumber: true, fullName: true } }))
    .filter((entry) => JAMB_PATTERN.test(entry.matricNumber));
  const unmatched: string[] = [];
  for (const entry of replaced) {
    const sameName = rows.filter((row) => !row.emailOnly && nameKey(row.fullName) === nameKey(entry.fullName));
    const sharedName = replaced.filter((other) => nameKey(other.fullName) === nameKey(entry.fullName)).length > 1;
    if (sameName.length === 1 && !sharedName) moves.push({ from: entry.matricNumber, to: sameName[0].matricNumber });
    else unmatched.push(`${entry.fullName} (${entry.matricNumber})`);
  }
  const numberFor = new Map(moves.map((move) => [move.from, move.to]));

  if (moves.length) {
    const owners = new Set((await db.studentAccount.findMany({ where: { matricNumber: { in: moves.flatMap((move) => [move.from, move.to]) } }, select: { matricNumber: true } }))
      .map((account) => account.matricNumber));
    const doubled = [...new Set(moves.map((move) => move.to))]
      .filter((to) => [to, ...moves.filter((move) => move.to === to).map((move) => move.from)].filter((id) => owners.has(id)).length > 1);
    if (doubled.length) throw new Error(`These students have two accounts, one under their old ID and one under their number: ${doubled.join(', ')}`);
  }

  const emails = rows.filter((row) => row.email).map((row) => row.email!);
  const emailOwners = emails.length ? await db.studentRoster.findMany({ where: { email: { in: emails } }, select: { email: true, matricNumber: true } }) : [];
  const clashes = emailOwners.filter((owner) => {
    const expected = rows.find((row) => row.email === owner.email)?.matricNumber;
    return expected !== owner.matricNumber && numberFor.get(owner.matricNumber) !== expected;
  });
  if (clashes.length) throw new Error(`Class list emails already belong to other students: ${clashes.map((clash) => `${clash.email} (${clash.matricNumber})`).join(', ')}`);

  const roster = new Map((await db.studentRoster.findMany({ where: { matricNumber: { in: matrics } }, select: { matricNumber: true, fullName: true, email: true } }))
    .map((entry) => [entry.matricNumber, entry]));
  const rosterChanges = rows.filter((row) => {
    const entry = roster.get(row.matricNumber);
    return !entry || entry.fullName !== row.fullName || (row.email !== null && entry.email !== row.email);
  });

  const accounts = await db.studentAccount.findMany({ where: { matricNumber: { in: [...matrics, ...moves.map((move) => move.from)] } }, select: { id: true, matricNumber: true, fullName: true } });
  const nameByMatric = new Map(rows.map((row) => [row.matricNumber, row.fullName]));
  for (const move of moves) nameByMatric.set(move.from, nameByMatric.get(move.to)!);
  const renamedAccounts = accounts.filter((account) => nameByMatric.get(account.matricNumber) !== account.fullName);

  const elections = await db.election.findMany({ where: { status: { in: [...ACTIVE_STATUSES] }, closesAt: { gt: new Date() } }, select: { id: true } });

  let votersAdded = 0;
  await db.$transaction(async (tx) => {
    for (const move of moves) await moveToNumber(tx, move.from, move.to);
    for (const row of rosterChanges) {
      await tx.studentRoster.upsert({
        where: { matricNumber: row.matricNumber },
        create: { matricNumber: row.matricNumber, fullName: row.fullName, email: row.email, isDirectEntry: isDirectEntryNumber(row.matricNumber) },
        update: { fullName: row.fullName, ...(row.email ? { email: row.email } : {}) },
      });
    }
    for (const account of renamedAccounts) {
      await tx.studentAccount.update({ where: { id: account.id }, data: { fullName: nameByMatric.get(account.matricNumber)! } });
    }
    for (const election of elections) {
      const result = await tx.electionVoterRoll.createMany({
        data: rows.map((row) => ({ electionId: election.id, matricNumber: row.matricNumber, fullName: row.fullName })),
        skipDuplicates: true,
      });
      votersAdded += result.count;
      for (const row of rosterChanges.filter((change) => roster.has(change.matricNumber) || moves.some((move) => move.to === change.matricNumber))) {
        await tx.electionVoterRoll.updateMany({ where: { electionId: election.id, matricNumber: row.matricNumber }, data: { fullName: row.fullName } });
      }
    }
  }, { maxWait: 15_000, timeout: 60_000 });

  return { students: rows.length, rosterUpdated: rosterChanges.length, accountsRenamed: renamedAccounts.length, votersAdded, numbersAssigned: moves.length, unmatched };
}
