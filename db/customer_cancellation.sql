-- Run once after secure_bookings.sql. Keep booking_private outside the Data API.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE booking_private.cancellation_keys (
  booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL CHECK (octet_length(token_hash) = 32)
);
ALTER TABLE booking_private.cancellation_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON booking_private.cancellation_keys FROM PUBLIC, anon, authenticated;

CREATE FUNCTION booking_private.create_with_cancellation(
  uuid, uuid[], uuid, text, text, date, time, time
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  saved_id uuid;
  secret bytea := extensions.gen_random_bytes(32);
BEGIN
  PERFORM booking_private.save_slot($1,$2,$3,$4,$5,$6,$7,$8,NULL,NULL,false);
  -- save_slot returns void. Its successful INSERT and the scheduled-slot
  -- exclusion constraint guarantee exactly one match in this transaction.
  SELECT b.id INTO STRICT saved_id FROM public.bookings b
  WHERE b.specialist_id=$3 AND b.booking_date=$6 AND b.start_time=$7
    AND b.end_time=$8 AND b.status='scheduled';

  INSERT INTO booking_private.cancellation_keys VALUES (saved_id, sha256(secret));
  RETURN jsonb_build_object('booking_id',saved_id,'cancellation_token',encode(secret,'hex'));
END $$;

-- PostgreSQL requires recreating the wrapper to change its return type.
DROP FUNCTION public.create_public_booking(uuid,uuid[],uuid,text,text,date,time,time);
CREATE FUNCTION public.create_public_booking(
  p_service_id uuid, p_service_ids uuid[], p_specialist_id uuid, p_client_name text,
  p_client_phone text, p_booking_date date, p_start_time time, p_end_time time
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT booking_private.create_with_cancellation($1,$2,$3,$4,$5,$6,$7,$8)
$$;

CREATE FUNCTION booking_private.cancel_with_token(p_booking_id uuid, p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_token IS NULL OR octet_length(p_token) <> 64 OR p_token !~ '^[0-9a-f]{64}$' THEN
    RETURN false;
  END IF;

  -- Lock only a matching booking. Recheck the actual clock after any wait.
  PERFORM b.id FROM public.bookings b
  JOIN booking_private.cancellation_keys k ON k.booking_id=b.id
  WHERE b.id=p_booking_id AND k.token_hash=sha256(decode(p_token,'hex'))
  FOR UPDATE OF b;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Same deletion, link cleanup and Realtime trigger as admin cancellation.
  DELETE FROM public.bookings WHERE id=p_booking_id AND status='scheduled'
    AND booking_date + start_time > (clock_timestamp() AT TIME ZONE 'Asia/Tbilisi');
  RETURN FOUND;
END $$;

CREATE FUNCTION public.cancel_public_booking(p_booking_id uuid, p_token text)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT booking_private.cancel_with_token($1,$2)
$$;

REVOKE ALL ON FUNCTION booking_private.create_with_cancellation(uuid,uuid[],uuid,text,text,date,time,time),
  public.create_public_booking(uuid,uuid[],uuid,text,text,date,time,time),
  booking_private.cancel_with_token(uuid,text), public.cancel_public_booking(uuid,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION booking_private.create_with_cancellation(uuid,uuid[],uuid,text,text,date,time,time),
  public.create_public_booking(uuid,uuid[],uuid,text,text,date,time,time),
  booking_private.cancel_with_token(uuid,text), public.cancel_public_booking(uuid,text)
  TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
