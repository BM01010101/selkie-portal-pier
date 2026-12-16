ALTER TABLE public.profiles
  ADD COLUMN session_desktop text NOT NULL DEFAULT 'mint'
  CHECK (session_desktop IN ('mint', 'tiny11'));