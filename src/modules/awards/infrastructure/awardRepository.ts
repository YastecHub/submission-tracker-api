import { Prisma } from '@prisma/client';
import prisma from '../../../lib/prisma';

const CURRENT = { id: 'current' };

/** Data access for the class awards. */
export class AwardRepository {
  settings() {
    return prisma.awardSettings.findUnique({ where: CURRENT });
  }

  updateSettings(data: Prisma.AwardSettingsUpdateInput) {
    return prisma.awardSettings.update({ where: CURRENT, data });
  }

  /** True only for the first caller, so nominations open (and are announced) once. */
  async claimOpening(now: Date): Promise<boolean> {
    return (await prisma.awardSettings.updateMany({ where: { ...CURRENT, nominationsOpenedAt: null }, data: { nominationsOpenedAt: now } })).count === 1;
  }

  async claimVotingNotice(now: Date): Promise<boolean> {
    return (await prisma.awardSettings.updateMany({ where: { ...CURRENT, votingNotifiedAt: null }, data: { votingNotifiedAt: now } })).count === 1;
  }

  categories() {
    return prisma.awardCategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  createCategory(data: { section: string; title: string; sortOrder: number; forGender: string | null; directEntryOnly: boolean }) {
    return prisma.awardCategory.create({ data });
  }

  updateCategory(id: string, data: { title?: string; isHidden?: boolean; forGender?: string | null; directEntryOnly?: boolean }) {
    return prisma.awardCategory.update({ where: { id }, data });
  }

  reveal(ids: string[], now: Date) {
    return prisma.awardCategory.updateMany({ where: { id: { in: ids }, revealedAt: null }, data: { revealedAt: now } });
  }

  /** Everyone on the class list. */
  people() {
    return prisma.studentRoster.findMany({ select: { id: true, fullName: true, matricNumber: true, gender: true, isDirectEntry: true, awardPhotoUrl: true, awardPhotoId: true }, orderBy: { fullName: 'asc' } });
  }

  updatePerson(id: string, data: { gender?: string | null; isDirectEntry?: boolean; awardPhotoUrl?: string | null; awardPhotoId?: string | null }) {
    return prisma.studentRoster.update({ where: { id }, data, select: { id: true } });
  }

  async personId(matricNumber: string): Promise<string | null> {
    return (await prisma.studentRoster.findUnique({ where: { matricNumber }, select: { id: true } }))?.id ?? null;
  }

  myNominations(voterKey: string) {
    return prisma.awardNomination.findMany({ where: { voterKey }, select: { categoryId: true, nomineeId: true } });
  }

  async nominate(categoryId: string, voterKey: string, nomineeId: string | null): Promise<void> {
    if (!nomineeId) { await prisma.awardNomination.deleteMany({ where: { categoryId, voterKey } }); return; }
    await prisma.awardNomination.upsert({ where: { categoryId_voterKey: { categoryId, voterKey } }, create: { categoryId, voterKey, nomineeId }, update: { nomineeId } });
  }

  async nominationCounts(): Promise<Array<{ categoryId: string; nomineeId: string; count: number }>> {
    const rows = await prisma.awardNomination.groupBy({ by: ['categoryId', 'nomineeId'], _count: { _all: true } });
    return rows.map((row) => ({ categoryId: row.categoryId, nomineeId: row.nomineeId, count: row._count._all }));
  }

  async nominatorCount(): Promise<number> {
    return (await prisma.awardNomination.groupBy({ by: ['voterKey'] })).length;
  }

  exclusions() {
    return prisma.awardExclusion.findMany();
  }

  async setExclusion(categoryId: string, nomineeId: string, data: { optedOut?: boolean; hidden?: boolean }): Promise<void> {
    await prisma.awardExclusion.upsert({ where: { categoryId_nomineeId: { categoryId, nomineeId } }, create: { categoryId, nomineeId, ...data }, update: data });
  }

  finalists() {
    return prisma.awardFinalist.findMany({ select: { id: true, categoryId: true, nomineeId: true } });
  }

  /** Votes for a finalist who is removed go with them. */
  async removeFinalist(categoryId: string, nomineeId: string): Promise<void> {
    await prisma.awardFinalist.deleteMany({ where: { categoryId, nomineeId } });
  }

  async chooseFinalists(categoryId: string, nomineeIds: string[]): Promise<void> {
    await prisma.$transaction([
      prisma.awardFinalist.deleteMany({ where: { categoryId, nomineeId: { notIn: nomineeIds } } }),
      prisma.awardFinalist.createMany({ data: nomineeIds.map((nomineeId) => ({ categoryId, nomineeId })), skipDuplicates: true }),
      prisma.awardCategory.update({ where: { id: categoryId }, data: { finalistsChosen: true } }),
    ]);
  }

  /** Saves the suggested finalists and lets voting open on time. */
  async approve(suggested: Array<{ categoryId: string; nomineeId: string }>, now: Date): Promise<void> {
    await prisma.$transaction([
      prisma.awardFinalist.createMany({ data: suggested, skipDuplicates: true }),
      prisma.awardCategory.updateMany({ data: { finalistsChosen: true } }),
      prisma.awardSettings.update({ where: CURRENT, data: { finalistsApprovedAt: now } }),
    ]);
  }

  myVotes(voterKey: string) {
    return prisma.awardVote.findMany({ where: { voterKey }, select: { categoryId: true, finalistId: true } });
  }

  async vote(categoryId: string, voterKey: string, finalistId: string | null): Promise<void> {
    if (!finalistId) { await prisma.awardVote.deleteMany({ where: { categoryId, voterKey } }); return; }
    await prisma.awardVote.upsert({ where: { categoryId_voterKey: { categoryId, voterKey } }, create: { categoryId, voterKey, finalistId }, update: { finalistId } });
  }

  async voteCounts(): Promise<Map<string, number>> {
    const rows = await prisma.awardVote.groupBy({ by: ['finalistId'], _count: { _all: true } });
    return new Map(rows.map((row) => [row.finalistId, row._count._all]));
  }

  async voterCount(): Promise<number> {
    return (await prisma.awardVote.groupBy({ by: ['voterKey'] })).length;
  }

  suggestions() {
    return prisma.awardSuggestion.findMany({ orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, text: true } });
  }

  suggestionCount(voterKey: string) {
    return prisma.awardSuggestion.count({ where: { voterKey } });
  }

  addSuggestion(voterKey: string, text: string) {
    return prisma.awardSuggestion.create({ data: { voterKey, text } });
  }

  async removeSuggestion(id: string): Promise<void> {
    await prisma.awardSuggestion.deleteMany({ where: { id } });
  }
}

export const awardRepository = new AwardRepository();
