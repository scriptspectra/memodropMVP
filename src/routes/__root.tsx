import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import faviconAsset from "@/assets/memodrop-favicon.png.asset.json";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { supabase } from "@/integrations/supabase/client";
import { Toaster } from "@/components/ui/sonner";
import {
  enforceSessionLifetime,
  recordSessionLifetime,
  clearSessionLifetime,
  msUntilExpiry,
} from "@/lib/auth/session-lifetime";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground font-display">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">The page you're looking for doesn't exist.</p>
        <div className="mt-6">
          <Link to="/" className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">Go home</Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  useEffect(() => { reportLovableError(error, { boundary: "tanstack_root_error_component" }); }, [error]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">This page didn't load</h1>
        <p className="mt-2 text-sm text-muted-foreground">Something went wrong. Try again or head home.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button onClick={() => { router.invalidate(); reset(); }} className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">Try again</button>
          <a href="/" className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-accent">Go home</a>
        </div>
      </div>
    </div>
  );
}

const themeInit = `(function(){try{var t=localStorage.getItem('memodrop-theme')||'light';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Memodrop - Learn anything on WhatsApp" },
      { name: "description", content: "Memodrop turns YouTube videos and PDFs into bite sized flashcards delivered to your WhatsApp on a spaced schedule." },
      { name: "author", content: "Memodrop" },
      { property: "og:title", content: "Memodrop - Learn anything on WhatsApp" },
      { property: "og:description", content: "Memodrop turns YouTube videos and PDFs into bite sized flashcards delivered to your WhatsApp on a spaced schedule." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Memodrop - Learn anything on WhatsApp" },
      { name: "twitter:description", content: "Memodrop turns YouTube videos and PDFs into bite sized flashcards delivered to your WhatsApp on a spaced schedule." },
      { property: "og:image", content: "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/95e94a30-22d5-4a1c-845e-4d766e868699/id-preview-910e97a1--90b8ac0f-ff13-4a35-b90b-307f99b9f23a.lovable.app-1781413237356.png" },
      { name: "twitter:image", content: "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/95e94a30-22d5-4a1c-845e-4d766e868699/id-preview-910e97a1--90b8ac0f-ff13-4a35-b90b-307f99b9f23a.lovable.app-1781413237356.png" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/png", href: faviconAsset.url },
      { rel: "apple-touch-icon", href: faviconAsset.url },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Sora:wght@400;500;600;700;800&family=Inter:wght@400;500;600;700&display=swap" },
    ],
    scripts: [{ children: themeInit }],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head><HeadContent /></head>
      <body>{children}<Scripts /></body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      // Consume the pending remember-me intent stashed before an OAuth redirect.
      if (event === "SIGNED_IN" && typeof window !== "undefined") {
        const pending = sessionStorage.getItem("memodrop.pending_remember");
        if (pending !== null) {
          recordSessionLifetime(pending === "1");
          sessionStorage.removeItem("memodrop.pending_remember");
        }
      }
      if (event === "SIGNED_OUT") clearSessionLifetime();
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });

    // Initial check + schedule an auto sign-out at expiry while the tab stays open.
    let timer: ReturnType<typeof setTimeout> | undefined;
    void enforceSessionLifetime();
    const remaining = msUntilExpiry();
    if (remaining !== null && remaining > 0) {
      timer = setTimeout(() => { void enforceSessionLifetime(); }, Math.min(remaining + 1000, 2_147_000_000));
    }
    return () => {
      sub.subscription.unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [router, queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
      <Toaster richColors position="top-right" />
    </QueryClientProvider>
  );
}
