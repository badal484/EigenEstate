-- CSV imports keep the uploaded text in the job row until it has been processed (the worker
-- has no file storage access); it is cleared when the job finishes. Limit: 5 MB per file.
ALTER TABLE "import_jobs" ADD COLUMN "content" TEXT;
ALTER TABLE "import_jobs" ALTER COLUMN "storage_key" DROP NOT NULL;
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_content_size" CHECK (octet_length("content") <= 5242880);
