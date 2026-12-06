-- Composite indexes for main read screens (100k contacts / 1M messages benchmark)
CREATE INDEX IF NOT EXISTS contacts_org_created_idx ON contacts (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS deals_org_created_idx ON deals (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS conversations_org_last_msg_idx ON conversations (organization_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS messages_org_created_idx ON messages (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS messages_org_contact_created_idx ON messages (organization_id, contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS documents_org_created_idx ON documents (organization_id, created_at DESC);
