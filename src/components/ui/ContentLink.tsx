import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { safeLink } from '../../lib/siteContent';

/**
 * Link for admin-managed content: site paths use the router, https URLs open
 * in a new tab, anything else (javascript:, http:, malformed) renders as
 * plain text so a bad value can never become an unsafe link.
 */
export default function ContentLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: ReactNode;
}) {
  const href = safeLink(to);
  if (!href) return <span className={className}>{children}</span>;
  if (href.startsWith('/')) {
    return (
      <Link to={href} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} className={className} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
