import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import "./styles.css";
import "../theme-switcher/styles.css";

const links = [
  { to: "/blog/", label: "Blog" },
  { to: "/contact/", label: "Contact" },
  { to: "/experiments/", label: "Experiments" },
] as const;

export default function DynamicMenu() {
  const [isAtTop, setIsAtTop] = useState(true);
  const [isScrollingDown, setIsScrollingDown] = useState(false);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains("dark"));
    let previousScroll = window.scrollY;
    const onScroll = () => {
      const scrollY = window.scrollY;
      setIsAtTop(scrollY <= 0);
      setIsScrollingDown(scrollY > 0 && scrollY > previousScroll);
      previousScroll = scrollY;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  function changeTheme(dark: boolean) {
    setIsDark(dark);
    const { classList } = document.documentElement;
    classList.toggle("dark", dark);
    classList.toggle("light", !dark);
  }

  return (
    <>
      <div className="dynamic_menu__top_space" />
      <div
        className={`dynamic_menu ${isAtTop ? "dynamic_menu--top" : ""} ${isScrollingDown ? "dynamic_menu--scrolling-down" : ""}`}
      >
        <nav>
          <div className="dynamic_menu__inner">
            <div className="dynamic_menu__main-links">
              {links.map(({ to, label }) => (
                <Link key={to} to={to} activeProps={{ className: "current" }}>
                  {label}
                </Link>
              ))}
            </div>
            <div className="theme-toggle">
              <input
                id="theme-toggle"
                className="theme-toggle__input"
                type="checkbox"
                checked={isDark}
                aria-label="Dark theme"
                onChange={(event) => changeTheme(event.currentTarget.checked)}
              />
              <label
                htmlFor="theme-toggle"
                className="theme-toggle__checkbox"
                aria-hidden="true"
              >
                🌘
              </label>
            </div>
          </div>
        </nav>
      </div>
    </>
  );
}
