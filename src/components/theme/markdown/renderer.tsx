import { Marked } from "marked";
import { createHighlighterCore } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import css from "shiki/langs/css.mjs";
import html from "shiki/langs/html.mjs";
import javascript from "shiki/langs/javascript.mjs";
import json from "shiki/langs/json.mjs";
import shellscript from "shiki/langs/shellscript.mjs";
import typescript from "shiki/langs/typescript.mjs";
import theme from "shiki/themes/dark-plus.mjs";

let highlighter: ReturnType<typeof createHighlighterCore> | undefined;

export async function renderToHtml(markdown: string) {
  const shiki = await (highlighter ??= createHighlighterCore({
    themes: [theme],
      langs: [typescript, javascript, html, css, json, shellscript],
    engine: createOnigurumaEngine(import("shiki/wasm")),
  }));

  return new Marked({
    useNewRenderer: true,
    renderer: {
      code({ text, lang }) {
        const language = lang?.split(/\s+/)[0] || "typescript";
        const html = shiki.codeToHtml(text, {
          lang: shiki.getLoadedLanguages().includes(language)
            ? language
            : "text",
          theme,
        });
        return `<div style="position: relative; max-width: calc(100vw - 2*var(--layout-padding)); margin: auto; overflow-x: auto;">${html}</div>`;
      },
    },
  }).parse(markdown);
}
