"""Run policy and concurrency checks in a disposable, network-isolated PostgreSQL 16."""
import concurrent.futures
import json
import os
from pathlib import Path
import subprocess
import time
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
RUNNER = "00000000-0000-4000-8000-000000000001"
WRITER = "00000000-0000-4000-8000-000000000002"
THIRD = "00000000-0000-4000-8000-000000000003"
TODAY = "(now() at time zone 'America/New_York')::date"
CONTAINER = "our-usual-test-" + uuid4().hex[:10]


def docker(*args, **kwargs):
    return subprocess.run(["docker", *args], text=True, capture_output=True, **kwargs)


def sql(query, user=None, role=None, denied=False, expected_error=None):
    role = role or ("authenticated" if user else "postgres")
    prefix = f"set role {role};\n"
    if user:
        prefix += f"set request.jwt.claim.sub = '{user}';\n"
    result = docker("exec", "-i", CONTAINER, "psql", "-XqAt", "-U", "postgres",
                    "-v", "ON_ERROR_STOP=1", input=prefix + query)
    if denied:
        assert result.returncode and any(s in result.stderr for s in
               ("permission denied", "row-level security", "no access", "cannot send")), result.stderr
    elif expected_error:
        assert result.returncode and expected_error in result.stderr, result.stderr
    else:
        assert result.returncode == 0, result.stderr
    return result.stdout.strip()


def check_visit_deletion(cafe):
    day = f"{TODAY}-20"
    place = "Fictional deletion fixture"
    plan = sql(f"insert into plans(day,cafe_id) values ({day},'{cafe}') returning id")
    visit = sql(f"select (save_visit({day},p_place=>'{place}',p_plan_id=>'{plan}',p_note=>'First note')).id", WRITER)
    sql(f"select save_note('{visit}','Second note')", RUNNER)
    begin = f"select begin_delete_visit('{visit}',{day},'{place}')"
    finish = f"select finish_delete_visit('{visit}')"
    paths = [f"{visit}/{owner}/{uuid4()}.jpg" for owner in (WRITER, RUNNER)]
    def upload(path):
        return f"insert into storage.objects(bucket_id,name) values ('morning-photos','{path}')"
    for command in (begin, finish):
        sql(command, THIRD, denied=True)
        sql(command, role="anon", denied=True)
    sql(finish, RUNNER, expected_error="Confirm deletion first")
    sql(f"select begin_delete_visit('{visit}',{day},'Stale place')", WRITER, expected_error="has changed")
    sql(f"select begin_delete_visit('{visit}',{day}-1,'{place}')", WRITER, expected_error="has changed")
    sql(upload(paths[0]), WRITER)
    assert sql(f"delete from storage.objects where name='{paths[0]}' returning name", RUNNER) == ""
    # An upload in its final metadata transaction must be included by begin.
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        uploading = pool.submit(sql, f"begin; {upload(paths[1])}; select pg_advisory_xact_lock(190116,2); select pg_sleep(1); commit", RUNNER)
        for _ in range(40):
            if sql("select exists(select from pg_locks where locktype='advisory' and classid=190116 and objid=2 and granted)") == "t":
                break
            time.sleep(.02)
        else:
            raise AssertionError("Upload transaction did not reach its synchronization point")
        assert sql(begin, RUNNER) == "{" + ",".join(sorted(paths)) + "}"
        uploading.result()
    sql(finish, RUNNER, expected_error="photos are still here")
    sql(upload(f"{visit}/{WRITER}/{uuid4()}.jpg"), WRITER, denied=True)
    sql(f"select save_note('{visit}','A late edit')", RUNNER, expected_error="no longer available to edit")
    sql(f"select save_visit({day},p_place=>'Late rename',p_id=>'{visit}')", WRITER, expected_error="being deleted")
    assert sql(f"select count(*) from notes where visit_id='{visit}'", WRITER) == "2"
    # These DELETEs simulate the Storage API's metadata authorization in stock
    # Postgres. Production bytes are removed through the Storage API.
    assert sql(f"delete from storage.objects where name='{paths[0]}' returning name", THIRD) == ""
    assert sql(f"delete from storage.objects where name='{paths[0]}' returning name", RUNNER) == paths[0]
    assert sql(begin, WRITER) == "{" + paths[1] + "}"
    assert sql(f"delete from storage.objects where name='{paths[1]}' returning name", WRITER) == paths[1]
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda user: sql(finish, user), (WRITER, RUNNER)))
    assert sorted(results) == sorted(["{}", "{" + plan + "}"])
    assert sql(begin, RUNNER) == sql(finish, RUNNER) == "{}"
    assert sql(f"select count(*) from notes where visit_id='{visit}'", RUNNER) == "0"
    assert sql(f"select count(*) from visits where id='{visit}'", RUNNER) == "0"
    assert sql(f"select count(*) from plans where id='{plan}'", RUNNER) == "0"
    assert sql(f"select count(*) from cafes where id='{cafe}'", RUNNER) == "1"
    # A date correction can leave two memories associated with a plan by
    # different routes: explicit FK and calendar day. Preserve the other one.
    shared = sql(f"insert into plans(day,cafe_id) values ({day},'{cafe}') returning id")
    corrected = sql(f"""select (save_visit_checked({day}-1,p_place=>'A different day',p_plan_id=>'{shared}',
      p_expected_day=>{day},p_expected_cafe_id=>'{cafe}')).id""", WRITER)
    same_day = sql(f"select (save_visit({day},p_place=>'{place}')).id", RUNNER)
    assert sql(f"select begin_delete_visit('{corrected}',{day}-1,'A different day')", WRITER) == "{}"
    assert sql(f"select finish_delete_visit('{corrected}')", WRITER) == "{}"
    assert sql(f"select count(*) from plans where id='{shared}'", WRITER) == "1"
    assert sql(f"select begin_delete_visit('{same_day}',{day},'{place}')", RUNNER) == "{}"
    assert sql(f"select finish_delete_visit('{same_day}')", RUNNER) == "{" + shared + "}"
    print("PASS permanent morning deletion, both authors' photos and notes, concurrent uploads and retries, linked plans and access")


def check_duplicate_saves(cafe):
    # The UI posts an empty string and an unchecked feature box on a repeat
    # create. Neither constitutes permission to clear a previous edit.
    day = f"{TODAY}-30"
    def save(note, pin, method="save_visit_checked"):
        return f"select ({method}({day},'{cafe}',p_note=>'{note}',p_featured=>{pin})).id"
    sql(save("", "false"), THIRD, denied=True)
    sql(save("", "false"), role="anon", denied=True)
    visit = sql(save("Original", "true"), RUNNER)
    for method in ["save_visit", "save_visit_checked"]:
        assert sql(save("", "false", method), RUNNER) == visit
        assert sql(save("Original", "false", method), RUNNER) == visit
        sql(save("Replacement", "false", method), RUNNER, expected_error="already added a note")
    assert sql(save("Second author", "false"), WRITER) == visit
    assert sql(f"select featured from visits where id='{visit}'", WRITER) == "t"
    notes = f"select body from notes where visit_id='{visit}' order by user_id"
    assert sql(notes, WRITER).splitlines() == ["Original", "Second author"]
    sql(f"select save_visit({day},'{cafe}',p_id=>'{visit}',p_note=>'',p_featured=>false)", RUNNER)
    assert sql(save("", "true"), WRITER) == visit
    assert sql(f"select featured from visits where id='{visit}'", WRITER) == "f"
    assert sql(notes, RUNNER) == "Second author"
    sql(f"select begin_delete_visit('{visit}',{day},(select place from visits where id='{visit}'))", WRITER)
    sql(f"select finish_delete_visit('{visit}')", WRITER)
    print("PASS duplicate saves preserve notes and the gift selection; explicit edits can still clear them")


def check_plan_choices(cafe, other):
    def conflict(query, person, code="40001"):
        # The app distinguishes an occupied date from an out-of-date edit.
        sql("\\set VERBOSITY verbose\n" + query, person, expected_error=code + ":")

    day, later = f"{TODAY}+6", f"{TODAY}+7"
    create = f"select (set_plan({day},'{cafe}')).id"
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        choices = list(pool.map(lambda user: sql(create, user), (WRITER, RUNNER)))
    assert choices[0] == choices[1]
    plan = choices[0]
    conflict(f"select set_plan({day},'{other}')", WRITER, "23505")
    assert sql(f"select cafe_id from plans where id='{plan}'", WRITER) == cafe

    change = f"select (set_plan_checked({day},'{other}','{plan}',{day},'{cafe}')).id"
    sql(change, THIRD, denied=True)
    sql(change, role="anon", denied=True)
    assert sql(change, WRITER) == sql(change, WRITER) == plan
    # The other phone's stale edit should not undo the new café or date.
    conflict(f"select set_plan_checked({later},'{cafe}','{plan}',{day},'{cafe}')", RUNNER)
    conflict(f"select set_plan_checked({later},'{cafe}','{plan}',null,'{other}')", RUNNER)
    move = f"select (set_plan_checked({later},'{other}','{plan}',{day},'{other}')).id"
    assert sql(move, RUNNER) == sql(move, RUNNER) == plan
    conflict(f"select set_plan_checked({day},'{cafe}','{plan}',{day},'{other}')", WRITER)
    assert sql(f"select cafe_id from plans where day={later} and id='{plan}'", WRITER) == other
    assert sql(f"select count(*) from plans where day={day}", RUNNER) == "0"
    sql(f"select cancel_plan('{plan}',{later},'{other}')", WRITER)
    conflict(move, RUNNER)
    assert sql(f"select count(*) from plans where day in ({day},{later})", WRITER) == "0"
    print("PASS plan creation retries, occupied dates, confirmed changes and stale edits across both phones")


def check_plan_snapshot(cafe, other):
    # A form remains open on one phone while the other moves or changes its plan.
    today = "2031-05-01"
    tomorrow = "2031-05-02"
    def at(query, user=None, instant="2031-05-01 13:00:00+00", **kwargs):
        return sql(f"set test.gift_clock = '{instant}'; {query}", user, **kwargs)
    plan = at(f"select (set_plan('{today}','{cafe}')).id", RUNNER)
    save = f"""select save_visit_checked('{today}','{cafe}',p_plan_id=>'{plan}',
         p_expected_day=>'{today}',p_expected_cafe_id=>'{cafe}')"""
    move = f"select set_plan('{tomorrow}','{cafe}','{plan}')"
    change = f"select set_plan('{today}','{other}','{plan}')"
    at(change, WRITER)
    at(save, RUNNER, expected_error="plan has changed")
    at(move, WRITER)
    at(save, RUNNER, expected_error="plan has changed")
    at(f"select save_visit('{today}','{cafe}',p_plan_id=>'{plan}')", RUNNER, expected_error="plan has changed")
    at(save.replace(f"p_expected_day=>'{today}'", f"p_expected_day=>'{tomorrow}'"),
       RUNNER, expected_error="plan has changed")
    at(f"select save_visit_checked('{today}','{cafe}',p_plan_id=>'{plan}',p_expected_day=>'{today}')",
       RUNNER, expected_error="plan has changed")
    assert at(f"select count(*) from visits where plan_id='{plan}' or day='{today}'", WRITER) == "0"
    # A separate history entry must not consume or remove tomorrow's plan.
    visit = at(f"select (save_visit('{today}',p_place=>'Sample walk')).id", RUNNER)
    at(f"select save_visit('{today}','{cafe}',p_plan_id=>'{plan}',p_id=>'{visit}')", RUNNER, expected_error="has changed")
    at(f"select begin_delete_visit('{visit}','{today}','Sample walk')", RUNNER)
    assert at(f"select finish_delete_visit('{visit}')", RUNNER) == "{}"
    assert at(f"select day from plans where id='{plan}'", WRITER) == tomorrow
    at(f"select set_plan('{today}','{cafe}','{plan}')", WRITER)
    print("PASS stale saves cannot claim or delete a changed plan, including from an older installation")

    # Both attempts happen on the same UTC day, on opposite sides of NY midnight.
    before = "2031-05-02 03:58:00+00"
    after = "2031-05-02 04:01:00+00"
    def nudge(instant):
        return json.loads(at(f"select claim_nudge('{RUNNER}','{plan}','meet')", instant=instant, role="service_role"))
    first = nudge(before)
    assert first["status"] == "claimed"
    for query in [move, change]:
        at(query, WRITER, before, expected_error="nudge is being sent")
    at(f"select finish_nudge('{first['ticket']}','accepted','{{}}')", instant=before, role="service_role")
    assert nudge(before)["status"] == "already_sent"
    at(move, WRITER, before)
    second = nudge(after)
    assert second["status"] == "claimed" and second["ticket"] != first["ticket"]
    assert nudge(after)["status"] == "pending"
    at(f"select finish_nudge('{second['ticket']}','accepted','{{}}')", instant=after, role="service_role")
    assert nudge(after)["status"] == "already_sent"
    print("PASS moving a nudged plan allows a fresh attempt on the new NY day and still suppresses double taps")


def run():
    # Stock Postgres supplies the real RLS and transaction engine. Data-service
    # tables and request claims are fixtures; the app migrations are exact.
    sql("""create schema auth;
        create role anon; create role authenticated; create role service_role bypassrls;
        create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
        create function auth.uid() returns uuid language sql stable as
          $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
        grant usage on schema auth to authenticated;
        create schema storage;
        create table storage.buckets (
          id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
        );
        create table storage.objects (
          bucket_id text references storage.buckets, name text, created_at timestamptz default now(),
          primary key(bucket_id, name)
        );
        alter table storage.objects enable row level security;
        grant usage on schema storage to anon, authenticated;
        grant select, insert, update, delete on storage.objects to anon, authenticated;
    """)
    for migration in sorted((ROOT / "migrations").glob("*.sql")):
        sql(migration.read_text())
    sql(f"""insert into auth.users values
        ('{RUNNER}','first@example.invalid',now()),('{WRITER}','second@example.invalid',null),
        ('{THIRD}','third@example.invalid',now());
      insert into public.approved_members values
        ('{RUNNER}','runner','Demo runner'),('{WRITER}','writer','Demo writer');""")
    sql(f"""insert into usual_private.gift_logins values
        ('{RUNNER}',repeat('1',64)),('{WRITER}',repeat('2',64));""")
    assert sql("select gift_login_email(repeat('1',64))", role="anon") == "first@example.invalid"
    for hash_value in ["repeat('2',64)", "repeat('3',64)", "'%'", "null"]:
        assert sql(f"select gift_login_email({hash_value}) is null", role="anon") == "t"
    for role in ["anon", "authenticated"]:
        sql("select * from usual_private.gift_logins", role=role, denied=True)
        sql("delete from usual_private.gift_logins", role=role, denied=True)
    sql(f"insert into usual_private.gift_logins values ('{THIRD}',repeat('3',64))",
        expected_error="foreign key constraint")
    sql(f"update auth.users set email_confirmed_at = now() where id = '{WRITER}'")
    assert sql("select gift_login_email(repeat('2',64))", role="anon") == "second@example.invalid"
    print("PASS gift lookup requires an exact match and confirmed member; client roles cannot list or edit mappings")
    cafe = sql("""insert into cafes(name,maps_url,hours) values
      ('Example A','https://maps.apple.com/?q=Example','{"mon":"07:00"}') returning id""", RUNNER)
    other = sql("insert into cafes(name,maps_url) values ('Example B','https://maps.apple/p/fictional-place') returning id", WRITER)
    assert sql("select count(*) from approved_members", WRITER) == "2"
    assert sql("select count(*) from cafes", THIRD) == "0"
    sql("select count(*) from visits", role="anon", denied=True)
    sql("insert into cafes(name,maps_url) values ('Private','https://maps.apple.com/')", THIRD, denied=True)
    sql(f"insert into approved_members values ('{THIRD}','writer','Example')", THIRD, denied=True)
    sql(f"select set_plan({TODAY},'{cafe}')", THIRD, denied=True)
    assert sql("select hours->>'mon' from cafes where name='Example A'", WRITER) == "07:00"
    assert sql("select (hours->>'tue') is null from cafes where name='Example A'", WRITER) == "t"
    check_plan_choices(cafe, other)
    plan = sql(f"select (set_plan({TODAY}+1, '{cafe}')).id", RUNNER)
    assert sql(f"select (set_plan({TODAY}, '{other}', '{plan}')).id", WRITER) == plan
    assert sql(f"select cafe_id from plans where day={TODAY}", RUNNER) == other
    assert sql("select count(*) from visits", WRITER) == "0"
    print("PASS two approved users share plan changes; plans do not create visits; unknown hours stay unknown")
    check_duplicate_saves(cafe)
    # Exercise the sender's database boundary with the Auth-verified actor ID.
    def claim(actor, kind="meet"):
        return f"select claim_nudge('{actor}', '{plan}', '{kind}')"
    for kind in ["meet", "heading"]:
        sql(claim(THIRD, kind), role="service_role", denied=True)
    sql(claim(WRITER), THIRD, denied=True)
    sql(claim(WRITER), WRITER, denied=True)
    sql(claim(RUNNER, "other"), role="service_role", denied=True)
    assert json.loads(sql(claim(WRITER), role="service_role"))["status"] == "unavailable"
    endpoint = "https://web.push.apple.com/test/"
    for user in [WRITER, RUNNER]:
        sub = {"endpoint": endpoint + user, "keys": {"p256dh": "A"*87, "auth": "B"*22}}
        sql("select register_push('" + json.dumps(sub) + "')", user)
    sql("select * from usual_private.subscriptions", WRITER, denied=True)
    for sender, recipient in [(WRITER, RUNNER), (RUNNER, WRITER)]:
        for kind in ["meet", "heading"]:
            query = claim(sender, kind)
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                receipts = list(pool.map(lambda _: json.loads(sql(query, role="service_role")), range(2)))
            assert sorted(r["status"] for r in receipts) == ["claimed", "pending"]
            receipt = next(r for r in receipts if r["status"] == "claimed")
            assert [d["endpoint"] for d in receipt["devices"]] == [endpoint + recipient]
            sql(f"select finish_nudge('{receipt['ticket']}','accepted','{{}}')", role="service_role")
            assert json.loads(sql(query, role="service_role"))["status"] == "already_sent"
    print("PASS both approved accounts can send both kinds to the other person with independent deduplication")
    print("PASS third account denied both kinds; direct client claims denied; unknown kinds rejected")
    def save(user):
        line = "Window seat" if user == WRITER else "Back with coffee"
        return sql(f"""select (save_visit_checked({TODAY},'{other}',p_plan_id=>'{plan}',p_note=>'{line}',
            p_expected_day=>{TODAY},p_expected_cafe_id=>'{other}')).id""", user)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        ids = list(pool.map(save,[WRITER,RUNNER]))
    assert len(set(ids)) == 1 and sql("select count(*) from visits", RUNNER) == "1"
    assert sql("select count(*) from notes", RUNNER) == "2"
    assert sql("select count(*) from visits", THIRD) == "0"
    assert sql("select count(*) from notes", THIRD) == "0"
    sql(f"select save_note('{ids[0]}','My corrected line')", WRITER)
    assert sql(f"select body from notes where user_id='{RUNNER}'", WRITER) == "Back with coffee"
    sql("update notes set body='Other line'", WRITER, denied=True)
    sql(f"select save_visit({TODAY}-1,p_place=>'Walk in the Village',p_id=>'{ids[0]}',p_featured=>true)", RUNNER)
    assert sql(f"select place from visits where day={TODAY}-1 and featured", WRITER) == "Walk in the Village"
    sql(f"select set_plan({TODAY},'{cafe}')", RUNNER, expected_error="already in the book")
    sql(claim(WRITER), role="service_role", expected_error="active morning")
    print("PASS simultaneous visit saves create one entry and preserve both notes; date/place correction works")

    bucket = "'morning-photos'"
    assert sql(f"select public, file_size_limit, allowed_mime_types from storage.buckets where id={bucket}") == "f|2097152|{image/jpeg}"
    photo = str(uuid4())
    first = f"{ids[0]}/{WRITER}/{photo}.jpg"
    second = f"{ids[0]}/{RUNNER}/{uuid4()}.jpg"
    def add_photo(key):
        return f"insert into storage.objects (bucket_id, name) values ({bucket}, '{key}')"
    sql(add_photo(first), WRITER)
    sql(add_photo(second), RUNNER)
    for user in [WRITER, RUNNER]:
        assert sql("select count(*) from visit_photos", user) == "2"
        assert sql(f"select visit_id,user_id from visit_photos where id='{photo}'", user) == f"{ids[0]}|{WRITER}"
    for key in [f"{uuid4()}/{RUNNER}/{uuid4()}.jpg", f"{ids[0]}/{WRITER}/{uuid4()}.jpg",
                f"{ids[0]}/{RUNNER}/name.jpg", f"{ids[0]}/{RUNNER}/{uuid4()}.html",
                f"{ids[0]}/{RUNNER}/extra/{uuid4()}.jpg"]:
        sql(add_photo(key), RUNNER, denied=True)
    for user, role in [(THIRD, "authenticated"), (None, "anon")]:
        assert sql(f"select count(*) from storage.objects where bucket_id={bucket}", user, role) == "0"
        sql(add_photo(f"{ids[0]}/{THIRD}/{uuid4()}.jpg"), user, role, denied=True)
        assert sql(f"delete from storage.objects where name='{first}' returning name", user, role) == ""
    assert sql("select count(*) from visit_photos", THIRD) == "0"
    sql("select * from visit_photos", role="anon", denied=True)
    assert sql(f"delete from storage.objects where name='{first}' returning name", RUNNER) == ""
    assert sql(f"update storage.objects set name='new' where name='{first}' returning name", WRITER) == ""
    assert sql(f"delete from storage.objects where name='{first}' returning name", WRITER) == first
    assert sql("select count(*) from visit_photos", RUNNER) == "1"
    assert sql("select count(*) from notes", WRITER) == "2"
    print("PASS photo index and objects are shared only by members; upload path, ownership and deletion enforced")

    # The two cleanup controls only change the intended plan or café.
    cancel = lambda pid, day, place: f"select cancel_plan('{pid}',{day},'{place}')"
    archive = lambda place, value: f"select set_cafe_archived('{place}',{value})"
    sql(cancel(plan, TODAY, other), RUNNER, expected_error="already been saved")
    sql(cancel(plan, TODAY, other), THIRD, denied=True)
    sql(cancel(plan, TODAY, other), role="anon", denied=True)
    sql(archive(other, "true"), THIRD, denied=True)
    sql(archive(other, "true"), role="anon", denied=True)
    sql(f"update cafes set is_archived = true where id='{other}'", WRITER, denied=True)
    past = sql(f"select (save_visit({TODAY}-2,'{other}',p_note=>'Sample note')).id", WRITER)
    later = sql(f"select (set_plan({TODAY}+2,'{other}')).id", RUNNER)
    sql(archive(other, "true"), RUNNER)
    sql(archive(other, "true"), WRITER)
    assert sql(f"select is_archived from cafes where id='{other}'", WRITER) == "t"
    assert sql(f"select cafe_id from plans where id='{later}'", RUNNER) == other
    sql(f"select set_plan({TODAY}+3,'{other}')", WRITER, expected_error="archived")
    assert sql(f"select (set_plan({TODAY}+4,'{other}','{later}')).id", WRITER) == later
    sql(cancel(later, f"{TODAY}+2", other), RUNNER, expected_error="plan has changed")
    sql(cancel(later, f"{TODAY}+4", cafe), WRITER, expected_error="plan has changed")
    sql(f"""insert into usual_private.nudge_attempts(plan_id,sender,kind,status)
      values ('{later}','{RUNNER}','heading','pending')""")
    sql(cancel(later, f"{TODAY}+4", other), WRITER, expected_error="nudge is being sent")
    sql(f"update usual_private.nudge_attempts set status='accepted' where plan_id='{later}'")
    sql(cancel(later, f"{TODAY}+4", other), WRITER)
    sql(cancel(later, f"{TODAY}+4", other), RUNNER)
    assert sql(f"select count(*) from plans where id='{later}'", RUNNER) == "0"
    assert sql(f"select cafe_id from visits where id='{past}'", WRITER) == other
    assert sql(f"select body from notes where visit_id='{past}'", WRITER) == "Sample note"
    assert sql("select count(*) from visits", WRITER) == "2"
    assert sql("select count(*) from notes", WRITER) == "3"
    assert sql(f"select count(*) from plans where id='{plan}'", RUNNER) == "1"
    sql(archive(other, "false"), WRITER)
    assert sql(f"select (set_plan({TODAY}+4,'{other}')).cafe_id", WRITER) == other
    print("PASS cancel/restore/archive, stale plans, saved visits, in-flight nudges and member-only permissions")
    check_visit_deletion(cafe)

    # Only the disposable test database overrides its clock. The deployed RPC
    # accepts a visit ID and always uses the server's own time.
    sql("""create or replace function pg_catalog.now() returns timestamptz
        language sql stable as $$select current_setting('test.gift_clock')::timestamptz$$""")
    midnight = "2026-12-17 05:00:00+00"
    before = "2026-12-17 04:59:59+00"
    def open_gift(person, visit=ids[0], instant=midnight):
        return sql(f"set test.gift_clock = '{instant}'; select claim_gift_opening('{visit}')", person)
    def pending(person, visit=ids[0], instant=midnight):
        return sql(f"set test.gift_clock = '{instant}'; select gift_pending('{visit}')", person)
    for role in ["anon", "authenticated"]:
        sql("select * from usual_private.gift_openings", role=role, denied=True)
        sql("delete from usual_private.gift_openings", role=role, denied=True)
        sql(f"insert into usual_private.gift_openings values ('{WRITER}')", role=role, denied=True)
    sql(f"select claim_gift_opening('{ids[0]}')", role="anon", denied=True)
    sql(f"select gift_pending('{ids[0]}')", role="anon", denied=True)
    assert pending(WRITER, instant=before) == "f"
    assert pending(THIRD) == pending(RUNNER) == pending(WRITER, past) == "f"
    assert pending(WRITER) == pending(WRITER) == "t"  # Closing the app before display is retryable.
    assert open_gift(WRITER, instant=before) == "f"
    assert open_gift(THIRD) == open_gift(THIRD, uuid4()) == "f"
    assert open_gift(RUNNER) == open_gift(WRITER, past) == "f"
    assert sql("select count(*) from usual_private.gift_openings") == "0"
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(open_gift, [WRITER, WRITER])) == ["f", "t"]
    assert pending(WRITER) == "f"
    # Applying the eligibility change with an existing receipt must not
    # re-open the gift, even at the former Christmas Day boundary.
    sql((ROOT / "migrations" / "202612140002_gift_and_plans.sql").read_text())
    assert pending(WRITER, instant="2026-12-25 05:00:00+00") == "f"
    assert open_gift(WRITER, instant="2026-12-28 14:00:00+00") == "f"
    sql(f"update visits set featured=false where id='{ids[0]}'; update visits set featured=true where id='{past}'")
    assert open_gift(WRITER, past) == "f"
    assert sql("select user_id from usual_private.gift_openings") == WRITER
    print("PASS Dec 17 New York gift boundary, recipient-only lookup and preserved acknowledgement across devices")
    check_plan_snapshot(cafe, other)


if __name__ == "__main__":
    image = os.environ.get("POSTGRES_IMAGE", "postgres:16.14-alpine")
    start = docker("run","--rm","-d","--name",CONTAINER,"--network","none",
                   "--tmpfs","/var/lib/postgresql/data","-e","POSTGRES_HOST_AUTH_METHOD=trust",image)
    if start.returncode:
        raise SystemExit(start.stderr)
    try:
        for _ in range(100):
            # The image's temporary initialization server accepts only socket connections.
            if docker("exec", CONTAINER, "pg_isready", "-h", "127.0.0.1", "-U", "postgres").returncode == 0:
                break
            time.sleep(.25)
        else:
            raise RuntimeError("PostgreSQL did not become ready.")
        run()
    finally:
        docker("stop", "-t", "0", CONTAINER)
