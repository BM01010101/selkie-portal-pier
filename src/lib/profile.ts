import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

const COLUMNS = "id, display_name, avatar_url, session_audio, session_width, session_height, session_transport, session_desktop";

export const profileQuery = (userId: string) =>
  queryOptions({
    queryKey: ["profile", userId],
    // The layout and every page read this row; a short lifetime keeps a focus change from asking
    // the database again, while each saved setting still invalidates it explicitly.
    staleTime: 60_000,
    queryFn: async () => {
      const found = await supabase.from("profiles").select(COLUMNS).eq("id", userId).maybeSingle();
      if (found.error) throw found.error;
      if (found.data) return found.data;
      // Accounts normally get a profile at sign-up; this covers one that somehow has none.
      const created = await supabase.from("profiles").insert({ id: userId }).select(COLUMNS).single();
      if (created.error) throw created.error;
      return created.data;
    },
  });

/** A picture is either a web address from the sign-in provider or a file in the private avatars storage. */
export const avatarQuery = (value: string | null) =>
  queryOptions({
    queryKey: ["avatar", value],
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      if (!value) return null;
      if (/^https?:\/\//.test(value)) return value;
      const signed = await supabase.storage.from("avatars").createSignedUrl(value, 60 * 60);
      return signed.data?.signedUrl ?? null;
    },
  });
