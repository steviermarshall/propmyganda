import { useEffect, useRef } from "react";
import "@/start-v2/start.css";
import { mountIntro } from "@/start-v2/intro";
import { mountFlow } from "@/start-v2/flow";
import { inviteCheck } from "@/start-v2/api";

/**
 * /start and /start/done: the Mercury booking funnel (Asad and the client's pick, 2026-11-30).
 * An invite link opens on the Dumbo map intro, then Claim (and Sign for DSP Release), then Pick your shoot.
 * The public link opens on Pick a plan. /start/done is the booked page Stripe and the emails come back to.
 * The funnel draws itself into this element (src/start-v2); its styles are scoped under .pmg-start.
 */
export default function StartFunnel({ done = false, shop = false }: { done?: boolean; shop?: boolean }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current!;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);

    const flow = (checked?: Awaited<ReturnType<typeof inviteCheck>>, resume?: { orderId: string; token: string }) => {
      stop?.();
      el.className = "pmg-start is-flow";
      el.innerHTML = "";
      const app = document.createElement("div");
      app.id = "app"; app.className = "flow";
      app.innerHTML = `<p class="loading label" role="status">${done ? "Loading your booking…" : shop ? "Loading the add-ons…" : "Checking your invite…"}</p>`;
      el.appendChild(app);
      stop = mountFlow(el, app, {
        checked,
        resume,
        shop: shop ? { orderId: params.get("order") ?? undefined, token: params.get("token") ?? undefined, paid: params.has("paid"), cancelled: params.has("cancelled") } : undefined,
        done: done ? { orderId: params.get("order") ?? undefined, token: params.get("token") ?? undefined, addonsPaid: params.get("addons") === "paid" } : undefined,
      });
    };

    // A cancelled Stripe checkout and the recovery emails come back with ?resume=ORDER&token=: the order's shoot step.
    const resume = params.get("resume") && params.get("token") ? { orderId: params.get("resume")!, token: params.get("token")! } : undefined;

    if (done || shop || resume || params.has("step")) flow(undefined, resume);
    else {
      const code = params.get("invite");
      const intro = (linkType: "comp" | "dsp" | "paid", checked?: Awaited<ReturnType<typeof inviteCheck>>) => {
        el.className = "pmg-start is-intro";
        stop = mountIntro(el, {
          linkType,
          name: checked?.ok ? checked.name : null,
          onGo: () => {
            const u = new URL(window.location.href); u.searchParams.set("step", linkType === "paid" ? "plans" : "claim");
            window.history.pushState({ view: u.searchParams.get("step") }, "", u);
            window.scrollTo(0, 0);
            flow(checked);
          },
        });
      };
      if (!code) intro("paid");
      else inviteCheck(code).then((r) => { if (cancelled) return; if (r.ok) intro(r.plan, r); else flow(r); }).catch(() => { if (!cancelled) flow(); });
    }
    return () => { cancelled = true; stop?.(); };
  }, [done, shop]);

  return <div ref={host} className="pmg-start" data-theme="mercury" />;
}
