import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../icon-paths.ts";

// 工具列的下拉選單，照 WAI-ARIA APG 的 menu button：上下鍵移動、Enter 選取、Esc 關掉並回到按鈕。
// Popover API 要 Safari 17 才有，所以焦點與關閉自己處理
export type MenuItem =
  | "separator"
  | { label: string; onSelect?(): void; href?: string; shortcut?: string; icon?: IconName; disabled?: boolean; danger?: boolean };

export function Menu({ label, icon, items }: { label: string; icon?: IconName; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const entries = () => [...(list.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true])") ?? [])];

  useEffect(() => {
    if (!open) return;
    entries()[0]?.focus();
    const outside = (e: PointerEvent) => {
      if (!list.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const close = (focus = true) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };

  const keyDown = (e: KeyboardEvent) => {
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? (at + 1) % all.length : (at - 1 + all.length) % all.length;
      all[next]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      all[e.key === "Home" ? 0 : all.length - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      close(false);
    }
  };

  return (
    <div class="sh-menu">
      <button
        ref={button}
        type="button"
        class="sh-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {icon ? <Icon name={icon} /> : null}
        <span>{label}</span>
        <Icon name="chevron-down" class="sh-menu-caret" />
      </button>
      {open ? (
        <ul ref={list} class="sh-menu-list" role="menu" aria-label={label} onKeyDown={keyDown}>
          {items.map((item, i) =>
            item === "separator" ? (
              <li key={i} role="separator" class="sh-menu-sep" />
            ) : (
              <li key={i} role="none">
                {item.href ? (
                  <a role="menuitem" tabIndex={-1} href={item.href} target="_blank" rel="noopener" onClick={() => close(false)}>
                    <span>{item.label}</span>
                    <Icon name="link-variant" class="sh-menu-trail" />
                  </a>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    class={item.danger ? "danger" : undefined}
                    aria-disabled={item.disabled ? "true" : undefined}
                    onClick={() => {
                      if (item.disabled) return;
                      close();
                      item.onSelect?.();
                    }}
                  >
                    {item.icon ? <Icon name={item.icon} /> : <span class="sh-menu-noicon" />}
                    <span>{item.label}</span>
                    {item.shortcut ? <kbd>{item.shortcut}</kbd> : null}
                  </button>
                )}
              </li>
            ),
          )}
        </ul>
      ) : null}
    </div>
  );
}
