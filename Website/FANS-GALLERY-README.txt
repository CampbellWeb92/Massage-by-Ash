MASSAGE BY ASH — FANS GALLERY V2
=================================
R100 for 30 days • Reusable access code • Request notifications

WHAT CHANGED
-------------
The live Booking Schedule Supabase project has already been upgraded:
- Current price R100. Existing R150 payment history and paid memberships are preserved.
- An unredeemed existing code now works until the paid membership expiry. A code can
  be reused after logout, a browser restart or on another device. A maximum of five
  browser sessions per membership can remain active at once.
- A new protected Edge Function (mba-fans-access) checks the code on the server;
  the gallery no longer requires anonymous Auth sign-ins. Private thumbnails and
  full photographs are checked on every image request.
- Payment requests and code recovery requests appear in More > Fans Gallery.
  The app shows a pending count, an in-app alert, and uses the existing sound setting.
  The existing background Web Push sender is reused via a protected one-time
  dispatch ticket. The new service worker routes Fans Gallery notifications to the
  requests panel. The previous booking notification function was not replaced.
- Nine existing uploaded images and all current member/payment records were retained.

NEXT STEPS — YOUR GITHUB WEBSITE
--------------------------------
1. Back up your current files. Upload the CONTENTS of the main Massage-by-Ash-main
   folder to the existing GitHub Pages publishing root. Keep your existing CNAME.
   The older Website subfolder is also updated but the main root version includes
   the schedule app.
2. Wait for GitHub Pages to republish; open https://massagebyash.co.za/fans.html and
   refresh it. Open the schedule app at https://massagebyash.co.za/schedule/ and
   refresh it. If an earlier version persists, close the app, reopen it, and reload.
3. You do NOT need to run SQL again for the existing Booking Schedule project.
   The included FANS-GALLERY-UPDATE.sql is the additive migration already applied.
   FANS-GALLERY-SETUP.sql is a complete setup for recreating the gallery in an
   existing schedule project if ever needed. The Edge Function source is supplied
   under supabase/functions/mba-fans-access/index.ts, without any private credentials.
4. Check More > Fans Gallery for the R100 label and payment/forgot-code requests.
   In More > Notifications, verify Background Push is registered and functioning.
   In-app requests work while signed in even if device push is unavailable.
   Use your existing app notification permission and sound settings; closed-app
   notifications depend on your device registration, permissions and push service.
5. Try the existing membership's WhatsApp number and original 24-character code.
   If the original code was previously consumed/reset, select Reset access code
   for that member and send the replacement via WhatsApp. This does NOT require
   another payment or extend the membership. The new code works throughout the
   remaining paid period. Keep the old code private.

PAYMENT AND RECOVERY
--------------------
Customer submits the R100 payment request on the gallery page. Their request is
saved to the schedule app and a WhatsApp message opens with the payment details.
They attach proof of payment and press Send. Before approval, check the actual
incoming funds in your bank. In More > Fans Gallery select Review payment on the
request, verify its details, then approve and send the generated code via WhatsApp.
A unique bank reference prevents counting the same payment twice.

For a forgotten code, a customer submits their name and WhatsApp number, then
continues through WhatsApp. Verify identity and choose Reset code in the request
panel. Reset/revoke invalidates old codes and all active browser tokens. Renewal
after expiry gives another 30 days; early renewal extends current expiry by 30 days.
Payment requests are claims, not evidence that payment has really arrived.

TESTING
-------
The updated migration was tested on a local PostgreSQL-compatible database.
The live database migration and new Edge Function were deployed and verified:
- Existing photos and private storage objects preserved.
- Existing available code expiry matches membership expiry; new payments default R100.
- A temporary test membership successfully logged in and fetched a private thumbnail
  and full photograph through the live Edge Function.
- Logout denied subsequent private access; same code logged in again; wrong code failed.
- Temporary test membership was removed; no real billing record was created.
- A transaction verified the request row and protected push-dispatch ticket could
  be created, then rolled back without a fake request or device notification.

After GitHub publishes the updated site/app, test a real request and background
push on your phone. The ZIP does not publish your GitHub files automatically, and
device notifications were not tested end-to-end on that device.

PROTECTION
----------
Unblurred files remain in a private bucket. The server checks an opaque session
token before each image transfer, and does not place a code or token in image URLs.
Do not upload original exclusive photos to GitHub or the public preview bucket.
No website can completely prevent screenshots or saving already-viewed images.
Codes are personal credentials; if shared, reset them. The site retains only an
opaque session token locally, not the access code itself. Requests store the name,
WhatsApp number, payment method/reference and status for admin review. Avoid posting
bank statements or proof files publicly; continue to send proof via WhatsApp only.

For public launch, monitor Supabase storage, network/Edge Function usage, request
abuse and data privacy. Spam limits and deduplication are included, but CAPTCHA or
further abuse protection can be added if necessary. All gallery services use the
existing project; no extra Supabase project is needed.
