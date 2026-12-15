import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { CATEGORY_VISUAL_GUIDE } from '../../data/categoryVisualGuide';

interface CategoryGuidancePanelProps {
  categoryId: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  anchorEl: HTMLElement | null;
  onClose: () => void;
}

/**
 * Compact floating category preview popover (~248px wide on desktop, bottom sheet on small mobile).
 * Displays only essential info: icon + name, 2-line description, and 2 real photographs with short captions.
 */
export default function CategoryGuidancePanel({
  categoryId,
  icon: Icon,
  anchorEl,
  onClose,
}: CategoryGuidancePanelProps) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const isClosingRef = useRef(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null);
  const [visible, setVisible] = useState(false);

  const guide = CATEGORY_VISUAL_GUIDE[categoryId];

  const triggerClose = React.useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    setVisible(false);
    closeTimerRef.current = window.setTimeout(() => {
      onClose();
    }, 180);
  }, [onClose]);

  useEffect(() => {
    isClosingRef.current = false;
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [categoryId]);

  // Position absolutely inside the category section container (never fixed/sticky)
  useEffect(() => {
    const updatePosition = () => {
      if (typeof window === 'undefined' || !anchorEl) return;
      const containerEl = (anchorEl.offsetParent as HTMLElement | null) ?? anchorEl.parentElement;
      if (!containerEl) return;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const anchorRect = anchorEl.getBoundingClientRect();
      const containerRect = containerEl.getBoundingClientRect();

      const panelWidth = vw < 640 ? Math.min(280, Math.max(220, containerRect.width - 16)) : 252;
      const estimatedHeight = 216;
      const navbarSafeTop = 88; // keep clear of fixed top navigation bar

      const relLeft = anchorRect.left - containerRect.left;
      const relTop = anchorRect.top - containerRect.top;
      const relBottom = anchorRect.bottom - containerRect.top;

      // Center horizontally relative to card, clamped strictly inside the category section
      let left = relLeft + anchorRect.width / 2 - panelWidth / 2;
      left = Math.max(4, Math.min(left, Math.max(4, containerRect.width - panelWidth - 4)));

      // Prefer below card; flip above only if space below is tight AND above clears both container top and fixed navbar
      let top = relBottom + 8;
      if (
        anchorRect.bottom + 8 + estimatedHeight > vh - 12 &&
        relTop - estimatedHeight - 8 >= 0 &&
        anchorRect.top - estimatedHeight - 8 >= navbarSafeTop
      ) {
        top = relTop - estimatedHeight - 8;
      }

      setCoords({ top, left, width: panelWidth });
    };

    updatePosition();
    const raf = requestAnimationFrame(() => setVisible(true));

    window.addEventListener('resize', updatePosition);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
    };
  }, [anchorEl, categoryId]);

  // Auto-close with smooth fade-out when user scrolls on desktop or mobile
  useEffect(() => {
    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && panelRef.current?.contains(target)) return;
      triggerClose();
    };

    // Slight delay avoids accidental dismissal from synthetic scroll/focus during click
    const attachTimer = window.setTimeout(() => {
      window.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    }, 60);

    return () => {
      window.clearTimeout(attachTimer);
      window.removeEventListener('scroll', handleScroll, { capture: true });
    };
  }, [triggerClose, categoryId]);

  // Close on Escape key or outside click (excluding clicks on category cards, which toggle/switch)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        triggerClose();
      }
    };

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return;
      const clickedCard = (target as HTMLElement).closest?.('[data-category-card="true"]');
      if (clickedCard) return;
      triggerClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [anchorEl, triggerClose]);

  if (!guide || !coords) return null;

  const categoryName = t(`categoryGuide.${categoryId}.name`, { defaultValue: categoryId });
  const description = t(`categoryGuide.${categoryId}.description`);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={categoryName}
      style={{ top: coords.top, left: coords.left, width: coords.width }}
      className={`absolute z-30 bg-white border border-slate-200 rounded-xl p-3 shadow-xl transition-all duration-200 origin-top ${
        visible ? 'opacity-100 scale-100 pointer-events-auto' : 'opacity-0 scale-95 pointer-events-none'
      }`}
    >
      {/* A. Category Name + Icon + Close */}
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-6 h-6 rounded-md bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
            <Icon size={14} />
          </span>
          <h3 className="text-xs font-bold text-slate-900 truncate">{categoryName}</h3>
        </div>
        <button
          type="button"
          onClick={triggerClose}
          aria-label={t('categoryGuide.ui.closePanel', { defaultValue: 'Close preview' })}
          className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
        >
          <X size={13} />
        </button>
      </div>

      {/* B. Short 2-line Description */}
      <p className="text-[11px] text-slate-600 leading-snug line-clamp-2 mb-2.5">
        {description}
      </p>

      {/* C & D. Exactly TWO Real Photographs + Short Captions */}
      <div className="grid grid-cols-2 gap-2">
        {guide.images.map((img) => {
          const caption = t(img.captionKey);
          return (
            <figure key={img.src} className="space-y-1">
              <img
                src={img.src}
                alt={caption}
                loading="lazy"
                className="w-full h-20 object-cover rounded-lg border border-slate-200 bg-slate-100"
              />
              <figcaption className="text-[10px] font-semibold text-slate-700 text-center leading-tight line-clamp-1">
                {caption}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
}
