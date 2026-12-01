import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import SEO from "@/components/SEO";
import AgentChat from "@/components/contact/AgentChat";
import { FunnelShell } from "@/start-v2/Shell";

const CONTACT_EMAIL = "workwithpmg@gmail.com";

/**
 * /start/contact: "Message PMG" from the booking funnel, in its Mercury look. The same live chat and the same
 * message form as /contact (saved to contact_submissions, with the mailto fallback), so nothing new on the back end.
 */
export default function StartContact() {
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const name = String(f.get("name") || "").trim();
    const email = String(f.get("email") || "").trim();
    const subject = String(f.get("subject") || "booking");
    const message = String(f.get("message") || "").trim();
    if (!name || !email || !message) return;
    setSending(true);
    const { error } = await supabase.from("contact_submissions").insert({ name, email, subject, message } as never);
    if (!error) {
      await supabase.from("newsletter_subscribers").insert({ email, source: "site", is_active: true, unsubscribed_at: null } as never);
      form.reset();
      setSent(true);
    } else {
      // Never lose the message: fall back to a pre-filled email.
      window.location.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`[${subject}] ${name}`)}&body=${encodeURIComponent(`${message}\n\n— ${name} (${email})`)}`;
      setSent(true);
    }
    setSending(false);
  }

  return (
    <FunnelShell>
      <SEO title="Message PMG" description="Questions about your session, a link that won't work, or a change of plan: talk to PMG now or leave a message." path="/start/contact" />
      <p className="label">Propmyganda · Questions</p>
      <h1 className="h">Message PMG.</h1>
      <p className="lede">A link that won't work, a time that doesn't suit, a change of plan: ask now, or leave a message. A person reads every one.</p>
      <div className="chat"><AgentChat /></div>
      <p className="fl">Or leave a message</p>
      {sent ? (
        <div className="contact-form">
          <p className="note">Message received. We'll get back to you at the email you left.</p>
          <div className="row-btns"><button type="button" className="ghost" onClick={() => setSent(false)}>Send another</button></div>
        </div>
      ) : (
        <form className="contact-form" onSubmit={submit}>
          <label className="f" htmlFor="c-name"><span className="fl">Name</span><input id="c-name" name="name" required autoComplete="name" /></label>
          <label className="f" htmlFor="c-email"><span className="fl">Email</span><input id="c-email" name="email" type="email" inputMode="email" required autoComplete="email" /><span className="fh">We reply here.</span></label>
          <label className="f" htmlFor="c-subject"><span className="fl">About</span>
            <select id="c-subject" name="subject" defaultValue="booking">
              <option value="booking">My booking</option>
              <option value="general">General</option>
              <option value="distribution">Distribution</option>
              <option value="press">Press</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="f" htmlFor="c-message"><span className="fl">Message</span><textarea id="c-message" name="message" rows={5} required /></label>
          <div className="row-btns"><button type="submit" className="go" disabled={sending}>{sending ? "Sending…" : "Send message"} <span aria-hidden="true">→</span></button></div>
        </form>
      )}
      <div className="contact-meta"><span>81 Prospect Street, DUMBO, Brooklyn</span><a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></div>
    </FunnelShell>
  );
}
