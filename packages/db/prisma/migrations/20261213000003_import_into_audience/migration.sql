-- A contact import (Prompt 3 importer, with its consent evidence) can fill a campaign list
-- audience: every contact the import creates or matches, and the importer may see, is added.
ALTER TABLE import_jobs ADD COLUMN audience_id UUID REFERENCES audiences(id) ON DELETE SET NULL;
