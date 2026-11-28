"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";

type SearchSuggestion = {
  id: string;
  type: "church" | "guide" | "compare" | "proof_route" | "search";
  title: string;
  subtitle?: string;
  slug?: string;
  href: string;
};

type SuggestionPayload = {
  suggestions?: SearchSuggestion[];
};

type Props = {
  name?: string;
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  maxResults?: number;
  debounceMs?: number;
  minQueryLength?: number;
  // The answer panel is positioned against the nearest positioned ancestor.
  // Leave `relative` off the container and put it on the whole search bar,
  // so the panel spans the bar instead of only the text field.
  containerClassName?: string;
  inputClassName?: string;
  panelClassName?: string;
  clearButtonClassName?: string;
  extraSearchParams?: Record<string, string | undefined>;
  onValueChange?: (value: string) => void;
  onSuggestionSelect?: (suggestion: SearchSuggestion, query: string) => void;
};

type CachedSuggestions = {
  expiresAt: number;
  suggestions: SearchSuggestion[];
};

const CLIENT_CACHE_MS = 60_000;
const clientSuggestionCache = new Map<string, CachedSuggestions>();

function normalizeCacheKey(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function buildSearchHref(query: string, extraParams?: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(extraParams ?? {})) {
    if (value) params.set(key, value);
  }
  if (query.trim()) params.set("q", query.trim());
  const qs = params.toString();
  return qs ? `/church?${qs}` : "/church";
}

function SuggestionIcon({ type }: { type: SearchSuggestion["type"] }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (type === "search") {
    return (
      <svg {...common}>
        <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
        <circle cx="12" cy="10" r="2.3" />
      </svg>
    );
  }
  if (type === "church") {
    return (
      <svg {...common}>
        <path d="M12 2v4M10 4h4" />
        <path d="M6 21V11l6-5 6 5v10" />
        <path d="M10 21v-4a2 2 0 0 1 4 0v4" />
        <path d="M3.5 21h17" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z" />
      <path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" />
    </svg>
  );
}

export function ChurchSearchAutocomplete({
  name = "q",
  value,
  defaultValue = "",
  placeholder = "Search churches...",
  maxResults = 8,
  debounceMs = 200,
  minQueryLength = 2,
  containerClassName = "min-w-0 flex-1",
  inputClassName = "w-full bg-transparent outline-none",
  panelClassName = "",
  clearButtonClassName = "text-warm-brown/55 hover:text-espresso",
  extraSearchParams,
  onValueChange,
  onSuggestionSelect,
}: Props) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [internalValue, setInternalValue] = useState(() => defaultValue);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  // The query the current list answers. The previous list stays on screen
  // while the next one loads, so the panel does not collapse on every key.
  const [resultsFor, setResultsFor] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const query = value ?? internalValue;
  const trimmedQuery = query.trim();
  const cacheKey = normalizeCacheKey(trimmedQuery);
  const searchHref = useMemo(() => buildSearchHref(trimmedQuery, extraSearchParams), [trimmedQuery, extraSearchParams]);
  const longEnough = cacheKey.length >= minQueryLength;
  const showPanel = open && longEnough && (suggestions.length > 0 || resultsFor === cacheKey);
  const noMatches = showPanel && suggestions.length === 0 && !loading;

  useEffect(() => {
    if (cacheKey.length < minQueryLength) {
      return;
    }

    const cached = clientSuggestionCache.get(`${cacheKey}:${maxResults}`);
    if (cached && cached.expiresAt > Date.now()) {
      const timeout = window.setTimeout(() => {
        setSuggestions(cached.suggestions);
        setResultsFor(cacheKey);
        setLoading(false);
      }, 0);
      return () => window.clearTimeout(timeout);
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setLoading(true);
      fetch(`/api/search/suggest?q=${encodeURIComponent(cacheKey)}&limit=${maxResults}`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      })
        .then(async (response) => {
          if (!response.ok) throw new Error(`Suggest request failed: ${response.status}`);
          return (await response.json()) as SuggestionPayload;
        })
        .then((payload) => {
          const nextSuggestions = payload.suggestions ?? [];
          clientSuggestionCache.set(`${cacheKey}:${maxResults}`, {
            expiresAt: Date.now() + CLIENT_CACHE_MS,
            suggestions: nextSuggestions,
          });
          setSuggestions(nextSuggestions);
          setResultsFor(cacheKey);
        })
        .catch((error) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setSuggestions([]);
          setResultsFor(cacheKey);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, debounceMs);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [debounceMs, maxResults, minQueryLength, cacheKey]);

  // Keep the highlighted row visible inside the list without scrolling the page.
  useEffect(() => {
    const list = listRef.current;
    const row = activeIndex >= 0 ? (list?.children[activeIndex] as HTMLElement | undefined) : undefined;
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop) {
      list.scrollTop = row.offsetTop;
    } else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    }
  }, [activeIndex]);

  function setNextValue(nextValue: string) {
    setActiveIndex(-1);
    if (value === undefined) setInternalValue(nextValue);
    onValueChange?.(nextValue);
  }

  function selectSuggestion(suggestion: SearchSuggestion) {
    setOpen(false);
    onSuggestionSelect?.(suggestion, trimmedQuery);
    router.push(suggestion.href);
  }

  function optionId(index: number) {
    return `${listId}-option-${index}`;
  }

  return (
    <div className={containerClassName}>
      <div className="flex min-w-0 items-center">
        <input
          ref={inputRef}
          type="search"
          name={name}
          value={query}
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showPanel && activeIndex >= 0 ? optionId(activeIndex) : undefined}
          onChange={(event) => {
            setNextValue(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 160)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setOpen(false);
              return;
            }
            if (!showPanel || suggestions.length === 0) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActiveIndex((index) => (index + 1 >= suggestions.length ? 0 : index + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
            } else if (event.key === "Enter" && activeIndex >= 0 && suggestions[activeIndex]) {
              event.preventDefault();
              selectSuggestion(suggestions[activeIndex]);
            }
          }}
          autoComplete="off"
          enterKeyHint="search"
          placeholder={placeholder}
          className={`min-w-0 flex-1 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none ${inputClassName}`}
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setNextValue("");
              setSuggestions([]);
              setResultsFor(null);
              inputRef.current?.focus();
            }}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors ${clearButtonClassName}`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        ) : null}
      </div>

      {showPanel ? (
        <div
          className={`absolute inset-x-0 top-full z-40 mt-2 overflow-hidden rounded-[22px] border border-espresso/10 bg-white text-left shadow-[0_24px_60px_-12px_rgba(40,24,16,0.35)] ${panelClassName}`}
        >
          {suggestions.length > 0 ? (
            <ul
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label="Search suggestions"
              aria-busy={loading}
              className={`relative max-h-[min(50vh,452px)] overflow-y-auto overscroll-contain p-1.5 transition-opacity duration-150 ${loading ? "opacity-60" : "opacity-100"}`}
            >
              {suggestions.map((suggestion, index) => {
                const active = index === activeIndex;
                const isPlace = suggestion.type === "search";
                return (
                  <li key={`${suggestion.type}:${suggestion.id}`} id={optionId(index)} role="option" aria-selected={active}>
                    <Link
                      href={suggestion.href}
                      tabIndex={-1}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => {
                        setOpen(false);
                        onSuggestionSelect?.(suggestion, trimmedQuery);
                      }}
                      className={`flex min-h-[56px] items-center gap-3 rounded-2xl px-3 py-2 transition-colors ${
                        active ? "bg-linen-deep" : ""
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          isPlace ? "bg-rose-gold text-white" : active ? "bg-white text-rose-gold-deep" : "bg-linen-deep text-rose-gold-deep"
                        }`}
                      >
                        <SuggestionIcon type={suggestion.type} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold leading-snug text-espresso">{suggestion.title}</span>
                        {suggestion.subtitle ? (
                          <span className="mt-0.5 block truncate text-[13px] leading-snug text-warm-brown">{suggestion.subtitle}</span>
                        ) : null}
                      </span>
                      {isPlace ? (
                        <svg className="shrink-0 text-rose-gold" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M5 12h14M13 6l6 6-6 6" />
                        </svg>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : noMatches ? (
            <p id={listId} className="px-5 py-4 text-sm text-warm-brown">
              No church or place matches &ldquo;{trimmedQuery}&rdquo; yet.
            </p>
          ) : (
            <p id={listId} className="px-5 py-4 text-sm text-muted-warm">Searching…</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-espresso/[0.08] bg-linen/60 px-2 py-1 text-sm">
            <Link
              href={searchHref}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setOpen(false)}
              className="inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-full px-3 font-semibold text-rose-gold-deep transition-colors hover:bg-white"
            >
              <span className="truncate">See all results for &ldquo;{trimmedQuery}&rdquo;</span>
              <span aria-hidden="true">&rarr;</span>
            </Link>
            <Link
              href="/church/suggest"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setOpen(false)}
              className="inline-flex min-h-11 items-center rounded-full px-3 text-muted-warm transition-colors hover:bg-white hover:text-rose-gold-deep"
            >
              Missing a church? <span className="ml-1 font-semibold text-rose-gold-deep">Suggest it</span>
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
