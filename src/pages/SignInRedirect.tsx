import { useEffect } from "react";

// What someone sees at /signin only if the forward in index.html is slow or blocked.
// It does not forward again itself: a second call would restart the first one.
const SignInRedirect = () => {
  const form = (window as unknown as { PMG_SIGN_IN_FORM: string }).PMG_SIGN_IN_FORM;

  useEffect(() => {
    document.title = "PMG Artist Sign-In";
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    return () => robots.remove();
  }, []);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-black px-6 text-center text-white">
      <p className="text-lg">Opening artist sign-in…</p>
      <a href={form} className="underline underline-offset-4">Tap here if it doesn't open</a>
    </main>
  );
};

export default SignInRedirect;
