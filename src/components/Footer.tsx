import { Link } from 'react-router-dom';
import { Instagram, Linkedin, Mail, MapPin } from 'lucide-react';
import { useI18n } from '../lib/i18n';

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || 'nerveey.shop58@gmail.com';

const NAV_LINKS = [
  { name: 'Shop', href: '/shop' },
  { name: 'Collections', href: '/collections' },
  { name: 'About', href: '/about' },
  { name: 'Contact', href: '/contact' },
  { name: 'Newsletter', href: '/newsletter' },
];

const INFO_LINKS = [
  { name: 'Track Order', href: '/track-order' },
  { name: 'Shipping', href: '/shipping' },
  { name: 'Returns & Exchanges', href: '/returns' },
  { name: 'FAQ', href: '/faq' },
  { name: 'Size Guide', href: '/size-guide' },
  { name: 'Privacy', href: '/privacy' },
  { name: 'Terms', href: '/terms' },
];

export default function Footer() {
  const { t } = useI18n();
  return (
    <footer className="bg-white text-navy border-t border-navy/10">
      <div className="mx-auto max-w-7xl px-5 md:px-8 py-12">
        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-10">
          {/* Brand */}
          <div className="space-y-4">
            <div className="flex items-center">
              <img
                decoding="async"
                loading="lazy"
                src="/assets/images/nerve-logo-480.webp"
                srcSet="/assets/images/nerve-logo-480.webp 480w, /assets/images/nerve-logo.webp 960w"
                sizes="240px"
                alt="NERVE"
                width={960}
                height={321}
                className="h-8 w-auto"
                onError={e => {
                  // Fallback to text logo if image fails to load
                  e.currentTarget.style.display = 'none';
                  e.currentTarget.nextElementSibling?.classList.remove('hidden');
                }}
              />
              <h2 className="nv-heading text-2xl text-navy hidden">NERVE</h2>
            </div>
            <p className="text-sm text-navy/60">
              {t('Contemporary Egyptian streetwear. Cool but chic — Alexandria, Egypt.')}
            </p>
            <div className="flex items-center gap-3">
              <a
                href="https://www.linkedin.com/in/nerve-shop-b67623429"
                target="_blank"
                rel="noopener noreferrer"
                className="text-navy/60 hover:text-navy transition-colors"
                aria-label="LinkedIn"
              >
                <Linkedin size={20} />
              </a>
              <a
                href="https://www.tiktok.com/@user795916160817"
                target="_blank"
                rel="noopener noreferrer"
                className="text-navy/60 hover:text-navy transition-colors"
                aria-label="TikTok"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z" />
                </svg>
              </a>
              <a
                href="https://www.instagram.com/gotthenerve58/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-navy/60 hover:text-navy transition-colors"
                aria-label="Instagram"
              >
                <Instagram size={20} />
              </a>
            </div>
          </div>

          {/* Links */}
          <div>
            <h3 className="nv-heading text-lg mb-4">{t('Shop')}</h3>
            <ul className="space-y-2 text-sm text-navy/60">
              {NAV_LINKS.map(link => (
                <li key={link.name}>
                  <Link to={link.href} className="hover:text-navy transition-colors">
                    {t(link.name)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="nv-heading text-lg mb-4">{t('Help')}</h3>
            <ul className="space-y-2 text-sm text-navy/60">
              {INFO_LINKS.map(link => (
                <li key={link.name}>
                  <Link to={link.href} className="hover:text-navy transition-colors">
                    {t(link.name)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Contact */}
          <div>
            <h3 className="nv-heading text-lg mb-4">{t('Contact')}</h3>
            <ul className="space-y-2 text-sm text-navy/60">
              <li className="flex items-center gap-2">
                <Mail size={16} />
                <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:text-navy transition-colors">
                  {SUPPORT_EMAIL}
                </a>
              </li>
              <li className="flex items-center gap-2">
                <MapPin size={16} />
                <span>{t('Alexandria, Egypt')}</span>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-navy/10 flex flex-col md:flex-row justify-between items-center gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm text-navy/60">
              © {new Date().getFullYear()} NERVE. {t('All rights reserved')}.
            </p>
            <button
              type="button"
              data-testid="cookie-preferences"
              onClick={() => window.dispatchEvent(new Event('nerve:open-cookie-consent'))}
              className="text-sm text-navy/60 underline hover:text-navy transition-colors"
            >
              {t('Cookie preferences')}
            </button>
          </div>
          <p className="text-sm text-navy/60">
            Made with{' '}
            <a
              href="https://youssefmoharmportfolio.vercel.app"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-navy transition-colors underline"
            >
              moharm
            </a>{' '}
            in Egypt
          </p>
        </div>
      </div>
    </footer>
  );
}
