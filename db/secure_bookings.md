# Booking security cutover

This is a one-time migration for the existing studio schema. Keep the old and new clients out of service during cutover. They use different RPCs.

## Before the maintenance window

1. Take a restorable database backup and export the current policies, table and column grants, functions, triggers and publication membership. Save the matching frontend release. Rehearse on an isolated copy with synthetic customer data. Keep backups outside the repository.
2. Verify the Auth user `666319c2-a20c-43d3-9a33-fc1520763287` is the intended admin. A missing user aborts the transaction. Keep `booking_private` out of exposed schemas. Leave Auth settings, including current-password verification, unchanged.
3. Check the seven existing tables against [the migration](secure_bookings.sql). Confirm UUID IDs, integer service minutes, local date/time columns, scheduled status, completion timestamps, booking source defaults and booking-service deletion on cancellation. Check scheduled rows for invalid ranges, missing specialists and overlaps. Verify any existing named exclusion/check constraints match the definitions here. Review legacy views, functions, inherited grants and integrations for alternate access to these tables. Resolve any bypass before opening traffic. The migration replaces **all** policies on those seven tables.
4. Confirm the migration owner can create the schema, install or use `btree_gist`, manage the publication and access the tables inside the private functions. Confirm `supabase_realtime` publishes updates and the existing admin subscriptions are enabled. Check that published private tables use non-sensitive primary keys and default replica identity. The exclusion index can block writers while it builds.

## Cutover

1. Pause writes and restrict API access during the maintenance window. Run the complete SQL file once as the database owner with stop-on-error. It includes the overlap protection and retires the previous save RPC. Do not rerun the older policy or save scripts afterward.
2. Wait for the API schema refresh. Switch to the matching frontend and reload open clients. Verify anonymous and ordinary authenticated users can read active catalog data, dates and busy intervals, but cannot read customer records, reasons or membership, edit bookings, or write directly. Verify the seeded admin can sign in, edit, complete and cancel, and that the password dialog still opens.
3. With synthetic data, confirm two competing requests produce one success and one `23P01`. Verify availability updates in a separate public browser after creation, cancellation, completion and time off. Public signals contain only kind and revision. Check admin Realtime independently. Reopen traffic only after these checks pass.

## Rollback

On an error before commit, issue `ROLLBACK` if the transaction is still open. Verify the previous schema and leave traffic restricted if its policies expose private data. After commit, keep traffic closed and prefer a forward fix with the restrictive policies intact. If reversal is necessary, restore the verified pre-cutover backup to an isolated instance and pair it with the previous frontend. Reconcile any post-cutover bookings and service links before switching. Verify Auth and password settings are unchanged. Never reopen a restored instance with permissive public access to private data. Do not drop tables or restore over newer bookings.

## Local regression checks

Run `node db/test-secure-bookings.mjs` with `@electric-sql/pglite@0.6.4` available through a temporary `NODE_PATH`. Add `--upgrade` when the three earlier local SQL files are available under `supabase/`. Both runs use an in-memory database and simulated Auth identities. They check transaction results and signal rows, without connecting to Supabase Auth, PostgREST or Realtime.
