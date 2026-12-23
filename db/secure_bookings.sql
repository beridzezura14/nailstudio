-- One-time cutover. See secure_bookings.md before running as the database owner.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA booking_private;
REVOKE ALL ON SCHEMA booking_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA booking_private TO anon, authenticated;

CREATE TABLE booking_private.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE booking_private.admin_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON booking_private.admin_users FROM PUBLIC, anon, authenticated;
INSERT INTO booking_private.admin_users VALUES ('666319c2-a20c-43d3-9a33-fc1520763287');

CREATE FUNCTION booking_private.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM booking_private.admin_users WHERE user_id = auth.uid())
$$;
CREATE FUNCTION public.is_studio_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT booking_private.is_admin()
$$;

-- Remove old permissive policies AND explicit column privileges. RLS alone
-- cannot constrain TRUNCATE, and old permissive policies combine with OR.
DO $$
DECLARE
  t text;
  pol text;
  cols text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bookings','booking_services','services','specialists',
      'specialist_services','specialist_working_days','specialist_time_off']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    FOR pol IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=t LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol, t);
    END LOOP;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    SELECT string_agg(quote_ident(attname), ',') INTO cols FROM pg_attribute
      WHERE attrelid = format('public.%I',t)::regclass AND attnum > 0 AND NOT attisdropped;
    EXECUTE format('REVOKE ALL (%s) ON public.%I FROM PUBLIC, anon, authenticated', cols, t);
    EXECUTE format('CREATE POLICY studio_admin ON public.%I FOR ALL TO authenticated
      USING ((SELECT booking_private.is_admin())) WITH CHECK ((SELECT booking_private.is_admin()))', t);
    IF t NOT IN ('bookings','booking_services') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, DELETE, UPDATE (status, completed_at, archived_at) ON public.bookings TO authenticated;
CREATE POLICY complete_only ON public.bookings AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (status='scheduled') WITH CHECK (status='completed');
GRANT SELECT ON public.booking_services TO authenticated;
GRANT SELECT ON public.services, public.specialists, public.specialist_services,
  public.specialist_working_days TO anon;
CREATE POLICY active_services ON public.services FOR SELECT TO anon, authenticated USING (active);
CREATE POLICY active_specialists ON public.specialists FOR SELECT TO anon, authenticated USING (active);
CREATE POLICY visible_links ON public.specialist_services FOR SELECT TO anon, authenticated USING (
  EXISTS (SELECT FROM public.specialists s WHERE s.id = specialist_id AND s.active)
  AND EXISTS (SELECT FROM public.services v WHERE v.id = service_id AND v.active)
);
CREATE POLICY visible_days ON public.specialist_working_days FOR SELECT TO anon, authenticated USING (
  EXISTS (SELECT FROM public.specialists s WHERE s.id = specialist_id AND s.active)
);

-- Include the previous overlap migration if not already installed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.bookings'::regclass
      AND conname='bookings_scheduled_valid_slot' AND contype='c' AND convalidated) THEN
    ALTER TABLE public.bookings ADD CONSTRAINT bookings_scheduled_valid_slot CHECK (
      status IS DISTINCT FROM 'scheduled' OR (specialist_id IS NOT NULL AND booking_date IS NOT NULL
      AND isfinite(booking_date) AND start_time IS NOT NULL AND end_time IS NOT NULL AND start_time < end_time));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.bookings'::regclass
      AND conname='bookings_scheduled_no_overlap' AND contype='x') THEN
    ALTER TABLE public.bookings ADD CONSTRAINT bookings_scheduled_no_overlap EXCLUDE USING gist
      (specialist_id WITH =, tsrange(booking_date + start_time, booking_date + end_time, '[)') WITH &&)
      WHERE (status = 'scheduled');
  END IF;
END $$;

-- Only project occupied intervals. No booking IDs, contact details or reasons.
CREATE FUNCTION booking_private.busy(uuid,date,date)
RETURNS TABLE(booking_date date, start_time time, end_time time)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT b.booking_date, b.start_time, b.end_time
  FROM public.bookings b JOIN public.specialists s ON s.id=b.specialist_id
  WHERE s.active AND s.id=$1 AND b.status='scheduled' AND b.booking_date BETWEEN $2 AND $3
    AND b.booking_date >= (now() AT TIME ZONE 'Asia/Tbilisi')::date
    AND $3 <= $2 + 31
$$;
CREATE FUNCTION public.public_availability(p_specialist_id uuid,p_from date,p_to date)
RETURNS TABLE(booking_date date, start_time time, end_time time)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM booking_private.busy($1,$2,$3)
$$;
CREATE FUNCTION booking_private.days_off()
RETURNS TABLE(specialist_id uuid,start_date date,end_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.specialist_id,t.start_date,t.end_date FROM public.specialist_time_off t
  JOIN public.specialists s ON s.id=t.specialist_id
  WHERE s.active AND t.end_date >= (now() AT TIME ZONE 'Asia/Tbilisi')::date
$$;
CREATE FUNCTION public.public_time_off()
RETURNS TABLE(specialist_id uuid,start_date date,end_date date)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM booking_private.days_off()
$$;

-- Fixed signal rows, never a copy of the changed record. Deactivation
-- removes a catalog row from public RLS visibility, so notify separately.
CREATE TABLE public.availability_changes (kind text PRIMARY KEY, revision bigint NOT NULL DEFAULT 0);
INSERT INTO public.availability_changes(kind) VALUES ('bookings'), ('time_off'), ('catalog');
ALTER TABLE public.availability_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.availability_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.availability_changes TO anon, authenticated;
CREATE POLICY signals ON public.availability_changes FOR SELECT TO anon, authenticated USING (true);
CREATE FUNCTION booking_private.signal_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.availability_changes SET revision=revision+1 WHERE kind=TG_ARGV[0];
  RETURN NULL;
END $$;
CREATE TRIGGER signal_booking AFTER INSERT OR UPDATE OR DELETE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION booking_private.signal_change('bookings');
CREATE TRIGGER signal_time_off AFTER INSERT OR UPDATE OR DELETE ON public.specialist_time_off
  FOR EACH ROW EXECUTE FUNCTION booking_private.signal_change('time_off');
CREATE TRIGGER signal_service AFTER INSERT OR UPDATE OR DELETE ON public.services
  FOR EACH ROW EXECUTE FUNCTION booking_private.signal_change('catalog');
CREATE TRIGGER signal_specialist AFTER INSERT OR UPDATE OR DELETE ON public.specialists
  FOR EACH ROW EXECUTE FUNCTION booking_private.signal_change('catalog');
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_publication_tables WHERE pubname='supabase_realtime'
                 AND schemaname='public' AND tablename='availability_changes') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.availability_changes;
  END IF;
END $$;

-- Retire the old mixed-purpose endpoint. Abort on unexpected overloads.
DROP FUNCTION IF EXISTS public.save_booking_with_services(uuid,uuid[],uuid,text,text,date,time,time,text,uuid);
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND proname IN ('save_booking_with_services','create_public_booking','save_admin_booking')) THEN
    RAISE EXCEPTION 'Review existing booking RPC overloads before cutover';
  END IF;
END $$;

-- The exposed wrappers cannot set status or substitute a shorter duration.
-- Authorization is checked here too, independent of PostgREST schema exposure.
CREATE FUNCTION booking_private.save_slot(
  p_service_id uuid, p_service_ids uuid[], p_specialist_id uuid, p_client_name text,
  p_client_phone text, p_booking_date date, p_start_time time, p_end_time time,
  p_booking_source text, p_booking_id uuid, admin_mode boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  studio_now timestamp := statement_timestamp() AT TIME ZONE 'Asia/Tbilisi';
  minutes bigint;
  matched integer;
  finish timestamp;
  saved_id uuid;
BEGIN
  IF admin_mode IS TRUE THEN
    IF NOT booking_private.is_admin() THEN
      RAISE EXCEPTION 'Admin required' USING ERRCODE='42501';
    END IF;
  ELSIF p_booking_id IS NOT NULL OR p_booking_source IS NOT NULL OR admin_mode IS NULL THEN
    RAISE EXCEPTION 'Admin required' USING ERRCODE='42501';
  END IF;

  IF coalesce(p_client_name,'') !~ '[^[:space:]]' OR coalesce(p_client_phone,'') !~ '[^[:space:]]'
     OR p_booking_date IS NULL OR NOT isfinite(p_booking_date)
     OR p_start_time IS NULL OR p_end_time IS NULL OR p_start_time < time '10:00'
     OR p_start_time >= time '20:00' OR p_booking_date + p_start_time < date_trunc('minute',studio_now)
     OR (NOT admin_mode AND p_booking_date >= (date_trunc('month',studio_now) + interval '3 months')::date)
     OR p_service_id IS NULL OR p_service_ids IS NULL OR cardinality(p_service_ids)=0
     OR array_ndims(p_service_ids) <> 1 OR NOT (p_service_id = ANY(p_service_ids)) THEN
    RAISE EXCEPTION 'Invalid booking' USING ERRCODE='22023';
  END IF;

  PERFORM 1 FROM public.specialists WHERE id=p_specialist_id AND active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid specialist' USING ERRCODE='22023';
  END IF;
  -- One result per service. Missing, inactive, duplicate and NULL IDs fail the count.
  SELECT count(*), sum(eligible.duration_minutes) INTO matched, minutes
  FROM (
    SELECT v.duration_minutes FROM public.services v
    WHERE v.id=ANY(p_service_ids) AND v.active AND v.duration_minutes > 0
      AND EXISTS (SELECT FROM public.specialist_services ss
                  WHERE ss.specialist_id=p_specialist_id AND ss.service_id=v.id FOR SHARE)
    ORDER BY v.id FOR SHARE
  ) eligible;
  IF matched <> cardinality(p_service_ids) OR minutes > 600 THEN
    RAISE EXCEPTION 'Invalid services' USING ERRCODE='22023';
  END IF;
  finish := p_booking_date + p_start_time + minutes * interval '1 minute';
  IF finish > p_booking_date + time '20:00' OR finish::time <> p_end_time
     OR mod(extract(epoch FROM p_start_time), CASE WHEN minutes <= 15 THEN 900 ELSE 1800 END) <> 0 THEN
    RAISE EXCEPTION 'Invalid booking time' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT FROM public.specialist_working_days WHERE specialist_id=p_specialist_id)
     AND NOT EXISTS (SELECT FROM public.specialist_working_days WHERE specialist_id=p_specialist_id
                     AND weekday=extract(dow FROM p_booking_date)) THEN
    RAISE EXCEPTION 'specialist is not working on this weekday';
  END IF;
  IF EXISTS (SELECT FROM public.specialist_time_off WHERE specialist_id=p_specialist_id
             AND p_booking_date BETWEEN start_date AND end_date) THEN
    RAISE EXCEPTION 'specialist is unavailable on this date';
  END IF;

  IF p_booking_id IS NOT NULL THEN
    UPDATE public.bookings SET service_id=p_service_id, specialist_id=p_specialist_id,
      client_name=p_client_name, client_phone=p_client_phone, booking_date=p_booking_date,
      start_time=p_start_time, end_time=finish::time, booking_source=p_booking_source
    WHERE id=p_booking_id AND status='scheduled' RETURNING id INTO STRICT saved_id;
    DELETE FROM public.booking_services WHERE booking_id=saved_id;
  ELSIF admin_mode THEN
    INSERT INTO public.bookings(service_id,specialist_id,client_name,client_phone,booking_date,
      start_time,end_time,status,booking_source)
    VALUES(p_service_id,p_specialist_id,p_client_name,p_client_phone,p_booking_date,
      p_start_time,finish::time,'scheduled',p_booking_source) RETURNING id INTO STRICT saved_id;
  ELSE
    INSERT INTO public.bookings(service_id,specialist_id,client_name,client_phone,booking_date,
      start_time,end_time,status)
    VALUES(p_service_id,p_specialist_id,p_client_name,p_client_phone,p_booking_date,
      p_start_time,finish::time,'scheduled') RETURNING id INTO STRICT saved_id;
  END IF;
  INSERT INTO public.booking_services(booking_id,service_id,sort_order)
    SELECT saved_id, id, ord-1 FROM unnest(p_service_ids) WITH ORDINALITY AS links(id,ord);
  GET DIAGNOSTICS matched = ROW_COUNT;
  IF matched <> cardinality(p_service_ids) THEN RAISE EXCEPTION 'Incomplete services'; END IF;
EXCEPTION
  WHEN exclusion_violation THEN RAISE EXCEPTION 'Slot unavailable' USING ERRCODE='23P01';
  WHEN SQLSTATE '22023' OR SQLSTATE '42501' THEN RAISE;
  WHEN OTHERS THEN
    IF admin_mode IS TRUE OR SQLERRM IN ('specialist is unavailable on this date',
        'specialist is not working on this weekday') THEN RAISE; END IF;
    -- Never return a failed row, constraint detail or customer information.
    RAISE EXCEPTION 'Booking failed';
END $$;

CREATE FUNCTION public.create_public_booking(
  p_service_id uuid, p_service_ids uuid[], p_specialist_id uuid, p_client_name text,
  p_client_phone text, p_booking_date date, p_start_time time, p_end_time time
) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT booking_private.save_slot($1,$2,$3,$4,$5,$6,$7,$8,NULL,NULL,false)
$$;
CREATE FUNCTION public.save_admin_booking(
  p_service_id uuid, p_service_ids uuid[], p_specialist_id uuid, p_client_name text,
  p_client_phone text, p_booking_date date, p_start_time time, p_end_time time,
  p_booking_source text, p_booking_id uuid
) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT booking_private.save_slot($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA booking_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_studio_admin(), public.public_availability(uuid,date,date),
  public.public_time_off(), public.create_public_booking(uuid,uuid[],uuid,text,text,date,time,time),
  public.save_admin_booking(uuid,uuid[],uuid,text,text,date,time,time,text,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION booking_private.is_admin(), public.is_studio_admin(),
  public.save_admin_booking(uuid,uuid[],uuid,text,text,date,time,time,text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION booking_private.busy(uuid,date,date), booking_private.days_off(),
  booking_private.save_slot(uuid,uuid[],uuid,text,text,date,time,time,text,uuid,boolean),
  public.public_availability(uuid,date,date), public.public_time_off(),
  public.create_public_booking(uuid,uuid[],uuid,text,text,date,time,time) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
