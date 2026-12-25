CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS private.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
REVOKE ALL ON private.admin_users FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.students (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_status text NOT NULL DEFAULT 'Active' CHECK (account_status IN ('Active', 'Disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 80),
  college_email text NOT NULL UNIQUE,
  student_id text NOT NULL UNIQUE CHECK (char_length(student_id) BETWEEN 2 AND 40),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  item_name text NOT NULL CHECK (char_length(item_name) BETWEEN 2 AND 70),
  category text NOT NULL CHECK (category IN ('Electronics', 'Books', 'ID cards', 'Bags', 'Keys', 'Accessories')),
  type text NOT NULL CHECK (type IN ('Lost', 'Found')),
  description text NOT NULL CHECK (char_length(description) BETWEEN 5 AND 1000),
  item_date date NOT NULL,
  item_time time,
  location text NOT NULL CHECK (char_length(location) BETWEEN 2 AND 120),
  status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Claimed')),
  moderation_status text NOT NULL DEFAULT 'Approved' CHECK (moderation_status IN ('Approved', 'Rejected')),
  claimed_by uuid REFERENCES public.students(id) ON DELETE SET NULL,
  photo_path text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS items_student_created ON public.items(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS items_community ON public.items(moderation_status, created_at DESC);
CREATE OR REPLACE VIEW public.student_names AS
SELECT DISTINCT p.id, p.full_name AS name
FROM public.profiles AS p
JOIN public.items AS i ON i.student_id = p.id
WHERE i.moderation_status = 'Approved';

CREATE TABLE IF NOT EXISTS public.claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  message text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 500),
  requester_name text NOT NULL,
  reporter_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES public.students(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS claims_one_approval_per_item
  ON public.claims(item_id) WHERE status = 'Approved';
CREATE UNIQUE INDEX IF NOT EXISTS claims_one_pending_per_student
  ON public.claims(item_id, requester_id) WHERE status = 'Pending';
CREATE INDEX IF NOT EXISTS claims_created ON public.claims(created_at DESC);

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('ClaimApproved', 'ClaimRejected', 'PossibleMatch')),
  title text NOT NULL,
  message text NOT NULL,
  related_item_id uuid REFERENCES public.items(id) ON DELETE SET NULL,
  event_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX IF NOT EXISTS notifications_recipient_unread
  ON public.notifications(recipient_id, read_at, created_at DESC);

CREATE TABLE IF NOT EXISTS public.contact_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Declined')),
  message text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 500),
  requester_name text NOT NULL,
  recipient_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS contacts_one_active_thread
  ON public.contact_requests(item_id, requester_id) WHERE status IN ('Pending', 'Accepted');

CREATE TABLE IF NOT EXISTS public.contact_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_request_id uuid NOT NULL REFERENCES public.contact_requests(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 1000),
  sender_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_messages_thread
  ON public.contact_messages(contact_request_id, created_at, id);

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.admin_users WHERE user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT SELECT ON public.student_names TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_user_ids()
RETURNS SETOF uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator access is required.'; END IF;
  RETURN QUERY SELECT user_id FROM private.admin_users;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_user_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_user_ids() TO authenticated;

CREATE OR REPLACE FUNCTION public.create_student_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.students (id) VALUES (NEW.id);
  INSERT INTO public.profiles (id, full_name, college_email, student_id)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'name', 'Campus Student'),
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'student_id', 'unset-' || NEW.id::text)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_campus_find ON auth.users;
CREATE TRIGGER on_auth_user_created_campus_find
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.create_student_profile();

CREATE OR REPLACE FUNCTION public.notify_item_matches()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  match_row record;
  lost_id uuid;
  found_id uuid;
  lost_owner uuid;
BEGIN
  IF NEW.moderation_status <> 'Approved' OR NEW.status <> 'Open' THEN
    RETURN NEW;
  END IF;

  FOR match_row IN
    SELECT other.id, other.student_id, other.item_name, other.location, other.category
    FROM public.items AS other
    WHERE other.type <> NEW.type
      AND other.status = 'Open'
      AND other.moderation_status = 'Approved'
      AND other.category = NEW.category
      AND other.student_id <> NEW.student_id
      AND (
        lower(other.item_name) = lower(NEW.item_name)
        OR lower(other.item_name) LIKE '%' || lower(NEW.item_name) || '%'
        OR lower(NEW.item_name) LIKE '%' || lower(other.item_name) || '%'
        OR lower(other.location) = lower(NEW.location)
      )
  LOOP
    IF NEW.type = 'Lost' THEN
      lost_id := NEW.id;
      found_id := match_row.id;
      lost_owner := NEW.student_id;
    ELSE
      lost_id := match_row.id;
      found_id := NEW.id;
      lost_owner := match_row.student_id;
    END IF;

    INSERT INTO public.notifications (recipient_id, type, title, message, related_item_id, event_key)
    VALUES (
      lost_owner,
      'PossibleMatch',
      'A possible match was found',
      'A found ' || lower(NEW.category) || ' may match your lost report: ' ||
        CASE WHEN NEW.type = 'Found' THEN NEW.item_name ELSE match_row.item_name END ||
        ' at ' || CASE WHEN NEW.type = 'Found' THEN NEW.location ELSE match_row.location END || '.',
      found_id,
      'match:' || lost_id::text || ':' || found_id::text
    )
    ON CONFLICT (event_key) DO NOTHING;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS items_possible_match_notification ON public.items;
CREATE TRIGGER items_possible_match_notification
AFTER INSERT ON public.items
FOR EACH ROW EXECUTE FUNCTION public.notify_item_matches();

CREATE OR REPLACE FUNCTION public.notify_claim_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  item_name text;
BEGIN
  IF OLD.status = 'Pending' AND NEW.status IN ('Approved', 'Rejected') THEN
    SELECT i.item_name INTO item_name FROM public.items AS i WHERE i.id = NEW.item_id;
    INSERT INTO public.notifications (recipient_id, type, title, message, related_item_id, event_key)
    VALUES (
      NEW.requester_id,
      CASE WHEN NEW.status = 'Approved' THEN 'ClaimApproved' ELSE 'ClaimRejected' END,
      CASE WHEN NEW.status = 'Approved' THEN 'Claim approved' ELSE 'Claim rejected' END,
      'Your claim request for ' || COALESCE(item_name, 'this item') || ' was ' || lower(NEW.status) || '.',
      NEW.item_id,
      'claim:' || NEW.id::text || ':' || NEW.status
    )
    ON CONFLICT (event_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS claims_decision_notification ON public.claims;
CREATE TRIGGER claims_decision_notification
AFTER UPDATE OF status ON public.claims
FOR EACH ROW EXECUTE FUNCTION public.notify_claim_decision();

CREATE OR REPLACE FUNCTION public.populate_claim_names()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  SELECT p.full_name INTO NEW.requester_name FROM public.profiles p WHERE p.id = NEW.requester_id;
  SELECT p.full_name INTO NEW.reporter_name
  FROM public.items i JOIN public.profiles p ON p.id = i.student_id WHERE i.id = NEW.item_id;
  IF NEW.requester_name IS NULL OR NEW.reporter_name IS NULL THEN
    RAISE EXCEPTION 'Claim participants must have student profiles.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS claims_populate_names ON public.claims;
CREATE TRIGGER claims_populate_names
BEFORE INSERT ON public.claims
FOR EACH ROW EXECUTE FUNCTION public.populate_claim_names();

CREATE OR REPLACE FUNCTION public.populate_contact_names()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  SELECT p.full_name INTO NEW.requester_name FROM public.profiles p WHERE p.id = NEW.requester_id;
  SELECT p.full_name INTO NEW.recipient_name
  FROM public.items i JOIN public.profiles p ON p.id = i.student_id WHERE i.id = NEW.item_id;
  IF NEW.requester_name IS NULL OR NEW.recipient_name IS NULL THEN
    RAISE EXCEPTION 'Contact participants must have student profiles.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS contacts_populate_names ON public.contact_requests;
CREATE TRIGGER contacts_populate_names
BEFORE INSERT ON public.contact_requests
FOR EACH ROW EXECUTE FUNCTION public.populate_contact_names();

CREATE OR REPLACE FUNCTION public.populate_message_sender()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  SELECT p.full_name INTO NEW.sender_name FROM public.profiles p WHERE p.id = NEW.sender_id;
  IF NEW.sender_name IS NULL THEN RAISE EXCEPTION 'Message sender must have a student profile.'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS messages_populate_sender ON public.contact_messages;
CREATE TRIGGER messages_populate_sender
BEFORE INSERT ON public.contact_messages
FOR EACH ROW EXECUTE FUNCTION public.populate_message_sender();

CREATE OR REPLACE FUNCTION public.touch_contact_on_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.contact_requests SET updated_at = now() WHERE id = NEW.contact_request_id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS messages_touch_contact ON public.contact_messages;
CREATE TRIGGER messages_touch_contact
AFTER INSERT ON public.contact_messages
FOR EACH ROW EXECUTE FUNCTION public.touch_contact_on_message();

CREATE OR REPLACE FUNCTION public.decide_claim(p_claim_id uuid, p_decision text)
RETURNS public.claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  claim_row public.claims;
  item_row public.items;
BEGIN
  IF p_decision NOT IN ('Approved', 'Rejected') THEN
    RAISE EXCEPTION 'Choose approve or reject for this claim.';
  END IF;
  SELECT * INTO claim_row FROM public.claims WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Claim request not found.'; END IF;
  SELECT * INTO item_row FROM public.items WHERE id = claim_row.item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item not found.'; END IF;
  IF auth.uid() <> item_row.student_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the item reporter or an administrator can decide this claim.';
  END IF;
  IF claim_row.status <> 'Pending' THEN RAISE EXCEPTION 'This claim request has already been reviewed.'; END IF;

  IF p_decision = 'Approved' THEN
    UPDATE public.items SET status = 'Claimed', claimed_by = claim_row.requester_id
    WHERE id = item_row.id AND status = 'Open';
    IF NOT FOUND THEN RAISE EXCEPTION 'This item has already been claimed.'; END IF;
    UPDATE public.claims SET status = 'Rejected', decided_at = now(), decided_by = auth.uid()
    WHERE item_id = item_row.id AND id <> p_claim_id AND status = 'Pending';
  END IF;
  UPDATE public.claims SET status = p_decision, decided_at = now(), decided_by = auth.uid()
  WHERE id = p_claim_id RETURNING * INTO claim_row;
  RETURN claim_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_contact(p_contact_id uuid, p_decision text)
RETURNS public.contact_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  contact_row public.contact_requests;
BEGIN
  IF p_decision NOT IN ('Accepted', 'Declined') THEN RAISE EXCEPTION 'Choose accept or decline.'; END IF;
  SELECT * INTO contact_row FROM public.contact_requests WHERE id = p_contact_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contact request not found.'; END IF;
  IF auth.uid() <> contact_row.recipient_id THEN RAISE EXCEPTION 'Only the item reporter can respond.'; END IF;
  IF contact_row.status <> 'Pending' THEN RAISE EXCEPTION 'This contact request has already been answered.'; END IF;
  UPDATE public.contact_requests SET status = p_decision, updated_at = now()
  WHERE id = p_contact_id RETURNING * INTO contact_row;
  IF p_decision = 'Accepted' THEN
    INSERT INTO public.contact_messages (contact_request_id, sender_id, message)
    VALUES (contact_row.id, contact_row.requester_id, contact_row.message);
  END IF;
  RETURN contact_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_moderate_item(p_item_id uuid, p_status text)
RETURNS public.items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  item_row public.items;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator access is required.'; END IF;
  IF p_status NOT IN ('Approved', 'Rejected') THEN RAISE EXCEPTION 'Choose approve or reject.'; END IF;
  UPDATE public.items SET moderation_status = p_status
  WHERE id = p_item_id RETURNING * INTO item_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found.'; END IF;
  IF p_status = 'Rejected' THEN
    UPDATE public.claims SET status = 'Rejected', decided_at = now(), decided_by = auth.uid()
    WHERE item_id = p_item_id AND status = 'Pending';
    UPDATE public.contact_requests SET status = 'Declined', updated_at = now()
    WHERE item_id = p_item_id AND status IN ('Pending', 'Accepted');
  END IF;
  RETURN item_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_item(p_item_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  saved_photo_path text;
  saved_item_name text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator access is required.'; END IF;
  SELECT photo_path, item_name INTO saved_photo_path, saved_item_name FROM public.items WHERE id = p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found.'; END IF;
  INSERT INTO public.notifications (recipient_id, type, title, message, related_item_id, event_key)
  SELECT c.requester_id, 'ClaimRejected', 'Claim request closed',
    'Your claim request for ' || saved_item_name || ' was closed because the listing was deleted by an administrator.',
    p_item_id, 'claim:' || c.id::text || ':Rejected'
  FROM public.claims AS c WHERE c.item_id = p_item_id AND c.status = 'Pending'
  ON CONFLICT (event_key) DO NOTHING;
  DELETE FROM public.items WHERE id = p_item_id;
  RETURN saved_photo_path;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_student_status(p_student_id uuid, p_status text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator access is required.'; END IF;
  IF p_status NOT IN ('Active', 'Disabled') THEN RAISE EXCEPTION 'Choose activate or disable.'; END IF;
  IF p_student_id = auth.uid() THEN RAISE EXCEPTION 'You cannot disable your own administrator account.'; END IF;
  IF EXISTS (SELECT 1 FROM private.admin_users WHERE user_id = p_student_id) THEN
    RAISE EXCEPTION 'Administrator accounts cannot be changed here.';
  END IF;
  UPDATE public.students SET account_status = p_status WHERE id = p_student_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Student account not found.'; END IF;
  RETURN p_status;
END;
$$;

REVOKE ALL ON FUNCTION public.decide_claim(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decide_contact(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_moderate_item(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_item(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_student_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_claim(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decide_contact(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_moderate_item(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_item(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_student_status(uuid, text) TO authenticated;

ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS students_read_self_or_admin ON public.students;
CREATE POLICY students_read_self_or_admin ON public.students
FOR SELECT TO authenticated USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS profiles_read_self_or_admin ON public.profiles;
CREATE POLICY profiles_read_self_or_admin ON public.profiles
FOR SELECT TO authenticated USING (id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS items_read_visible ON public.items;
CREATE POLICY items_read_visible ON public.items
FOR SELECT TO authenticated
USING (moderation_status = 'Approved' OR student_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS items_insert_self ON public.items;
CREATE POLICY items_insert_self ON public.items
FOR INSERT TO authenticated WITH CHECK (student_id = auth.uid());
DROP POLICY IF EXISTS items_update_self_content ON public.items;
CREATE POLICY items_update_self_content ON public.items
FOR UPDATE TO authenticated USING (student_id = auth.uid() OR public.is_admin())
WITH CHECK (student_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS items_delete_self_or_admin ON public.items;
CREATE POLICY items_delete_self_or_admin ON public.items
FOR DELETE TO authenticated USING (student_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS claims_read_participants ON public.claims;
CREATE POLICY claims_read_participants ON public.claims
FOR SELECT TO authenticated USING (
  requester_id = auth.uid()
  OR public.is_admin()
  OR EXISTS (SELECT 1 FROM public.items i WHERE i.id = item_id AND i.student_id = auth.uid())
);
DROP POLICY IF EXISTS claims_insert_self ON public.claims;
CREATE POLICY claims_insert_self ON public.claims
FOR INSERT TO authenticated WITH CHECK (
  requester_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.items i WHERE i.id = item_id AND i.student_id <> auth.uid()
      AND i.type = 'Found' AND i.status = 'Open' AND i.moderation_status = 'Approved'
  )
);
DROP POLICY IF EXISTS claims_delete_pending_self ON public.claims;
CREATE POLICY claims_delete_pending_self ON public.claims
FOR DELETE TO authenticated USING (requester_id = auth.uid() AND status = 'Pending');

DROP POLICY IF EXISTS notifications_read_self ON public.notifications;
CREATE POLICY notifications_read_self ON public.notifications
FOR SELECT TO authenticated USING (recipient_id = auth.uid());
DROP POLICY IF EXISTS notifications_mark_read_self ON public.notifications;
CREATE POLICY notifications_mark_read_self ON public.notifications
FOR UPDATE TO authenticated USING (recipient_id = auth.uid()) WITH CHECK (recipient_id = auth.uid());
DROP POLICY IF EXISTS notifications_delete_self ON public.notifications;
CREATE POLICY notifications_delete_self ON public.notifications
FOR DELETE TO authenticated USING (recipient_id = auth.uid());

DROP POLICY IF EXISTS contacts_read_participants ON public.contact_requests;
CREATE POLICY contacts_read_participants ON public.contact_requests
FOR SELECT TO authenticated USING (requester_id = auth.uid() OR recipient_id = auth.uid());
DROP POLICY IF EXISTS contacts_insert_requester ON public.contact_requests;
CREATE POLICY contacts_insert_requester ON public.contact_requests
FOR INSERT TO authenticated WITH CHECK (
  requester_id = auth.uid() AND requester_id <> recipient_id
  AND EXISTS (
    SELECT 1 FROM public.items i WHERE i.id = item_id AND i.student_id = recipient_id
      AND i.status = 'Open' AND i.moderation_status = 'Approved'
  )
);

DROP POLICY IF EXISTS messages_read_accepted_participants ON public.contact_messages;
CREATE POLICY messages_read_accepted_participants ON public.contact_messages
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.contact_requests c
    WHERE c.id = contact_request_id AND c.status = 'Accepted'
      AND auth.uid() IN (c.requester_id, c.recipient_id)
  )
);
DROP POLICY IF EXISTS messages_insert_accepted_participant ON public.contact_messages;
CREATE POLICY messages_insert_accepted_participant ON public.contact_messages
FOR INSERT TO authenticated WITH CHECK (
  sender_id = auth.uid() AND EXISTS (
    SELECT 1 FROM public.contact_requests c
    WHERE c.id = contact_request_id AND c.status = 'Accepted'
      AND auth.uid() IN (c.requester_id, c.recipient_id)
  )
);

REVOKE ALL ON public.students, public.profiles, public.items, public.claims,
  public.notifications, public.contact_requests, public.contact_messages
FROM anon, authenticated;
REVOKE ALL ON public.student_names FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.students, public.profiles, public.items, public.claims,
  public.notifications, public.contact_requests, public.contact_messages TO authenticated;
GRANT SELECT ON public.student_names TO authenticated;
GRANT UPDATE (full_name, student_id) ON public.profiles TO authenticated;
GRANT INSERT (student_id, item_name, category, type, description, item_date, item_time, location, photo_path)
  ON public.items TO authenticated;
GRANT DELETE ON public.items TO authenticated;
GRANT UPDATE (item_name, category, type, description, item_date, item_time, location, photo_path)
  ON public.items TO authenticated;
GRANT INSERT (item_id, requester_id, message) ON public.claims TO authenticated;
GRANT DELETE ON public.claims TO authenticated;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;
GRANT DELETE ON public.notifications TO authenticated;
GRANT INSERT (item_id, requester_id, recipient_id, message) ON public.contact_requests TO authenticated;
GRANT INSERT (contact_request_id, sender_id, message) ON public.contact_messages TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('item-photos', 'item-photos', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS item_photos_upload_own ON storage.objects;
CREATE POLICY item_photos_upload_own ON storage.objects
FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'item-photos' AND (storage.foldername(name))[1] = auth.uid()::text
);
DROP POLICY IF EXISTS item_photos_read_visible ON storage.objects;
CREATE POLICY item_photos_read_visible ON storage.objects
FOR SELECT TO authenticated USING (
  bucket_id = 'item-photos' AND EXISTS (
    SELECT 1 FROM public.items i
    WHERE i.photo_path = name
      AND (i.moderation_status = 'Approved' OR i.student_id = auth.uid() OR public.is_admin())
  )
);
DROP POLICY IF EXISTS item_photos_delete_owner_or_admin ON storage.objects;
CREATE POLICY item_photos_delete_owner_or_admin ON storage.objects
FOR DELETE TO authenticated USING (
  bucket_id = 'item-photos' AND (
    (storage.foldername(name))[1] = auth.uid()::text OR public.is_admin()
  )
);
