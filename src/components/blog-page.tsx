import { Link } from "@tanstack/react-router";
import PostsList from "./theme/posts-list";
import type { PostCard } from "./theme/posts-list";

export function BlogPage({
  groups,
}: {
  groups: { category: string; posts: PostCard[] }[];
}) {
  return (
    <div>
      <h1>Blog</h1>
      {groups.map(({ category, posts }) => (
        <div key={category}>
          <h2>
            <span className="blog-category-accent">#&nbsp;</span>
            <Link
              to="/blog/$category/"
              params={{ category: category.toLowerCase() }}
            >
              {category}
            </Link>
          </h2>
          <PostsList posts={posts} />
        </div>
      ))}
    </div>
  );
}
