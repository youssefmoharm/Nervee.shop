import { safeLink, useSiteContent } from '../../lib/siteContent';
import ContentLink from '../ui/ContentLink';

/** Published announcement (Admin → Content → Announcement bar), or null when off. */
export function useAnnouncement() {
  const a = useSiteContent('announcement_bar');
  return a.enabled && a.text.trim() ? a : null;
}

/** Height of the bar; App adds a spacer of the same height so the fixed header never covers page content. */
export const ANNOUNCEMENT_HEIGHT_CLASS = 'h-9';

/** Thin bar rendered at the top of the fixed header. Plain text only; the link is restricted by safeLink. */
export default function AnnouncementBar() {
  const a = useAnnouncement();
  if (!a) return null;
  const link = safeLink(a.link);
  return (
    <div
      className={`${ANNOUNCEMENT_HEIGHT_CLASS} bg-white text-navy text-xs md:text-sm flex items-center justify-center gap-2 px-4 overflow-hidden`}
      role="region"
      aria-label="Announcement"
      data-testid="announcement-bar"
    >
      <span className="truncate">{a.text}</span>
      {link && (
        <ContentLink
          to={link}
          className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-70"
        >
          {a.link_label.trim() || 'Learn more'}
        </ContentLink>
      )}
    </div>
  );
}
