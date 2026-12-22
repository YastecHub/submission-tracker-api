import { Prisma, type TransactionType } from '@prisma/client';

/**
 * Class money is kept in categories (Dues, Picnic, ...). Confirmed payments and other money
 * in add to a category; money out is taken from one, and never more than it holds.
 */
export const DEFAULT_CATEGORY = 'Dues';
/** Shown for old entries recorded without a category. */
export const UNCATEGORISED = 'Uncategorised';
export const MAX_CATEGORY_LENGTH = 50;

const CATEGORY_PATTERN = /^[\p{L}\p{N} &'(),./+-]+$/u;

/** Tidies a category name; null when empty. Throws an Error with a readable message if invalid. */
export function normalizeCategory(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) return null;
  if (name.length > MAX_CATEGORY_LENGTH) throw new Error(`The category is too long (${MAX_CATEGORY_LENGTH} characters max).`);
  if (!CATEGORY_PATTERN.test(name)) throw new Error('The category can only have letters, numbers, spaces and simple punctuation.');
  if (name.toLowerCase() === UNCATEGORISED.toLowerCase()) throw new Error('Choose a category.');
  return name;
}

export interface CategoryTotalRow {
  category: string | null;
  type: TransactionType;
  _sum: { amount: Prisma.Decimal | null };
}

export interface LedgerCategory {
  name: string;
  moneyIn: string;
  moneyOut: string;
  balance: string;
}

/**
 * One line per category with what came in, went out and is left. Names that differ only in
 * capitals count as one. Payment categories with no money yet are included.
 */
export function summarizeCategories(rows: CategoryTotalRow[], paymentCategories: string[] = []): LedgerCategory[] {
  const zero = () => new Prisma.Decimal(0);
  const byKey = new Map<string, { name: string; moneyIn: Prisma.Decimal; moneyOut: Prisma.Decimal }>();
  const entry = (raw: string | null) => {
    const name = raw?.trim() || UNCATEGORISED;
    const key = name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, { name, moneyIn: zero(), moneyOut: zero() });
    return byKey.get(key)!;
  };
  for (const name of paymentCategories) entry(name);
  for (const row of rows) {
    const category = entry(row.category);
    const amount = row._sum.amount ?? zero();
    if (row.type === 'credit') category.moneyIn = category.moneyIn.plus(amount);
    else category.moneyOut = category.moneyOut.plus(amount);
  }
  return [...byKey.values()]
    .sort((a, b) => Number(a.name === UNCATEGORISED) - Number(b.name === UNCATEGORISED) || a.name.localeCompare(b.name))
    .map(({ name, moneyIn, moneyOut }) => ({
      name, moneyIn: moneyIn.toString(), moneyOut: moneyOut.toString(), balance: moneyIn.minus(moneyOut).toString(),
    }));
}
