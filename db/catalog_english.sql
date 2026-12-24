-- Apply before releasing the bilingual catalog. Existing table grants and RLS apply.
BEGIN;
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS title_en text,
  ADD COLUMN IF NOT EXISTS description_en text;
ALTER TABLE public.specialists ADD COLUMN IF NOT EXISTS name_en text;
COMMIT;
