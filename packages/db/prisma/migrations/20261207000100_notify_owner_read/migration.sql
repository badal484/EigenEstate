-- The hub's narrow SECURITY DEFINER functions (due messages, retention, webhook connection
-- lookup, active connections, digest candidates, tasks due) run as the table owner. Row-Level
-- Security is FORCED for the owner too, so the owner needs a read policy on the tables those
-- functions read, exactly like the CRM tables (see 20261206000100_crm). The app role is
-- unaffected: these policies apply to the owner role only.
CREATE POLICY owner_read ON messages FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON messaging_settings FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON channel_connections FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON in_app_notifications FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON crm_tasks FOR SELECT TO CURRENT_USER USING (true);
