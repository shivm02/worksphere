export type Role = 'owner' | 'project_manager' | 'member' | 'auditor';
/** Role-specific navigation: what each role can see/do mirrors server-side permissions (the server is still the authority). */
export function navFor(role: Role, orgId: string) {
  const base = `/orgs/${orgId}`;
  const items = [{ href: base, label: 'Work' }];
  if (role === 'owner') items.push({ href: `${base}#members`, label: 'Members & invites' });
  if (role === 'owner' || role === 'auditor') items.push({ href: `${base}#audit`, label: 'Audit log' });
  return items;
}
export const canWrite = (r: Role) => r !== 'auditor';
export const canManage = (r: Role) => r === 'owner' || r === 'project_manager';
