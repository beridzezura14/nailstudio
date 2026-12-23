-- Apply after customer_cancellation.sql. No changes to table grants or RLS.
BEGIN;

CREATE FUNCTION booking_private.validate_customer_bookings(p_bookings jsonb)
RETURNS boolean[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF jsonb_typeof(p_bookings) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid booking batch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_bookings) NOT BETWEEN 1 AND 256
     OR octet_length(p_bookings::text) > 65536 THEN
    RAISE EXCEPTION 'Invalid booking batch' USING ERRCODE = '22023';
  END IF;

  -- The FK cascades on deletion, while completion leaves the key intact.
  -- Only return one boolean per submitted pair, in the original order.
  RETURN ARRAY(
    SELECT CASE
      WHEN jsonb_typeof(item->'booking_id') = 'string'
        AND item->>'booking_id' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
        AND jsonb_typeof(item->'token') = 'string'
        AND item->>'token' ~ '^[0-9a-f]{64}$'
      THEN EXISTS (
        SELECT FROM booking_private.cancellation_keys k
        WHERE k.booking_id = (item->>'booking_id')::uuid
          AND k.token_hash = sha256(decode(item->>'token', 'hex'))
      )
      ELSE false
    END
    FROM jsonb_array_elements(p_bookings) WITH ORDINALITY AS entries(item, position)
    ORDER BY position
  );
END $$;

CREATE FUNCTION public.validate_customer_bookings(p_bookings jsonb)
RETURNS boolean[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT booking_private.validate_customer_bookings($1)
$$;

REVOKE ALL ON FUNCTION booking_private.validate_customer_bookings(jsonb),
  public.validate_customer_bookings(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION booking_private.validate_customer_bookings(jsonb),
  public.validate_customer_bookings(jsonb) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
