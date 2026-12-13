/**
 * DEC-337 report: who still gets HRMS although plain members should not.
 *   npm run rbac:report-member-hrms
 *
 * Read-only. It changes nothing. The seed already takes hrms.* back from the global MEMBER system role on
 * boot; this lists what the seed deliberately leaves alone, for the owner to review:
 *   1. Workspace copies of the MEMBER system role (an admin edited "Employee / Member" in that workspace)
 *      that still hold hrms.* permissions.
 *   2. Custom roles that grant hrms.* (explicit admin choice; listed with how many members hold them).
 *   3. Per-member ALLOW overrides for hrms.* on members whose role is MEMBER.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const hrmsPermission = { permission: { key: { startsWith: 'hrms.' } }, granted: true };

    const memberCopies = await prisma.role.findMany({
      where: { key: 'MEMBER', scope: 'WORKSPACE', workspaceId: { not: null }, permissions: { some: hrmsPermission } },
      select: {
        id: true,
        name: true,
        workspace: { select: { id: true, name: true } },
        permissions: { where: hrmsPermission, select: { permission: { select: { key: true } } } },
        _count: { select: { workspaceMemberships: true } },
      },
    });

    const customRoles = await prisma.role.findMany({
      where: { isSystemRole: false, permissions: { some: hrmsPermission } },
      select: {
        id: true,
        name: true,
        key: true,
        workspace: { select: { id: true, name: true } },
        permissions: { where: hrmsPermission, select: { permission: { select: { key: true } } } },
        _count: { select: { workspaceMemberships: true } },
      },
    });

    const overrides = await prisma.memberPermissionOverride.findMany({
      where: {
        effect: 'ALLOW',
        permission: { key: { startsWith: 'hrms.' } },
        membership: { role: { key: 'MEMBER' } },
      },
      select: {
        workspaceId: true,
        membershipId: true,
        permission: { select: { key: true } },
      },
    });

    console.log('DEC-337 member HRMS access report (read-only, nothing changed)\n');

    console.log(`1. Workspace copies of the MEMBER role that still grant hrms.*: ${memberCopies.length}`);
    for (const r of memberCopies) {
      console.log(
        `   - workspace "${r.workspace?.name}" (${r.workspace?.id}) role "${r.name}" (${r.id}), ` +
          `${r._count.workspaceMemberships} member(s): ${r.permissions.map((p) => p.permission.key).join(', ')}`,
      );
    }

    console.log(`\n2. Custom roles that grant hrms.*: ${customRoles.length}`);
    for (const r of customRoles) {
      console.log(
        `   - "${r.name}" [${r.key}] in "${r.workspace?.name ?? 'organization/global'}" (${r.id}), ` +
          `${r._count.workspaceMemberships} member(s): ${r.permissions.length} hrms key(s)`,
      );
    }

    const byMembership = new Map<string, { workspaceId: string; keys: string[] }>();
    for (const o of overrides) {
      const entry = byMembership.get(o.membershipId) || { workspaceId: o.workspaceId, keys: [] };
      entry.keys.push(o.permission.key);
      byMembership.set(o.membershipId, entry);
    }
    console.log(`\n3. MEMBER-role memberships with hrms.* ALLOW overrides: ${byMembership.size}`);
    for (const [membershipId, e] of byMembership) {
      console.log(`   - membership ${membershipId} in workspace ${e.workspaceId}: ${e.keys.join(', ')}`);
    }

    console.log(
      '\nTo hide HRMS for these people: remove the hrms.* permissions from the role in Members & Roles, ' +
        'or delete the member override. Leave them if the access was given on purpose.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
