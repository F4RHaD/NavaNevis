import React, { useEffect, useState } from 'react';
import { isTauriDesktop } from '../services/desktopBridge';

interface MenuState {
  x: number;
  y: number;
  target: HTMLInputElement | HTMLTextAreaElement | null;
  hasSelection: boolean;
}

export const AppContextMenu: React.FC = () => {
  const [menu, setMenu] = useState<MenuState | null>(null);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      // Prevent WebView2 / browser default context menu ("Reload", "Back", "Inspect", etc.)
      e.preventDefault();

      const targetEl = e.target as HTMLElement | null;
      const editable =
        targetEl instanceof HTMLInputElement || targetEl instanceof HTMLTextAreaElement
          ? targetEl
          : null;

      const selectedText = editable
        ? editable.value.slice(editable.selectionStart ?? 0, editable.selectionEnd ?? 0)
        : window.getSelection()?.toString() ?? '';

      if (!editable && !selectedText) {
        setMenu(null);
        return;
      }

      const menuW = 168;
      const menuH = 160;
      const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
      const y = Math.min(e.clientY, window.innerHeight - menuH - 8);

      setMenu({
        x: Math.max(8, x),
        y: Math.max(8, y),
        target: editable,
        hasSelection: selectedText.length > 0,
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // Block browser reload shortcuts in desktop mode so the app behaves like a native desktop tool
      if (isTauriDesktop()) {
        if (
          e.key === 'F5' ||
          ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')
        ) {
          e.preventDefault();
        }
      }
      if (e.key === 'Escape') {
        setMenu(null);
      }
    };

    const closeMenu = () => setMenu(null);

    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('click', closeMenu);
    window.addEventListener('blur', closeMenu);
    window.addEventListener('scroll', closeMenu, true);

    return () => {
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('blur', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
    };
  }, []);

  if (!menu) return null;

  const handleCopy = async () => {
    const el = menu.target;
    const text = el
      ? el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)
      : window.getSelection()?.toString() ?? '';
    if (text) {
      await navigator.clipboard?.writeText(text).catch(() => {});
    }
    setMenu(null);
  };

  const handleCut = async () => {
    const el = menu.target;
    if (!el) return setMenu(null);
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const text = el.value.slice(start, end);
    if (text) {
      await navigator.clipboard?.writeText(text).catch(() => {});
      el.focus();
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const next = el.value.slice(0, start) + el.value.slice(end);
      setter?.call(el, next);
      el.setSelectionRange(start, start);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setMenu(null);
  };

  const handlePaste = async () => {
    const el = menu.target;
    if (!el) return setMenu(null);
    try {
      const clip = await navigator.clipboard?.readText();
      if (typeof clip === 'string') {
        el.focus();
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? el.value.length;
        const proto =
          el instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        const next = el.value.slice(0, start) + clip + el.value.slice(end);
        setter?.call(el, next);
        const caret = start + clip.length;
        el.setSelectionRange(caret, caret);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    } catch {
      // Ignore clipboard permission errors
    }
    setMenu(null);
  };

  const handleSelectAll = () => {
    const el = menu.target;
    if (el) {
      el.focus();
      el.select();
    }
    setMenu(null);
  };

  return (
    <div
      role="menu"
      aria-label="منوی ویرایش"
      style={{ left: menu.x, top: menu.y }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-40 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-lg py-1 text-xs text-zinc-800 dark:text-zinc-200"
    >
      {menu.target && menu.hasSelection && (
        <button
          type="button"
          onClick={handleCut}
          className="w-full text-right px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between"
        >
          <span>برش</span>
          <span className="font-mono text-[10px] text-zinc-400" dir="ltr">Ctrl+X</span>
        </button>
      )}
      {menu.hasSelection && (
        <button
          type="button"
          onClick={handleCopy}
          className="w-full text-right px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between"
        >
          <span>کپی</span>
          <span className="font-mono text-[10px] text-zinc-400" dir="ltr">Ctrl+C</span>
        </button>
      )}
      {menu.target && (
        <button
          type="button"
          onClick={handlePaste}
          className="w-full text-right px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between"
        >
          <span>چسباندن</span>
          <span className="font-mono text-[10px] text-zinc-400" dir="ltr">Ctrl+V</span>
        </button>
      )}
      {menu.target && (
        <button
          type="button"
          onClick={handleSelectAll}
          className="w-full text-right px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between border-t border-zinc-100 dark:border-zinc-800 mt-0.5 pt-1.5"
        >
          <span>انتخاب همه</span>
          <span className="font-mono text-[10px] text-zinc-400" dir="ltr">Ctrl+A</span>
        </button>
      )}
    </div>
  );
};
