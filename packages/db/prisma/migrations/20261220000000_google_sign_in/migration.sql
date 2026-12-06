-- Google sign-in only (ADR 0063): each account is tied to one Google account id ("sub").
-- The users table already has RLS (own row only) and grants on the whole table.
ALTER TABLE users ADD COLUMN google_subject TEXT;
CREATE UNIQUE INDEX users_google_subject_key ON users (google_subject);

-- Finds the account tied to a Google account id, before anyone is signed in (returns only an id).
CREATE FUNCTION auth_user_id_by_google_subject(p_subject text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT u.id FROM users u WHERE u.google_subject = p_subject $$;

REVOKE ALL ON FUNCTION auth_user_id_by_google_subject(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_user_id_by_google_subject(text) TO eigen_app;
