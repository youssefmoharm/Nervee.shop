import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { analytics } from '../lib/api';
import { useAdminQuery } from '../lib/hooks';
import { date, dateTime, num, relative, titleCase } from '../lib/format';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Notice,
  PageHeader,
  QueryView,
  SkeletonRows,
  Stat,
  TD,
  TH,
  Table,
} from '../components/ui';

/** Operational checks computed by admin_system_health from live tables. */
export default function System() {
  const q = useAdminQuery(() => analytics.health(), [], { refreshMs: 120_000 });
  return (
    <div data-testid="system-page">
      <PageHeader
        title="System health"
        description="Email delivery, scheduled jobs, stuck orders, stock ledger consistency and tracking, checked against the live database."
        actions={
          <Button
            icon={<RefreshCw size={14} aria-hidden />}
            onClick={q.reload}
            loading={q.refreshing}
          >
            Check again
          </Button>
        }
      />
      <QueryView query={q} skeleton={<SkeletonRows rows={10} />}>
        {h => {
          const issues: string[] = [];
          if (h.email.failed_7d > 0)
            issues.push(`${h.email.failed_7d} emails failed in the last 7 days`);
          if (h.orders.stale_placed > 0)
            issues.push(`${h.orders.stale_placed} orders unconfirmed for over 24 hours`);
          if (h.orders.stale_shipped > 0)
            issues.push(
              `${h.orders.stale_shipped} orders shipped over 7 days ago and not delivered`,
            );
          if (h.orders.delivered_unpaid > 0)
            issues.push(`${h.orders.delivered_unpaid} delivered orders without a captured payment`);
          if (h.inventory.ledger_mismatches > 0)
            issues.push(
              `${h.inventory.ledger_mismatches} stock records differ from the movement ledger`,
            );
          if ((h.jobs ?? []).some(j => (j.failures_7d ?? 0) > 0))
            issues.push('A scheduled job failed in the last 7 days');
          return (
            <div className="space-y-4">
              {issues.length === 0 ? (
                <Notice tone="good" title="All checks passed">
                  Checked {relative(h.checked_at)}.
                </Notice>
              ) : (
                <Notice
                  tone="warn"
                  title={`${issues.length} thing${issues.length === 1 ? '' : 's'} need attention`}
                >
                  <ul className="list-disc pl-4">
                    {issues.map(i => (
                      <li key={i}>{i}</li>
                    ))}
                  </ul>
                </Notice>
              )}
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat
                  label="Emails sent (7 days)"
                  value={num(h.email.sent_7d)}
                  hint={`${num(h.email.failed_7d)} failed`}
                  tone={h.email.failed_7d ? 'warn' : undefined}
                />
                <Stat
                  label="Payments captured (30 days)"
                  value={num(h.payments.captured_30d)}
                  hint={`${num(h.payments.failed_30d)} failed · ${num(
                    h.payments.pending_30d,
                  )} pending`}
                />
                <Stat
                  label="Last order"
                  value={h.orders.last_order_at ? relative(h.orders.last_order_at) : 'None yet'}
                />
                <Stat
                  label="Tracking events (24 h)"
                  value={num(h.tracking.events_24h)}
                  hint={
                    h.tracking.tracking_since
                      ? `Since ${date(h.tracking.tracking_since)}`
                      : 'Not started'
                  }
                />
                <Stat label="Stock movements (24 h)" value={num(h.inventory.movements_24h)} />
                <Stat
                  label="Ledger mismatches"
                  value={num(h.inventory.ledger_mismatches)}
                  tone={h.inventory.ledger_mismatches ? 'bad' : undefined}
                  hint={`${num(h.inventory.skus_without_ledger)} sizes without history`}
                />
                <Stat label="Notifications (24 h)" value={num(h.notifications_24h)} />
                <Stat label="Audit entries (24 h)" value={num(h.audit_entries_24h)} />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title="Scheduled jobs" bodyClassName="p-0">
                  {h.jobs === null ? (
                    <div className="p-4 text-sm text-admin-muted">
                      Job status is not available (pg_cron is not installed on this database).
                    </div>
                  ) : h.jobs.length === 0 ? (
                    <EmptyState title="No scheduled jobs" />
                  ) : (
                    <Table minWidth={520}>
                      <thead>
                        <tr>
                          <TH>Job</TH>
                          <TH>Schedule</TH>
                          <TH>Last run</TH>
                          <TH align="right">Failures (7 d)</TH>
                        </tr>
                      </thead>
                      <tbody>
                        {h.jobs.map(j => (
                          <tr key={j.name} className="border-t border-admin-border/70">
                            <TD>
                              {j.name}{' '}
                              {!j.active && (
                                <Badge tone="neutral" icon={false}>
                                  Paused
                                </Badge>
                              )}
                            </TD>
                            <TD className="font-mono text-xs">{j.schedule}</TD>
                            <TD className="text-admin-muted">
                              {j.last_run ? relative(j.last_run) : '—'}{' '}
                              {j.last_status && (
                                <Badge tone={j.last_status === 'succeeded' ? 'good' : 'bad'}>
                                  {titleCase(j.last_status)}
                                </Badge>
                              )}
                              {j.last_message && j.last_status !== 'succeeded' && (
                                <div className="max-w-[260px] truncate text-xs">
                                  {j.last_message}
                                </div>
                              )}
                            </TD>
                            <TD align="right" className="nv-num">
                              {num(j.failures_7d ?? 0)}
                            </TD>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>
                <Card title="Email by type (7 days)" bodyClassName="p-0">
                  {h.email.by_type.length === 0 ? (
                    <EmptyState title="No emails sent" />
                  ) : (
                    <Table minWidth={360}>
                      <thead>
                        <tr>
                          <TH>Type</TH>
                          <TH align="right">Sent</TH>
                          <TH align="right">Failed</TH>
                        </tr>
                      </thead>
                      <tbody>
                        {h.email.by_type.map(e => (
                          <tr key={e.type} className="border-t border-admin-border/70">
                            <TD>{titleCase(e.type)}</TD>
                            <TD align="right" className="nv-num">
                              {num(e.sent)}
                            </TD>
                            <TD align="right" className="nv-num">
                              {e.failed ? (
                                <span className="text-admin-bad">{num(e.failed)}</span>
                              ) : (
                                '0'
                              )}
                            </TD>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                  {h.email.last_failure && (
                    <div className="border-t border-admin-border p-4 text-xs text-admin-muted">
                      Last failure {dateTime(h.email.last_failure.at)} (
                      {titleCase(h.email.last_failure.type)}): {h.email.last_failure.error}
                    </div>
                  )}
                </Card>
              </div>
              <Card title="Orders needing action">
                <ul className="space-y-1 text-sm">
                  <li>
                    <Link
                      to="/admin/orders?status=stale"
                      className="text-admin-accent hover:underline"
                    >
                      {num(h.orders.stale_placed + h.orders.stale_shipped)} stale orders
                    </Link>
                  </li>
                  <li className="text-admin-muted">
                    {num(h.orders.delivered_unpaid)} delivered orders without a recorded payment
                  </li>
                </ul>
              </Card>
            </div>
          );
        }}
      </QueryView>
    </div>
  );
}
