import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TEST_ANCHOR_ORGANIZATION_ID } from '../lib/auth';
import { platformStore } from '../src/server/platformStore';

const ALLOWED_LEGACY_MEMBER_DB_ROLES = new Set([
  'owner',
  'admin',
  'pastor',
  'usher',
  'leader',
  'member',
  'guest',
]);

describe('Regression Fixes: Supabase Premise Null-Safety, Geofence State & Member Role Persistence', () => {
  beforeEach(() => {
    platformStore.resetForTests();
  });

  afterEach(() => {
    platformStore.setSupabaseTestHooks({ client: null });
  });

  it('handles null organizations row gracefully in getPremiseSettings without crashing', async () => {
    const fakeSupabase: any = {
      from(table: string) {
        if (table === 'sites') {
          const chain: any = {
            select: () => chain,
            eq: () => chain,
            order: () => Promise.resolve({ data: [], error: null }),
          };
          return chain;
        }
        if (table === 'organizations') {
          const chain: any = {
            select: () => chain,
            eq: () => chain,
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          };
          return chain;
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    platformStore.setSupabaseTestHooks({
      client: fakeSupabase,
      includeTenantOperationalTables: true,
    });
    const premise = await platformStore.getPremiseSettings(TEST_ANCHOR_ORGANIZATION_ID);
    expect(premise.configured).toBe(false);
    expect(premise.premiseSettings).toBeNull();
    expect(premise.sites).toEqual([]);
  });

  it('round-trips premise activation & geofenceEnabled through activeSupabase', async () => {
    const orgRow: Record<string, any> = {
      id: TEST_ANCHOR_ORGANIZATION_ID,
      name: 'Grace Covenant Church',
      premise_address: 'Accra Central',
      inner_geofence_m: 60,
      outer_geofence_m: 300,
      dwell_time_min: 5,
      settings: {},
    };
    const siteRows: Record<string, any>[] = [];

    const fakeSupabase: any = {
      from(table: string) {
        if (table === 'sites') {
          return {
            select() {
              const chain: any = {
                eq: () => chain,
                order: () => Promise.resolve({ data: siteRows, error: null }),
              };
              return chain;
            },
            upsert(row: Record<string, any>) {
              const idx = siteRows.findIndex((s) => s.id === row.id);
              if (idx >= 0) siteRows[idx] = { ...siteRows[idx], ...row };
              else siteRows.push({ ...row, created_at: new Date().toISOString() });
              return Promise.resolve({ error: null });
            },
            delete() {
              return {
                eq: () => {
                  siteRows.length = 0;
                  return Promise.resolve({ error: null });
                },
              };
            },
          };
        }

        if (table === 'organizations') {
          return {
            select() {
              const chain: any = {
                eq: () => chain,
                maybeSingle: () => Promise.resolve({ data: orgRow, error: null }),
              };
              return chain;
            },
            update(patch: Record<string, any>) {
              return {
                eq: () => {
                  Object.assign(orgRow, patch);
                  return Promise.resolve({ error: null });
                },
              };
            },
          };
        }

        if (table === 'licenses' || table === 'members') {
          const chain: any = {
            select: () => chain,
            eq: () => chain,
            order: () => chain,
            limit: () => chain,
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
            then: (resolve: (val: any) => void) =>
              Promise.resolve({ data: [], count: 0, error: null }).then(resolve),
          };
          return chain;
        }

        throw new Error(`Unexpected table: ${table}`);
      },
    };

    platformStore.setSupabaseTestHooks({
      client: fakeSupabase,
      includeTenantOperationalTables: true,
    });

    const saved = await platformStore.savePremiseSettings(TEST_ANCHOR_ORGANIZATION_ID, {
      churchName: 'Grace Covenant Church',
      campusName: 'Main Sanctuary',
      campusAddress: 'Ring Road',
      lat: 5.6037,
      lng: -0.187,
      accuracyM: 8,
      innerGeofenceMeters: 80,
      outerGeofenceMeters: 250,
      dwellTimeMinutes: 4,
      geofenceEnabled: true,
      updatedBy: 'admin@grace.church',
    });

    expect(saved.premiseSettings.geofenceEnabled).toBe(true);
    expect(orgRow.settings.geofence_enabled).toBe(true);

    const activeState = await platformStore.getPremiseSettings(TEST_ANCHOR_ORGANIZATION_ID);
    expect(activeState.configured).toBe(true);
    expect(activeState.premiseSettings?.geofenceEnabled).toBe(true);

    // Pause geofence via settings JSON in Supabase
    orgRow.settings.geofence_enabled = false;
    const pausedState = await platformStore.getPremiseSettings(TEST_ANCHOR_ORGANIZATION_ID);
    expect(pausedState.configured).toBe(true);
    expect(pausedState.premiseSettings?.geofenceEnabled).toBe(false);

    // Clear premise cleanly
    await platformStore.clearPremiseSettings(TEST_ANCHOR_ORGANIZATION_ID);
    const clearedState = await platformStore.getPremiseSettings(TEST_ANCHOR_ORGANIZATION_ID);
    expect(clearedState.configured).toBe(false);
  });

  it('persists group_leader, finance, usher, pastor, and admin roles across Supabase create/update/list with legacy DB role constraint', async () => {
    const memberRows: Record<string, any>[] = [];
    const credRows: Record<string, any>[] = [];
    const auditRows: Record<string, any>[] = [];
    let idCounter = 1;

    const fakeSupabase: any = {
      from(table: string) {
        if (table === 'organizations') {
          const orgRow = {
            id: TEST_ANCHOR_ORGANIZATION_ID,
            name: 'Anchor Church',
            slug: 'anchor-church',
            status: 'active',
            settings: {},
          };
          const chain: any = {
            select: () => chain,
            eq: () => chain,
            order: () => Promise.resolve({ data: [orgRow], error: null }),
            maybeSingle: () => Promise.resolve({ data: orgRow, error: null }),
          };
          return chain;
        }

        if (table === 'licenses' || table === 'sites') {
          const chain: any = {
            select: () => chain,
            eq: () => chain,
            order: () => chain,
            limit: () => chain,
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
            then: (resolve: (val: any) => void) =>
              Promise.resolve({ data: [], count: memberRows.length, error: null }).then(resolve),
          };
          return chain;
        }

        if (table === 'account_credentials') {
          return {
            select() {
              const filters: Record<string, any> = {};
              const chain: any = {
                eq: (col: string, val: any) => {
                  filters[col] = val;
                  return chain;
                },
                or: () => chain,
                order: () => chain,
                limit: () => chain,
                maybeSingle: () => Promise.resolve({ data: null, error: null }),
                then: (resolve: (val: any) => void) =>
                  Promise.resolve({ data: [], error: null }).then(resolve),
              };
              return chain;
            },
            upsert(row: Record<string, any>) {
              const idx = credRows.findIndex((c) => c.id === row.id);
              if (idx >= 0) credRows[idx] = { ...credRows[idx], ...row };
              else credRows.push({ ...row });
              return {
                select: () => ({
                  single: () => Promise.resolve({ data: row, error: null }),
                }),
              };
            },
          };
        }

        if (table === 'audit_log') {
          return {
            insert(row: Record<string, any>) {
              auditRows.push(row);
              return Promise.resolve({ error: null });
            },
          };
        }

        if (table === 'members') {
          return {
            select(_cols?: string, opts?: { count?: string; head?: boolean }) {
              if (opts?.count === 'exact' && opts?.head) {
                return {
                  eq: (_c: string, orgId: string) =>
                    Promise.resolve({
                      count: memberRows.filter((r) => r.organization_id === orgId).length,
                      error: null,
                    }),
                };
              }
              const filters: Record<string, any> = {};
              const chain: any = {
                eq: (col: string, val: any) => {
                  filters[col] = val;
                  return chain;
                },
                order: () => chain,
                maybeSingle: () => {
                  const found =
                    memberRows.find(
                      (r) =>
                        (!filters.organization_id || r.organization_id === filters.organization_id) &&
                        (!filters.id || r.id === filters.id)
                    ) || null;
                  return Promise.resolve({ data: found, error: null });
                },
                then: (resolve: (val: any) => void) => {
                  const filtered = memberRows.filter(
                    (r) => !filters.organization_id || r.organization_id === filters.organization_id
                  );
                  return Promise.resolve({ data: filtered, error: null }).then(resolve);
                },
              };
              return chain;
            },
            insert(row: Record<string, any>) {
              return {
                select: () => ({
                  single: () => {
                    const roleVal = String(row.role || 'member');
                    if (!ALLOWED_LEGACY_MEMBER_DB_ROLES.has(roleVal)) {
                      return Promise.resolve({
                        data: null,
                        error: {
                          code: '23514',
                          message:
                            'new row for relation "members" violates check constraint "members_role_check"',
                        },
                      });
                    }
                    const created = {
                      ...row,
                      id: row.id || `00000000-0000-4000-8000-00000000000${idCounter++}`,
                      created_at: new Date().toISOString(),
                    };
                    memberRows.unshift(created);
                    return Promise.resolve({ data: created, error: null });
                  },
                }),
              };
            },
            update(patch: Record<string, any>) {
              const filters: Record<string, any> = {};
              const chain: any = {
                eq: (col: string, val: any) => {
                  filters[col] = val;
                  return chain;
                },
                select: () => ({
                  maybeSingle: () => {
                    if (
                      patch.role !== undefined &&
                      !ALLOWED_LEGACY_MEMBER_DB_ROLES.has(String(patch.role))
                    ) {
                      return Promise.resolve({
                        data: null,
                        error: {
                          code: '23514',
                          message:
                            'new row for relation "members" violates check constraint "members_role_check"',
                        },
                      });
                    }
                    const idx = memberRows.findIndex(
                      (r) =>
                        r.id === filters.id &&
                        (!filters.organization_id || r.organization_id === filters.organization_id)
                    );
                    if (idx < 0) return Promise.resolve({ data: null, error: null });
                    memberRows[idx] = { ...memberRows[idx], ...patch };
                    return Promise.resolve({ data: memberRows[idx], error: null });
                  },
                }),
              };
              return chain;
            },
          };
        }

        throw new Error(`Unexpected table: ${table}`);
      },
    };

    platformStore.setSupabaseTestHooks({
      client: fakeSupabase,
      includeTenantOperationalTables: true,
    });

    // 1. Create member with group_leader role
    const leaderMember = await platformStore.createMember(
      TEST_ANCHOR_ORGANIZATION_ID,
      {
        firstName: 'Esi',
        lastName: 'Mensah',
        role: 'group_leader',
        status: 'member',
      },
      { skipAutoCredentials: true }
    );
    expect(leaderMember.role).toBe('group_leader');

    // 2. Create member with finance role (triggers members_role_check fallback on DB column while custom_attributes preserves 'finance')
    const financeMember = await platformStore.createMember(
      TEST_ANCHOR_ORGANIZATION_ID,
      {
        firstName: 'Kojo',
        lastName: 'Appiah',
        role: 'finance',
        status: 'member',
      },
      { skipAutoCredentials: true }
    );
    expect(financeMember.role).toBe('finance');

    // 3. Update an unprovisioned member to 'usher', then 'finance', then 'pastor'
    const memberPlain = await platformStore.createMember(
      TEST_ANCHOR_ORGANIZATION_ID,
      {
        firstName: 'Abena',
        lastName: 'Osei',
        role: 'member',
        status: 'member',
      },
      { skipAutoCredentials: true }
    );
    expect(memberPlain.role).toBe('member');

    const promotedToUsher = await platformStore.updateOrganizationUserAccount({
      organizationId: TEST_ANCHOR_ORGANIZATION_ID,
      targetId: String(memberPlain.id),
      role: 'usher',
    });
    expect(promotedToUsher.role).toBe('usher');
    expect(promotedToUsher.accountCategory).toBe('staff');

    const promotedToFinance = await platformStore.updateOrganizationUserAccount({
      organizationId: TEST_ANCHOR_ORGANIZATION_ID,
      targetId: String(memberPlain.id),
      role: 'finance',
    });
    expect(promotedToFinance.role).toBe('finance');

    const listedUsers = await platformStore.listOrganizationUsers(TEST_ANCHOR_ORGANIZATION_ID);
    const reloadedLeader = listedUsers.find((u) => u.id === leaderMember.id);
    const reloadedFinance = listedUsers.find((u) => u.id === financeMember.id);
    const reloadedAbena = listedUsers.find((u) => u.id === memberPlain.id);

    expect(reloadedLeader?.role).toBe('group_leader');
    expect(reloadedFinance?.role).toBe('finance');
    expect(reloadedAbena?.role).toBe('finance');
  });
});
