import { Suspense, lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Lock } from 'lucide-react';
import './theme.css';
import AdminRoute from '../components/auth/AdminRoute';
import { useAuth } from '../context/AuthContext';
import { useSEO } from '../hooks/useSEO';
import { AdminAccessProvider, useAccess, type Permission } from './lib/access';
import { ReportRangeProvider } from './lib/dates';
import { AdminThemeProvider } from './lib/theme';
import { NAV } from './nav';
import { Shell } from './components/Shell';
import { PageErrorBoundary } from './components/PageErrorBoundary';
import { Button, EmptyState, ErrorState, SkeletonRows } from './components/ui';

const Overview = lazy(() => import('./pages/Overview'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Finance = lazy(() => import('./pages/Finance'));
const Reports = lazy(() => import('./pages/Reports'));
const Orders = lazy(() => import('./pages/Orders'));
const OrderDetail = lazy(() => import('./pages/OrderDetail'));
const Returns = lazy(() => import('./pages/Returns'));
const Products = lazy(() => import('./pages/Products'));
const ProductEditor = lazy(() => import('./pages/ProductEditor'));
const ProductAnalytics = lazy(() => import('./pages/ProductAnalytics'));
const Inventory = lazy(() => import('./pages/Inventory'));
const Customers = lazy(() => import('./pages/Customers'));
const CustomerProfile = lazy(() => import('./pages/CustomerProfile'));
const Promotions = lazy(() => import('./pages/Promotions'));
const Newsletter = lazy(() => import('./pages/Newsletter'));
const Content = lazy(() => import('./pages/Content'));
const Support = lazy(() => import('./pages/Support'));
const Notifications = lazy(() => import('./pages/Notifications'));
const Team = lazy(() => import('./pages/Team'));
const Audit = lazy(() => import('./pages/Audit'));
const System = lazy(() => import('./pages/System'));

function PageFallback() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading page">
      <div className="h-8 w-56 animate-pulse rounded-md bg-admin-subtle" />
      <SkeletonRows rows={8} />
    </div>
  );
}

/** Route-level gate; the database enforces the same permission on every call. */
function Require({ any, children }: { any: readonly Permission[]; children: ReactNode }) {
  const { canAny } = useAccess();
  if (any.length > 0 && !canAny(any)) {
    return (
      <EmptyState
        icon={<Lock size={20} aria-hidden />}
        title="Not available for your role"
        description="Your role does not include access to this page. Ask a Super Admin if you need it."
        testId="admin-forbidden"
      />
    );
  }
  return <>{children}</>;
}

function Home() {
  const { can, canAny } = useAccess();
  if (can('dashboard.view')) return <Overview />;
  const first = NAV.flatMap(g => g.items).find(i => i.any.length > 0 && canAny(i.any));
  return <Navigate to={first?.to ?? '/admin/notifications'} replace />;
}

function AdminNotFound() {
  return (
    <EmptyState
      title="Admin page not found"
      description="The page you were looking for does not exist or has moved."
      action={
        <Button
          variant="primary"
          onClick={() =>
            window.history.length > 1 ? window.history.back() : window.location.assign('/admin')
          }
        >
          Go back
        </Button>
      }
      testId="admin-not-found"
    />
  );
}

function AccessGate({ children }: { children: ReactNode }) {
  const { access, loading, error, reload } = useAccess();
  if (loading && !access) {
    return (
      <div
        className="flex min-h-screen items-center justify-center"
        role="status"
        aria-label="Loading admin"
      >
        <div className="h-10 w-10 animate-pulse rounded-full bg-admin-subtle" />
      </div>
    );
  }
  if (error && !access) {
    return (
      <div className="mx-auto max-w-lg pt-24">
        <ErrorState error={error} onRetry={reload} />
      </div>
    );
  }
  if (!access) {
    return (
      <div
        className="flex min-h-screen items-center justify-center"
        data-testid="admin-access-denied"
      >
        <EmptyState
          icon={<Lock size={20} aria-hidden />}
          title="Access Denied"
          description="Your account is not on the admin team."
        />
      </div>
    );
  }
  return <>{children}</>;
}

function AdminRoutes() {
  const { pathname } = useLocation();
  const page = (any: readonly Permission[], el: ReactNode) => <Require any={any}>{el}</Require>;
  return (
    <PageErrorBoundary resetKey={pathname}>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route index element={<Home />} />
          <Route path="analytics" element={page(['analytics.view'], <Analytics />)} />
          <Route path="finance" element={page(['finance.view'], <Finance />)} />
          <Route path="reports" element={page(['reports.export'], <Reports />)} />
          <Route path="orders" element={page(['orders.view'], <Orders />)} />
          <Route path="orders/:id" element={page(['orders.view'], <OrderDetail />)} />
          <Route path="returns" element={page(['returns.view', 'orders.refund'], <Returns />)} />
          <Route path="products" element={page(['products.view'], <Products />)} />
          <Route path="products/new" element={page(['products.write'], <ProductEditor />)} />
          <Route path="products/:id" element={page(['products.view'], <ProductEditor />)} />
          <Route
            path="products/:id/analytics"
            element={page(['products.view'], <ProductAnalytics />)}
          />
          <Route path="inventory" element={page(['inventory.view'], <Inventory />)} />
          <Route path="customers" element={page(['customers.view'], <Customers />)} />
          <Route path="customers/:key" element={page(['customers.view'], <CustomerProfile />)} />
          <Route path="promotions" element={page(['marketing.view'], <Promotions />)} />
          <Route path="discounts" element={<Navigate to="/admin/promotions" replace />} />
          <Route path="newsletter" element={page(['marketing.view'], <Newsletter />)} />
          <Route path="content" element={page(['content.write', 'content.publish'], <Content />)} />
          <Route path="support" element={page(['support.view'], <Support />)} />
          <Route path="contacts" element={<Navigate to="/admin/support?tab=messages" replace />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="team" element={page(['team.manage'], <Team />)} />
          <Route path="audit" element={page(['audit.view'], <Audit />)} />
          <Route path="system" element={page(['system.view'], <System />)} />
          <Route path="*" element={<AdminNotFound />} />
        </Routes>
      </Suspense>
    </PageErrorBoundary>
  );
}

function SignedInAdmin() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <AdminAccessProvider userId={user.id} email={user.email ?? null}>
      <AccessGate>
        <ReportRangeProvider>
          <Shell>
            <AdminRoutes />
          </Shell>
        </ReportRangeProvider>
      </AccessGate>
    </AdminAccessProvider>
  );
}

/**
 * The admin control center (lazy-loaded from App.tsx: storefront visitors
 * never download it). AdminRoute keeps the existing sign-in and
 * admin-membership gate; roles and permissions come from admin_my_access.
 */
export default function AdminApp() {
  // Admin routes must never be indexed and must not inherit the previous
  // page's title or canonical URL (AUDIT SEO-03).
  useSEO({
    title: 'Admin — NERVE',
    description: 'NERVE store administration.',
    robots: 'noindex, nofollow',
  });
  return (
    <AdminThemeProvider>
      {resolved => (
        <div
          className="nv-admin min-h-screen bg-admin-bg font-body text-admin-text antialiased"
          data-theme={resolved}
        >
          <AdminRoute>
            <SignedInAdmin />
          </AdminRoute>
        </div>
      )}
    </AdminThemeProvider>
  );
}
