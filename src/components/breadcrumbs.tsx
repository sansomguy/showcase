import { Link } from "@tanstack/react-router";
import "./theme/bread-crumbs/style.css";

export function Breadcrumbs({
  current,
  category,
}: {
  current: string;
  category?: string;
}) {
  const label = current.length > 20 ? `${current.slice(0, 20)}...` : current;
  return (
    <div className="bread-crumbs" aria-label="Breadcrumbs">
      <div className="bread-crumbs__crumb">
        <Link to="/blog/">Blog</Link>
        <span className="bread-crumbs__separator">/</span>
      </div>
      {category && (
        <div className="bread-crumbs__crumb">
          <Link
            to="/blog/$category/"
            params={{ category: category.toLowerCase() }}
          >
            {category}
          </Link>
          <span className="bread-crumbs__separator">/</span>
        </div>
      )}
      <span aria-current="page">{label}</span>
    </div>
  );
}
