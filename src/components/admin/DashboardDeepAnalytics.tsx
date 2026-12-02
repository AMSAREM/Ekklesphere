import React, { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart as RechartsPieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  Search,
  ArrowUpRight,
  Users,
  Building2,
  HeartHandshake,
  Calendar,
  Settings,
  Plus,
  UserPlus,
  History,
  Edit3,
  Power,
  Trash2,
  ClipboardList,
  ShieldCheck,
  Phone,
  X,
  QrCode,
} from 'lucide-react';
import { DashboardAnalyticsResult } from '../../utils/dashboardAnalytics';
import { ChurchGroupCategory, ChurchGroupCategoryDefinition } from '../../types/ekklesphere';
import { SettingsGroupIntent } from '../../utils/settingsConnections';
import { getAllGroupCategories, getGroupCategoryMeta } from '../../shared/groupCategories';
import type { DirectoryStatusFilter } from '../../shared/memberStatus';

export type AnalyticsLens = 'all' | 'departments' | 'ministries' | 'demographics' | 'services';

interface DashboardDeepAnalyticsProps {
  analytics: DashboardAnalyticsResult;
  theme: 'light' | 'dark';
  activeLens: AnalyticsLens;
  onChangeLens: (lens: AnalyticsLens) => void;
  onInspectDepartment: (departmentName: string) => void;
  onInspectGroup: (groupName: string) => void;
  onInspectBirthMonthGroup?: (birthMonthGroupName: string) => void;
  onInspectStatus?: (status: DirectoryStatusFilter) => void;
  onSelectService: (serviceId: string) => void;
  onOpenSettings: (groupIntent?: SettingsGroupIntent) => void;
  onAddMember: () => void;
  onAddService: () => void;
  onOpenServiceHistory?: () => void;
  onOpenServiceRegister?: (serviceId: string) => void;
  onOpenServiceQr?: (serviceId: string) => void;
  onToggleServiceStatus?: (serviceId: string, nextStatus: 'live' | 'closed') => void;
  onEditService?: (serviceId: string) => void;
  onDeleteService?: (serviceId: string) => void;
  externalFilterQuery?: string;
  externalCategoryFilter?: 'all' | ChurchGroupCategory;
  externalFilterNonce?: number;
  customGroupCategories?: ChurchGroupCategoryDefinition[];
}

const BINARY_STATUS_LABELS: Record<'live' | 'closed', { label: string; colorClass: string; dotClass: string }> = {
  live: {
    label: 'Live',
    colorClass: 'text-emerald-600 dark:text-emerald-400',
    dotClass: 'bg-emerald-500',
  },
  closed: {
    label: 'Closed',
    colorClass: 'text-[#666A86] dark:text-[#A9ACC8]',
    dotClass: 'bg-slate-400 dark:bg-slate-500',
  },
};

export const DashboardDeepAnalytics: React.FC<DashboardDeepAnalyticsProps> = React.memo(({
  analytics,
  theme,
  activeLens,
  onChangeLens,
  onInspectDepartment,
  onInspectGroup,
  onInspectBirthMonthGroup,
  onInspectStatus,
  onSelectService,
  onOpenSettings,
  onAddMember,
  onAddService,
  onOpenServiceHistory,
  onOpenServiceRegister,
  onOpenServiceQr,
  onToggleServiceStatus,
  onEditService,
  onDeleteService,
  externalFilterQuery,
  externalCategoryFilter,
  externalFilterNonce,
  customGroupCategories,
}) => {
  const [filterQuery, setFilterQuery] = useState('');
  const [groupCategoryFilter, setGroupCategoryFilter] = useState<'all' | ChurchGroupCategory>('all');
  const [ministryViewMode, setMinistryViewMode] = useState<'groups' | 'leaders'>('groups');
  const [deptSortKey, setDeptSortKey] = useState<'members' | 'turnout'>('members');
  const [confirmDeleteSvcId, setConfirmDeleteSvcId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeleteSvcId) return;
    const t = window.setTimeout(() => setConfirmDeleteSvcId(null), 5000);
    return () => window.clearTimeout(t);
  }, [confirmDeleteSvcId]);

  const allCategories = useMemo(
    () => getAllGroupCategories(customGroupCategories, analytics.groups),
    [customGroupCategories, analytics.groups]
  );

  const customCategoriesCount = Math.max(
    0,
    analytics.groupCounts.total -
      analytics.groupCounts.ministries -
      analytics.groupCounts.fellowships -
      analytics.groupCounts.cellGroups
  );

  useEffect(() => {
    if (!externalFilterNonce) return;
    if (externalFilterQuery !== undefined) {
      setFilterQuery(externalFilterQuery);
    }
    if (externalCategoryFilter !== undefined) {
      setGroupCategoryFilter(externalCategoryFilter);
    }
    setMinistryViewMode('groups');
  }, [externalFilterNonce, externalFilterQuery, externalCategoryFilter]);

  const queryLower = filterQuery.trim().toLowerCase();

  const filteredDepartments = useMemo(() => {
    const base = analytics.departments.filter((d) => {
      if (!queryLower) return true;
      return (
        d.name.toLowerCase().includes(queryLower) ||
        (d.leaderName && d.leaderName.toLowerCase().includes(queryLower)) ||
        (d.assistantLeader && d.assistantLeader.toLowerCase().includes(queryLower))
      );
    });
    return [...base].sort((a, b) =>
      deptSortKey === 'turnout'
        ? b.turnoutPct - a.turnoutPct || b.totalMembers - a.totalMembers
        : b.totalMembers - a.totalMembers || b.turnoutPct - a.turnoutPct
    );
  }, [analytics.departments, queryLower, deptSortKey]);

  const topDepartmentChartData = useMemo(
    () =>
      filteredDepartments.slice(0, 8).map((d) => ({
        name: d.name.length > 18 ? `${d.name.slice(0, 16)}…` : d.name,
        fullName: d.name,
        leaderName: d.leaderName || 'Unassigned',
        present: d.presentCount,
        absent: d.absentCount,
        total: d.totalMembers,
        turnoutPct: d.turnoutPct,
      })),
    [filteredDepartments]
  );

  const filteredGroups = useMemo(() => {
    return analytics.groups.filter((g) => {
      if (groupCategoryFilter !== 'all' && g.category !== groupCategoryFilter) {
        return false;
      }
      if (!queryLower) return true;
      return (
        g.name.toLowerCase().includes(queryLower) ||
        g.leaderName.toLowerCase().includes(queryLower) ||
        (g.assistantLeader && g.assistantLeader.toLowerCase().includes(queryLower)) ||
        (g.meetingDay && g.meetingDay.toLowerCase().includes(queryLower)) ||
        (g.meetingLocation && g.meetingLocation.toLowerCase().includes(queryLower))
      );
    });
  }, [analytics.groups, groupCategoryFilter, queryLower]);

  const topGroupsChartData = useMemo(
    () =>
      filteredGroups
        .filter((g) => g.totalMembers > 0 || filteredGroups.length <= 6)
        .slice(0, 8)
        .map((g) => ({
          name: g.name.length > 18 ? `${g.name.slice(0, 16)}…` : g.name,
          fullName: g.name,
          leaderName: g.isConfiguredInDb ? g.leaderName : 'Unconfigured',
          present: g.presentCount,
          absent: g.absentCount,
          total: g.totalMembers,
          turnoutPct: g.turnoutPct,
        })),
    [filteredGroups]
  );

  const filteredLeaders = useMemo(() => {
    if (!queryLower) return analytics.leadership.leaders;
    return analytics.leadership.leaders.filter(
      (leader) =>
        leader.leaderName.toLowerCase().includes(queryLower) ||
        leader.groups.some((g) => g.name.toLowerCase().includes(queryLower))
    );
  }, [analytics.leadership.leaders, queryLower]);

  const unconfiguredRosterGroups = useMemo(
    () => analytics.groups.filter((g) => !g.isConfiguredInDb),
    [analytics.groups]
  );

  const filteredServices = useMemo(() => {
    if (!queryLower) return analytics.serviceComparisons;
    return analytics.serviceComparisons.filter(
      (s) =>
        s.name.toLowerCase().includes(queryLower) ||
        (s.date && s.date.toLowerCase().includes(queryLower))
    );
  }, [analytics.serviceComparisons, queryLower]);

  const axisTickColor = theme === 'dark' ? '#A9ACC8' : '#666A86';
  const gridStrokeColor = theme === 'dark' ? '#2D2D55' : '#E9EBF5';

  const lensOptions: Array<{ id: AnalyticsLens; label: string }> = [
    { id: 'all', label: 'All Insights' },
    { id: 'departments', label: 'Departments' },
    { id: 'ministries', label: 'Ministries & Leadership' },
    { id: 'demographics', label: 'Demographics & Health' },
    { id: 'services', label: 'Services' },
  ];

  return (
    <section
      aria-label="In-Depth Congregation and Service Analytics"
      className="bg-white dark:bg-[#1D1D3D] rounded-3xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 sm:p-6 space-y-6"
    >
      {/* Top Analytics Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] tracking-tight">
            Congregation &amp; Ministry Analytics
          </h2>
          <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-1 tabular-nums">
            <span>Active: {analytics.activeService.name}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{analytics.membership.totalMembers} members</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{analytics.namedDepartmentsCount} departments</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{analytics.leadership.distinctLeadersCount} assigned leaders</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{analytics.leadership.leadershipCoveragePct}% structure coverage</span>
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          {/* Search filter */}
          <div className="relative w-full sm:w-auto sm:min-w-[215px] min-w-0">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#666A86] dark:text-[#A9ACC8]" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter groups, leaders, services..."
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] placeholder-[#666A86] dark:placeholder-[#A9ACC8] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
            />
            {filterQuery && (
              <button
                type="button"
                onClick={() => setFilterQuery('')}
                aria-label="Clear analytics filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666A86] hover:text-[#1D1B3A] dark:hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Segmented Lens Switcher */}
          <div
            role="tablist"
            aria-label="Analytics lens"
            className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] overflow-x-auto"
          >
            {lensOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={activeLens === opt.id}
                onClick={() => onChangeLens(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeLens === opt.id
                    ? 'bg-white dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#F2F2FA] shadow-xs'
                    : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Congregational Structure & Leadership Coverage Hairline Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E9EBF5] dark:divide-[#2D2D55] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] tabular-nums">
        <div className="p-3.5 sm:px-4">
          <span className="text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] block">
            Configured Structure
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="font-mono text-xl font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              {analytics.leadership.activeGroupsCount}/{analytics.leadership.configuredGroupsCount}
            </span>
            <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
              active units
            </span>
          </div>
          <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5 block">
            {analytics.groupCounts.ministries} min · {analytics.groupCounts.fellowships} fel · {analytics.groupCounts.cellGroups} cells
            {customCategoriesCount > 0 ? ` · ${customCategoriesCount} custom` : ''}
          </span>
        </div>

        <div className="p-3.5 sm:px-4">
          <span className="text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] block">
            Leadership Coverage
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="font-mono text-xl font-bold text-[#6D5CF2] dark:text-[#9D90FF]">
              {analytics.leadership.leadershipCoveragePct}%
            </span>
            <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
              of congregation
            </span>
          </div>
          <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5 block">
            {analytics.leadership.membersUnderConfiguredLeadershipCount}/{analytics.membership.totalMembers} under assigned lead
          </span>
        </div>

        <div className="p-3.5 sm:px-4">
          <span className="text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] block">
            Active Pastoral Leaders
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="font-mono text-xl font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
              {analytics.leadership.distinctLeadersCount}
            </span>
            <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
              {analytics.leadership.coLedGroupsCount} with co-lead
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onChangeLens('ministries');
              setMinistryViewMode('leaders');
            }}
            className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline mt-0.5 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Inspect leader accountability</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>

        <div className="p-3.5 sm:px-4 flex flex-col justify-between">
          <div>
            <span className="text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] block">
              Structure Gaps
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className={`font-mono text-xl font-bold ${
                  analytics.leadership.groupsMissingLeaderCount > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {analytics.leadership.groupsMissingLeaderCount}
              </span>
              <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                {analytics.leadership.unconfiguredGroupsCount} unconfigured
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenSettings()}
            className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline mt-0.5 inline-flex items-center gap-1 self-start cursor-pointer"
          >
            <Settings className="w-3 h-3" />
            <span>Manage Structure &amp; Leadership</span>
          </button>
        </div>
      </div>

      {/* SECTION 1: DEPARTMENTS BREAKDOWN & LIVE TURNOUT */}
      {(activeLens === 'all' || activeLens === 'departments') && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#6D5CF2] shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Department Roster &amp; Active Service Turnout
                </h3>
                <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                  Headcount, assigned ministry leadership, attendance rate for {analytics.activeService.name}, and repeat absences by department.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
                <button
                  type="button"
                  onClick={() => setDeptSortKey('members')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                    deptSortKey === 'members'
                      ? 'bg-white dark:bg-[#2A2A55] text-[#1D1B3A] dark:text-white shadow-xs'
                      : 'text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  Sort by Size
                </button>
                <button
                  type="button"
                  onClick={() => setDeptSortKey('turnout')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                    deptSortKey === 'turnout'
                      ? 'bg-white dark:bg-[#2A2A55] text-[#1D1B3A] dark:text-white shadow-xs'
                      : 'text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  Sort by Turnout %
                </button>
              </div>
              <button
                type="button"
                onClick={() => onOpenSettings()}
                className="px-3 py-1.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5 text-[#6D5CF2]" />
                <span>Manage Departments</span>
              </button>
            </div>
          </div>

          {filteredDepartments.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-dashed border-[#E9EBF5] dark:border-[#2D2D55]">
              <p className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                No department records match your current view
              </p>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-1 mb-3">
                Enroll or import members with department assignments to unlock departmental analytics.
              </p>
              <button
                type="button"
                onClick={onAddMember}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add Member</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Left: Recharts Stacked Present vs Absent Chart */}
              <div className="xl:col-span-5 bg-[#F8F9FD] dark:bg-[#14142E] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Top Departments — Present vs Unarrived
                  </span>
                  <div className="flex items-center gap-3 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#4FBF98]" />
                      Present
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#CBD5E1] dark:bg-[#3A3A6A]" />
                      Absent
                    </span>
                  </div>
                </div>
                <div className="h-[270px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topDepartmentChartData}
                      layout="vertical"
                      margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={gridStrokeColor} />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: axisTickColor }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={118}
                        tick={{ fontSize: 11, fill: axisTickColor }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: theme === 'dark' ? 'rgba(255,255,255,0.04)' : 'rgba(109,92,242,0.05)' }}
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const row = payload[0]?.payload;
                          return (
                            <div className="bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-xl p-3 shadow-lg text-xs tabular-nums">
                              <p className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-0.5">
                                {row.fullName}
                              </p>
                              <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mb-1">
                                Lead: {row.leaderName}
                              </p>
                              <p className="text-emerald-600 dark:text-emerald-400">
                                Present: {row.present} ({row.turnoutPct}%)
                              </p>
                              <p className="text-[#666A86] dark:text-[#A9ACC8]">
                                Absent: {row.absent} · Total: {row.total}
                              </p>
                            </div>
                          );
                        }}
                      />
                      <Bar dataKey="present" stackId="dept" fill="#4FBF98" radius={[0, 0, 0, 0]} />
                      <Bar
                        dataKey="absent"
                        stackId="dept"
                        fill={theme === 'dark' ? '#343463' : '#DCE0F0'}
                        radius={[0, 4, 4, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Right: High-Density Department Matrix Table */}
              <div className="xl:col-span-7 overflow-x-auto rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#F6F7FC] dark:bg-[#14142E] border-b border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]">
                    <tr>
                      <th className="py-2.5 px-3.5 font-semibold">Department</th>
                      <th className="py-2.5 px-3 font-semibold">Ministry Lead</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Members</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Present</th>
                      <th className="py-2.5 px-3 font-semibold min-w-[110px]">Turnout</th>
                      <th className="py-2.5 px-3 font-semibold text-right">At-Risk</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right">Structure</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55] tabular-nums">
                    {filteredDepartments.map((dept) => {
                      const isGeneral =
                        dept.name.toLowerCase() === 'general' ||
                        dept.name.toLowerCase() === 'general congregation';
                      return (
                        <tr
                          key={dept.name}
                          onClick={() => onInspectDepartment(dept.name)}
                          className="hover:bg-[#F8F9FD] dark:hover:bg-white/[0.03] transition-colors cursor-pointer group"
                          title={`View ${dept.name} members in directory`}
                        >
                          <td className="py-2.5 px-3.5 font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                            <span className="inline-flex items-center gap-1 group-hover:text-[#6D5CF2] dark:group-hover:text-[#9D90FF]">
                              <span className="truncate max-w-[165px]">{dept.name}</span>
                              <ArrowUpRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                            </span>
                            {dept.meetingDay && (
                              <span className="block text-[10px] font-normal text-[#666A86] dark:text-[#A9ACC8]">
                                {dept.meetingDay}
                                {dept.meetingTime ? ` · ${dept.meetingTime}` : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {dept.leaderName ? (
                              <div className="min-w-0">
                                <span className="font-medium text-[#1D1B3A] dark:text-[#F2F2FA] truncate block max-w-[130px]">
                                  {dept.leaderName}
                                </span>
                                {dept.assistantLeader && (
                                  <span className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] truncate block max-w-[130px]">
                                    Co: {dept.assistantLeader}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                                {isGeneral ? 'All Elders' : 'Unassigned'}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {dept.totalMembers}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                            {dept.presentCount}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-1.5 rounded-full bg-[#EFEDFF] dark:bg-[#2A2A55] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#4FBF98]"
                                  style={{ width: `${dept.turnoutPct}%` }}
                                />
                              </div>
                              <span className="font-mono text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] w-8 text-right">
                                {dept.turnoutPct}%
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            <span
                              className={
                                dept.atRiskCount > 0
                                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                                  : 'text-[#666A86] dark:text-[#A9ACC8]'
                              }
                            >
                              {dept.atRiskCount}
                            </span>
                          </td>
                          <td
                            className="py-2.5 px-3.5 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isGeneral ? (
                              <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                                Base
                              </span>
                            ) : dept.isConfiguredInDb && dept.groupId ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenSettings({ mode: 'edit', groupId: dept.groupId })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Edit3 className="w-3 h-3 text-[#6D5CF2]" />
                                <span>Edit Lead</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenSettings({
                                    mode: 'create',
                                    prefillName: dept.name,
                                    prefillCategory: 'ministry',
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#EFEDFF] dark:bg-[#2A2A55] text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Assign Lead</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: MINISTRIES, FELLOWSHIPS, HOME CELL GROUPS & LEADERSHIP ACCOUNTABILITY */}
      {(activeLens === 'all' || activeLens === 'ministries') && (
        <div
          className={`space-y-4 ${
            activeLens === 'all' ? 'pt-6 border-t border-[#E9EBF5] dark:border-[#2D2D55]' : ''
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <HeartHandshake className="w-4 h-4 text-[#6D5CF2] shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Ministries, Fellowships &amp; Leadership Accountability
                </h3>
                <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                  Active ministries ({analytics.groupCounts.ministries}), fellowships ({analytics.groupCounts.fellowships}), cells ({analytics.groupCounts.cellGroups}){customCategoriesCount > 0 ? `, and custom groups (${customCategoriesCount})` : ''} connected to pastoral leadership.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
                <button
                  type="button"
                  onClick={() => setMinistryViewMode('groups')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    ministryViewMode === 'groups'
                      ? 'bg-white dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-white shadow-xs'
                      : 'text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  Groups &amp; Turnout ({filteredGroups.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMinistryViewMode('leaders')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                    ministryViewMode === 'leaders'
                      ? 'bg-white dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-white shadow-xs'
                      : 'text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>Leadership ({filteredLeaders.length})</span>
                </button>
              </div>

              {ministryViewMode === 'groups' && (
                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] overflow-x-auto max-w-full scrollbar-none">
                  {[
                    { id: 'all' as const, label: `All (${analytics.groupCounts.total})` },
                    ...allCategories.map((cat) => ({
                      id: cat.id,
                      label: `${cat.pluralLabel || cat.label} (${analytics.groupCounts.byCategory?.[cat.id] ?? 0})`,
                    })),
                  ].map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setGroupCategoryFilter(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        groupCategoryFilter === cat.id
                          ? 'bg-white dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-white shadow-xs'
                          : 'text-[#666A86] dark:text-[#A9ACC8]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => onOpenSettings()}
                className="px-3 py-1.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5 text-[#6D5CF2]" />
                <span>Manage Groups</span>
              </button>
            </div>
          </div>

          {/* Inline Callout for Roster Groups Missing Leadership Config */}
          {unconfiguredRosterGroups.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-[#F8F9FD] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="text-xs">
                <span className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA] block">
                  {unconfiguredRosterGroups.length} roster group{unconfiguredRosterGroups.length === 1 ? '' : 's'} discovered without assigned leadership
                </span>
                <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                  Assign a leader and schedule so pastoral follow-ups, analytics rollups, and broadcasts route automatically.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {unconfiguredRosterGroups.slice(0, 3).map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() =>
                      onOpenSettings({
                        mode: 'create',
                        prefillName: grp.name,
                        prefillCategory: grp.category,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] text-[11px] font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Configure {grp.name} ({grp.totalMembers})</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {ministryViewMode === 'leaders' ? (
            filteredLeaders.length === 0 ? (
              <div className="py-10 px-4 text-center rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-dashed border-[#E9EBF5] dark:border-[#2D2D55]">
                <p className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  No pastoral group leaders assigned yet
                </p>
                <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-1 mb-3">
                  Assign leaders to your ministries, fellowships, and home cells in System Settings to track coverage and attendance accountability.
                </p>
                <button
                  type="button"
                  onClick={() => onOpenSettings({ mode: 'create', prefillCategory: 'ministry' })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Assign Ministry Leader</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#F6F7FC] dark:bg-[#14142E] border-b border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]">
                    <tr>
                      <th className="py-2.5 px-3.5 font-semibold">Leader</th>
                      <th className="py-2.5 px-3 font-semibold">Supervised Ministries &amp; Cells</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Headcount</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Present</th>
                      <th className="py-2.5 px-3 font-semibold min-w-[115px]">Turnout</th>
                      <th className="py-2.5 px-3 font-semibold text-right">At-Risk</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Open Care</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55] tabular-nums">
                    {filteredLeaders.map((leader) => {
                      const primaryGroup = leader.groups[0];
                      return (
                        <tr
                          key={leader.id}
                          className="hover:bg-[#F8F9FD] dark:hover:bg-white/[0.03] transition-colors"
                        >
                          <td className="py-2.5 px-3.5">
                            <div className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                              {leader.leaderName}
                            </div>
                            <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] flex items-center gap-2 mt-0.5">
                              <span>
                                {leader.leadCount > 0 ? `${leader.leadCount} Lead` : ''}
                                {leader.leadCount > 0 && leader.coLeadCount > 0 ? ' · ' : ''}
                                {leader.coLeadCount > 0 ? `${leader.coLeadCount} Co-Lead` : ''}
                              </span>
                              {leader.phone && (
                                <a
                                  href={`tel:${leader.phone.replace(/\s+/g, '')}`}
                                  className="inline-flex items-center gap-1 font-mono text-[#6D5CF2] dark:text-[#9D90FF] hover:underline"
                                >
                                  <Phone className="w-2.5 h-2.5" />
                                  <span>{leader.phone}</span>
                                </a>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              {leader.groups.map((grp, idx) => (
                                <button
                                  key={`${grp.id}-${grp.role}`}
                                  type="button"
                                  onClick={() => onInspectGroup(grp.name)}
                                  className="text-[11px] font-medium text-[#1D1B3A] dark:text-[#F2F2FA] hover:text-[#6D5CF2] dark:hover:text-[#9D90FF] hover:underline cursor-pointer"
                                  title={`Inspect ${grp.name} members in Directory`}
                                >
                                  {grp.name}
                                  <span className="text-[#666A86] dark:text-[#A9ACC8]">
                                    {' '}({grp.role === 'Co-Lead' ? 'Co' : getGroupCategoryMeta(grp.category, customGroupCategories).label})
                                  </span>
                                  {idx < leader.groups.length - 1 ? ',' : ''}
                                </button>
                              ))}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {leader.totalMembersSupervised}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                            {leader.presentCount}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-1.5 rounded-full bg-[#EFEDFF] dark:bg-[#2A2A55] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#4FBF98]"
                                  style={{ width: `${leader.turnoutPct}%` }}
                                />
                              </div>
                              <span className="font-mono text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] w-8 text-right">
                                {leader.turnoutPct}%
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            <span
                              className={
                                leader.atRiskCount > 0
                                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                                  : 'text-[#666A86] dark:text-[#A9ACC8]'
                              }
                            >
                              {leader.atRiskCount}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            <span
                              className={
                                leader.openFollowupCount > 0
                                  ? 'font-semibold text-amber-600 dark:text-amber-400'
                                  : 'text-[#666A86] dark:text-[#A9ACC8]'
                              }
                            >
                              {leader.openFollowupCount}
                            </span>
                          </td>
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                            {primaryGroup && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenSettings({ mode: 'edit', groupId: primaryGroup.id })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Edit3 className="w-3 h-3 text-[#6D5CF2]" />
                                <span>Edit Group</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : filteredGroups.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-dashed border-[#E9EBF5] dark:border-[#2D2D55]">
              <p className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                No ministries or groups match this view
              </p>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-1 mb-3">
                Create ministries, fellowships, or cell groups in System Settings to track leadership and attendance participation.
              </p>
              <button
                type="button"
                onClick={() => onOpenSettings({ mode: 'create', prefillCategory: 'ministry' })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4BE0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Configure Ministries</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Recharts Ministry / Fellowship / Cell Turnout Comparison */}
              <div className="xl:col-span-5 bg-[#F8F9FD] dark:bg-[#14142E] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Group Attendance — Present vs Unarrived
                  </span>
                  <div className="flex items-center gap-3 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#6D5CF2]" />
                      Present
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#CBD5E1] dark:bg-[#3A3A6A]" />
                      Absent
                    </span>
                  </div>
                </div>
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topGroupsChartData}
                      layout="vertical"
                      margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={gridStrokeColor} />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: axisTickColor }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={118}
                        tick={{ fontSize: 11, fill: axisTickColor }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: theme === 'dark' ? 'rgba(255,255,255,0.04)' : 'rgba(109,92,242,0.05)' }}
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const row = payload[0]?.payload;
                          return (
                            <div className="bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-xl p-3 shadow-lg text-xs tabular-nums">
                              <p className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-0.5">
                                {row.fullName}
                              </p>
                              <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mb-1">
                                Lead: {row.leaderName}
                              </p>
                              <p className="text-[#6D5CF2] dark:text-[#9D90FF]">
                                Present: {row.present} ({row.turnoutPct}%)
                              </p>
                              <p className="text-[#666A86] dark:text-[#A9ACC8]">
                                Absent: {row.absent} · Total: {row.total}
                              </p>
                            </div>
                          );
                        }}
                      />
                      <Bar dataKey="present" stackId="grp" fill="#6D5CF2" radius={[0, 0, 0, 0]} />
                      <Bar
                        dataKey="absent"
                        stackId="grp"
                        fill={theme === 'dark' ? '#343463' : '#DCE0F0'}
                        radius={[0, 4, 4, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Ministries & Groups Matrix Table */}
              <div className="xl:col-span-7 overflow-x-auto rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#F6F7FC] dark:bg-[#14142E] border-b border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]">
                    <tr>
                      <th className="py-2.5 px-3.5 font-semibold">Ministry / Group</th>
                      <th className="py-2.5 px-3 font-semibold">Leadership</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Members</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Present</th>
                      <th className="py-2.5 px-3 font-semibold min-w-[110px]">Turnout</th>
                      <th className="py-2.5 px-3 font-semibold text-right">At-Risk</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right">Structure</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55] tabular-nums">
                    {filteredGroups.map((group) => (
                      <tr
                        key={group.id}
                        onClick={() => onInspectGroup(group.name)}
                        className="hover:bg-[#F8F9FD] dark:hover:bg-white/[0.03] transition-colors cursor-pointer group"
                        title={`View members in ${group.name}`}
                      >
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] inline-flex items-center gap-1 group-hover:text-[#6D5CF2] dark:group-hover:text-[#9D90FF]">
                            <span className="truncate max-w-[165px]">{group.name}</span>
                            <ArrowUpRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                          </div>
                          <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5 truncate max-w-[200px]">
                            {getGroupCategoryMeta(group.category, customGroupCategories).label}
                            {' · '}
                            <span className={group.active ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                              {group.active ? 'Active' : 'Paused'}
                            </span>
                            {(group.meetingDay || group.meetingTime) && (
                              <span>
                                {' · '}
                                {[group.meetingDay, group.meetingTime].filter(Boolean).join(' ')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          {group.isConfiguredInDb ? (
                            <div className="min-w-0">
                              <span className="font-medium text-[#1D1B3A] dark:text-[#F2F2FA] truncate block max-w-[140px]">
                                {group.leaderName}
                              </span>
                              {group.assistantLeader && (
                                <span className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] truncate block max-w-[140px]">
                                  Co: {group.assistantLeader}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                              Unconfigured
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {group.totalMembers}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                          {group.presentCount}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-[#EFEDFF] dark:bg-[#2A2A55] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#6D5CF2]"
                                style={{ width: `${group.turnoutPct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] w-8 text-right">
                              {group.turnoutPct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">
                          <span
                            className={
                              group.atRiskCount > 0
                                ? 'font-semibold text-rose-600 dark:text-rose-400'
                                : 'text-[#666A86] dark:text-[#A9ACC8]'
                            }
                          >
                            {group.atRiskCount}
                          </span>
                          {group.openFollowupCount > 0 && (
                            <span className="block text-[10px] text-amber-600 dark:text-amber-400">
                              {group.openFollowupCount} care
                            </span>
                          )}
                        </td>
                        <td
                          className="py-2.5 px-3.5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {group.isConfiguredInDb ? (
                            <button
                              type="button"
                              onClick={() => onOpenSettings({ mode: 'edit', groupId: group.id })}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Edit3 className="w-3 h-3 text-[#6D5CF2]" />
                              <span>Edit</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenSettings({
                                  mode: 'create',
                                  prefillName: group.name,
                                  prefillCategory: group.category,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#EFEDFF] dark:bg-[#2A2A55] text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Assign Lead</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: DEMOGRAPHICS, CHECK-IN TELEMETRY & RECORD HEALTH */}
      {(activeLens === 'all' || activeLens === 'demographics') && (
        <div
          className={`space-y-4 ${
            activeLens === 'all' ? 'pt-6 border-t border-[#E9EBF5] dark:border-[#2D2D55]' : ''
          }`}
        >
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#6D5CF2] shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Demographics, Check-In Channels &amp; Directory Completeness
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Congregation makeup, active service arrival channels, and data quality coverage across Supabase records.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[#E9EBF5] dark:divide-[#2D2D55] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E]">
            {/* Column 1: Active Service Check-in Channels */}
            <div className="p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Arrival Channels ({analytics.activeService.name})
                </span>
                <span className="font-mono text-xs text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                  {analytics.activeService.attendanceCount} check-ins
                </span>
              </div>

              {analytics.activeService.channels.length === 0 ? (
                <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] py-6">
                  No check-ins recorded yet for this service. Auto proximity, QR scans, and usher check-ins will appear here.
                </p>
              ) : (
                <div className="flex items-center gap-4">
                  <div className="w-28 h-28 shrink-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <RechartsPieChart>
                        <Pie
                          data={analytics.activeService.channels}
                          dataKey="count"
                          nameKey="label"
                          innerRadius={28}
                          outerRadius={48}
                          paddingAngle={2}
                          stroke="none"
                        >
                          {analytics.activeService.channels.map((ch) => (
                            <Cell key={ch.method} fill={ch.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const item = payload[0].payload;
                            return (
                              <div className="bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-lg px-2.5 py-1.5 text-xs shadow-md tabular-nums">
                                <span className="font-semibold text-[#1D1B3A] dark:text-white">
                                  {item.label}: {item.count} ({item.pct}%)
                                </span>
                              </div>
                            );
                          }}
                        />
                      </RechartsPieChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="flex-1 space-y-2 min-w-0 tabular-nums">
                    {analytics.activeService.channels.map((ch) => (
                      <div key={ch.method} className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: ch.color }}
                          />
                          <span className="truncate">{ch.label}</span>
                        </span>
                        <span className="font-mono font-semibold text-[#666A86] dark:text-[#A9ACC8] shrink-0">
                          {ch.count} ({ch.pct}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Column 2: Congregation Demographics & Giving */}
            <div className="p-4 sm:p-5 space-y-4 tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Membership Composition
                </span>
                <span className="font-mono text-xs text-[#666A86] dark:text-[#A9ACC8]">
                  {analytics.membership.birthdaysThisMonthCount} birthdays this month
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {[
                  {
                    status: 'member' as const,
                    label: 'Active Members',
                    count: analytics.membership.activeStatusCount,
                    valueClass: 'text-emerald-600 dark:text-emerald-400',
                    hoverClass: 'hover:border-emerald-500/60',
                  },
                  {
                    status: 'visitor' as const,
                    label: 'Visitors',
                    count: analytics.membership.visitorsCount,
                    valueClass: 'text-[#6D5CF2] dark:text-[#8C7DFF]',
                    hoverClass: 'hover:border-[#6D5CF2]/60',
                  },
                  {
                    status: 'inactive' as const,
                    label: 'Inactive',
                    count: analytics.membership.inactiveMembersCount,
                    valueClass: 'text-amber-600 dark:text-amber-400',
                    hoverClass: 'hover:border-amber-500/60',
                  },
                  {
                    status: 'backslider' as const,
                    label: 'Backsliders',
                    count: analytics.membership.backslidersCount,
                    valueClass: 'text-orange-600 dark:text-orange-400',
                    hoverClass: 'hover:border-orange-500/60',
                  },
                  {
                    status: 'stopped' as const,
                    label: 'Stopped Church',
                    count: analytics.membership.stoppedChurchCount,
                    valueClass: 'text-rose-600 dark:text-rose-400',
                    hoverClass: 'hover:border-rose-500/60',
                  },
                ].map((tile) =>
                  onInspectStatus ? (
                    <button
                      key={tile.status}
                      type="button"
                      onClick={() => onInspectStatus(tile.status)}
                      title={`View ${tile.label} in Member Directory`}
                      className={`bg-white dark:bg-[#1D1D3D] rounded-xl p-2.5 border border-[#E9EBF5] dark:border-[#2D2D55] ${tile.hoverClass} text-left transition-colors cursor-pointer`}
                    >
                      <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] block truncate">
                        {tile.label}
                      </span>
                      <span className={`font-mono text-base font-bold ${tile.valueClass}`}>
                        {tile.count}
                      </span>
                    </button>
                  ) : (
                    <div
                      key={tile.status}
                      className="bg-white dark:bg-[#1D1D3D] rounded-xl p-2.5 border border-[#E9EBF5] dark:border-[#2D2D55]"
                    >
                      <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] block truncate">
                        {tile.label}
                      </span>
                      <span className={`font-mono text-base font-bold ${tile.valueClass}`}>
                        {tile.count}
                      </span>
                    </div>
                  )
                )}
              </div>
              {analytics.membership.transferredDeceasedCount > 0 && (
                <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                  Transferred / Deceased records: <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">{analytics.membership.transferredDeceasedCount}</strong>
                </p>
              )}

              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between text-[#666A86] dark:text-[#A9ACC8]">
                  <span>Gender Split</span>
                  <span className="text-[#1D1B3A] dark:text-[#F2F2FA] font-medium">
                    {analytics.membership.genderBreakdown.length > 0
                      ? analytics.membership.genderBreakdown
                          .map((g) => `${g.label} ${g.pct}% (${g.count})`)
                          .join(' · ')
                      : 'No records'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[#666A86] dark:text-[#A9ACC8]">
                  <span>Marital Status</span>
                  <span className="text-[#1D1B3A] dark:text-[#F2F2FA] font-medium truncate max-w-[230px]">
                    {analytics.membership.maritalBreakdown.length > 0
                      ? analytics.membership.maritalBreakdown
                          .slice(0, 2)
                          .map((m) => `${m.label} ${m.pct}%`)
                          .join(' · ')
                      : 'No records'}
                  </span>
                </div>
                {analytics.giving.donationsCount > 0 && (
                  <div className="flex items-center justify-between text-[#666A86] dark:text-[#A9ACC8]">
                    <span>Recorded Giving</span>
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      GHS {analytics.giving.totalPaidGhs.toLocaleString()} ({analytics.giving.donationsCount})
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Column 3: Data Completeness & Auto Check-In Coverage */}
            <div className="p-4 sm:p-5 space-y-2.5 tabular-nums">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Directory Health &amp; Coverage
                </span>
                <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                  % of {analytics.membership.totalMembers}
                </span>
              </div>

              {[
                {
                  label: 'Phone Contact',
                  pct: analytics.membership.completeness.phonePct,
                  count: analytics.membership.completeness.phoneCount,
                  color: '#4FBF98',
                },
                {
                  label: 'Auto Check-In Opt-In',
                  pct: analytics.membership.autoCheckinPct,
                  count: analytics.membership.autoCheckinCount,
                  color: '#6D5CF2',
                },
                {
                  label: 'Digital Address (GPS)',
                  pct: analytics.membership.completeness.digitalAddressPct,
                  count: analytics.membership.completeness.digitalAddressCount,
                  color: '#59C3C3',
                },
                {
                  label: 'Member Photos',
                  pct: analytics.membership.completeness.photoPct,
                  count: analytics.membership.completeness.photoCount,
                  color: '#8C7DFF',
                },
                {
                  label: 'Birthdates Logged',
                  pct: analytics.membership.completeness.birthdayPct,
                  count: analytics.membership.completeness.birthdayCount,
                  color: '#F59E0B',
                },
              ].map((metric) => (
                <div key={metric.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#666A86] dark:text-[#A9ACC8]">{metric.label}</span>
                    <span className="font-mono font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {metric.pct}% ({metric.count})
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white dark:bg-[#1D1D3D] overflow-hidden border border-[#E9EBF5] dark:border-[#2D2D55]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${metric.pct}%`, backgroundColor: metric.color }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Automatic Demographic Ministries (Women's, Men's & Youth < 35) */}
          {analytics.demographicMinistries && analytics.demographicMinistries.length > 0 && (
            <div className="rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Automatic Demographic Ministries (Gender &amp; Age &lt; 35)
                  </h4>
                  <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    Every woman joins Women&apos;s Ministry, every man joins Men&apos;s Ministry, and every member under 35 joins Youth Ministry automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenSettings()}
                  className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer"
                >
                  Assign Leaders →
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums">
                {analytics.demographicMinistries.map((dm) => {
                  const accentClass =
                    dm.kind === 'women'
                      ? 'border-rose-200/70 dark:border-rose-900/40'
                      : dm.kind === 'men'
                      ? 'border-sky-200/70 dark:border-sky-900/40'
                      : 'border-emerald-200/70 dark:border-emerald-900/40';
                  const pillClass =
                    dm.kind === 'women'
                      ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : dm.kind === 'men'
                      ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                      : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
                  return (
                    <button
                      key={dm.kind}
                      type="button"
                      disabled={dm.totalMembers === 0}
                      onClick={() => onInspectDepartment(dm.groupName)}
                      className={`p-3 rounded-xl border bg-white dark:bg-[#1D1D3D] text-left transition-colors ${accentClass} ${
                        dm.totalMembers > 0
                          ? 'hover:border-[#6D5CF2] cursor-pointer'
                          : 'opacity-70 cursor-default'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                          {dm.groupName}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${pillClass}`}>
                          {dm.ruleLabel}
                        </span>
                      </div>
                      <div className="mt-2 flex items-baseline justify-between gap-2">
                        <span className="font-mono text-lg font-extrabold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {dm.totalMembers}
                          <span className="ml-1 text-[11px] font-normal text-[#666A86] dark:text-[#A9ACC8]">
                            ({dm.pctOfRoster}%)
                          </span>
                        </span>
                        <span className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF]">
                          {dm.presentCount} present ({dm.turnoutPct}%)
                        </span>
                      </div>
                      <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] mt-1 truncate">
                        {dm.leaderName ? `Lead: ${dm.leaderName}` : 'Automatic cohort · Click to inspect'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Automatic Birth Month Fellowship Groups Breakdown */}
          {analytics.birthMonthGroups && analytics.birthMonthGroups.length > 0 && (
            <div className="rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD] dark:bg-[#14142E] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Automatic Birth Month Groups
                  </h4>
                  <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    Every member is grouped automatically from their Date of Birth / Month of Birth.
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF] tabular-nums">
                  {analytics.birthMonthGroups.filter((g) => g.totalMembers > 0).length} of 12 active months
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 tabular-nums">
                {analytics.birthMonthGroups.map((bg) => {
                  const isCurrentMonth = bg.monthIndex === new Date().getMonth();
                  return (
                    <button
                      key={bg.groupName}
                      type="button"
                      disabled={bg.totalMembers === 0 || !onInspectBirthMonthGroup}
                      onClick={() => onInspectBirthMonthGroup?.(bg.groupName)}
                      className={`p-2.5 rounded-xl border text-left transition-colors ${
                        isCurrentMonth
                          ? 'bg-[#EFEDFF] dark:bg-[#23204E] border-[#6D5CF2]/50'
                          : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55]'
                      } ${
                        bg.totalMembers > 0 && onInspectBirthMonthGroup
                          ? 'hover:border-[#6D5CF2] cursor-pointer'
                          : 'opacity-70 cursor-default'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                          {bg.monthName}
                        </span>
                        <span className="text-xs font-extrabold text-[#6D5CF2] dark:text-[#9D90FF]">
                          {bg.totalMembers}
                        </span>
                      </div>
                      <span className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] block truncate mt-0.5">
                        {bg.presentCount > 0 ? `${bg.presentCount} present today` : bg.groupName}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 4: MULTI-SERVICE & EVENT COMPARISON */}
      {(activeLens === 'all' || activeLens === 'services') && (
        <div
          className={`space-y-4 ${
            activeLens === 'all' ? 'pt-6 border-t border-[#E9EBF5] dark:border-[#2D2D55]' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#6D5CF2] shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Scheduled Services &amp; Events Comparison
                </h3>
                <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                  Click any service or event below to set it as the active focus across the entire dashboard.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenServiceHistory && (
                <button
                  type="button"
                  onClick={onOpenServiceHistory}
                  className="px-3 py-1.5 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] text-xs font-semibold hover:border-[#6D5CF2]/50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5 text-[#6D5CF2]" />
                  <span>Full Service History</span>
                </button>
              )}
              <button
                type="button"
                onClick={onAddService}
                className="px-3 py-1.5 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] text-xs font-semibold hover:opacity-90 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Schedule Service / Event</span>
              </button>
            </div>
          </div>

          {filteredServices.length === 0 ? (
            <div className="py-8 px-4 text-center rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-dashed border-[#E9EBF5] dark:border-[#2D2D55]">
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                No scheduled services or events match your filter.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[#F6F7FC] dark:bg-[#14142E] border-b border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Service / Event</th>
                    <th className="py-2.5 px-3 font-semibold">Window &amp; Allowance</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Checked In</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Expected</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[110px]">Target Fill</th>
                    <th className="py-2.5 px-3 font-semibold text-right">On-Time</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55] tabular-nums">
                  {filteredServices.map((svc) => {
                    const binaryKey = svc.binaryStatus === 'live' ? 'live' : 'closed';
                    const statusInfo = BINARY_STATUS_LABELS[binaryKey];
                    const isConfirmingDelete = confirmDeleteSvcId === svc.id;
                    return (
                      <tr
                        key={svc.id}
                        onClick={() => onSelectService(svc.id)}
                        className={`transition-colors cursor-pointer ${
                          svc.isActive
                            ? 'bg-[#EFEDFF]/60 dark:bg-[#2A2A55]/50'
                            : 'hover:bg-[#F8F9FD] dark:hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="py-2.5 px-3.5 font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          <span>{svc.name}</span>
                          {svc.isActive && (
                            <span className="ml-2 text-[11px] font-semibold text-[#6D5CF2] dark:text-[#9D90FF]">
                              · Active
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[#666A86] dark:text-[#A9ACC8] whitespace-nowrap">
                          {svc.date ? `${svc.date} · ` : ''}
                          {svc.startsAt}–{svc.endsAt}{' '}
                          <span className="font-mono text-[11px]">(+{svc.dwellMinutes}m)</span>
                        </td>
                        <td className={`py-2.5 px-3 font-semibold whitespace-nowrap ${statusInfo.colorClass}`}>
                          <span className="inline-flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotClass}`} />
                            <span>{statusInfo.label}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {svc.checkedInCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#666A86] dark:text-[#A9ACC8]">
                          {svc.expectedAttendance}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-[#EFEDFF] dark:bg-[#2A2A55] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#4FBF98]"
                                style={{ width: `${svc.fillRatePct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] w-8 text-right">
                              {svc.fillRatePct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#666A86] dark:text-[#A9ACC8]">
                          {svc.onTimePct}%
                        </td>
                        <td
                          className="py-2.5 px-3.5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenServiceRegister
                                  ? onOpenServiceRegister(svc.id)
                                  : onSelectService(svc.id)
                              }
                              title="Open Service Register"
                              aria-label={`Open register for ${svc.name}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 text-[11px] font-semibold cursor-pointer"
                            >
                              <ClipboardList className="w-3 h-3 text-[#6D5CF2]" />
                              <span>Register</span>
                            </button>

                            {onOpenServiceQr && (
                              <button
                                type="button"
                                onClick={() => onOpenServiceQr(svc.id)}
                                title="Open Service Check-In QR Code"
                                aria-label={`Show check-in QR for ${svc.name}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 text-[11px] font-semibold cursor-pointer"
                              >
                                <QrCode className="w-3 h-3 text-[#6D5CF2]" />
                                <span>QR</span>
                              </button>
                            )}

                            {onToggleServiceStatus && (
                              <button
                                type="button"
                                onClick={() =>
                                  onToggleServiceStatus(
                                    svc.id,
                                    binaryKey === 'live' ? 'closed' : 'live'
                                  )
                                }
                                title={binaryKey === 'live' ? 'Close service' : 'Reopen service'}
                                aria-label={
                                  binaryKey === 'live' ? `Close ${svc.name}` : `Reopen ${svc.name}`
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                  binaryKey === 'live'
                                    ? 'border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                                    : 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                <Power className="w-3 h-3" />
                                <span>{binaryKey === 'live' ? 'Close' : 'Reopen'}</span>
                              </button>
                            )}

                            {onEditService && (
                              <button
                                type="button"
                                onClick={() => onEditService(svc.id)}
                                title="Edit time window and allowance"
                                aria-label={`Edit ${svc.name}`}
                                className="p-1.5 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#666A86] dark:text-[#A9ACC8] hover:text-[#6D5CF2] cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                              </button>
                            )}

                            {onDeleteService &&
                              (isConfirmingDelete ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteSvcId(null);
                                    onDeleteService(svc.id);
                                  }}
                                  className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteSvcId(svc.id)}
                                  title="Delete service"
                                  aria-label={`Delete ${svc.name}`}
                                  className="p-1.5 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#666A86] dark:text-[#A9ACC8] hover:text-rose-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
});
