import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  useRouterState,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono";
import "~/simple.css";
import "~/style.css";
import DynamicMenu from "~/components/theme/dynamic-menu";
import FlyingSquares from "~/components/theme/flying-squares";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1.0" },
    ],
    links: [{ rel: "icon", href: "/favicon.svg" }],
  }),
  shellComponent: Document,
  component: Layout,
  notFoundComponent: () => <h1>Page not found</h1>,
});

function Document({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          dangerouslySetInnerHTML={{
            __html: `document.documentElement.classList.add(matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")`,
          }}
        />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function Layout() {
  const standalone = useRouterState({
    select: (state) =>
      state.matches.some((match) => match.routeId === "/riddles"),
  });
  if (standalone) return <Outlet />;

  return (
    <>
      <div className="layout__container">
        <header>
          <DynamicMenu />
        </header>
        <main className="layout__main__container__inner">
          <Outlet />
        </main>
      </div>
      <FlyingSquares />
    </>
  );
}
