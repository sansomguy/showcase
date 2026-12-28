import { createServerFn, useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import "../modal/index.css";
import "../toast/index.css";

const subscribe = createServerFn({ method: "POST" })
  .validator(z.email())
  .handler(() => ({ success: true }));

export default function GetInTouch() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const submit = useServerFn(subscribe);

  useEffect(() => {
    if (!showToast) return;
    const timer = window.setTimeout(() => setShowToast(false), 5000);
    return () => window.clearTimeout(timer);
  }, [showToast]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "");
    setPending(true);
    setError(false);
    try {
      await submit({ data: email });
      dialog.current?.close();
      setShowToast(true);
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        void import("canvas-confetti")
          .then(({ default: confetti }) => {
            void confetti({
              spread: 360,
              particleCount: 120,
              origin: { x: 0.5, y: 0.35 },
            });
          })
          .catch(() => undefined);
      }
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="get-in-touch">
        <button type="button" onClick={() => dialog.current?.showModal()}>
          Get in touch &nbsp;📪
        </button>
      </div>
      {showToast && (
        <div className="toast toast--reveal" role="status">
          Thanks for getting in touch! 🎉
        </div>
      )}
      <dialog
        aria-labelledby="contact-dialog-title"
        className="modal"
        ref={dialog}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="modal__header">
          <button
            type="button"
            className="modal__header__close"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            X
          </button>
        </div>
        <h2 id="contact-dialog-title" style={{ width: "100%" }}>
          Get in touch
        </h2>
        <hr />
        <a href="mailto:joshwebd@gmail.com">joshwebd@gmail.com</a>
        <br />
        <a href="tel:+61473407664">+61 473 407 664</a>
        <br />
        <hr />
        <form onSubmit={(event) => void onSubmit(event)}>
          <input
            id="contact-email"
            name="email"
            type="email"
            placeholder="Your email address"
            required
          />
          <label htmlFor="contact-email">
            Get <b>me</b> to email <b>you</b> 📧
          </label>
          <br />
          <button type="submit" disabled={pending}>
            Submit
          </button>
          {error && <p role="alert">Could not submit. Please try again.</p>}
        </form>
      </dialog>
    </>
  );
}
