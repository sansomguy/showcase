import { createFileRoute } from "@tanstack/react-router";
import Resume from "~/content/resume.mdx";
import GetInTouch from "~/components/theme/get-in-touch";
import "~/components/theme/side-bar-layout/index.css";

const sections = [
  ["profile", "Profile"],
  ["career", "Career"],
  ["education", "Education"],
  ["programming-languages", "Programming Languages"],
  ["data-engineering", "Data Engineering"],
  ["stacks", "Stacks"],
  ["cloud-providers", "Cloud Providers"],
];

export const Route = createFileRoute("/contact")({
  head: () => ({
    meta: [
      { title: "Josh Sansom" },
      {
        name: "description",
        content: "Josh Sansom's personal website, blog, and resume.",
      },
    ],
  }),
  component: ContactPage,
});

function ContactPage() {
  return (
    <div className="side-bar-layout">
      <div className="side-bar-layout__sidebar">
        <div className="notice" style={{ marginTop: 0, width: "100%" }}>
          <ul>
            {sections.map(([id, title]) => (
              <li key={id}>
                <a href={`#${id}`}>{title}</a>
              </li>
            ))}
          </ul>
        </div>
        <figure>
          <img
            src="/images/profile.jpeg"
            alt="Josh with his family at Mount McKenzie"
            width={320}
          />
          <figcaption>My family | Mount McKenzie.</figcaption>
        </figure>
        <GetInTouch />
      </div>
      <div className="side-bar-layout__main" id="profile">
        <Resume />
      </div>
    </div>
  );
}
