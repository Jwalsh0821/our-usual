# Our Usual

A private café planner and collection of mornings for two. Today shows your shared plan or invites you to pick a café. Saved mornings appear below, newest first.

## Christmas launch checklist

Each person opens the gift with their own private code. A signed-in phone remembers its session. The QR points to the ordinary app URL. These instructions set up a fresh copy.

### 1. Create the two projects

- **Supabase.** Create a project in a **Free** organization. Save the database password in your password manager. From **Connect** or project settings, copy the **Project URL**, **project reference** and **publishable key**. For a URL like `https://PROJECT_REF.supabase.co`, the first part is the reference. [Supabase dashboard](https://supabase.com/dashboard) · [Plan details](https://supabase.com/pricing)
- **GitHub.** Fork this public repository into your account and keep its name **our-usual**. Clone your fork onto your Mac and open Terminal in the project folder. The public repository contains the app and fictional demo. Your two names, sign-in codes and memories belong in the private setup and Supabase. [Fork a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/fork-a-repo)

### 2. Install the private database

Use Node 20 or later. Run these commands from the project folder, replacing `YOUR_PROJECT_REF` with your own reference. Sign in through the browser when prompted and check the project name before confirming the migrations. [Supabase CLI setup](https://supabase.com/docs/guides/local-development/cli/getting-started)

```sh
npx --yes supabase@2 login
npx --yes supabase@2 link --project-ref YOUR_PROJECT_REF
npx --yes supabase@2 db push
```

### 3. Prepare both gift codes

1. In Supabase **Authentication → Sign In / Providers**, enable the **Email** provider. Turn off **Allow new users to sign up** and **Allow anonymous sign-ins**.
2. Run `python3 scripts/gift_codes.py` locally. Enter both display names when asked. Open the resulting `private/new-gift-codes.txt`. This sheet contains each person’s private code, an internal account address and the setup SQL. The generated addresses work without an inbox.
3. For each person, go to **Authentication → Users → Add user → Create new user**. Copy their **Account email** and **Auth password** from the sheet, check **Auto confirm user**, and create the user. This quietly prepares each account.
4. In the project’s **SQL Editor**, paste the SQL section of the sheet, from `begin;` through `commit;`, and click **Run**. Keep the sheet on your Mac or in your password manager. Give each person their own grouped **Gift code**. They can type or paste it when they first open the app and reuse it on another device.

### 4. Publish the app

1. In your GitHub repository under **Settings → Secrets and variables → Actions → Variables**, add **repository variables** named `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` using the values from step 1. The publishable key normally begins with `sb_publishable_`.
2. Under **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**. In the repository’s **Actions** tab, enable workflows if prompted. Select **Publish Our Usual → Run workflow** on `main`. [Run a workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
3. Once the **deploy** job is green, open its **github-pages** URL. Set that same address in Supabase under **Authentication → URL Configuration → Site URL**. The ordinary link opens a single **Gift code** field. Append `?demo=1` to visit the fictional demo. [GitHub Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

### 5. Prepare her first screen

The recipient sees a postcard on the first online opening of Today from Thursday, December 17, 2026 at midnight in New York. The server checks eligibility and records the opening after the card is visible. An interrupted check can be retried. The invitation opens the next shared plan if one exists. Otherwise it suggests tomorrow and offers both café choices. No plan is saved until someone confirms it. Both accounts can keep saving mornings before the gift opens. The giver can check the gift memory anytime in **Our mornings**.

- If you have the prepared `private/first-cafe.sql` on your Mac, paste its contents into the private Supabase **SQL Editor** and click **Run**. This adds the first café to **Our usual** and pins the visit with its recorded date. The file stays on your Mac and is excluded from Git and the deployed website.
- Sign in at the ordinary Pages URL with your own gift code. Open the saved memory in **Our mornings** and choose **Add a note** if you want to write something for her. If you're setting up a fresh copy without a private seed, use **Places → Add a place**, then **Our mornings → Save a morning**, pick the actual date and place, and check **Feature on the gift screen** using the giver account before December 17.
- If you have a picture from that morning, open the saved memory and tap **Add photos → Choose photos → Save photo**. Both of you can add pictures over time and remove ones you added. Pictures open inside the memory.
- On iPhone, drag the handle at the top of a saved morning up or down, or tap it to switch sizes. To delete an entry, open **Our mornings → the morning → Edit morning → Delete morning** and confirm the place and date. This also removes its notes and photos for both people.
- Add another café before giving the gift under **Places → Add a place**. The name is enough. Under **Café details** you can add opening times, a specific Apple Maps link, or mark a favorite. When a place has no listing link, the app searches Apple Maps by name in the West Village. **Somewhere new** shows your saved alternatives for that day. Use **Add a new café** to enter another spot. A future plan becomes a visit when one of you saves the morning.
- To change a test entry, open **Places**, tap the café, and select **Edit place** or **Remove café**. Removed cafés disappear from Places and new choices. Go to **Settings → Restore a café**, select the café and tap **Restore café** to bring it back. Their saved mornings and existing plans stay available. On **Today**, use **Change plan** to pick a different café or date, or **Cancel plan** to clear that morning.

### 6. Test the gift and make the card

1. On your iPhone, open the ordinary live URL in Safari. Use **Share → Add to Home Screen**, turn on **Open as Web App** if shown, then tap **Add**. Open the new icon and sign in with your own code. Check the date and any note in **Our mornings**. [Apple’s Home Screen instructions](https://support.apple.com/guide/iphone/iphea86e5236/ios)
2. Read a saved morning, switch to Airplane Mode and reopen it. Reconnect and confirm the app can load changes. During an active plan for today, try a nudge and open the Messages draft. For optional lock-screen delivery, finish the **Web Push** section of the [backend guide](supabase/README.md#web-push-optional), then test between the two installed apps.
3. On December 24, open the app once more. A quiet Free project can pause after a week. If needed, use **Resume project** in Supabase and test the sign-in again. [Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)
4. Give Codex the ordinary live Pages URL to generate the printable **“Pick our next morning?”** QR card. Give her the card and her own code together. Her first scan opens the sign-in screen. Home Screen installation and notifications can wait until she wants them.

## Updating an existing installation

Apply pending Supabase migrations before publishing Pages. In particular, the December update requires `202612140001_morning_safety.sql` for checked plan saves and the gift eligibility check. Then apply `202612140002_gift_and_plans.sql` for the Thursday opening and protected plan changes. Projects set up in the SQL Editor can run each pending file there once. Do not rerun the original enrollment or seed scripts. Open the app online, close all of its tabs and Home Screen windows, then reopen to use the fully cached release.

## Privacy boundaries

- Keep both reusable sign-in codes and any printed card with a code private. The QR itself contains the ordinary site address. Use neutral Git commit attribution for a public repository. Review staged files and metadata before pushing.
- The Pages package includes only the files listed in `scripts/pages.py`. Its network policy allows the site and its own configured Supabase project. Only the public app shell goes in the service worker cache. New client files need an explicit entry in the release list.
- The two approved members can read each other’s notes and photos. The private Storage bucket requires member access. Camera files are resized and re-encoded locally to JPEG. Uploaded files use generated IDs. The service enforces access controls. It does not provide end-to-end encryption.
- The signed-in device keeps session information, mornings and opened images for offline reading. The history shows a small print for photos already cached on this device. Browsing the list does not download images. Use **Settings → Sign out and clear this device** before sharing the device. A device without a connection cannot receive remote deletions until it reconnects. Keep other projects on the same Pages hostname trusted because browser storage is shared across that origin.
- Test opt-in push on real phones. The worker checks a local fingerprint of the opted-in subscription before displaying generic text. An offline sign-out removes that local permission even if the push provider cannot be reached.

## Local preview and checks

From this folder, run `python3 scripts/pages.py serve` and open the [local demo](http://localhost:4173/our_usual/). All example cafés, hours, dates and notes are fictional. Demo edits stay in this browser. In two tabs, **Settings → Try the app as** switches between the two people. The live app shares records across phones through Supabase.

```sh
node --test tests/*.test.mjs supabase/tests/nudge.test.mjs
python3 supabase/tests/postgres.py
```

To check date changes and shared photos, keep the local preview running. With Google Chrome installed, run the iPhone-sized browser tests from a second terminal.

```sh
npm install --no-save --package-lock=false playwright@1.62.1
node --test tests/browser/*.test.cjs
```

The database checks need Docker. The Pages packager copies the static app into an empty output folder. Its production command, `python3 scripts/pages.py build --require-live`, reads the two GitHub variables and accepts an optional `VAPID_PUBLIC_KEY`. For a local demo build, use `python3 scripts/pages.py build`. The database stores New York calendar dates. Sign-out clears the device's private history cache.

<details>
<summary>Illustration and type</summary>

The built-in ImageGen tool created the fictional storefront in [assets/village-cafe.webp](assets/village-cafe.webp). Baskervville and DM Sans are bundled with their licenses for offline use.

The illustration prompt was:

> Use case illustration-story. Create a finished collectible vintage New York café souvenir postcard illustration, panoramic 3:2 landscape. This image fills the LEFT illustrated half of an elegant printed loyalty card. Exquisitely drawn two-color hand-pulled woodcut / 1930s commercial pen-and-ink etching, fine confident irregular contours, cross hatching and gouache flat filled shapes. Only deep forest green ink and muted pale sage on warm butter cream paper. An intimate fictional West Village neighborhood coffee shop on a brownstone corner seen from a slight angle, a substantial broad sage and cream striped fold-down awning, tall front windows with reflections and little plants, hanging blank oval shop sign, decorative moldings and cornice above it, flower boxes, coffee-shop door, two tiny bistro chairs and round outdoor table, foliage of a street tree at left. Mid-shot, straight building verticals, isolated vignette with deckle-like loose ink edges fading into warm cream background all four sides, overwhelmingly about the charming coffee shop rather than surrounding buildings. Beautifully composed like a small work on paper, richly detailed, graphic, traditional print, tactile, romantic but understated. NO readable letters, NO words, NO captions, NO brand names, NO numbers, NO borders, NO overlay, NO modern vector look, NO watermark. Shop must have no name because illustration represents a fictional neighborhood rather than real data.

</details>
