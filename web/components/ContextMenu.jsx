// One context menu at a time, opened by right-click (or trackpad secondary
// click) on tabs, the Build button, the page-number field, diagnostics,
// history entries and document content.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useStore, setState, getState } from '../store.js';

/**
 * Open a menu at the pointer. items: [{ label, onClick, disabled, title, danger }
 * | { sep: true } | { heading } | { info, infoLabel, disabled } (a read-only row)
 * | { checkbox: true, checked, label, onClick, disabled, title } | { note }], or
 * a function returning them: the menu then follows the store while it is open.
 */
export function openContextMenu(at, items, { label = '', className = '' } = {}) {
  const x = at.clientX ?? at.x ?? 0;
  const y = at.clientY ?? at.y ?? 0;
  setState({ contextMenu: { x, y, items: typeof items === 'function' ? items : items.filter(Boolean), label, className, at: Date.now() } });
}

export function closeContextMenu() { if (getState().contextMenu) setState({ contextMenu: null }); }

export function ContextMenuHost() {
  const menu = useStore((s) => s.contextMenu);
  // A live menu re-renders with the conversations and tasks it shows.
  useStore((s) => (menu && typeof menu.items === 'function' ? s.chats : null));
  useStore((s) => (menu && typeof menu.items === 'function' ? s.tasks : null));
  const ref = useRef();
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!menu || !ref.current) { setPos(null); return; }
    const r = ref.current.getBoundingClientRect();
    setPos({ left: Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 4)), top: Math.max(4, Math.min(menu.y, window.innerHeight - r.height - 4)) });
  }, [menu && menu.at]);
  useEffect(() => {
    if (!menu) return undefined;
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) closeContextMenu(); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeContextMenu(); } };
    const blur = () => closeContextMenu();
    // Opened by a pointer press: listen from the next frame on.
    const h = setTimeout(() => { document.addEventListener('pointerdown', down, true); }, 0);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', blur);
    window.addEventListener('resize', blur);
    return () => { clearTimeout(h); document.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', blur); window.removeEventListener('resize', blur); };
  }, [menu && menu.at]);
  useEffect(() => { if (menu && ref.current) ref.current.querySelector('button:not([disabled])')?.focus({ preventScroll: true }); }, [menu && menu.at, pos]);
  if (!menu) return null;
  const items = (typeof menu.items === 'function' ? menu.items() : menu.items).filter(Boolean);
  return (
    <div class={`menu ctx context-menu ${menu.className || ''}`} role="menu" aria-label={menu.label || undefined} ref={ref}
      style={pos ? { left: `${pos.left}px`, top: `${pos.top}px` } : { left: `${menu.x}px`, top: `${menu.y}px`, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const list = [...ref.current.querySelectorAll('button:not([disabled])')];
        const i = list.indexOf(document.activeElement);
        list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
      }}>
      {items.map((it, i) => {
        if (it.sep) return <div key={i} class="menu-sep" />;
        if (it.heading) return <div key={i} class="menu-label">{it.heading}</div>;
        if (it.note) return <div key={i} class="menu-note muted small" data-note={it.action || undefined}>{it.note}</div>;
        if (it.checkbox) {
          return (
            <button key={i} class="menu-item menu-checkbox" role="menuitemcheckbox" aria-checked={it.checked ? 'true' : 'false'} data-action={it.action || undefined} disabled={it.disabled} title={it.title || undefined}
              onClick={(e) => { e.stopPropagation(); closeContextMenu(); it.onClick && it.onClick(e); }}>
              <span class={`menu-checkbox-box ${it.checked ? 'on' : ''}`} aria-hidden="true">{it.checked ? '✓' : ''}</span>{it.label}
            </button>
          );
        }
        if (it.info != null) return <div key={i} class={`menu-info ${it.disabled ? 'disabled' : ''}`} aria-disabled={it.disabled ? 'true' : undefined} data-info={it.action || undefined}>{it.infoLabel && <span class="menu-info-label">{it.infoLabel}</span>}<span class="menu-info-text">{it.info}</span></div>;
        return (
          <button key={i} class={`menu-item ${it.danger ? 'danger' : ''}`} role="menuitem" data-action={it.action || undefined} disabled={it.disabled} title={it.title || undefined}
            onClick={(e) => { e.stopPropagation(); closeContextMenu(); it.onClick && it.onClick(e); }}>
            {it.icon || null}{it.label}
          </button>
        );
      })}
    </div>
  );
}
