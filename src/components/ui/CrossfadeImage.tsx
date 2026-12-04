/**
 * Main product photo with a short cross-fade when the photo changes (size or
 * thumbnail switch). The new photo is stacked on top of the old one and fades
 * in only after it has loaded, so the frame never flashes empty and the
 * layout never moves (layers are absolutely positioned inside the parent's
 * fixed aspect-ratio box).
 */
import { useEffect, useRef, useState } from 'react';
import { safeImageSrc, fetchPriority } from '../../lib/images';

interface Layer {
  id: number;
  src: string;
  srcSet?: string;
  loaded: boolean;
  srcSetFailed: boolean;
  failed: boolean;
}

interface CrossfadeImageProps {
  src: string;
  srcSet?: string;
  sizes?: string;
  alt: string;
  className?: string;
  /** Fade duration in ms. */
  duration?: number;
  priority?: boolean;
}

export default function CrossfadeImage({
  src,
  srcSet,
  sizes,
  alt,
  className = '',
  duration = 250,
  priority = false,
}: CrossfadeImageProps) {
  const nextId = useRef(1);
  const [layers, setLayers] = useState<Layer[]>(() => [
    { id: 0, src, srcSet, loaded: false, srcSetFailed: false, failed: false },
  ]);

  // New photo → push a layer on top (keep at most the one below it).
  useEffect(() => {
    setLayers(prev => {
      const top = prev[prev.length - 1];
      if (top && top.src === src && top.srcSet === srcSet) return prev;
      const below = prev.filter(l => l.loaded).slice(-1);
      return [
        ...below,
        { id: nextId.current++, src, srcSet, loaded: false, srcSetFailed: false, failed: false },
      ];
    });
  }, [src, srcSet]);

  // Once the top layer is visible, drop the ones underneath after the fade.
  const top = layers[layers.length - 1];
  useEffect(() => {
    if (!top?.loaded || layers.length < 2) return;
    const timer = setTimeout(() => setLayers(prev => prev.slice(-1)), duration + 50);
    return () => clearTimeout(timer);
  }, [top?.loaded, top?.id, layers.length, duration]);

  const update = (id: number, patch: Partial<Layer>) =>
    setLayers(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));

  const anyVisible = layers.some(l => l.loaded && !l.failed);

  return (
    <div className={`absolute inset-0 ${className}`}>
      {!anyVisible && !top?.failed && (
        <div className="absolute inset-0 bg-mist animate-pulse" aria-hidden="true" />
      )}
      {top?.failed && (
        <div className="absolute inset-0 flex items-center justify-center bg-mist text-navy/40">
          <span className="text-sm">Image unavailable</span>
        </div>
      )}
      {layers.map((l, i) => {
        const isTop = i === layers.length - 1;
        const useSet = l.srcSet && !l.srcSetFailed ? l.srcSet : undefined;
        return (
          <img
            key={l.id}
            src={safeImageSrc(l.src)}
            srcSet={useSet}
            sizes={useSet ? sizes : undefined}
            alt={isTop ? alt : ''}
            aria-hidden={isTop ? undefined : true}
            decoding="async"
            loading={priority ? 'eager' : 'lazy'}
            {...fetchPriority(priority && isTop ? 'high' : undefined)}
            onLoad={() => update(l.id, { loaded: true })}
            onError={() =>
              useSet ? update(l.id, { srcSetFailed: true }) : update(l.id, { failed: true })
            }
            className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
            style={{
              opacity: l.loaded && !l.failed ? 1 : 0,
              transition: `opacity ${duration}ms ease-out`,
            }}
            draggable={false}
          />
        );
      })}
    </div>
  );
}
