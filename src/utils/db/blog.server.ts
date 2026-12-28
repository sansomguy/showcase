import {
  DynamoDBClient,
  GetItemCommand,
  paginateScan,
} from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { Resource } from "sst";
import type { BlogPost, DBBlogPost } from "./blog";

const client = new DynamoDBClient();

function toLivePost(item: Record<string, AttributeValue>): BlogPost | null {
  const post = Object.fromEntries(
    Object.entries(item).map(([key, value]) => [key, value.S]),
  ) as DBBlogPost;
  if (post.status !== "LIVE") return null;
  return {
    ...post,
    last_edited: post.last_edited || post.created,
    series: post.series || "",
    summary: post.summary || "",
    content: post.content || "",
    href: `/blog/${post.category.toLowerCase()}/posts/${post.id}/`,
  };
}

export async function getPosts() {
  const posts: BlogPost[] = [];
  for await (const page of paginateScan(
    { client },
    { TableName: Resource.showcaseBlogPosts.name },
  )) {
    for (const item of page.Items ?? []) {
      const post = toLivePost(item);
      if (post) posts.push(post);
    }
  }
  return posts;
}

export async function getPost(id: string) {
  const { Item } = await client.send(
    new GetItemCommand({
      TableName: Resource.showcaseBlogPosts.name,
      Key: { id: { S: id } },
    }),
  );
  return Item ? toLivePost(Item) : null;
}
