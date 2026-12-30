-- 20261231000005_prayer_closet.sql
-- Ekklesphere Prayer Booth & Prayer Closet (privacy-first, anonymous-by-default)

CREATE TABLE IF NOT EXISTS public.prayer_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  author_id text NOT NULL,
  author_name_snapshot text,
  author_email_snapshot text,
  author_phone_snapshot text,
  title text NOT NULL,
  body text NOT NULL,
  category text NOT NULL DEFAULT 'Guidance',
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'pastors_only', 'church_wall')),
  share_identity boolean NOT NULL DEFAULT false,
  identity_shared_at timestamptz,
  is_urgent boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'answered', 'archived')),
  pastoral_status text NOT NULL DEFAULT 'new' CHECK (pastoral_status IN ('new', 'praying', 'follow_up', 'answered')),
  pastoral_note text,
  answered_at timestamptz,
  testimony_text text,
  is_testimony_shared boolean NOT NULL DEFAULT false,
  share_testimony_identity boolean NOT NULL DEFAULT false,
  support_count integer NOT NULL DEFAULT 0 CHECK (support_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prayer_items_org_author
  ON public.prayer_items (organization_id, author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prayer_items_org_visibility
  ON public.prayer_items (organization_id, visibility, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.prayer_supports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  prayer_id uuid NOT NULL REFERENCES public.prayer_items(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (prayer_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_prayer_supports_org_user
  ON public.prayer_supports (organization_id, user_id);

CREATE TABLE IF NOT EXISTS public.prayer_devotionals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  devotional_date date NOT NULL,
  title text NOT NULL,
  scripture_ref text NOT NULL,
  scripture_text text NOT NULL,
  reflection text NOT NULL,
  prayer_prompt text NOT NULL,
  published_by text,
  published_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, devotional_date)
);

CREATE TABLE IF NOT EXISTS public.prayer_devotional_reads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  devotional_date date NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id, devotional_date)
);

CREATE TABLE IF NOT EXISTS public.prayer_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0 AND duration_minutes <= 240),
  mode text NOT NULL DEFAULT 'acts' CHECK (mode IN ('acts', 'quiet', 'scripture')),
  prayer_id uuid REFERENCES public.prayer_items(id) ON DELETE SET NULL,
  completed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prayer_sessions_org_user
  ON public.prayer_sessions (organization_id, user_id, completed_at DESC);

CREATE TABLE IF NOT EXISTS public.prayer_preferences (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  reminder_enabled boolean NOT NULL DEFAULT false,
  reminder_time text NOT NULL DEFAULT '06:00',
  default_timer_minutes integer NOT NULL DEFAULT 10 CHECK (default_timer_minutes >= 1 AND default_timer_minutes <= 120),
  preferred_focus_mode text NOT NULL DEFAULT 'acts' CHECK (preferred_focus_mode IN ('acts', 'quiet', 'scripture')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

ALTER TABLE public.prayer_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_supports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_devotionals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_devotional_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS prayer_items_author_read ON public.prayer_items;
CREATE POLICY prayer_items_author_read ON public.prayer_items
  FOR SELECT TO authenticated
  USING (author_id = (SELECT auth.uid())::text);

DROP POLICY IF EXISTS prayer_preferences_self ON public.prayer_preferences;
CREATE POLICY prayer_preferences_self ON public.prayer_preferences
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())::text)
  WITH CHECK (user_id = (SELECT auth.uid())::text);

DROP POLICY IF EXISTS prayer_sessions_self ON public.prayer_sessions;
CREATE POLICY prayer_sessions_self ON public.prayer_sessions
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())::text)
  WITH CHECK (user_id = (SELECT auth.uid())::text);

DROP POLICY IF EXISTS prayer_devotional_reads_self ON public.prayer_devotional_reads;
CREATE POLICY prayer_devotional_reads_self ON public.prayer_devotional_reads
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())::text)
  WITH CHECK (user_id = (SELECT auth.uid())::text);
