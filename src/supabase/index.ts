import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { Resource } from "sst";

export function createSupabaseClient() {
  const resources: typeof Resource & { SupabaseKey?: { value: string } } =
    Resource;
  const key = "SupabaseKey" in resources ? resources.SupabaseKey?.value : undefined;
  if (!key) {
    throw new Error("The workflow demo requires a linked SupabaseKey.");
  }

  return createClient<Database>("https://rzoqdvamntfrabpvvnsp.supabase.co", key);
}
