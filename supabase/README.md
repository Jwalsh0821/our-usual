# Private Supabase setup

Use a dedicated project. The public app needs its project URL and publishable key. The two approved UUIDs, names, café records, memories and device subscriptions belong in the database. The gift checklist in [the project README](../README.md) covers account creation, Pages configuration and the first real morning.

## Private accounts and data

Follow the [Christmas launch checklist](../README.md#christmas-launch-checklist) to install the migrations, create two confirmed Auth users, enroll their gift codes and pin the gift morning. Keep the Data API enabled for the `public` schema. The `usual_private` schema holds gift-code lookup hashes, device subscriptions and nudge receipts and should stay outside the list of exposed schemas.

Each 20-character code is generated locally with 100 bits of randomness. The private enrollment sheet sets up a lookup hash for each approved account. At sign-in the app sends the hash to `gift_login_email` and uses the matching address and normalized code with Supabase Auth password sign-in. The app stores its session on the device and clears it on sign-out.

Each database migration runs in a transaction. The CLI tracks which migrations it has applied, so future `db push` runs apply only new versions. The two unique account slots both have access to the same nudge options. Notes are tied to the authenticated author's UUID.

## Morning photos

Migration `202611280005_morning_photos.sql` creates a private Supabase Storage bucket. The two approved accounts can read photos from saved mornings, and each person can add and remove their own. The app resizes pictures and re-encodes them as JPEGs before upload, discarding the original filenames and embedded camera metadata. Pictures opened on a phone can be read offline there. Signing out clears that phone’s private photo cache.

Either person can delete an entire saved morning after confirming it in the app. The app removes that morning’s photos through the Storage API, then deletes the visit, its notes and its associated plan. If the connection is interrupted, reopening the same morning and confirming deletion again finishes the work.

## Web Push (optional)

Start here after the app is live and both gift codes work. Messages sharing works with the two required public variables alone. To turn on lock-screen notifications:

1. In a private terminal, generate one VAPID key pair. Save both halves in your password manager. Use the same pair across deployments so enrolled devices keep working.

   ```sh
   npx --yes web-push@3.6.7 generate-vapid-keys
   ```

2. In the Supabase project under **Edge Functions → Secrets**, set these four values.

   | Name | Value |
   | --- | --- |
   | `VAPID_PUBLIC_KEY` | Public half of this VAPID pair. Also supply this value as the GitHub Actions **variable** of the same name. |
   | `VAPID_PRIVATE_KEY` | Private half, stored only with your server secrets. |
   | `VAPID_SUBJECT` | A real contact URI, such as `mailto:you@example.com` with your own address. |
   | `APP_ORIGIN` | Scheme and host of the app, for example `https://OWNER.github.io`, without a trailing slash or the repository path. |

3. From the linked checkout, deploy the function.

   ```sh
   npx --yes supabase@2 functions deploy nudge --use-api
   ```

   Supabase provides the project URL, publishable and secret keys to Edge Functions. For projects using legacy credentials the function also accepts the platform's anon and service-role key variables. Keep the privileged key server-side. The handler verifies each bearer token with Auth, then checks that the sender is an approved member with an active morning in the database. [Edge environment secrets](https://supabase.com/docs/guides/functions/secrets) · [Supabase Auth API schema](https://github.com/supabase/auth/blob/master/openapi.yaml)

4. In **GitHub → Settings → Secrets and variables → Actions → Variables**, set the `VAPID_PUBLIC_KEY` repository variable to the public half from step 1. Under **Actions → Publish Our Usual → Run workflow**, select `main` and run it. This publishes the browser configuration for enrolling a device.

5. Install the HTTPS app on both iPhones, sign in, opt in on each device, and try both nudge buttons on a New York plan for today. A delivered notification should open that plan. Try Messages independently. [WebKit Home Screen Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

## What the sender records

A unique row claims each sender's nudge for that plan and kind. During an active morning, either person can send “Meet me back here ☕” or “Heading back” to the other person. An explicit provider acceptance counts as sent, and a subsequent tap returns the existing result. The sender prunes expired devices. A partial acceptance reports the device counts. A definitive rejection can be retried. An interrupted or unconfirmed attempt stays uncertain to avoid a duplicate delivery. Push uses the plan ID and short nudge text. Personal notes stay in the app.

## Repeatable verification

```sh
# Node 20+; uses local HTTP substitutes for Auth, PostgREST and push services.
node --test supabase/tests/nudge.test.mjs

# Python 3 + Docker. Starts and removes one isolated PostgreSQL 16 container.
python3 supabase/tests/postgres.py
```

The PostgreSQL test applies the actual migrations with fixture IDs and simulated Auth request claims. It checks shared decisions, concurrent visit saves, separate notes, date and place corrections, allowlisting, RLS, and per-morning nudge claims. The tests also cover code normalization, lookup access and session cleanup. The handler test checks the HTTP boundary, push outcomes, uncertainty and duplicate suppression. Test notification delivery on the two installed iPhones.

During development, a separate disposable integration run used GoTrue v2.198.0, PostgREST v13.0.7, PostgreSQL 16 and the actual Deno sender. Three fictional accounts exchanged admin-generated email codes for real JWTs. Both approved JWTs changed the shared plan and saved one visit concurrently with separate notes. The third JWT read zero visits or notes and received HTTP 403 at the sender. A synthetic push receiver also decrypted the sender's signed, encrypted payload locally. A physical device receipt remains a launch check.
