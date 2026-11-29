# Our Usual

A private café planner and collection of mornings for two. The gift opens on a saved morning with a place, a date and an optional line. Each person can choose the next café and send either nudge.

## Christmas launch checklist

**Start with step 1 on your Mac.** The free setup uses a public GitHub repository for the app code and a separate Supabase project for the two accounts and their shared records. Email codes can use an eligible free Gmail sender. The included GitHub address works for the QR card. [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) · [Supabase pricing](https://supabase.com/pricing)

### 1. Create the two projects

- **Supabase.** Choose **New project** in a **Free** organization. Name it **Our Usual** and save its generated database password in your password manager. From **Connect** or project settings, copy the **Project URL**, **project reference** and **publishable key**. For a URL like `https://PROJECT_REF.supabase.co`, the first part is the reference. [Open Supabase](https://supabase.com/dashboard)
- **GitHub.** Create an empty **public** repository named `our-usual`. Leave the README, license and .gitignore options unchecked. Copy its HTTPS repository URL. Your usual Pages address will be `https://YOUR-GITHUB-USERNAME.github.io/our-usual/`. [Create a repository](https://github.com/new)

### 2. Install the private database

Open **Terminal** on the Mac that has this project. Replace `YOUR_PROJECT_REF` with the reference from step 1. Run these lines in order. The login command opens your browser. Enter the database password if prompted, and check the project name before confirming the migrations. These commands use Node 20 or later through `npx`. [Supabase CLI setup](https://supabase.com/docs/guides/local-development/cli/getting-started)

```sh
cd ~/Desktop/Projects/our_usual
npx --yes supabase@2 login
npx --yes supabase@2 link --project-ref YOUR_PROJECT_REF
npx --yes supabase@2 db push
```

### 3. Enable email codes and approve the two of you

1. Under **Authentication → Sign In / Providers**, enable **Email** and turn off **Allow new users to sign up** and **Allow anonymous sign-ins**. Under **URL Configuration**, set **Site URL** to your Pages address.
2. In **Authentication → Email Templates → Magic Link**, set the subject to **Your Our Usual code** and the body to `<p>Your sign-in code is <strong>{{ .Token }}</strong>.</p>`. Save it. [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates)
3. Enable **Custom SMTP** in the project's authentication email settings so codes can reach both inboxes. For a dedicated Gmail sender that offers app passwords, turn on Google **2-Step Verification** and generate an app password named **Our Usual**. Enter sender name **Our Usual**, the full Gmail address for both **sender email** and **username**, host `smtp.gmail.com`, port `587` (STARTTLS), and the generated **app password**. Paste that password directly into Supabase. Either person’s sign-in address can use another mail provider. [Supabase email delivery](https://supabase.com/docs/guides/auth/auth-smtp) · [Google app passwords](https://support.google.com/accounts/answer/185833) · [Gmail SMTP settings](https://support.google.com/mail/answer/7104828)
4. In **Authentication → Users → Add user → Create new user**, create each account with its real email, a generated password and **Auto Confirm User**. This prepares her account quietly. She will receive a code when she requests it.
5. On the Mac where the gift was prepared, open `private/approve-accounts.sql` and copy it into the project's private **SQL Editor**. Replace the two email placeholders with the addresses from step 4 and click **Run**. The file already has both display names for the gift.

<details>
<summary>Account setup for a fresh checkout without the private file</summary>

Copy each account’s UUID from **Authentication → Users**. In the private **SQL Editor**, replace all four uppercase placeholders below and click **Run**. The two account labels keep notes attached to their authors. Either person can plan a morning, add a note and use either nudge.

```sql
insert into public.approved_members (user_id, role, name) values
  ('YOUR_USER_UUID', 'runner', $$YOUR_DISPLAY_NAME$$),
  ('HER_USER_UUID', 'writer', $$HER_DISPLAY_NAME$$);
```

</details>

### 4. Publish the app

1. In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables**. Use the values from step 1 to add the **repository variables** `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Use the **publishable** key, normally beginning with `sb_publishable_`. Passwords, private keys and the completed account SQL belong in private settings.
2. In **Settings → Pages → Build and deployment**, choose **GitHub Actions** as the source. If GitHub needs a first commit to show that option, select it just after the push below.
3. In the same Terminal window, run these commands for the new empty repository. Replace the remote URL with your own. The file list keeps the private café draft and preview screenshots on your Mac.

```sh
git init -b main
git add -- .gitignore .github README.md index.html manifest.webmanifest sw.js app assets scripts supabase tests
git status --short
git commit -m "Build Our Usual"
git remote add origin https://github.com/YOUR-GITHUB-USERNAME/our-usual.git
git push -u origin main
```

4. Open **Actions → Publish Our Usual**. Once the **deploy** job is green, open its **github-pages** URL and use that exact URL as the Supabase **Site URL**. After changing Pages settings or repository variables, choose **Run workflow** on `main` to rebuild. The ordinary live link should ask for an invited email. The fictional preview is available separately at `?demo=1`. [GitHub Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

### 5. Prepare her first screen

- If you have the prepared `private/first-cafe.sql` on your Mac, paste its contents into the private Supabase **SQL Editor** and click **Run**. This adds the first café to **Our usual** and pins the visit with its recorded date. The file stays on your Mac and is excluded from Git and the deployed website.
- Sign in at the ordinary Pages URL with your own email code. On **Today**, open the pinned morning and choose **Add a line** if you want to leave her a note. If you're setting up a fresh copy without a private seed, use **Places → Add a place**, then **Our mornings → Save a morning**, pick the actual date and place, and check **Pin to the first screen**.
- Give **Somewhere new** a second choice under **Places → Add a place**. Paste its Apple Maps link and enter any opening times you know. To mark a favorite yourself, select **Include in “Our usual”** when adding or editing it. Choosing a future plan leaves your history untouched until someone saves a visit.

### 6. Test the gift and make the card

1. On your iPhone, open the ordinary live URL in Safari. Use **Share → Add to Home Screen**, turn on **Open as Web App** if shown, then tap **Add**. Open the new icon and sign in. Check the date and line on the first card. [Apple’s Home Screen instructions](https://support.apple.com/guide/iphone/iphea86e5236/ios)
2. Read a saved morning, switch to Airplane Mode and reopen it. Reconnect and confirm the app can load changes. During an active plan for today, try a nudge and open the Messages draft. For optional lock-screen delivery, finish the **Web Push** section of the [backend guide](supabase/README.md#web-push-optional), then test between the two installed apps.
3. On December 24, open the app once more. A quiet Free project can pause after a week. If needed, use **Resume project** in Supabase and test the sign-in again. [Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)
4. Give Codex the ordinary live Pages URL to generate the printable **“Pick our next morning?”** QR card. Her first scan opens the sign-in screen. Home Screen installation and notifications can wait until she wants them.

## Local preview and checks

From this folder, run `python3 scripts/pages.py serve` and open the [local demo](http://localhost:4173/our_usual/). All example cafés, hours, dates and notes are fictional. Demo edits stay in this browser. In two tabs, **Settings → Try the app as** switches between the two people. The live app shares records across phones through Supabase.

```sh
node --test tests/*.test.mjs supabase/tests/nudge.test.mjs
python3 supabase/tests/postgres.py
```

The database checks need Docker. The Pages packager copies the static app into an empty output folder. Its production command, `python3 scripts/pages.py build --require-live`, reads the two GitHub variables and accepts an optional `VAPID_PUBLIC_KEY`. For a local demo build, use `python3 scripts/pages.py build`. The database stores New York calendar dates. Sign-out clears the device's private history cache.

<details>
<summary>Illustration and type</summary>

The built-in ImageGen tool created the fictional storefront in [assets/village-cafe.webp](assets/village-cafe.webp). Baskervville and DM Sans are bundled with their licenses for offline use.

The illustration prompt was:

> Use case illustration-story. Create a finished collectible vintage New York café souvenir postcard illustration, panoramic 3:2 landscape. This image fills the LEFT illustrated half of an elegant printed loyalty card. Exquisitely drawn two-color hand-pulled woodcut / 1930s commercial pen-and-ink etching, fine confident irregular contours, cross hatching and gouache flat filled shapes. Only deep forest green ink and muted pale sage on warm butter cream paper. An intimate fictional West Village neighborhood coffee shop on a brownstone corner seen from a slight angle, a substantial broad sage and cream striped fold-down awning, tall front windows with reflections and little plants, hanging blank oval shop sign, decorative moldings and cornice above it, flower boxes, coffee-shop door, two tiny bistro chairs and round outdoor table, foliage of a street tree at left. Mid-shot, straight building verticals, isolated vignette with deckle-like loose ink edges fading into warm cream background all four sides, overwhelmingly about the charming coffee shop rather than surrounding buildings. Beautifully composed like a small work on paper, richly detailed, graphic, traditional print, tactile, romantic but understated. NO readable letters, NO words, NO captions, NO brand names, NO numbers, NO borders, NO overlay, NO modern vector look, NO watermark. Shop must have no name because illustration represents a fictional neighborhood rather than real data.

</details>
