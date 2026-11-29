begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('morning-photos', 'morning-photos', false, 2097152, array['image/jpeg']);

-- Keys contain only app-generated identifiers:
-- <saved visit>/<uploader>/<new photo>.jpg. No original filename is retained.
create policy morning_photos_add on storage.objects for insert to authenticated
with check (
  bucket_id = 'morning-photos'
  and (select usual_private.member_role()) is not null
  and split_part(name, '/', 2) = (select auth.uid())::text
  and name ~ '^[^/]+/[^/]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$'
  and exists (select from public.visits v where v.id::text = split_part(storage.objects.name, '/', 1))
);

create policy morning_photos_read on storage.objects for select to authenticated
using (
  bucket_id = 'morning-photos'
  and (select usual_private.member_role()) is not null
  and exists (select from public.visits v where v.id::text = split_part(storage.objects.name, '/', 1))
);

create policy morning_photos_remove on storage.objects for delete to authenticated
using (
  bucket_id = 'morning-photos'
  and (select usual_private.member_role()) is not null
  and split_part(name, '/', 2) = (select auth.uid())::text
);

-- Completed Storage uploads are the index. Upload and delete the bytes through
-- the Storage API so a second write cannot leave a dangling photo record.
create view public.visit_photos with (security_invoker = true) as
  select split_part(name, '/', 1) as visit_id,
         split_part(name, '/', 2) as user_id,
         split_part(split_part(name, '/', 3), '.', 1) as id,
         created_at
  from storage.objects where bucket_id = 'morning-photos';

revoke all on public.visit_photos from public, anon, authenticated;
grant select on public.visit_photos to authenticated;

commit;
