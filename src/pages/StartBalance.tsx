import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import SEO from "@/components/SEO";
import { api } from "@/lib/onboarding";
import { FunnelShell } from "@/start-v2/Shell";

/** /start/balance?order=&token= — opens Stripe for the remaining amount on a deposit order. In the /start funnel's Mercury look. */
export default function StartBalance() {
  const [params] = useSearchParams();
  const [state, setState] = useState<"loading" | "paid" | "error">("loading");
  const [msg, setMsg] = useState("");
  const orderId = params.get("order"), token = params.get("token");
  useEffect(() => {
    if (!orderId || !token) { setState("error"); setMsg("This link is missing its order."); return; }
    api.balanceLink({ orderId, token, step: 5 }).then((r) => {
      if (r.paid) { setState("paid"); return; }
      if (r.url) { window.location.href = r.url; return; }
      setState("error"); setMsg(r.error ?? "Could not open the payment page.");
    }).catch((e) => { setState("error"); setMsg((e as Error).message); });
  }, [orderId, token]);
  const booked = orderId && token ? `/start/done?order=${orderId}&token=${token}` : "/";
  return (
    <FunnelShell>
      <SEO title="Balance — PMG" description="Pay the balance on your PMG booking." path="/start/balance" />
      <p className="label">Propmyganda · Balance</p>
      <h1 className="h">{state === "paid" ? "Paid in full." : state === "error" ? "Hold on." : "Opening Stripe…"}</h1>
      {state === "loading" && <p className="lede">Taking you to the payment page for the remaining amount.</p>}
      {state === "paid" && <p className="lede">Nothing left to pay on this booking. See you at the shoot.</p>}
      {state === "error" && <p className="note">{msg} Reply to your confirmation email and we'll sort it, or bring cash on the day.</p>}
      {state !== "loading" && <div className="row-btns"><a className="go" href={booked}>{orderId && token ? "Back to your booking" : "Home"} <span aria-hidden="true">→</span></a></div>}
    </FunnelShell>
  );
}
