import { UserRole } from '@prisma/client';

/**
 * Class roles. CR, ACR, Fin Sec, Dev and Media Head share the same rights across
 * submissions, payments and the ledger.
 */
export const CLASS_ROLES: UserRole[] = ['cr', 'acr', 'fin_sec', 'dev', 'media_head'];

/** Everyone who signs in on the staff sign-in page: class reps and the electoral committee. */
export const STAFF_ROLES: UserRole[] = [...CLASS_ROLES, 'electoral_committee'];

/** Roles the developer can create accounts for. */
export const CREATABLE_ROLES: UserRole[] = ['cr', 'acr', 'fin_sec', 'media_head', 'dev', 'electoral_committee'];

export function isClassRep(role: string | undefined | null): role is UserRole {
  return !!role && (CLASS_ROLES as string[]).includes(role);
}

/** Creating new class rep accounts is the only developer-only action. */
export function canCreateClassRepAccount(role: UserRole): boolean {
  return role === 'dev';
}
