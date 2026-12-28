MASSAGE BY ASH — EXCLUSIVE FANS GALLERY
=====================================

This package preserves the original website and schedule app and adds:
- fans.html (both website copies), including the menu link and link below the public gallery.
- More > Fans Gallery in the existing schedule app.
- R150 for 30 days of access. A renewal before expiry extends the current expiry by 30 days.
- Instant EFT / PayShap payment instructions and WhatsApp-only proof and code recovery.
- Private full-size WebP images and thumbnails, irreversibly blurred public previews.
- Multi-image upload with a permanent Massage by Ash text watermark and the existing logo.
- Member expiry, one-time code reset, revocation, photo ordering/deletion and revenue by month/year.

IMPORTANT: No actual exclusive photos were supplied, so the collection is initially empty.
Do not place the exclusive original files in GitHub, the public website folders, or the
public preview bucket. Upload via the schedule app only. Keep your private original photos
offline in a secure backup. The processed images are resized to a maximum 1600 pixels.

SETUP — use the CURRENT SUPABASE project, not a new one
-----------------------------------------------------
1. Back up the current GitHub files and Supabase database.
2. Open your EXISTING Supabase project (the project already configured in the schedule app).
   Open SQL Editor > New query. Paste the entire FANS-GALLERY-SETUP.sql and Run.
   This is additive: it creates mba_fans_* tables, functions and two storage buckets.
   It uses public.is_schedule_admin(), which must already exist from your schedule setup.
   Do not re-run the old schedule setup or delete existing booking tables.
3. Review all live database policies and functions BEFORE turning on anonymous sign-ins.
   Anonymous users have the authenticated database role; the included schedule SQL
   uses administrator checks for sensitive booking data but live policies may differ.
   In SQL Editor, inspect:
     select schemaname,tablename,policyname,roles,cmd,qual,with_check
     from pg_policies where schemaname in ('public','storage') order by 1,2,3;
   Confirm no other authenticated-only rules expose sensitive records.
4. Supabase Authentication > Sign In / Providers > enable Anonymous sign-ins.
   No email or SMS provider is required for this flow. Set a conservative anonymous
   signup rate limit and review Auth abuse prevention. For a public launch,
   configure CAPTCHA/Turnstile if needed and integrate its token into signInAnonymously;
   the included build does not set up a CAPTCHA provider.
   Do not enable anonymous sign-ins until step 3 has been reviewed.
5. In Storage, check mba-fans-private is PRIVATE and mba-fans-preview is PUBLIC.
   The preview bucket should contain only permanently blurred photos.
6. Upload the updated main Massage-by-Ash-main folder CONTENTS to the existing GitHub Pages
   publishing root (where index.html and CNAME already live). The older Website subfolder
   is also given the fans page and links; the current root version is recommended.
   Do not change your current CNAME/domain. Refresh the installed schedule app.
7. Sign in to your schedule app as usual > More > Fans Gallery. Upload a small test batch,
   then your full collection. Multiple files can be selected at once. For best reliability,
   upload in batches of 20-30 on a stable connection. Test with 200+ if required.
8. Confirm the gallery works at https://massagebyash.co.za/fans.html.
   On the older Website-only publishing layout use the root version instead to retain
   the existing schedule app at https://massagebyash.co.za/schedule/.

DAILY WORKFLOW
--------------
Customer opens the fans page, enters their name and WhatsApp number, pays R150
using the displayed details and opens WhatsApp to send their proof of payment.
They must attach the proof and press Send in WhatsApp; this webpage does not send
or verify payment automatically.

Check the actual received bank payment before approving. In the schedule app > More >
Fans Gallery, enter name, international WhatsApp number and a unique bank transaction
reference. Choose Approve R150 & generate code. Click Send code via WhatsApp, then press
Send in WhatsApp. This avoids WhatsApp Business API and email service costs.
The website does NOT silently send messages in the background.

The one-time access code is 24 characters, valid for at most 24 hours, stored hashed,
and can only be redeemed once with the matching number. It is linked to a browser
session, with access expiring server-side at the end of the paid period. Codes are
shown only at issuance; if lost, verify the customer through their original WhatsApp
number and use Reset access code to generate a replacement without extending membership.
A replacement code revokes the previous browser session. A customer who signs out,
clears browser data, or changes device will need a replacement. Never share codes.

TEST BEFORE TAKING PAYMENTS
---------------------------
A. Open the public fans page in a private browsing window: only blurred previews must
   display. Direct public URL access to mba-fans-private must fail.
B. Sign in to the schedule app, approve a TEST payment reference and send a code to
   your own test number. Revenue totals include this record, so avoid entering a
   test transaction in your live accounting data unless you will retain the test record.
C. Redeem using the correct number and code in another browser, view thumbnails and
   full-screen next/previous, then refresh to confirm access persists.
D. The same one-time code must fail in a separate browser. Wrong numbers must fail.
E. Revoke or reset access in the app; after refresh (or within 30 seconds)
   the previous browser locks. Verify new private Storage requests fail immediately.
F. Test expiry by setting a TEST membership's expires_at to a past date in the SQL editor;
   it must lock. Do not modify real paid memberships.
G. With an anonymous gallery session, make sure the schedule's private booking/admin
   data and gallery administration actions remain inaccessible.
H. Check mobile layout, sorting, multi-file upload, deleted photos and storage usage.

LIMITATIONS
-----------
This ZIP does not deploy the website or run SQL in your live Supabase project.
No live database was accessed or modified. Do the integration tests above before launch.
No web platform can completely prevent a paid viewer saving or screenshotting an
image they can see. The page blocks easy right-click/drag actions; watermarking is
permanent, unblurred photos are stored privately, and access is enforced by RLS.
Files already loaded on a legitimate device cannot be remotely erased. Browser
sessions may be shared or compromised — the WhatsApp code and verified payment
workflow is essential. Protect administrator credentials. Monitor Supabase storage,
bandwidth, Auth quotas and anonymous accounts; free plan quotas are shared with bookings.
