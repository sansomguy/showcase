export const categories = [
  "Projects",
  "Thoughts",
  "Tips",
  "Experiments",
] as const;
export type BlogCategory = (typeof categories)[number];
export type BlogStatus = "LIVE" | "DRAFT";

export type DBBlogPost = {
  id: string;
  title: string;
  summary: string;
  created: string;
  last_edited: string;
  status: BlogStatus;
  category: BlogCategory;
  series: string;
  content: string;
};
export type BlogPost = {
  id: string;
  title: string;
  summary: string;
  series: string;
  created: string;
  last_edited: string;
  status: BlogStatus;
  category: BlogCategory;
  href: string;
  content: string;
};
