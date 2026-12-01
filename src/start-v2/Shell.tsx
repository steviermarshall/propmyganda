import type { ReactNode } from "react";
import "./start.css";
import "./extra.css";

/**
 * The /start funnel's frame for its React pages (/start/prep, /start/balance): the same top bar, Dumbo map,
 * Mercury type and footer the booking steps draw, from the same scoped styles (./start.css under .pmg-start).
 */
export function FunnelShell({ children }: { children: ReactNode }) {
  return (
    <div className="pmg-start is-flow" data-theme="mercury">
      <div className="flow">
        <header className="nav">
          <a className="word" href="/" aria-label="PMG home">PMG</a>
          <span className="nav-r"><a className="home-link" href="/">Home</a><a className="ask" href="/start/contact">Questions?</a></span>
        </header>
        <div className="grid dead">
          <aside className="map" aria-hidden="true"><img src="/start-v2/still-mercury-chrome.webp" alt="" decoding="async" /><span className="pin">81 Prospect St · DUMBO</span></aside>
          <main className="col">{children}</main>
        </div>
        <p className="proto label">Propmyganda · 81 Prospect St, DUMBO · <a href="/start/contact">Questions? Message PMG</a></p>
      </div>
    </div>
  );
}
