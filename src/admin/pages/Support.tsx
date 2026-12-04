import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAccess } from '../lib/access';
import { support as api } from '../lib/api';
import { useAction, useAdminQuery } from '../lib/hooks';
import { dateTime, relative, titleCase } from '../lib/format';
import { toAdminError } from '../lib/rpc';
import { NotesPanel } from '../components/NotesPanel';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
  SkeletonRows,
  StatusBadge,
  TD,
  TH,
  Table,
  Tabs,
  Textarea,
} from '../components/ui';

interface Message {
  id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: 'new' | 'read' | 'replied' | 'archived';
  created_at: string;
}

interface Ticket {
  id: string;
  ticket_number: string;
  email: string;
  customer_name: string | null;
  subject: string;
  description: string;
  category: string | null;
  topic: string | null;
  status: string;
  priority: string | null;
  assigned_to: string | null;
  created_at: string;
  updated_at: string | null;
  resolved_at: string | null;
}

const TICKET_STATUSES = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'] as const;
const PRIORITIES = ['urgent', 'normal', 'low'] as const;

export default function Support() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'messages' ? 'messages' : 'tickets';
  return (
    <div data-testid="support-page">
      <PageHeader
        title="Support"
        description="Support tickets and contact form messages. Replies to tickets are emailed to the customer and kept in the conversation."
      />
      <div className="mb-4">
        <Tabs
          label="Support views"
          value={tab}
          onChange={v => setParams({ tab: v }, { replace: true })}
          tabs={[
            { value: 'tickets', label: 'Tickets' },
            { value: 'messages', label: 'Contact messages' },
          ]}
        />
      </div>
      {tab === 'tickets' ? <Tickets /> : <Messages />}
    </div>
  );
}

function Tickets() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'active';
  const open = params.get('ticket');
  const list = useAdminQuery(async () => {
    let q = supabase
      .from('support_tickets')
      .select(
        'id, ticket_number, email, customer_name, subject, description, category, topic, status, priority, assigned_to, created_at, updated_at, resolved_at',
      )
      .order('created_at', { ascending: false })
      .limit(200);
    if (status === 'active') q = q.in('status', ['open', 'in_progress', 'waiting_customer']);
    else if (status !== 'all') q = q.eq('status', status);
    const res = await q;
    if (res.error) throw toAdminError(res.error);
    return (res.data ?? []) as Ticket[];
  }, [status]);
  const set = (k: string, v: string | null) =>
    setParams(prev => {
      const n = new URLSearchParams(prev);
      n.set('tab', 'tickets');
      if (v) n.set(k, v);
      else n.delete(k);
      return n;
    });
  const rows = list.data ?? [];
  return (
    <Card bodyClassName="p-0">
      <div className="border-b border-admin-border p-4">
        <Select
          aria-label="Ticket status"
          value={status}
          onChange={e => set('status', e.target.value)}
          className="w-auto"
        >
          <option value="active">Needs attention</option>
          {TICKET_STATUSES.map(s => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
          <option value="all">All</option>
        </Select>
      </div>
      {list.error && !list.data ? (
        <div className="p-4">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : list.loading && !list.data ? (
        <div className="p-4">
          <SkeletonRows rows={6} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="No tickets here" testId="tickets-empty" />
      ) : (
        <Table testId="tickets-table" minWidth={760}>
          <thead>
            <tr>
              <TH>Ticket</TH>
              <TH>Customer</TH>
              <TH>Priority</TH>
              <TH>Status</TH>
              <TH>Assigned</TH>
              <TH>Opened</TH>
            </tr>
          </thead>
          <tbody>
            {rows.map(t => (
              <tr
                key={t.id}
                className="cursor-pointer border-t border-admin-border/70 hover:bg-admin-subtle/40"
                onClick={() => set('ticket', t.id)}
              >
                <TD>
                  <button
                    type="button"
                    className="text-left font-medium text-admin-accent hover:underline"
                    onClick={() => set('ticket', t.id)}
                  >
                    {t.ticket_number}
                  </button>
                  <div className="max-w-[280px] truncate text-xs text-admin-muted">{t.subject}</div>
                </TD>
                <TD>{t.customer_name || t.email}</TD>
                <TD>
                  <Badge
                    tone={
                      t.priority === 'urgent' ? 'bad' : t.priority === 'low' ? 'neutral' : 'info'
                    }
                    icon={t.priority === 'urgent'}
                  >
                    {titleCase(t.priority ?? 'normal')}
                  </Badge>
                </TD>
                <TD>
                  <StatusBadge status={t.status} />
                </TD>
                <TD className="text-admin-muted">{t.assigned_to ?? '—'}</TD>
                <TD className="text-admin-muted">{relative(t.created_at)}</TD>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <TicketDrawer id={open} onClose={() => set('ticket', null)} onChanged={list.reload} />
    </Card>
  );
}

function TicketDrawer({
  id,
  onClose,
  onChanged,
}: {
  id: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { can, access } = useAccess();
  const canWrite = can('support.write');
  const { run, pending } = useAction();
  const [reply, setReply] = useState('');
  const [replyError, setReplyError] = useState<string | null>(null);
  const q = useAdminQuery(
    async () => {
      const [t, r] = await Promise.all([
        supabase
          .from('support_tickets')
          .select(
            'id, ticket_number, email, customer_name, subject, description, category, topic, status, priority, assigned_to, created_at, updated_at, resolved_at',
          )
          .eq('id', id!)
          .maybeSingle(),
        supabase
          .from('ticket_responses')
          .select('id, sender_type, sender_email, sender_name, message, created_at')
          .eq('ticket_id', id!)
          .order('created_at'),
      ]);
      if (t.error) throw toAdminError(t.error);
      if (r.error) throw toAdminError(r.error);
      return {
        ticket: t.data as Ticket | null,
        responses: (r.data ?? []) as {
          id: string;
          sender_type: string;
          sender_email: string;
          sender_name: string | null;
          message: string;
          created_at: string;
        }[],
      };
    },
    [id],
    { enabled: !!id },
  );
  const t = q.data?.ticket;
  const [assignee, setAssignee] = useState('');

  const update = async (patch: { status?: string; priority?: string; assigned_to?: string }) => {
    if (!t) return;
    const ok = await run(
      () =>
        api.updateTicket(
          t.id,
          patch.status ?? t.status,
          patch.priority ?? null,
          patch.assigned_to ?? null,
        ),
      {
        success: 'Ticket updated',
        error: 'Ticket not updated',
      },
    );
    if (ok !== undefined) {
      q.reload();
      onChanged();
    }
  };

  const send = async () => {
    if (!t) return;
    if (reply.trim().length < 2) return setReplyError('Write a reply.');
    setReplyError(null);
    const ok = await run(() => api.reply(t.id, reply.trim()), {
      success: 'Reply sent',
      error: 'Reply not sent',
    });
    if (ok !== undefined) {
      setReply('');
      q.reload();
      onChanged();
    }
  };

  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={t ? `${t.ticket_number} · ${t.subject}` : 'Ticket'}
    >
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : !t ? (
        q.loading ? (
          <SkeletonRows rows={5} />
        ) : (
          <EmptyState title="Ticket not found" />
        )
      ) : (
        <div className="space-y-4" data-testid="ticket-detail">
          <div className="text-sm">
            <p className="font-medium">{t.customer_name || 'Customer'}</p>
            <Link
              to={`/admin/customers/${encodeURIComponent(t.email.trim().toLowerCase())}`}
              className="text-xs text-admin-accent hover:underline"
            >
              {t.email}
            </Link>
            <p className="text-xs text-admin-muted">
              Opened {dateTime(t.created_at)}
              {t.topic ? ` · ${titleCase(t.topic)}` : ''}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status" htmlFor="ticket-status">
              <Select
                id="ticket-status"
                value={t.status}
                disabled={!canWrite || pending}
                onChange={e => void update({ status: e.target.value })}
              >
                {TICKET_STATUSES.map(s => (
                  <option key={s} value={s}>
                    {titleCase(s)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Priority" htmlFor="ticket-priority">
              <Select
                id="ticket-priority"
                value={t.priority ?? 'normal'}
                disabled={!canWrite || pending}
                onChange={e => void update({ priority: e.target.value })}
              >
                {PRIORITIES.map(p => (
                  <option key={p} value={p}>
                    {titleCase(p)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {canWrite && (
            <div className="flex items-end gap-2">
              <Field
                label={`Assigned to${t.assigned_to ? ` (now ${t.assigned_to})` : ''}`}
                htmlFor="ticket-assignee"
                className="flex-1"
              >
                <Input
                  id="ticket-assignee"
                  value={assignee}
                  maxLength={120}
                  onChange={e => setAssignee(e.target.value)}
                  placeholder="Team member email"
                />
              </Field>
              <Button
                size="sm"
                onClick={() => void update({ assigned_to: assignee.trim() })}
                disabled={pending || !assignee.trim()}
              >
                Assign
              </Button>
              {access?.email && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void update({ assigned_to: access.email! })}
                  disabled={pending}
                >
                  Me
                </Button>
              )}
            </div>
          )}
          <ol className="space-y-3">
            <li className="rounded-lg bg-admin-subtle p-3 text-sm">
              <p className="mb-1 text-xs text-admin-muted">Customer · {dateTime(t.created_at)}</p>
              <p className="whitespace-pre-wrap">{t.description}</p>
            </li>
            {q.data!.responses.map(r => (
              <li
                key={r.id}
                className={`rounded-lg p-3 text-sm ${
                  r.sender_type === 'admin' ? 'ml-6 border border-admin-border' : 'bg-admin-subtle'
                }`}
              >
                <p className="mb-1 text-xs text-admin-muted">
                  {r.sender_type === 'admin' ? r.sender_name || r.sender_email : 'Customer'} ·{' '}
                  {dateTime(r.created_at)}
                </p>
                <p className="whitespace-pre-wrap">{r.message}</p>
              </li>
            ))}
          </ol>
          {canWrite && t.status !== 'closed' && (
            <div className="space-y-2">
              <Field label="Reply to customer" htmlFor="ticket-reply" error={replyError}>
                <Textarea
                  id="ticket-reply"
                  rows={4}
                  maxLength={5000}
                  value={reply}
                  onChange={e => setReply(e.target.value)}
                />
              </Field>
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  loading={pending}
                  onClick={() => void send()}
                  data-testid="ticket-send-reply"
                >
                  Send reply
                </Button>
              </div>
            </div>
          )}
          <NotesPanel
            entity="support_ticket"
            entityId={t.id}
            canWrite={canWrite}
            title="Internal notes (not sent)"
          />
        </div>
      )}
    </Drawer>
  );
}

function Messages() {
  const { can } = useAccess();
  const canWrite = can('support.write');
  const [status, setStatus] = useState<'new' | 'read' | 'replied' | 'archived' | ''>('new');
  const [openMsg, setOpenMsg] = useState<Message | null>(null);
  const [archive, setArchive] = useState<Message | null>(null);
  const { run, pending } = useAction();
  const list = useAdminQuery(async () => {
    let q = supabase
      .from('contact_messages')
      .select('id, name, email, subject, message, status, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (status) q = q.eq('status', status);
    const res = await q;
    if (res.error) throw toAdminError(res.error);
    return (res.data ?? []) as Message[];
  }, [status]);

  const setMessageStatus = async (m: Message, next: Message['status']) => {
    const ok = await run(
      async () => {
        const res = await supabase.from('contact_messages').update({ status: next }).eq('id', m.id);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      { error: 'Message not updated' },
    );
    if (ok) list.reload();
    return ok;
  };

  const rows = list.data ?? [];
  return (
    <Card bodyClassName="p-0">
      <div className="border-b border-admin-border p-4">
        <Select
          aria-label="Message status"
          value={status}
          onChange={e => setStatus(e.target.value as typeof status)}
          className="w-auto"
        >
          <option value="new">New</option>
          <option value="read">Read</option>
          <option value="replied">Replied</option>
          <option value="archived">Archived</option>
          <option value="">All</option>
        </Select>
      </div>
      {list.error && !list.data ? (
        <div className="p-4">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : list.loading && !list.data ? (
        <div className="p-4">
          <SkeletonRows rows={6} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="No messages here" testId="messages-empty" />
      ) : (
        <Table testId="messages-table" minWidth={640}>
          <thead>
            <tr>
              <TH>From</TH>
              <TH>Subject</TH>
              <TH>Status</TH>
              <TH>Received</TH>
            </tr>
          </thead>
          <tbody>
            {rows.map(m => (
              <tr
                key={m.id}
                className="cursor-pointer border-t border-admin-border/70 hover:bg-admin-subtle/40"
                onClick={() => {
                  setOpenMsg(m);
                  if (canWrite && m.status === 'new') void setMessageStatus(m, 'read');
                }}
              >
                <TD>
                  <span className={m.status === 'new' ? 'font-semibold' : ''}>{m.name}</span>
                  <div className="text-xs text-admin-muted">{m.email}</div>
                </TD>
                <TD className="max-w-[320px] truncate">{m.subject}</TD>
                <TD>
                  <StatusBadge status={m.status} />
                </TD>
                <TD className="text-admin-muted">{relative(m.created_at)}</TD>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <Drawer
        open={!!openMsg}
        onClose={() => setOpenMsg(null)}
        title={openMsg?.subject ?? 'Message'}
      >
        {openMsg && (
          <div className="space-y-4">
            <div className="text-sm">
              <p className="font-medium">{openMsg.name}</p>
              <p className="text-xs text-admin-muted">
                {openMsg.email} · {dateTime(openMsg.created_at)}
              </p>
            </div>
            <p className="whitespace-pre-wrap rounded-lg bg-admin-subtle p-3 text-sm">
              {openMsg.message}
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href={`mailto:${openMsg.email}?subject=${encodeURIComponent(
                  `Re: ${openMsg.subject}`,
                )}`}
                className="inline-flex h-9 items-center rounded-lg bg-admin-primary px-3.5 text-sm font-medium text-admin-primary-fg"
              >
                Reply by email
              </a>
              {canWrite && openMsg.status !== 'replied' && (
                <Button
                  onClick={async () => {
                    if (await setMessageStatus(openMsg, 'replied'))
                      setOpenMsg({ ...openMsg, status: 'replied' });
                  }}
                  disabled={pending}
                >
                  Mark replied
                </Button>
              )}
              {canWrite && openMsg.status !== 'archived' && (
                <Button variant="ghost" onClick={() => setArchive(openMsg)} disabled={pending}>
                  Archive
                </Button>
              )}
            </div>
          </div>
        )}
      </Drawer>
      <ConfirmDialog
        open={!!archive}
        onClose={() => setArchive(null)}
        pending={pending}
        title="Archive this message?"
        confirmLabel="Archive"
        body="It moves out of the inbox. You can still find it under Archived."
        onConfirm={async () => {
          if (archive && (await setMessageStatus(archive, 'archived'))) setOpenMsg(null);
          setArchive(null);
        }}
      />
    </Card>
  );
}
