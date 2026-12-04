import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, History, ImagePlus, Loader2, Plus, Trash2 } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { useAccess } from '../lib/access';
import { CONTENT_KEYS, content as api, type ContentKey, type ContentState } from '../lib/api';
import { useAction, useAdminQuery } from '../lib/hooks';
import { dateTime, relative } from '../lib/format';
import { toAdminError } from '../lib/rpc';
import { IMAGE_ACCEPT, uploadImage } from '../lib/uploads';
import {
  CONTENT_DEFAULTS,
  CONTENT_SCHEMAS,
  safeLink,
  validateContent,
  type FieldDef,
} from '../../lib/siteContent';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  Input,
  Notice,
  PageHeader,
  QueryView,
  SkeletonRows,
  Textarea,
  Toggle,
  cx,
} from '../components/ui';

type Value = Record<string, unknown>;

export default function Content() {
  const query = useAdminQuery(() => api.all(), []);
  const [params, setParams] = useSearchParams();
  const raw = params.get('key') as ContentKey | null;
  const key: ContentKey = raw && CONTENT_KEYS.includes(raw) ? raw : 'announcement_bar';
  return (
    <div data-testid="content-page">
      <PageHeader
        title="Storefront content"
        description="Edit store text and banners as a draft, preview it, then publish. Every published version is kept and can be restored."
      />
      <QueryView query={query} skeleton={<SkeletonRows rows={8} />}>
        {all => (
          <div className="grid gap-4 lg:grid-cols-4">
            <Card className="lg:col-span-1" bodyClassName="p-2">
              <nav aria-label="Content sections">
                <ul className="space-y-0.5">
                  {CONTENT_KEYS.map(k => {
                    const s = all[k];
                    return (
                      <li key={k}>
                        <button
                          type="button"
                          aria-current={k === key ? 'page' : undefined}
                          onClick={() => setParams({ key: k }, { replace: true })}
                          className={cx(
                            'w-full rounded-lg px-3 py-2 text-left text-sm',
                            k === key
                              ? 'bg-admin-subtle font-medium text-admin-text'
                              : 'text-admin-muted hover:bg-admin-subtle/60',
                          )}
                        >
                          <span className="block">{CONTENT_SCHEMAS[k].title}</span>
                          <span className="text-[11px] text-admin-faint">
                            {s.draft
                              ? 'Unpublished draft'
                              : s.published
                              ? `Live · v${s.published.version}`
                              : 'Using built-in text'}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </nav>
            </Card>
            <div className="min-w-0 lg:col-span-3">
              <Editor key={key} state={all[key]} onChanged={query.reload} />
            </div>
          </div>
        )}
      </QueryView>
    </div>
  );
}

function initialValue(state: ContentState): Value {
  const base = CONTENT_DEFAULTS[state.key] as unknown as Value;
  return { ...base, ...(state.draft?.content ?? state.published?.content ?? {}) };
}

function Editor({ state, onChanged }: { state: ContentState; onChanged: () => void }) {
  const { can } = useAccess();
  const canWrite = can('content.write');
  const canPublish = can('content.publish');
  const { run, pending } = useAction();
  const schema = CONTENT_SCHEMAS[state.key];
  const [value, setValue] = useState<Value>(() => initialValue(state));
  const [saved, setSaved] = useState(() => JSON.stringify(initialValue(state)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<'publish' | 'discard' | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    const v = initialValue(state);
    setValue(v);
    setSaved(JSON.stringify(v));
    setErrors({});
  }, [state]);

  const dirty = JSON.stringify(value) !== saved;
  const hasDraft = !!state.draft;

  const saveDraft = async () => {
    const found = validateContent(state.key, value);
    setErrors(found);
    if (Object.keys(found).length) return false;
    const ok = await run(() => api.saveDraft(state.key, value), {
      success: 'Draft saved',
      error: 'Draft not saved',
    });
    if (ok === undefined) return false;
    setSaved(JSON.stringify(value));
    onChanged();
    return true;
  };

  const publish = async () => {
    if (dirty && !(await saveDraft())) {
      setConfirm(null);
      return;
    }
    const ok = await run(() => api.publish(state.key), {
      success: `${schema.title} published`,
      error: 'Not published',
    });
    setConfirm(null);
    if (ok !== undefined) onChanged();
  };

  const discard = async () => {
    const ok = await run(() => api.discard(state.key), {
      success: 'Draft discarded',
      error: 'Draft not discarded',
    });
    setConfirm(null);
    if (ok !== undefined) onChanged();
  };

  const list = schema.list;
  const items = list ? (value[list.key] as Value[] | undefined) ?? [] : [];
  const setItems = (next: Value[]) => list && setValue(v => ({ ...v, [list.key]: next }));

  return (
    <div className="space-y-4">
      <Card
        title={schema.title}
        description={schema.description}
        actions={
          <Button
            size="sm"
            variant="ghost"
            icon={<History size={14} aria-hidden />}
            onClick={() => setHistoryOpen(true)}
          >
            History
          </Button>
        }
        testId={`content-editor-${state.key}`}
      >
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-admin-muted">
          {state.published ? (
            <Badge tone="good">Live v{state.published.version}</Badge>
          ) : (
            <Badge tone="neutral" icon={false}>
              Not published, the store shows built-in text
            </Badge>
          )}
          {state.published && <span>Published {relative(state.published.published_at)}</span>}
          {hasDraft && <Badge tone="warn">Draft saved {relative(state.draft!.updated_at)}</Badge>}
          {dirty && (
            <Badge tone="info" icon={false}>
              Unsaved edits
            </Badge>
          )}
        </div>
        {!canWrite && (
          <div className="mb-4">
            <Notice tone="info">Your role can publish drafts but not edit content.</Notice>
          </div>
        )}
        <fieldset disabled={!canWrite} className="m-0 min-w-0 space-y-4 border-0 p-0">
          {schema.fields.map(f => (
            <FieldInput
              key={f.key}
              def={f}
              id={`c-${f.key}`}
              value={value[f.key]}
              error={errors[f.key]}
              onChange={v => setValue(prev => ({ ...prev, [f.key]: v }))}
            />
          ))}
          {list && (
            <div className="space-y-3">
              {errors[list.key] && (
                <p className="text-xs text-admin-bad" role="alert">
                  {errors[list.key]}
                </p>
              )}
              {items.length === 0 && (
                <p className="text-sm text-admin-muted">No {list.label.toLowerCase()} yet.</p>
              )}
              {items.map((item, i) => (
                <div key={i} className="rounded-lg border border-admin-border p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-medium text-admin-muted">
                      {list.itemLabel} {i + 1}
                    </span>
                    <div className="flex">
                      <IconButton
                        label={`Move ${list.itemLabel.toLowerCase()} ${i + 1} up`}
                        disabled={i === 0}
                        onClick={() => setItems(swap(items, i, i - 1))}
                        className="h-8 w-8"
                      >
                        <ArrowUp size={14} />
                      </IconButton>
                      <IconButton
                        label={`Move ${list.itemLabel.toLowerCase()} ${i + 1} down`}
                        disabled={i === items.length - 1}
                        onClick={() => setItems(swap(items, i, i + 1))}
                        className="h-8 w-8"
                      >
                        <ArrowDown size={14} />
                      </IconButton>
                      <IconButton
                        label={`Remove ${list.itemLabel.toLowerCase()} ${i + 1}`}
                        onClick={() => setItems(items.filter((_, j) => j !== i))}
                        className="h-8 w-8 hover:text-admin-bad"
                      >
                        <Trash2 size={14} />
                      </IconButton>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {list.fields.map(f => (
                      <FieldInput
                        key={f.key}
                        def={f}
                        id={`c-${list.key}-${i}-${f.key}`}
                        value={item[f.key]}
                        error={errors[`${list.key}.${i}.${f.key}`]}
                        onChange={v =>
                          setItems(items.map((x, j) => (j === i ? { ...x, [f.key]: v } : x)))
                        }
                        wide={f.kind === 'textarea'}
                      />
                    ))}
                  </div>
                </div>
              ))}
              {items.length < list.max && (
                <Button
                  size="sm"
                  icon={<Plus size={14} aria-hidden />}
                  onClick={() =>
                    setItems([
                      ...items,
                      Object.fromEntries(
                        list.fields.map(f => [f.key, f.kind === 'boolean' ? false : '']),
                      ),
                    ])
                  }
                >
                  Add {list.itemLabel.toLowerCase()}
                </Button>
              )}
            </div>
          )}
        </fieldset>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-admin-border pt-4">
          {canWrite && hasDraft && (
            <Button variant="ghost" onClick={() => setConfirm('discard')} disabled={pending}>
              Discard draft
            </Button>
          )}
          {canWrite && (
            <Button
              onClick={() => void saveDraft()}
              loading={pending}
              disabled={!dirty}
              data-testid="content-save-draft"
            >
              Save draft
            </Button>
          )}
          {canPublish && (
            <Button
              variant="primary"
              onClick={() => setConfirm('publish')}
              disabled={pending || (!hasDraft && !dirty)}
              data-testid="content-publish"
            >
              Publish
            </Button>
          )}
        </div>
      </Card>

      <Card
        title="Preview"
        description="How the store renders the current edits (plain text; links are checked)."
      >
        <Preview keyName={state.key} value={value} />
      </Card>

      <ConfirmDialog
        open={confirm === 'publish'}
        onClose={() => setConfirm(null)}
        onConfirm={() => void publish()}
        pending={pending}
        tone="primary"
        title={`Publish ${schema.title.toLowerCase()}?`}
        confirmLabel="Publish"
        body={`${
          dirty ? 'Your edits are saved as a draft and then published. ' : ''
        }Shoppers see the change on their next page load. The previous version stays in the history.`}
      />
      <ConfirmDialog
        open={confirm === 'discard'}
        onClose={() => setConfirm(null)}
        onConfirm={() => void discard()}
        pending={pending}
        title="Discard the draft?"
        confirmLabel="Discard"
        body="The editor goes back to the live version. The live store is not affected."
      />
      <HistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        keyName={state.key}
        onRestored={onChanged}
      />
    </div>
  );
}

function swap<T>(list: T[], a: number, b: number): T[] {
  const next = [...list];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}

function FieldInput({
  def,
  id,
  value,
  error,
  onChange,
  wide,
}: {
  def: FieldDef;
  id: string;
  value: unknown;
  error?: string;
  onChange: (v: unknown) => void;
  wide?: boolean;
}) {
  if (def.kind === 'boolean')
    return (
      <Toggle
        checked={value === true}
        onChange={onChange}
        label={def.label}
        description={def.hint}
      />
    );
  const text = typeof value === 'string' ? value : '';
  const counter = def.max ? `${text.length}/${def.max}` : undefined;
  const hint = [def.hint, counter].filter(Boolean).join(' · ') || undefined;
  return (
    <Field
      label={def.label}
      htmlFor={id}
      error={error}
      hint={hint}
      required={def.required}
      className={wide ? 'sm:col-span-2' : undefined}
    >
      {def.kind === 'textarea' ? (
        <Textarea
          id={id}
          rows={3}
          maxLength={def.max}
          value={text}
          onChange={e => onChange(e.target.value)}
        />
      ) : def.kind === 'image' ? (
        <ImageField id={id} value={text} onChange={onChange} />
      ) : (
        <Input
          id={id}
          type={def.kind === 'email' ? 'email' : 'text'}
          maxLength={def.max}
          value={text}
          onChange={e => onChange(e.target.value)}
          placeholder={
            def.kind === 'link'
              ? '/shop or https://…'
              : def.kind === 'url'
              ? 'https://…'
              : undefined
          }
        />
      )}
    </Field>
  );
}

function ImageField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-20 w-32 items-center justify-center overflow-hidden rounded-lg border border-admin-border bg-admin-subtle text-admin-faint">
        {busy ? (
          <Loader2 size={18} className="animate-spin" aria-hidden />
        ) : value ? (
          <img src={value} alt="" className="h-full w-full object-cover" />
        ) : (
          <ImagePlus size={18} aria-hidden />
        )}
      </div>
      <div className="flex flex-col gap-1">
        <Button size="sm" onClick={() => ref.current?.click()} disabled={busy} id={id}>
          {value ? 'Replace image' : 'Upload image'}
        </Button>
        {value && (
          <button
            type="button"
            className="text-left text-xs text-admin-muted hover:text-admin-bad"
            onClick={() => onChange('')}
          >
            Remove
          </button>
        )}
      </div>
      <input
        ref={ref}
        type="file"
        accept={IMAGE_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={async e => {
          const file = e.target.files?.[0];
          if (!file) return;
          setBusy(true);
          try {
            onChange(await uploadImage('content-images', 'site', file));
          } catch (err) {
            showToast(`Upload failed: ${toAdminError(err).message}`, 'error', 6000);
          } finally {
            setBusy(false);
            e.target.value = '';
          }
        }}
      />
    </div>
  );
}

function Preview({ keyName, value }: { keyName: ContentKey; value: Value }) {
  const s = (k: string) => (typeof value[k] === 'string' ? (value[k] as string) : '');
  const link = (k: string) => safeLink(value[k]);
  const box = 'rounded-lg border border-admin-border bg-white p-4 text-[#1f2a44]';
  switch (keyName) {
    case 'announcement_bar':
      return value.enabled ? (
        <div className="rounded-lg bg-[#1f2a44] px-4 py-2 text-center text-xs tracking-wide text-white">
          {s('text') || 'Message'}{' '}
          {link('link') && <span className="underline">{s('link_label') || 'Learn more'}</span>}
        </div>
      ) : (
        <p className="text-sm text-admin-muted">The bar is hidden.</p>
      );
    case 'promo_banner':
      return value.enabled ? (
        <div className={cx(box, 'flex items-center gap-4')}>
          {link('image') && (
            <img src={link('image')!} alt="" className="h-20 w-28 rounded object-cover" />
          )}
          <div>
            <p className="font-semibold uppercase">{s('title') || 'Title'}</p>
            <p className="text-sm opacity-70">{s('text')}</p>
            {s('cta_label') && (
              <span className="mt-2 inline-block border border-current px-3 py-1 text-xs uppercase">
                {s('cta_label')}
              </span>
            )}
          </div>
        </div>
      ) : (
        <p className="text-sm text-admin-muted">The banner is hidden.</p>
      );
    case 'home_hero':
    case 'faq': {
      const items =
        (value[keyName === 'home_hero' ? 'slides' : 'items'] as Value[] | undefined) ?? [];
      if (items.length === 0) return <EmptyState title="Nothing to preview" />;
      return (
        <ol className="space-y-2">
          {items.map((it, i) => (
            <li key={i} className={box}>
              <p className="font-semibold">{String(it.eyebrow ?? it.question ?? '')}</p>
              <p className="text-sm opacity-70">{String(it.description ?? it.answer ?? '')}</p>
              {it.cta_label ? (
                <p className="mt-1 text-xs underline">
                  {String(it.cta_label)} → {safeLink(it.cta_link) ?? 'invalid link'}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      );
    }
    default:
      return (
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {CONTENT_SCHEMAS[keyName].fields.map(f => (
            <div key={f.key}>
              <dt className="text-xs text-admin-muted">{f.label}</dt>
              <dd className="text-admin-text">
                {f.kind === 'boolean' ? (value[f.key] ? 'Shown' : 'Hidden') : s(f.key) || '—'}
              </dd>
            </div>
          ))}
        </dl>
      );
  }
}

function HistoryDrawer({
  open,
  onClose,
  keyName,
  onRestored,
}: {
  open: boolean;
  onClose: () => void;
  keyName: ContentKey;
  onRestored: () => void;
}) {
  const { can } = useAccess();
  const { run, pending } = useAction();
  const q = useAdminQuery(() => api.versions(keyName), [keyName, open], { enabled: open });
  const [restore, setRestore] = useState<number | null>(null);
  const rows = useMemo(() => q.data ?? [], [q.data]);
  return (
    <Drawer open={open} onClose={onClose} title={`${CONTENT_SCHEMAS[keyName].title} history`}>
      {q.loading && !q.data ? (
        <SkeletonRows rows={5} />
      ) : rows.length === 0 ? (
        <EmptyState title="Never published" description="Published versions appear here." />
      ) : (
        <ol className="space-y-3">
          {rows.map(v => (
            <li key={v.version} className="rounded-lg border border-admin-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">Version {v.version}</span>
                {can('content.publish') && (
                  <Button size="sm" variant="ghost" onClick={() => setRestore(v.version)}>
                    Restore
                  </Button>
                )}
              </div>
              <p className="text-xs text-admin-muted">
                {dateTime(v.published_at)}
                {v.published_by_email ? ` · ${v.published_by_email}` : ''}
              </p>
              <pre className="mt-2 max-h-40 overflow-auto rounded bg-admin-subtle p-2 text-[11px] text-admin-muted">
                {JSON.stringify(v.content, null, 2)}
              </pre>
            </li>
          ))}
        </ol>
      )}
      <ConfirmDialog
        open={restore !== null}
        onClose={() => setRestore(null)}
        tone="primary"
        pending={pending}
        title={`Restore version ${restore}?`}
        confirmLabel="Restore as draft"
        body="The version is copied into the draft (replacing any current draft). Publish it to make it live."
        onConfirm={async () => {
          const ok = await run(() => api.restore(keyName, restore!), {
            success: `Version ${restore} restored as a draft`,
            error: 'Not restored',
          });
          setRestore(null);
          if (ok !== undefined) {
            onClose();
            onRestored();
          }
        }}
      />
    </Drawer>
  );
}
