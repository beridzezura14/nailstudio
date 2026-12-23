import { supabase } from "./supabase";

export async function isCurrentAdmin() {
  const { data, error } = await supabase.rpc("is_studio_admin");
  return !error && data === true;
}
