import { Link } from "@tanstack/react-router";
import type { BlogPost } from "~/utils/db/blog";
import { formatDate } from "~/utils/format-date";

export type PostCard = Pick<
  BlogPost,
  "id" | "title" | "href" | "summary" | "created" | "series"
>;

export default function PostsList({ posts }: { posts: PostCard[] }) {
  return (
    <div className="posts-list">
      {posts.map((post) => (
        <article key={post.id}>
          <div className="posts-list__title">
            <strong>
              <Link to={post.href}>{post.title}</Link>
            </strong>
            {post.series && <kbd>{post.series}</kbd>}
          </div>
          <p>{post.summary}</p>
          <sub>{formatDate(post.created)}</sub>
        </article>
      ))}
    </div>
  );
}
