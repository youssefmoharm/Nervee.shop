import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useAccess } from '../lib/access';
import { customers as api, type CustomerProfile as Profile } from '../lib/api';
import { useAdminQuery } from '../lib/hooks';
import { date, dateTime, money, num, titleCase } from '../lib/format';
import { BarList } from '../components/charts';
import { NotesPanel } from '../components/NotesPanel';
import {
  Badge,
  Card,
  EmptyState,
  PageHeader,
  QueryView,
  SkeletonRows,
  Stat,
  StatusBadge,
  TD,
  TH,
  Table,
  buttonClass,
} from '../components/ui';

/** One customer: orders, spend, favourite categories, returns, support. Identity is the order email. */
export default function CustomerProfile() {
  const { key = '' } = useParams<{ key: string }>();
  const query = useAdminQuery(() => api.profile(decodeURIComponent(key)), [key]);
  return (
    <div data-testid="customer-profile">
      <QueryView query={query} skeleton={<SkeletonRows rows={10} />}>
        {data =>
          data ? (
            <View data={data} />
          ) : (
            <EmptyState
              title="Customer not found"
              action={
                <Link to="/admin/customers" className={buttonClass()}>
                  Back to customers
                </Link>
              }
            />
          )
        }
      </QueryView>
    </div>
  );
}

function View({ data }: { data: Profile }) {
  const { can } = useAccess();
  const c = data.customer;
  return (
    <>
      <PageHeader
        eyebrow={
          <Link
            to="/admin/customers"
            className="inline-flex items-center gap-1 hover:text-admin-text"
          >
            <ArrowLeft size={13} aria-hidden /> Customers
          </Link>
        }
        title={c.name || 'Unnamed customer'}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{c.email}</span>
            {c.customer_id ? (
              <Badge tone="info" icon={false}>
                Registered {date(c.registered_at)}
              </Badge>
            ) : (
              <Badge tone="neutral" icon={false}>
                Guest checkout
              </Badge>
            )}
            {data.segments.map(s => (
              <Badge key={s} tone="accent" icon={false}>
                {s}
              </Badge>
            ))}
          </span>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat
          label="Orders"
          value={num(c.orders)}
          hint={c.cancelled_orders ? `${c.cancelled_orders} cancelled` : undefined}
        />
        <Stat label="Total spent" value={money(c.total_spent)} hint="Orders not cancelled" />
        <Stat label="Average order" value={money(c.aov)} />
        <Stat label="First order" value={date(c.first_order_at)} />
        <Stat label="Last order" value={date(c.last_order_at)} />
        <Stat
          label="Orders every"
          value={
            c.purchase_interval_days === null
              ? '—'
              : `${num(Math.round(c.purchase_interval_days))} days`
          }
          hint="Average gap between orders"
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Card title="Orders" bodyClassName="p-0">
            {data.orders.length === 0 ? (
              <EmptyState title="No orders yet" />
            ) : (
              <Table testId="customer-orders" minWidth={560}>
                <thead>
                  <tr>
                    <TH>Order</TH>
                    <TH>Date</TH>
                    <TH>Status</TH>
                    <TH>Payment</TH>
                    <TH align="right">Items</TH>
                    <TH align="right">Total</TH>
                  </tr>
                </thead>
                <tbody>
                  {data.orders.map(o => (
                    <tr key={o.id} className="border-t border-admin-border/70">
                      <TD>
                        <Link
                          to={`/admin/orders/${o.id}`}
                          className="font-medium text-admin-accent hover:underline"
                        >
                          {o.order_number}
                        </Link>
                        {o.discount_code && (
                          <div className="text-[11px] text-admin-faint">Code {o.discount_code}</div>
                        )}
                      </TD>
                      <TD className="text-admin-muted">{dateTime(o.placed_at)}</TD>
                      <TD>
                        <StatusBadge status={o.status} />
                      </TD>
                      <TD>
                        <StatusBadge status={o.payment_status} />
                      </TD>
                      <TD align="right" className="nv-num">
                        {o.items}
                      </TD>
                      <TD align="right" className="nv-num">
                        {money(o.total)}
                      </TD>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card title="Favourite categories">
              <BarList
                items={data.favorite_categories.map(f => ({
                  key: f.category,
                  label: f.category,
                  value: f.units,
                  display: `${num(f.units)} units`,
                }))}
                emptyText="No purchases yet."
              />
            </Card>
            <Card title="Recently bought">
              {data.recent_products.length === 0 ? (
                <p className="text-sm text-admin-muted">No purchases yet.</p>
              ) : (
                <ul className="space-y-2">
                  {data.recent_products.map(p => (
                    <li
                      key={`${p.product_id}-${p.last_bought}`}
                      className="flex items-center gap-3 text-sm"
                    >
                      <div className="h-10 w-8 shrink-0 overflow-hidden rounded bg-admin-subtle">
                        {p.image && (
                          <img src={p.image} alt="" className="h-full w-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        {p.product_id ? (
                          <Link
                            to={`/admin/products/${p.product_id}`}
                            className="block truncate text-admin-text hover:underline"
                          >
                            {p.name}
                          </Link>
                        ) : (
                          <span className="block truncate">{p.name}</span>
                        )}
                        <span className="text-xs text-admin-muted">
                          {p.units} × · {date(p.last_bought)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <Card title="Returns and refunds">
            {data.returns.length === 0 && data.refunds.length === 0 ? (
              <p className="text-sm text-admin-muted">None.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {data.returns.map(r => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/admin/returns?request=${r.id}`}
                      className="text-admin-accent hover:underline"
                    >
                      {titleCase(r.type)} · {r.order_number}
                    </Link>
                    <StatusBadge status={r.status} />
                    <span className="text-xs text-admin-muted">{date(r.requested_at)}</span>
                  </li>
                ))}
                {data.refunds.map(r => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/admin/orders/${r.order_id}#refunds`}
                      className="text-admin-accent hover:underline"
                    >
                      Refund {money(r.amount)} · {r.order_number}
                    </Link>
                    <StatusBadge
                      status={r.status}
                      label={r.status === 'completed' ? 'Verified' : undefined}
                    />
                    <span className="text-xs text-admin-muted">{date(r.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <Card title="Contact">
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-xs text-admin-muted">Email</dt>
                <dd className="break-all">{c.email}</dd>
              </div>
              <div>
                <dt className="text-xs text-admin-muted">Phone</dt>
                <dd>{c.phone ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-admin-muted">Location</dt>
                <dd>{[c.city, c.governorate].filter(Boolean).join(', ') || '—'}</dd>
              </div>
            </dl>
          </Card>
          {data.addresses.length > 0 && (
            <Card title="Saved addresses">
              <ul className="space-y-3 text-sm">
                {data.addresses.map((a, i) => (
                  <li key={i}>
                    <span className="font-medium">{a.label || 'Address'}</span>
                    {a.is_default && (
                      <Badge tone="neutral" icon={false} className="ml-2">
                        Default
                      </Badge>
                    )}
                    <p className="text-admin-muted">
                      {[a.address, a.city, a.governorate, a.postal_code].filter(Boolean).join(', ')}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {data.support && (
            <Card title="Support">
              {data.support.tickets.length === 0 && data.support.messages.length === 0 ? (
                <p className="text-sm text-admin-muted">No tickets or messages.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {data.support.tickets.map(t => (
                    <li key={t.id}>
                      <Link
                        to={`/admin/support?tab=tickets&ticket=${t.id}`}
                        className="text-admin-accent hover:underline"
                      >
                        {t.ticket_number}: {t.subject}
                      </Link>{' '}
                      <StatusBadge status={t.status} />
                    </li>
                  ))}
                  {data.support.messages.map(m => (
                    <li key={m.id}>
                      <Link
                        to="/admin/support?tab=messages"
                        className="text-admin-accent hover:underline"
                      >
                        Message: {m.subject}
                      </Link>{' '}
                      <span className="text-xs text-admin-muted">{date(m.created_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          <NotesPanel
            entity="customer"
            entityId={c.email_key}
            initial={data.notes}
            canWrite={can('customers.write') || can('support.write') || can('orders.write')}
          />
        </div>
      </div>
    </>
  );
}
