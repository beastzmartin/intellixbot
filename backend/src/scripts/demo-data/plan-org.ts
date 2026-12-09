import { dateKeyToUtcDate } from '../../modules/hrms/domain/workforce-calculator';
import { MODULE_CODES, SizeProfile, TIMEZONE } from './config';
import {
  addDays,
  istAt,
  istKey,
  keyId,
  PlannedEmployee,
  rngFor,
  ShiftRef,
  WorkspaceContext,
} from './context';
import { holidaysForYear } from './holidays';
import { DepartmentDef, IndustryDefinition, IsoDay } from './industry-types';
import { CITIES, City, FIRST_NAMES, SURNAMES } from './names';
import { TableSet } from './tables';

export interface OrgPlan {
  anchorKey: string;
  windowStartKey: string;
  employees: PlannedEmployee[];
  departments: Array<{ id: string; def: DepartmentDef; headUserId: string }>;
  branches: Array<{ id: string; label: string; city: City }>;
  shifts: Map<string, ShiftRef>;
  /** Date key → holiday name (non-optional holidays only). */
  holidays: Map<string, string>;
  locations: Array<{ id: string; name: string; branchIndex: number }>;
}

const GRADES = [
  { code: 'L6', name: 'Leadership', min: 2_400_000, max: 6_000_000 },
  { code: 'L5', name: 'Senior Management', min: 1_500_000, max: 3_000_000 },
  { code: 'L4', name: 'Management', min: 900_000, max: 1_800_000 },
  { code: 'L3', name: 'Senior Professional', min: 600_000, max: 1_100_000 },
  { code: 'L2', name: 'Professional', min: 360_000, max: 700_000 },
  { code: 'L1', name: 'Associate', min: 180_000, max: 420_000 },
];

const CATEGORIES = [
  { name: 'Permanent', code: 'PERM', color: '#16a34a' },
  { name: 'Contract', code: 'CONT', color: '#f59e0b' },
  { name: 'Probation', code: 'PROB', color: '#2563eb' },
  { name: 'Intern / Trainee', code: 'INTN', color: '#9333ea' },
];

const CONTRACT_HEAVY = new Set([
  'SECURITY_SERVICES',
  'FACILITY_MGMT',
  'RETAIL',
  'QSR',
  'LOGISTICS',
  'CONSTRUCTION',
]);
const TRAINEE_ROLE = /trainee|article assistant|teaching assistant|helper|intern/i;

/** Splits `total` by shares with the largest-remainder method; every share gets at least `min`. */
export function apportion(total: number, shares: number[], min = 1): number[] {
  const sum = shares.reduce((a, b) => a + b, 0);
  const base = shares.map(() => min);
  let left = total - min * shares.length;
  if (left <= 0) return base;
  const exact = shares.map((s) => (s / sum) * left);
  const floor = exact.map(Math.floor);
  const out = base.map((b, i) => b + floor[i]);
  left -= floor.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - floor[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < left; k++) out[order[k % order.length][1]]++;
  return out;
}

/** Splits a department's people over its roles: one head, a pyramid below. */
function roleCounts(n: number, roles: number): number[] {
  if (n <= 1) return [1, ...Array(roles - 1).fill(0)];
  const weights = Array.from({ length: roles - 1 }, (_, i) => Math.pow(i + 1, 1.6));
  return [1, ...apportion(n - 1, weights, 0)];
}

/** People generated for an industry at a size (the workspace owner is extra). */
export function plannedHeadcount(def: IndustryDefinition, size: SizeProfile): number {
  return Math.max(def.departments.length + 2, Math.round(def.headcount * size.people));
}

export function planOrg(ctx: WorkspaceContext, t: TableSet): OrgPlan {
  const def = ctx.industry;
  const rng = rngFor(ctx, 'org');
  const w = { workspaceId: ctx.workspaceId };
  const anchorKey = istKey(ctx.anchorAt);
  const windowStartKey = addDays(anchorKey, -ctx.size.days);
  const owner = ctx.ownerUserId;

  // Legal entity and branches
  const legalEntityId = keyId(ctx, 'legal-entity');
  const hq = CITIES[def.cities[0]];
  t.add('hrmsLegalEntity', {
    id: legalEntityId,
    ...w,
    name: def.legalName,
    code: def.code.slice(0, 6),
    country: 'IN',
    state: hq.state,
    address: `${hq.areas[0]}, ${hq.name} ${hq.pin}`,
    isDefault: true,
  });
  const branches: OrgPlan['branches'] = [];
  def.cities.forEach((cityKey, i) => {
    const city = CITIES[cityKey];
    if (!city) throw new Error(`${def.code}: unknown city ${cityKey}`);
    const label = def.branchLabels[i] || `${city.name} Office`;
    const id = keyId(ctx, `branch:${i}`);
    branches.push({ id, label, city });
    t.add('hrmsBranch', {
      id,
      ...w,
      legalEntityId,
      name: label,
      code: `BR${String(i + 1).padStart(2, '0')}`,
      address: `${city.areas[i % city.areas.length]}, ${city.name}`,
      city: city.name,
      state: city.state,
      country: 'IN',
      postalCode: city.pin,
      timezone: TIMEZONE,
      isHeadquarters: i === 0,
    });
  });

  // Grades, categories
  const gradeIds = GRADES.map((g, i) => {
    const id = keyId(ctx, `grade:${g.code}`);
    t.add('hrmsJobGrade', {
      id,
      ...w,
      name: g.name,
      code: g.code,
      rankOrder: GRADES.length - i,
      minSalary: g.min,
      maxSalary: g.max,
      currency: 'INR',
    });
    return id;
  });
  const categoryIds = CATEGORIES.map((c) => {
    const id = keyId(ctx, `category:${c.code}`);
    t.add('hrmsEmployeeCategory', {
      id,
      ...w,
      name: c.name,
      code: c.code,
      color: c.color,
      description: `${c.name} staff`,
    });
    return id;
  });

  // Departments and their people
  const headcount = plannedHeadcount(def, ctx.size);
  const perDept = apportion(
    headcount,
    def.departments.map((d) => d.share),
  );
  const designationIds = new Map<string, string>();
  const employees: PlannedEmployee[] = [];
  const usedNames = new Set<string>();
  const codePrefix = def.name
    .split(/\s+/)
    .map((s) => s[0])
    .join('')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 3);

  const departments: OrgPlan['departments'] = [];
  let index = 0;
  def.departments.forEach((d, di) => {
    const deptId = keyId(ctx, `dept:${d.code}`);
    const counts = roleCounts(perDept[di], d.roles.length);
    const inDept: PlannedEmployee[] = [];
    counts.forEach((n, level) => {
      const role = d.roles[level];
      if (!designationIds.has(role)) {
        const id = keyId(ctx, `designation:${role}`);
        designationIds.set(role, id);
        const gradeIdx = Math.min(
          GRADES.length - 1,
          Math.round((level / Math.max(1, d.roles.length - 1)) * 4) + (level === 0 ? 0 : 1),
        );
        t.add('hrmsDesignation', {
          id,
          ...w,
          name: role,
          code: role
            .replace(/[^A-Za-z]/g, '')
            .slice(0, 8)
            .toUpperCase(),
          departmentId: deptId,
          jobGradeId: gradeIds[gradeIdx],
          level: level + 1,
        });
      }
      for (let k = 0; k < n; k++) {
        const r = rng.fork(`emp:${index}`);
        const branchIndex =
          level === 0 || branches.length === 1
            ? 0
            : r.weighted(
                branches.map(
                  (_, bi) => [bi, bi === 0 ? 0.45 : 0.55 / (branches.length - 1)] as const,
                ),
              );
        const city = branches[branchIndex].city;
        const female = /nurs/i.test(d.name) ? r.chance(0.85) : r.chance(0.38);
        const gender: 'M' | 'F' = female ? 'F' : 'M';
        let first = '';
        let last = '';
        for (let attempt = 0; attempt < 12; attempt++) {
          first = r.pick(FIRST_NAMES[gender][city.region]);
          last = r.pick(
            SURNAMES[
              r.chance(0.8) ? city.region : r.pick(['NORTH', 'WEST', 'SOUTH', 'EAST'] as const)
            ],
          );
          if (!usedNames.has(`${first} ${last}`)) break;
        }
        usedNames.add(`${first} ${last}`);

        const isHead = level === 0;
        const newJoiner = !isHead && r.chance(def.newJoinerRate);
        const joinKey = newJoiner
          ? addDays(anchorKey, -r.int(4, Math.max(5, ctx.size.days - 3)))
          : addDays(windowStartKey, -(isHead ? r.int(700, 3600) : r.int(30, 2900)));
        let exitKey: string | null = null;
        if (!isHead && level > 1 && r.chance(def.attritionRate)) {
          const earliest =
            joinKey > windowStartKey ? addDays(joinKey, 25) : addDays(windowStartKey, 7);
          const candidate = addDays(windowStartKey, r.int(7, Math.max(8, ctx.size.days - 4)));
          exitKey = candidate > earliest ? candidate : null;
          if (exitKey && exitKey >= anchorKey) exitKey = null;
        }
        const trainee = TRAINEE_ROLE.test(role);
        const employmentType = trainee
          ? 'INTERN'
          : CONTRACT_HEAVY.has(def.code) && level >= d.roles.length - 2 && r.chance(0.3)
            ? 'CONTRACT'
            : 'FULL_TIME';
        const onProbation = !exitKey && joinKey > addDays(anchorKey, -180) && !isHead;
        const status = exitKey
          ? r.chance(0.82)
            ? 'RESIGNED'
            : 'TERMINATED'
          : onProbation
            ? 'PROBATION'
            : 'ACTIVE';
        const hrDept = /hr|people|admin/i.test(d.name);
        const roleKey = isHead
          ? hrDept
            ? 'HR_MANAGER'
            : 'DEPARTMENT_HEAD'
          : level === 1
            ? hrDept
              ? 'HR_EXECUTIVE'
              : 'MANAGER'
            : hrDept && level === 2
              ? 'HR_EXECUTIVE'
              : 'MEMBER';
        const chronicLate = r.chance(0.1);
        const e: PlannedEmployee = {
          index,
          userId: keyId(ctx, `user:${index}`),
          employeeId: keyId(ctx, `employee:${index}`),
          membershipId: keyId(ctx, `member:${index}`),
          code: `${codePrefix}-${String(index + 2).padStart(4, '0')}`,
          fullName: `${first} ${last}`,
          firstName: first,
          lastName: last,
          gender,
          departmentIndex: di,
          departmentId: deptId,
          departmentName: d.name,
          designation: role,
          designationId: designationIds.get(role)!,
          level,
          branchIndex,
          branchId: branches[branchIndex].id,
          teamId: null,
          workMode: d.workMode,
          shiftCodes: d.shifts,
          personalOff: null,
          managerUserId: owner,
          managerEmployeeId: ctx.ownerEmployeeId,
          joinKey,
          exitKey,
          status,
          employmentType,
          roleKey,
          traits: {
            late: chronicLate ? r.around(2.6, 0.6, 1.5, 4) : r.around(0.9, 0.6, 0.1, 2),
            absent: r.chance(0.08) ? r.around(2.2, 0.5, 1.4, 3.2) : r.around(0.9, 0.5, 0.2, 1.8),
            overtime: (level <= 1 ? 1.4 : 1) * r.around(1, 0.6, 0.2, 2.2),
            wfh: r.around(1, 0.5, 0.2, 1.8),
          },
        };
        inDept.push(e);
        employees.push(e);
        index++;
      }
    });
    // Reporting lines: each person reports to someone one level up in the same department
    for (const e of inDept) {
      if (e.level === 0) continue;
      const above = inDept.filter((x) => x.level === e.level - 1 && !x.exitKey);
      const pool = above.length ? above : inDept.filter((x) => x.level < e.level);
      const m = pool[e.index % pool.length];
      e.managerUserId = m.userId;
      e.managerEmployeeId = m.employeeId;
    }
    const head = inDept[0];
    departments.push({ id: deptId, def: d, headUserId: head.userId });
  });

  // Users first (departments reference their heads)
  for (const e of employees) {
    t.add('user', {
      id: e.userId,
      displayName: e.fullName,
      status: 'ACTIVE',
      accountType: 'INTERNAL',
      timezone: TIMEZONE,
      locale: 'en',
      timeFormat: '12H',
      onboardingCompletedAt: istAt(e.joinKey, '10:00'),
      lastActiveAt: e.exitKey
        ? istAt(e.exitKey, '18:00')
        : istAt(addDays(anchorKey, -(e.index % 3)), '18:30'),
      createdAt: istAt(e.joinKey < windowStartKey ? windowStartKey : e.joinKey, '09:00'),
    });
  }
  departments.forEach(({ id, def: d, headUserId }) => {
    t.add('department', {
      id,
      ...w,
      name: d.name,
      code: d.code,
      color: d.color,
      description: `${d.name} — ${def.name}`,
      managerId: headUserId,
      createdBy: owner,
    });
  });

  // Teams: one per department and branch with at least four people
  const groups = new Map<string, PlannedEmployee[]>();
  for (const e of employees) {
    const k = `${e.departmentIndex}:${e.branchIndex}`;
    groups.set(k, [...(groups.get(k) || []), e]);
  }
  for (const [k, members] of groups) {
    if (members.length < 4 || (branches.length === 1 && members.length < 8)) continue;
    const [di, bi] = k.split(':').map(Number);
    const d = def.departments[di];
    const teamId = keyId(ctx, `team:${k}`);
    const lead = members.filter((m) => !m.exitKey).sort((a, b) => a.level - b.level)[0];
    t.add('hrmsTeam', {
      id: teamId,
      ...w,
      name: `${d.name} · ${branches[bi].label}`,
      code: `${d.code}-${bi + 1}`,
      departmentId: departments[di].id,
      branchId: branches[bi].id,
    });
    if (lead) t.patch({ model: 'hrmsTeam', id: teamId, data: { leadEmployeeId: lead.employeeId } });
    for (const m of members) m.teamId = teamId;
  }
  branches.forEach((b, bi) => {
    const head = employees
      .filter((e) => e.branchIndex === bi && !e.exitKey)
      .sort((a, b2) => a.level - b2.level)[0];
    if (head) t.patch({ model: 'hrmsBranch', id: b.id, data: { headEmployeeId: head.employeeId } });
  });

  // Memberships, employees, department members, module seats
  const role = (key: string) => ctx.roleIds[key] || ctx.roleIds.MEMBER;
  for (const e of employees) {
    const joinedAt = istAt(e.joinKey, '09:30');
    const exitAt = e.exitKey ? istAt(e.exitKey, '18:00') : null;
    t.add('workspaceMembership', {
      id: e.membershipId,
      ...w,
      userId: e.userId,
      roleId: role(e.roleKey),
      status: exitAt ? 'DEACTIVATED' : 'ACTIVE',
      memberType: e.level <= 1 ? 'MANAGER' : 'EMPLOYEE',
      invitedBy: owner,
      departmentId: e.departmentId,
      designation: e.designation,
      reportingManagerId: e.managerUserId,
      employmentType: e.employmentType,
      employeeCode: e.code,
      joinedAt,
      deactivatedAt: exitAt,
      lastActiveAt: exitAt || istAt(addDays(anchorKey, -(e.index % 3)), '18:30'),
    });
  }
  const categoryFor = (e: PlannedEmployee) =>
    e.employmentType === 'INTERN'
      ? categoryIds[3]
      : e.employmentType === 'CONTRACT'
        ? categoryIds[1]
        : e.status === 'PROBATION'
          ? categoryIds[2]
          : categoryIds[0];
  const gradeFor = (e: PlannedEmployee) => {
    const roles = def.departments[e.departmentIndex].roles.length;
    return gradeIds[
      Math.min(
        GRADES.length - 1,
        Math.round((e.level / Math.max(1, roles - 1)) * 4) + (e.level === 0 ? 0 : 1),
      )
    ];
  };
  const bloodGroups = ['A+', 'B+', 'O+', 'AB+', 'A-', 'O-', 'B-'];
  for (const e of employees) {
    const r = rngFor(ctx, `profile:${e.index}`);
    const dobYear =
      Number(anchorKey.slice(0, 4)) -
      (e.level === 0 ? r.int(40, 56) : e.level === 1 ? r.int(32, 45) : r.int(21, 38));
    t.add('employee', {
      id: e.employeeId,
      ...w,
      userId: e.userId,
      membershipId: e.membershipId,
      employeeCode: e.code,
      fullName: e.fullName,
      firstName: e.firstName,
      lastName: e.lastName,
      departmentId: e.departmentId,
      designation: e.designation,
      designationId: e.designationId,
      jobGradeId: gradeFor(e),
      branchId: e.branchId,
      legalEntityId,
      teamId: e.teamId,
      categoryId: categoryFor(e),
      reportingManagerId: e.managerUserId,
      primaryManagerEmployeeId: e.managerEmployeeId,
      employmentType: e.employmentType,
      workMode: e.workMode === 'FIELD' ? 'FIELD' : e.workMode,
      workLocation: branches[e.branchIndex].label,
      joiningDate: dateKeyToUtcDate(e.joinKey),
      probationEndDate: dateKeyToUtcDate(addDays(e.joinKey, 180)),
      confirmationDate: e.status === 'PROBATION' ? null : dateKeyToUtcDate(addDays(e.joinKey, 180)),
      exitDate: e.exitKey ? dateKeyToUtcDate(e.exitKey) : null,
      exitReason: e.exitKey
        ? e.status === 'RESIGNED'
          ? r.pick(['Better opportunity', 'Higher studies', 'Relocation', 'Personal reasons'])
          : 'Performance'
        : null,
      status: e.status,
      tags: ['demo'],
      personalInfo: {
        gender: e.gender === 'F' ? 'FEMALE' : 'MALE',
        dateOfBirth: `${dobYear}-${String(r.int(1, 12)).padStart(2, '0')}-${String(r.int(1, 28)).padStart(2, '0')}`,
        bloodGroup: r.pick(bloodGroups),
        maritalStatus: r.chance(0.55) ? 'MARRIED' : 'SINGLE',
        nationality: 'Indian',
      },
      qualifications: [
        {
          degree:
            e.level <= 1
              ? r.pick(['MBA', 'M.Tech', 'MBBS, MD', 'CA', 'M.Com', 'MSc'])
              : r.pick([
                  'B.Com',
                  'B.Tech',
                  'BSc',
                  'Diploma',
                  'BA',
                  'ITI',
                  'B.Pharm',
                  'GNM Nursing',
                ]),
          year: dobYear + 22,
        },
      ],
      createdAt: istAt(e.joinKey < windowStartKey ? windowStartKey : e.joinKey, '09:00'),
    });
    t.add('departmentMember', {
      id: keyId(ctx, `dept-member:${e.index}`),
      departmentId: e.departmentId,
      userId: e.userId,
      departmentRole: e.level === 0 ? 'HEAD' : 'MEMBER',
      addedBy: owner,
    });
    if (!e.exitKey) {
      for (const code of MODULE_CODES) {
        t.add('moduleSeatAssignment', {
          id: keyId(ctx, `seat:${code}:${e.index}`),
          ...w,
          moduleCode: code,
          userId: e.userId,
          assignedBy: owner,
        });
      }
    }
  }
  t.add('workingCalendar', {
    id: keyId(ctx, 'working-calendar'),
    ...w,
    dailyCapacityMinutes: 480,
    workingDays: JSON.stringify(
      ([1, 2, 3, 4, 5, 6, 7] as IsoDay[]).filter((d) => !def.weeklyOff.includes(d)),
    ),
    timezone: TIMEZONE,
  });

  // Shifts (with version 1 snapshots), holiday calendars, work locations
  const shifts = new Map<string, ShiftRef>();
  def.shifts.forEach((s, i) => {
    const id = keyId(ctx, `shift:${s.code}`);
    const weeklyOff = s.weeklyOff ?? def.weeklyOff;
    shifts.set(s.code, { def: s, id, weeklyOff });
    const workMinutes = Math.max(
      240,
      ((): number => {
        let m =
          Number(s.end.slice(0, 2)) * 60 +
          Number(s.end.slice(3)) -
          (Number(s.start.slice(0, 2)) * 60 + Number(s.start.slice(3)));
        if (m <= 0) m += 1440;
        return m - s.breakMinutes;
      })(),
    );
    const row = t.add('hrmsShiftDefinition', {
      id,
      ...w,
      name: s.name,
      code: s.code,
      description: `${s.name} (${s.start}–${s.end})`,
      shiftType: s.overnight ? 'OVERNIGHT' : 'FIXED',
      startTime: s.start,
      endTime: s.end,
      isOvernight: Boolean(s.overnight),
      breakMinutes: s.breakMinutes,
      graceMinutes: 15,
      minWorkMinutes: workMinutes,
      halfDayMinutes: Math.round(workMinutes / 2),
      overtimeThresholdMinutes: workMinutes,
      weeklyOffDays: weeklyOff,
      timezone: TIMEZONE,
      color: s.color,
      isDefault: i === 0,
      effectiveFrom: dateKeyToUtcDate(addDays(windowStartKey, -400)),
      updatedById: owner,
    });
    t.add('hrmsShiftDefinitionVersion', {
      id: keyId(ctx, `shift-version:${s.code}`),
      ...w,
      shiftId: id,
      version: 1,
      snapshot: { ...row, id: undefined, workspaceId: undefined } as object,
      changeReason: 'Initial shift setup',
      createdById: owner,
    });
  });

  const holidays = new Map<string, string>();
  const years = new Set([
    Number(windowStartKey.slice(0, 4)),
    Number(anchorKey.slice(0, 4)),
    Number(anchorKey.slice(0, 4)) + 1,
  ]);
  for (const year of years) {
    const calendarId = keyId(ctx, `holiday-calendar:${year}`);
    t.add('hrmsHolidayCalendar', {
      id: calendarId,
      ...w,
      name: `${def.name} Holidays ${year}`,
      description: 'National, festival and company holidays',
      year,
      scopeType: 'WORKSPACE',
      weeklyOffDays: def.weeklyOff,
      timezone: TIMEZONE,
      isDefault: true,
    });
    for (const h of holidaysForYear(year, def.companyHolidays)) {
      t.add('hrmsHoliday', {
        id: keyId(ctx, `holiday:${h.date}`),
        ...w,
        calendarId,
        name: h.name,
        date: dateKeyToUtcDate(h.date),
        holidayType:
          h.type === 'COMPANY' ? 'COMPANY' : h.type === 'NATIONAL' ? 'PUBLIC' : 'FESTIVAL',
        isPaid: true,
        isOptional: Boolean(h.optional),
        recurringYearly: h.type === 'NATIONAL',
      });
      if (!h.optional) holidays.set(h.date, h.name);
    }
  }

  const locations: OrgPlan['locations'] = branches.map((b, bi) => {
    const id = keyId(ctx, `location:${bi}`);
    const jitter = rngFor(ctx, `loc:${bi}`);
    const lat = b.city.lat + jitter.around(0, 0.03);
    const lng = b.city.lng + jitter.around(0, 0.03);
    t.add('workspaceLocation', {
      id,
      ...w,
      name: b.label,
      kind: bi === 0 ? 'HEAD_OFFICE' : 'BRANCH',
      address: `${b.city.areas[bi % b.city.areas.length]}, ${b.city.name}, ${b.city.state} ${b.city.pin}`,
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lng.toFixed(6)),
      defaultRadiusMeters: 200,
      geofenceEnabled: true,
      createdById: owner,
      referenceCode: `LOC-${bi + 1}`,
    });
    return { id, name: b.label, branchIndex: bi };
  });

  // 24×7 rosters with no common weekly off: everyone gets a fixed personal day off
  for (const e of employees) {
    const primary = shifts.get(e.shiftCodes[e.index % e.shiftCodes.length])!;
    if (!primary.weeklyOff.length) e.personalOff = ((e.index % 7) + 1) as IsoDay;
  }

  return {
    anchorKey,
    windowStartKey,
    employees,
    departments,
    branches,
    shifts,
    holidays,
    locations,
  };
}
