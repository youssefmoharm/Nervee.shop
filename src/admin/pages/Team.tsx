import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pencil, Plus, Trash2, UserPlus } from 'lucide-react';
import { useAccess } from '../lib/access';
import { team as api, type PermissionRow, type RoleRow, type TeamMember } from '../lib/api';
import { useAction, useAdminQuery } from '../lib/hooks';
import { date, relative, titleCase } from '../lib/format';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Notice,
  PageHeader,
  QueryView,
  Select,
  SkeletonRows,
  TD,
  TH,
  Table,
  Tabs,
  Textarea,
} from '../components/ui';

export default function Team() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'roles' ? 'roles' : 'members';
  const roles = useAdminQuery(() => api.roles(), []);
  return (
    <div data-testid="team-page">
      <PageHeader
        title="Team & roles"
        description="Who can sign in to the dashboard and what each role may do. Permissions are enforced by the database, not only by this screen."
      />
      <div className="mb-4">
        <Tabs
          label="Team views"
          value={tab}
          onChange={v => setParams(v === 'members' ? {} : { tab: v }, { replace: true })}
          tabs={[
            { value: 'members', label: 'Members' },
            { value: 'roles', label: 'Roles & permissions' },
          ]}
        />
      </div>
      <QueryView query={roles} skeleton={<SkeletonRows rows={6} />}>
        {r =>
          tab === 'members' ? (
            <Members roles={r.roles} />
          ) : (
            <Roles roles={r.roles} permissions={r.permissions} onChanged={roles.reload} />
          )
        }
      </QueryView>
    </div>
  );
}

function Members({ roles }: { roles: RoleRow[] }) {
  const q = useAdminQuery(() => api.members(), []);
  const { reload: reloadAccess } = useAccess();
  const { run, pending } = useAction();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const roleName = (k: string) => roles.find(r => r.key === k)?.name ?? titleCase(k);

  return (
    <Card
      bodyClassName="p-0"
      actions={
        <Button
          variant="primary"
          size="sm"
          icon={<UserPlus size={14} aria-hidden />}
          onClick={() => setAdding(true)}
          data-testid="add-member-button"
        >
          Add member
        </Button>
      }
      title="Members"
    >
      <QueryView
        query={q}
        skeleton={
          <div className="p-4">
            <SkeletonRows rows={4} />
          </div>
        }
      >
        {members =>
          members.length === 0 ? (
            <EmptyState title="No team members" />
          ) : (
            <Table testId="team-table" minWidth={640}>
              <thead>
                <tr>
                  <TH>Member</TH>
                  <TH>Role</TH>
                  <TH>Added</TH>
                  <TH>Last sign-in</TH>
                  <TH align="right">
                    <span className="sr-only">Actions</span>
                  </TH>
                </tr>
              </thead>
              <tbody>
                {members.map(m => (
                  <tr key={m.user_id} className="border-t border-admin-border/70">
                    <TD>
                      <span className="font-medium">{m.display_name || m.email}</span>
                      {m.is_self && (
                        <Badge tone="info" icon={false} className="ml-2">
                          You
                        </Badge>
                      )}
                      {m.display_name && <div className="text-xs text-admin-muted">{m.email}</div>}
                    </TD>
                    <TD>{m.role_name ?? roleName(m.role)}</TD>
                    <TD className="text-admin-muted">{date(m.created_at)}</TD>
                    <TD className="text-admin-muted">
                      {m.last_sign_in_at ? relative(m.last_sign_in_at) : 'Never'}
                    </TD>
                    <TD align="right">
                      <div className="flex justify-end">
                        <IconButton label={`Edit ${m.email}`} onClick={() => setEditing(m)}>
                          <Pencil size={15} />
                        </IconButton>
                        {!m.is_self && (
                          <IconButton
                            label={`Remove ${m.email}`}
                            onClick={() => setRemoving(m)}
                            className="hover:text-admin-bad"
                          >
                            <Trash2 size={15} />
                          </IconButton>
                        )}
                      </div>
                    </TD>
                  </tr>
                ))}
              </tbody>
            </Table>
          )
        }
      </QueryView>
      {(adding || editing) && (
        <MemberDialog
          member={editing}
          roles={roles}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onSaved={() => {
            const self = editing?.is_self;
            setAdding(false);
            setEditing(null);
            q.reload();
            if (self) reloadAccess();
          }}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        pending={pending}
        title={`Remove ${removing?.email ?? ''}?`}
        confirmLabel="Remove access"
        body="They can no longer open the dashboard. Their store account and past actions in the audit log stay."
        onConfirm={async () => {
          const ok = await run(() => api.remove(removing!.user_id), {
            success: 'Access removed',
            error: 'Not removed',
          });
          setRemoving(null);
          if (ok !== undefined) q.reload();
        }}
      />
    </Card>
  );
}

function MemberDialog({
  member,
  roles,
  onClose,
  onSaved,
}: {
  member: TeamMember | null;
  roles: RoleRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { run, pending } = useAction();
  const [email, setEmail] = useState(member?.email ?? '');
  const [name, setName] = useState(member?.display_name ?? '');
  const [role, setRole] = useState(
    member?.role ?? roles.find(r => r.key !== 'super_admin')?.key ?? 'super_admin',
  );
  const [error, setError] = useState<string | null>(null);
  const selected = roles.find(r => r.key === role);

  const save = async () => {
    if (!member && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      return setError('Enter the email of their store account.');
    setError(null);
    const ok = await run(
      () =>
        member
          ? api.update(member.user_id, role, name.trim() || null)
          : api.add(email.trim(), role, name.trim() || null),
      { success: member ? 'Member updated' : 'Member added', error: 'Not saved' },
    );
    if (ok !== undefined) onSaved();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={member ? `Edit ${member.email}` : 'Add team member'}
      description={
        member
          ? undefined
          : 'They need a store account first (they can register on the site). Access starts at their next page load.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!member && (
          <Field label="Email" htmlFor="member-email" error={error} required>
            <Input
              id="member-email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </Field>
        )}
        <Field label="Display name" htmlFor="member-name">
          <Input
            id="member-name"
            maxLength={80}
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </Field>
        <Field label="Role" htmlFor="member-role" hint={selected?.description}>
          <Select id="member-role" value={role} onChange={e => setRole(e.target.value)}>
            {roles.map(r => (
              <option key={r.key} value={r.key}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        {member?.is_self && (
          <Notice tone="warn">
            You are changing your own role. You may lose access to this page.
          </Notice>
        )}
      </div>
    </Dialog>
  );
}

function Roles({
  roles,
  permissions,
  onChanged,
}: {
  roles: RoleRow[];
  permissions: PermissionRow[];
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<Partial<RoleRow> | null>(null);
  const [deleting, setDeleting] = useState<RoleRow | null>(null);
  const { run, pending } = useAction();
  const modules = useMemo(() => {
    const m = new Map<string, PermissionRow[]>();
    for (const p of permissions) m.set(p.module, [...(m.get(p.module) ?? []), p]);
    return [...m.entries()];
  }, [permissions]);

  return (
    <>
      <Card
        title="Permission matrix"
        description="Super Admin always has every permission."
        actions={
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={14} aria-hidden />}
            onClick={() => setEditing({ key: '', name: '', description: '', permissions: [] })}
          >
            New role
          </Button>
        }
        bodyClassName="p-0"
      >
        <Table testId="permission-matrix" minWidth={180 + roles.length * 110}>
          <thead>
            <tr>
              <TH>Permission</TH>
              {roles.map(r => (
                <TH key={r.key} align="center">
                  <span className="block">{r.name}</span>
                  {r.key !== 'super_admin' && (
                    <span className="mt-1 inline-flex">
                      <IconButton
                        label={`Edit role ${r.name}`}
                        onClick={() => setEditing(r)}
                        className="h-7 w-7"
                      >
                        <Pencil size={13} />
                      </IconButton>
                      {!r.is_system && (
                        <IconButton
                          label={`Delete role ${r.name}`}
                          onClick={() => setDeleting(r)}
                          className="h-7 w-7 hover:text-admin-bad"
                        >
                          <Trash2 size={13} />
                        </IconButton>
                      )}
                    </span>
                  )}
                </TH>
              ))}
            </tr>
          </thead>
          <tbody>
            {modules.map(([module, perms]) => (
              <ModuleRows key={module} module={module} perms={perms} roles={roles} />
            ))}
          </tbody>
        </Table>
      </Card>
      {editing && (
        <RoleDialog
          role={editing}
          modules={modules}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        pending={pending}
        title={`Delete role ${deleting?.name ?? ''}?`}
        confirmLabel="Delete role"
        body="Roles that still have members cannot be deleted; reassign them first."
        onConfirm={async () => {
          const ok = await run(() => api.deleteRole(deleting!.key), {
            success: 'Role deleted',
            error: 'Role not deleted',
          });
          setDeleting(null);
          if (ok !== undefined) onChanged();
        }}
      />
    </>
  );
}

function ModuleRows({
  module,
  perms,
  roles,
}: {
  module: string;
  perms: PermissionRow[];
  roles: RoleRow[];
}) {
  return (
    <>
      <tr className="border-t border-admin-border bg-admin-subtle/50">
        <TD
          colSpan={roles.length + 1}
          className="text-xs font-semibold uppercase tracking-wide text-admin-muted"
        >
          {titleCase(module)}
        </TD>
      </tr>
      {perms.map(p => (
        <tr key={p.key} className="border-t border-admin-border/60">
          <TD>
            <span className="text-sm">{p.label}</span>
            <div className="text-xs text-admin-faint">{p.description}</div>
          </TD>
          {roles.map(r => {
            const has = r.key === 'super_admin' || r.permissions.includes(p.key);
            return (
              <TD key={r.key} align="center">
                {has ? (
                  <span className="text-admin-good" aria-label="Allowed">
                    ✓
                  </span>
                ) : (
                  <span className="text-admin-faint" aria-label="Not allowed">
                    —
                  </span>
                )}
              </TD>
            );
          })}
        </tr>
      ))}
    </>
  );
}

function RoleDialog({
  role,
  modules,
  onClose,
  onSaved,
}: {
  role: Partial<RoleRow>;
  modules: [string, PermissionRow[]][];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { run, pending } = useAction();
  const isNew = !role.key;
  const [key, setKey] = useState(role.key ?? '');
  const [name, setName] = useState(role.name ?? '');
  const [description, setDescription] = useState(role.description ?? '');
  const [perms, setPerms] = useState<Set<string>>(new Set(role.permissions ?? []));
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const k = isNew
      ? key
          .trim()
          .toLowerCase()
          .replace(/[^a-z_]+/g, '_')
      : role.key!;
    if (!/^[a-z][a-z_]{1,39}$/.test(k))
      return setError('Key: 2–40 lowercase letters or underscores.');
    if (name.trim().length < 2) return setError('Name the role.');
    setError(null);
    const ok = await run(() => api.saveRole(k, name.trim(), description.trim(), [...perms]), {
      success: 'Role saved',
      error: 'Role not saved',
    });
    if (ok !== undefined) onSaved();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={isNew ? 'New role' : `Edit ${role.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={() => void save()}>
            Save role
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="role-name" required error={error}>
            <Input
              id="role-name"
              maxLength={60}
              value={name}
              onChange={e => {
                setName(e.target.value);
                if (isNew && !key) setKey('');
              }}
            />
          </Field>
          <Field
            label="Key"
            htmlFor="role-key"
            hint={
              isNew ? 'Lowercase, e.g. warehouse_staff. Cannot change later.' : 'Cannot change.'
            }
          >
            <Input
              id="role-key"
              value={isNew ? key : role.key}
              disabled={!isNew}
              onChange={e => setKey(e.target.value)}
              className="font-mono"
            />
          </Field>
        </div>
        <Field label="Description" htmlFor="role-desc">
          <Textarea
            id="role-desc"
            rows={2}
            maxLength={300}
            value={description}
            onChange={e => setDescription(e.target.value)}
          />
        </Field>
        <div className="max-h-[45vh] space-y-3 overflow-y-auto pr-1">
          {modules.map(([module, list]) => (
            <fieldset key={module}>
              <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-admin-muted">
                {titleCase(module)}
              </legend>
              <div className="grid gap-1 sm:grid-cols-2">
                {list.map(p => (
                  <Checkbox
                    key={p.key}
                    label={p.label}
                    checked={perms.has(p.key)}
                    onChange={on =>
                      setPerms(prev => {
                        const n = new Set(prev);
                        if (on) n.add(p.key);
                        else n.delete(p.key);
                        return n;
                      })
                    }
                  />
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
