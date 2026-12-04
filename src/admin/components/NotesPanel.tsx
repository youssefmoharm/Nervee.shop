import { useState } from 'react';
import { Lock, MessageSquarePlus } from 'lucide-react';
import { notes as notesApi, type AdminNote, type NoteEntity } from '../lib/api';
import { useAction, useAdminQuery } from '../lib/hooks';
import { dateTime } from '../lib/format';
import { Button, Card, QueryView, Textarea } from './ui';

/**
 * Internal notes (append-only; never shown to customers). The database
 * decides who may add notes for each entity type.
 */
export function NotesPanel({
  entity,
  entityId,
  canWrite,
  initial,
  title = 'Internal notes',
}: {
  entity: NoteEntity;
  entityId: string;
  canWrite: boolean;
  initial?: AdminNote[];
  title?: string;
}) {
  const query = useAdminQuery(
    () => (initial && entityId ? Promise.resolve(initial) : notesApi.list(entity, entityId)),
    [entity, entityId],
  );
  const { run, pending } = useAction();
  const [body, setBody] = useState('');

  const add = async () => {
    const text = body.trim();
    if (!text) return;
    const note = await run(() => notesApi.add(entity, entityId, text), {
      success: 'Note added',
      error: 'Could not add note',
    });
    if (note) {
      setBody('');
      query.setData([note, ...(query.data ?? [])]);
    }
  };

  return (
    <Card
      title={title}
      description={
        <span className="inline-flex items-center gap-1">
          <Lock size={11} aria-hidden /> Visible to the admin team only. Notes cannot be edited or
          deleted.
        </span>
      }
      testId="notes-panel"
    >
      {canWrite && (
        <div className="mb-4">
          <Textarea
            value={body}
            onChange={e => setBody(e.target.value)}
            maxLength={2000}
            placeholder="Add a note for the team…"
            aria-label="New internal note"
            rows={3}
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[11px] text-admin-faint">{body.length}/2000</span>
            <Button
              size="sm"
              variant="primary"
              icon={<MessageSquarePlus size={14} />}
              onClick={add}
              loading={pending}
              disabled={!body.trim()}
            >
              Add note
            </Button>
          </div>
        </div>
      )}
      <QueryView query={query}>
        {list =>
          list.length === 0 ? (
            <p className="text-sm text-admin-muted">No notes yet.</p>
          ) : (
            <ol className="space-y-3">
              {list.map(n => (
                <li
                  key={n.id}
                  className="rounded-lg border border-admin-border bg-admin-subtle/50 p-3"
                >
                  <p className="whitespace-pre-wrap break-words text-sm text-admin-text">
                    {n.body}
                  </p>
                  <p className="mt-1.5 text-[11px] text-admin-faint">
                    {n.author_email ?? 'Unknown'} · {dateTime(n.created_at)}
                  </p>
                </li>
              ))}
            </ol>
          )
        }
      </QueryView>
    </Card>
  );
}
