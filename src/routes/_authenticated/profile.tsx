import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { avatarQuery, profileQuery } from "@/lib/profile";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({
    meta: [
      { title: "Profile — Deskport" },
      { name: "description", content: "Your Deskport display name and picture." },
      { property: "og:title", content: "Profile — Deskport" },
      { property: "og:description", content: "Your Deskport display name and picture." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProfilePage,
});

const layout = getRouteApi("/_authenticated");
const MAX_BYTES = 2 * 1024 * 1024;

function ProfilePage() {
  const { userId, email } = layout.useRouteContext();
  const queryClient = useQueryClient();
  const { data: profile } = useSuspenseQuery(profileQuery(userId));
  const { data: avatar } = useQuery(avatarQuery(profile.avatar_url));
  const [name, setName] = useState(profile.display_name);

  const update = useMutation({
    mutationFn: async (changes: { display_name?: string; avatar_url?: string }) => {
      const { error } = await supabase.from("profiles").update(changes).eq("id", userId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Profile saved");
      return queryClient.invalidateQueries({ queryKey: profileQuery(userId).queryKey });
    },
    onError: () => toast.error("Your profile could not be saved."),
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > MAX_BYTES) throw new Error("Pictures can be up to 2 MB.");
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "png";
      const path = `${userId}/avatar-${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from("avatars").upload(path, file, { contentType: file.type });
      if (error) throw new Error("That picture could not be uploaded. Use a PNG, JPEG, WebP or GIF.");
      return path;
    },
    onSuccess: (path) => update.mutate({ avatar_url: path }),
    onError: (error) => toast.error(error.message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    update.mutate({ display_name: name.trim() });
  }

  return (
    <div className="mx-auto max-w-xl p-4 sm:p-6">
      <div className="rounded-lg border border-border bg-card p-6">
        <h1 className="text-lg font-semibold">Your profile</h1>
        <p className="mt-1 text-sm text-muted-foreground">{email}</p>

        <div className="mt-6 flex items-center gap-4">
          <Avatar className="size-16 shrink-0">
            {avatar ? <AvatarImage src={avatar} alt="Your picture" /> : null}
            <AvatarFallback className="bg-secondary">{(profile.display_name || email).slice(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="grid gap-1.5">
            <Label htmlFor="picture">Picture</Label>
            <Input
              id="picture"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              disabled={upload.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = "";
              }}
            />
          </div>
        </div>

        <form onSubmit={submit} className="mt-6 grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="display-name">Display name</Label>
            <Input id="display-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
          </div>
          <Button type="submit" disabled={update.isPending} className="justify-self-start">
            Save profile
          </Button>
        </form>
      </div>
    </div>
  );
}
