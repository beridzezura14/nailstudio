import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Missing Supabase environment variables");
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// A password check must never replace the active admin session.
export const createPasswordVerifier = () =>
  createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      storageKey: "admin-password-check",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
