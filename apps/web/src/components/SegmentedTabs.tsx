"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type SegmentedTab<T extends string> = {
  id: T;
  label: string;
};

type SegmentedTabsProps<T extends string> = {
  tabs: SegmentedTab<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  className?: string;
};

/** Metal segmented control — one active panel at a time. */
export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
  className,
}: SegmentedTabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);

  const updateScrollHint = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const remaining = list.scrollWidth - list.clientWidth - list.scrollLeft;
    list.toggleAttribute("data-can-scroll-forward", remaining > 1);
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    updateScrollHint();
    const observer = new ResizeObserver(updateScrollHint);
    observer.observe(list);
    for (const tab of list.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [tabs, updateScrollHint]);

  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>(".seg-tab.is-active");
    if (!list || !active || list.scrollWidth <= list.clientWidth) return;
    const left = active.offsetLeft - (list.clientWidth - active.offsetWidth) / 2;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo({ left, behavior: reduced ? "auto" : "smooth" });
  }, [value]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((tab) => tab.id === value);
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next].id);
    listRef.current?.querySelector<HTMLElement>(`#tab-${tabs[next].id}`)?.focus();
  };

  return (
    <div
      ref={listRef}
      className={className ? `seg-tabs ${className}` : "seg-tabs"}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      onScroll={updateScrollHint}
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            aria-selected={active}
            aria-controls={`panel-${tab.id}`}
            tabIndex={active ? 0 : -1}
            className={active ? "seg-tab is-active" : "seg-tab"}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

type UseTabParamOptions<T extends string> = {
  tabs: readonly T[];
  defaultTab: T;
  /** When false, ignore URL and force defaultTab (e.g. signed-out account). */
  enabled?: boolean;
};

/** Sync `?tab=` with local state. Invalid / missing values fall back to defaultTab. */
export function useTabParam<T extends string>({
  tabs,
  defaultTab,
  enabled = true,
}: UseTabParamOptions<T>): [T, (id: T) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const allowed = useMemo(() => new Set<string>(tabs), [tabs]);

  const fromUrl = searchParams.get("tab");
  const resolved: T =
    enabled && fromUrl && allowed.has(fromUrl) ? (fromUrl as T) : defaultTab;

  const [tab, setTabState] = useState<T>(resolved);

  useEffect(() => {
    setTabState(resolved);
  }, [resolved]);

  const setTab = useCallback(
    (id: T) => {
      setTabState(id);
      if (!enabled) return;
      const next = new URLSearchParams(searchParams.toString());
      if (id === defaultTab) next.delete("tab");
      else next.set("tab", id);
      const q = next.toString();
      router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    },
    [defaultTab, enabled, pathname, router, searchParams],
  );

  return [tab, setTab];
}

export function ProductPanel({
  id,
  active,
  children,
  className,
}: {
  id: string;
  active: boolean;
  children: ReactNode;
  className?: string;
}) {
  if (!active) return null;
  return (
    <div
      id={`panel-${id}`}
      role="tabpanel"
      aria-labelledby={`tab-${id}`}
      className={className ? `product-panel ${className}` : "product-panel"}
    >
      {children}
    </div>
  );
}
