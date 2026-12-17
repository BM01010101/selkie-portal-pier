DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_id_fkey;
ALTER TABLE public.user_roles DROP CONSTRAINT IF EXISTS user_roles_user_id_fkey;

-- Answers for the caller only, so a signed-in person cannot ask about someone else's account.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  select public.has_role((select auth.uid()), 'admin')
$$;

REVOKE EXECUTE ON FUNCTION public.is_admin() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

INSERT INTO public.user_roles (user_id, role)
VALUES ('58b8e208-d537-4579-97ce-2f8bf75fe771', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;