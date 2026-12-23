// Standalone in-memory PostgreSQL fixture. No network or project credentials.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const load = createRequire(import.meta.url);
const { PGlite } = load("@electric-sql/pglite");
const { btree_gist } = load("@electric-sql/pglite/contrib/btree_gist");

async function run() {
  const db = new PGlite({ extensions: { btree_gist } });
  const admin = "666319c2-a20c-43d3-9a33-fc1520763287";
  const [user, s, other, a, b, inactive, unmapped] = Array.from({ length: 7 }, () => crypto.randomUUID());
  const day = "((now() at time zone 'Asia/Tbilisi')::date + 2)";
  const rows = async sql => (await db.query(sql)).rows;
  const denied = (sql, code = "42501") => assert.rejects(rows(sql), { code });
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  const migration = read("./secure_bookings.sql");
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create table auth.users(id uuid primary key);
    insert into auth.users values ('${admin}'), ('${user}');
    create function auth.uid() returns uuid language sql as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table services(id uuid primary key, active boolean, duration_minutes int);
    create table specialists(id uuid primary key, active boolean);
    create table specialist_services(specialist_id uuid, service_id uuid);
    create table specialist_working_days(specialist_id uuid, weekday int);
    create table specialist_time_off(id uuid default gen_random_uuid() primary key,
      specialist_id uuid,start_date date,end_date date,reason text);
    create table bookings(id uuid primary key default gen_random_uuid(), service_id uuid,
      specialist_id uuid,client_name text,client_phone text,booking_date date,start_time time,
      end_time time,status text default 'scheduled',booking_source text default 'online',
      archived_at timestamptz,completed_at timestamptz);
    create table booking_services(booking_id uuid references bookings on delete cascade,
      service_id uuid,sort_order int,primary key(booking_id,service_id));
    insert into services values ('${a}',true,30),('${b}',true,15),('${inactive}',false,30),('${unmapped}',true,30);
    insert into specialists values ('${s}',true),('${other}',true);
    insert into specialist_services select s.id,v.id from specialists s, services v where v.id <> '${unmapped}';
    insert into specialist_working_days values ('${s}',extract(dow from ${day}));
    insert into specialist_time_off(specialist_id,start_date,end_date,reason)
      values ('${s}',${day}+7,${day}+7,'private');
    create publication supabase_realtime;
    grant all on all tables in schema public to anon,authenticated;
    grant select(client_phone) on bookings to anon;
    create policy old_access on bookings for all using(true) with check(true);
  `);
  if (process.argv.includes("--upgrade")) {
    await db.exec(read("../supabase/prevent_overlapping_scheduled_bookings.sql"));
    await db.exec(read("../supabase/save_booking_with_services.sql"));
    const availability = read("../supabase/add_specialist_availability.sql");
    await db.exec(availability.slice(availability.indexOf("create or replace function public.prevent_booking")));
  }
  await db.exec(migration);
  assert.deepEqual(await rows("select proname from pg_proc where proname='save_booking_with_services'"), []);
  const as = (role,id="") => db.exec(`reset role; set request.jwt.claim.sub='${id}'; set role ${role}`);
  const args = (start="10:00",end="10:30",ids=[a],specialist=s,date=day) =>
    `'${ids[0]}','{${ids.join(",")}}','${specialist}','Customer','555',${date},'${start}','${end}'`;
  const create = (...params) => `select create_public_booking(${args(...params)})`;
  const edit = (id="null",start="11:00",end="11:30") =>
    `select save_admin_booking(${args(start,end)},'offline',${id})`;
  const busy = `select * from public_availability('${s}',${day},${day})`;
  for (const [role,id] of [["anon",""],["authenticated",user]]) {
    await as(role,id);
    await denied("select * from booking_private.admin_users");
    await denied(`insert into booking_private.admin_users values ('${user}')`);
    await denied("insert into bookings default values");
    await denied("insert into booking_services default values");
    await denied("update bookings set client_phone='changed'");
    await denied("update availability_changes set revision=0");
    await denied(edit());
    await denied(`select booking_private.save_slot(${args()},'offline',null,false)`);
    await denied(`select booking_private.save_slot(${args()},null,null,true)`);
    if (!id) {
      await denied("select client_phone from bookings");
      await denied("select reason from specialist_time_off");
      await denied("select * from booking_services");
      await denied("delete from bookings");
      await denied("update services set active=false");
      await rows(create());
    } else {
      assert.deepEqual(await rows("select is_studio_admin() ok"), [{ok:false}]);
      for (const sql of ["select * from bookings","select * from booking_services",
        "select * from specialist_time_off","delete from bookings returning *",
        "update bookings set status='completed' returning *","update services set active=false returning *"])
        assert.deepEqual(await rows(sql),[]);
      await rows(create("10:30","11:00"));
    }
    assert.equal((await rows("select * from services")).length,3);
    assert.equal((await rows("select * from specialist_services")).length,4);
    assert.deepEqual(Object.keys((await rows(busy))[0]),["booking_date","start_time","end_time"]);
    assert.deepEqual(Object.keys((await rows("select * from public_time_off()"))[0]),["specialist_id","start_date","end_date"]);
    await denied(create(),"23P01");
    for (const params of [["09:00","09:30"],["19:30","20:15",[a,b]],["12:00","12:15"],
      ["12:00","13:00",[a,a]],["12:00","12:30",[inactive]],["12:00","12:30",[unmapped]],
      ["12:00","12:30",[a],s,day+"+1"],["12:00","12:30",[a],s,day+"+7"]])
      await denied(create(...params),params.length===5 ? "P0001" : "22023");
    console.log(role, "public access and denials passed");
  }
  await as("authenticated",admin);
  assert.deepEqual(await rows("select is_studio_admin() ok"), [{ok:true}]);
  await denied("delete from booking_private.admin_users");
  assert.equal((await rows("select reason from specialist_time_off"))[0].reason,"private");
  assert.equal((await rows("select client_phone from bookings"))[0].client_phone,"555");
  await rows(edit());
  const id = "'" + (await rows("select id from bookings where booking_source='offline'"))[0].id + "'";
  await denied(edit(id,"10:00","10:30"),"23P01");
  await rows(edit(id,"12:00","12:30"));
  await rows(create("10:00","10:30",[a],other));
  await rows(create("13:00","13:45",[b,a]));
  assert.equal((await rows("select * from booking_services")).length,6);
  await db.exec(`update bookings set status='completed' where id=${id};
    delete from bookings where start_time='13:00';
    update specialist_time_off set reason='changed';
    update services set active=false where id='${a}';`);
  assert.equal((await rows(busy)).length,2);
  assert.deepEqual((await rows("select revision::int n from availability_changes order by kind")).map(r=>r.n),[8,1,1]);
  await as("anon");
  await denied(create("14:00","14:30"),"22023");
  await db.exec("reset role; alter table booking_services add constraint fail_link check (sort_order < 1)");
  await as("authenticated",admin);
  await denied(`select save_admin_booking(${args("15:00","15:15",[b])},'offline',${id})`,"P0002");
  await db.exec("reset role; update services set active=true where id='"+a+"'");
  await as("authenticated",admin);
  const first = (await rows("select id from bookings where start_time='10:30'"))[0].id;
  await denied(`select save_admin_booking(${args("15:00","15:45",[a,b])},'offline','${first}')`,"23514");
  assert.deepEqual(await rows(`select service_id from booking_services where booking_id='${first}'`), [{service_id:a}]);
  assert.deepEqual(await rows(`select start_time from bookings where id='${first}'`), [{start_time:"10:30:00"}]);
  await as("anon");
  await denied(create("15:00","15:45",[a,b]),"P0001");
  assert.equal((await rows(busy)).length,2);
  console.log("admin, constraints, rollback and signals passed");
  await db.close();
}
run().catch(error => { console.error(error.code,error.message,error.where,error.position); process.exitCode=1; });
