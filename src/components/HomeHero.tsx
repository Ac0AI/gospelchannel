"use client";

import { useEffect, useState } from "react";
import { HeroSearch } from "@/components/HeroSearch";
import { HERO_SLIDES } from "@/components/home-hero-slides";

type Props = {
  churchCountLabel: string;
};

export function HomeHero({ churchCountLabel }: Props) {
  const [idx, setIdx] = useState(0);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    // Defer rendering of slides 1-N until after hydration so the SSR'd LCP
    // image (slide 0) stays on the critical path. See commit 6b8ea0b2.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShowAll(true);
    const id = setInterval(() => setIdx((i) => (i + 1) % HERO_SLIDES.length), 5000);
    return () => clearInterval(id);
  }, []);

  function startNearbySearch() {
    const finder = document.getElementById("nearby-church-finder");
    finder?.scrollIntoView({ behavior: "smooth", block: "start" });
    finder
      ?.querySelector<HTMLButtonElement>("[data-nearby-location-trigger]")
      ?.click();
  }

  // min-height, not height: the search answer panel grows the hero when it opens.
  // Only the background clips; the search suggestions may hang below the hero.
  return (
    <section className="relative flex min-h-[560px] flex-col sm:min-h-[680px] lg:min-h-[760px]">
      <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
        {/* Rotating background images */}
        {HERO_SLIDES.map((slide, i) => {
          const shouldRender = i === 0 || showAll;
          return (
            <div
              key={slide.avif}
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                opacity: i === idx ? 1 : 0,
                transform: i === idx ? "scale(1.02)" : "scale(1)",
                transition: "opacity 1.4s ease, transform 7s ease",
              }}
            >
              {shouldRender && (
                <picture>
                  <source srcSet={slide.avif} type="image/avif" />
                  <img
                    src={slide.webp}
                    alt=""
                    loading={i === 0 ? "eager" : "lazy"}
                    fetchPriority={i === 0 ? "high" : "low"}
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover object-center"
                  />
                </picture>
              )}
            </div>
          );
        })}

        {/* Cinematic vertical gradient */}
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(20,12,8,0.55) 0%, rgba(20,12,8,0.25) 35%, rgba(20,12,8,0.55) 75%, rgba(20,12,8,0.85) 100%)",
          }}
        />
      </div>

      {/* Hero content */}
      <div className="relative z-[2] flex flex-1 flex-col items-center justify-center px-5 pb-16 pt-24 text-center sm:px-12 sm:pt-28">
        <p className="font-serif text-base italic text-white/70 sm:text-[17px]">
          GospelChannel Church Guide &middot; Compare service times, location, worship, and visitor details.
        </p>
        <h1 className="mt-3 max-w-[14ch] font-serif text-5xl font-semibold leading-[1.08] tracking-[-0.02em] text-white drop-shadow-[0_2px_30px_rgba(0,0,0,0.3)] sm:text-7xl lg:text-[88px]">
          Find the <em className="not-italic font-serif italic text-blush">right</em> church.
        </h1>
        <p className="mx-auto mt-5 max-w-[520px] text-base leading-relaxed text-white/85 sm:text-lg lg:text-[19px]">
          Ask the practical question first, then compare worship, service details, location, and church information before Sunday.
        </p>

        <div className="mt-9 w-full max-w-[620px]">
          <HeroSearch variant="page" />
          <button
            type="button"
            onClick={startNearbySearch}
            aria-controls="nearby-church-finder"
            className="mx-auto mt-4 inline-flex min-h-12 items-center gap-2 rounded-full border border-white/25 bg-white px-5 py-3 text-sm font-bold text-espresso shadow-[0_10px_30px_rgba(0,0,0,0.18)] transition-all hover:-translate-y-0.5 hover:bg-blush focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
              <circle cx="12" cy="12" r="8" />
            </svg>
            Find churches near me
          </button>
        </div>
      </div>

      {/* Page indicators */}
      <div className="pointer-events-none absolute inset-x-0 bottom-6 z-[2] flex justify-end px-5 sm:px-12">
        <div className="flex gap-1.5" aria-hidden="true">
          {HERO_SLIDES.map((_, i) => (
            <span
              key={i}
              className="h-1.5 rounded-full transition-all duration-300"
              style={{
                width: i === idx ? 24 : 6,
                background: i === idx ? "white" : "rgba(255,255,255,0.4)",
              }}
            />
          ))}
        </div>
      </div>

      {/* Hidden honest count for crawlers – visible stats live in the strip below */}
      <span className="sr-only">
        Browse {churchCountLabel} churches.
      </span>
    </section>
  );
}
