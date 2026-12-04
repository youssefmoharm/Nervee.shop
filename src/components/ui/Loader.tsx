import { useEffect, useState } from 'react';
import { fetchPriority } from '../../lib/images';

export default function Loader({ onDone }: { onDone: () => void }) {
  const [phase, setPhase] = useState<'grid' | 'logo' | 'exit'>('grid');

  useEffect(() => {
    const t1 = setTimeout(() => setPhase('logo'), 350);
    const t2 = setTimeout(() => setPhase('exit'), 1250);
    const t3 = setTimeout(onDone, 1700);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [onDone]);

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[100] bg-navy flex flex-col items-center justify-center transition-opacity duration-500 ${
        phase === 'exit' ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div
        className={`transition-all duration-700 ${
          phase !== 'grid' ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3'
        }`}
      >
        <img
          decoding="async"
          {...fetchPriority('high')}
          src="/assets/images/nerve-logo-480.webp"
          srcSet="/assets/images/nerve-logo-480.webp 480w, /assets/images/nerve-logo.webp 960w"
          sizes="240px"
          alt="NERVE"
          width={960}
          height={321}
          className="h-16 md:h-20 w-auto mx-auto mb-4 brightness-0 invert"
          onError={e => {
            // Fallback to text logo if image fails to load
            e.currentTarget.style.display = 'none';
            const fallback = e.currentTarget.nextElementSibling as HTMLElement;
            if (fallback) fallback.classList.remove('hidden');
          }}
        />
        <h1 className="nv-heading text-white text-5xl md:text-7xl tracking-wide text-center hidden">
          NERVE
        </h1>
      </div>
      <p
        className={`nv-eyebrow text-silver mt-3 transition-all duration-700 delay-100 ${
          phase !== 'grid' ? 'opacity-100' : 'opacity-0'
        }`}
      >
        Concept Store
      </p>
    </div>
  );
}
