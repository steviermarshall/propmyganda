import type { ReactNode } from "react";

// The prep content, in one place: shown while paying (the area), after paying
// (the area, then the tips) and on /start/prep (all of it).

export function Block({ n, title, children, compact }: { n: string; title: string; children: ReactNode; compact?: boolean }) {
  return (
    <section className={compact ? "border-t border-rule py-6" : "border-t border-rule py-10"}>
      <div className="flex items-baseline gap-4">
        <span className={`font-poster leading-none text-blood ${compact ? "text-[32px]" : "text-[40px] md:text-[48px]"}`}>{n}</span>
        <h2 className={`font-poster uppercase leading-none tracking-[0.01em] text-bone ${compact ? "text-[24px]" : "text-[28px] md:text-[36px]"}`}>{title}</h2>
      </div>
      <ul className="mt-5 max-w-3xl space-y-3 text-[15px] leading-6 text-bone">{children}</ul>
    </section>
  );
}

export const L = ({ children }: { children: ReactNode }) => (
  <li className="flex gap-3"><span aria-hidden="true" className="mt-[9px] h-[7px] w-[7px] shrink-0 bg-blood" /><span>{children}</span></li>
);

import { AREA, TIPS } from "./prepContent";

const Blocks = ({ list, compact, from }: { list: { title: string; items: string[] }[]; compact?: boolean; from: number }) => (
  <>{list.map((b, i) => <Block key={b.title} n={String(from + i).padStart(2, "0")} title={b.title} compact={compact}>{b.items.map((t) => <L key={t}>{t}</L>)}</Block>)}</>
);

/** Getting to the room and what's around it. */
export function AreaBlocks({ compact, from = 1 }: { compact?: boolean; from?: number }) {
  return <Blocks list={AREA} compact={compact} from={from} />;
}

/** What the artist does so the post lands. */
export function TipsBlocks({ compact, from = 1 }: { compact?: boolean; from?: number }) {
  return <Blocks list={TIPS} compact={compact} from={from} />;
}
