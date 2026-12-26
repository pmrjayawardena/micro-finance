export type Role = 'admin' | 'manager' | 'loan_officer' | 'field_officer' | 'accountant';
export const PERMISSIONS = [
  'clients.write', 'groups.write', 'centres.write', 'meetings.write', 'products.write',
  'loans.create', 'loans.approve', 'loans.disburse', 'repayments.create', 'repayments.reverse',
  'writeoffs.request', 'writeoffs.approve', 'reports.read', 'accounting.read', 'accounting.write',
  'complaints.resolve', 'cash.count', 'messages.read',
  'branches.write', 'users.read', 'users.write', 'imports.run', 'audit.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MAP: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  manager: ['clients.write', 'groups.write', 'centres.write', 'meetings.write', 'loans.create', 'loans.approve', 'loans.disburse', 'repayments.create', 'repayments.reverse', 'writeoffs.request', 'writeoffs.approve', 'reports.read', 'users.read', 'audit.read', 'complaints.resolve', 'cash.count', 'messages.read'],
  loan_officer: ['clients.write', 'groups.write', 'centres.write', 'meetings.write', 'loans.create', 'repayments.create', 'writeoffs.request', 'reports.read'],
  field_officer: ['clients.write', 'meetings.write', 'repayments.create'],
  accountant: ['loans.disburse', 'repayments.create', 'repayments.reverse', 'reports.read', 'accounting.read', 'accounting.write', 'cash.count', 'messages.read'],
};
export const permissionsFor = (r: Role) => MAP[r];
export const can = (r: Role, p: Permission) => MAP[r].includes(p);
/** Head-office roles see every branch; everyone else sees only their own. */
export const seesAllBranches = (r: Role) => r === 'admin' || r === 'accountant';
