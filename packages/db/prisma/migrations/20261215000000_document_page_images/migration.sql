-- Prompt 8 follow-up: pages read only on our own server (identity-looking pages never go to an
-- outside reader), a masked image per page and the text blocks with their boxes (for showing
-- the quote on the image).
ALTER TYPE "DocumentReadMethod" ADD VALUE IF NOT EXISTS 'LOCAL_OCR';

ALTER TABLE "document_pages"
  ADD COLUMN "image_key" TEXT,
  ADD COLUMN "blocks" JSONB NOT NULL DEFAULT '[]';
