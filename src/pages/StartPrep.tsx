import SEO from "@/components/SEO";
import { AREA, TIPS } from "@/components/start/prepContent";
import { FunnelShell } from "@/start-v2/Shell";
import { bookingHref } from "@/start-v2/booking";

// What an artist can do to make the post land, plus how to get to the room and what's around it.
// In the /start funnel's Mercury look (src/start-v2), linked from the booked page and the reminder emails.
export default function StartPrep() {
  const back = bookingHref();
  const blocks = [...AREA, ...TIPS];
  return (
    <FunnelShell>
      <SEO title="Prep — PMG" description="The first five minutes after the collab posts, how to get to the room in DUMBO, and what's around it." path="/start/prep" />
      <p className="label">Propmyganda · Prep</p>
      <h1 className="h">Make it land.</h1>
      <p className="lede">The push works if you're in it. Here's the whole of what we ask, and what's around the room.</p>
      <div className="addons">
        {blocks.map((b, i) => (
          <section className="addon" key={b.title}>
            <div className="addon-h"><span className="idx" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span><h3>{b.title}</h3></div>
            <ul className="gets">{b.items.map((t) => <li key={t}>{t}</li>)}</ul>
          </section>
        ))}
      </div>
      <div className="row-btns">
        {back ? <a className="go" href={back}>Back to your booking <span aria-hidden="true">→</span></a> : <a className="go" href="/start/addons">See the add-ons <span aria-hidden="true">→</span></a>}
      </div>
    </FunnelShell>
  );
}
