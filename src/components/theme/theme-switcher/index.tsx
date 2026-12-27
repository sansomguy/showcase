import {
  $,
  component$,
  createContextId,
  type Signal,
  useContext,
  useOnDocument,
  useStyles$,
  useTask$,
} from "@builder.io/qwik";
import { isServer } from "@builder.io/qwik/build";
import styles from "./styles.css?inline";

export const DarkThemeContext =
  createContextId<Signal<boolean | undefined>>("theme.dark");
export default component$(() => {
  useStyles$(styles);
  const darkTheme = useContext(DarkThemeContext);
  useTask$(({ track }) => {
    const isDark = track(darkTheme);
    if (isServer || isDark === undefined) return;

    const classes = document.documentElement.classList;
    classes.toggle("dark", isDark);
    classes.toggle("light", !isDark);
  });

  useOnDocument(
    "qinit",
    $(() => {
      darkTheme.value ??= window.matchMedia(
        "(prefers-color-scheme: dark)",
      ).matches;
    }),
  );

  return (
    <div class="theme-toggle">
      <span>
        <input
          class="theme-toggle__input"
          id="theme-toggle"
          type="checkbox"
          checked={darkTheme.value ?? false}
          onChange$={(_, input) => {
            darkTheme.value = input.checked;
          }}
        />
      </span>
      <label for="theme-toggle" class="theme-toggle__checkbox">
        🌘
      </label>
    </div>
  );
});
