import { describe, it, expect } from 'vitest'; import { navFor, canWrite, canManage } from './nav';
describe('role navigation', () => {
  it('owner sees members and audit', () => expect(navFor('owner', 'o').map(n => n.label)).toEqual(['Work', 'Members & invites', 'Audit log']));
  it('auditor sees audit but cannot write', () => { expect(navFor('auditor', 'o').map(n => n.label)).toContain('Audit log'); expect(canWrite('auditor')).toBe(false); });
  it('member cannot manage projects', () => { expect(canManage('member')).toBe(false); expect(canManage('project_manager')).toBe(true); });
});
