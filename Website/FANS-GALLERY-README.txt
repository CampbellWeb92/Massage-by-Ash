MASSAGE BY ASH — V4 PRIVATE ADMIN PHOTO MANAGER
================================================
The existing Supabase project already permits an authorised schedule admin to
read private gallery thumbnails and full photographs. NO SQL or database change
is required for this version. No existing photo or membership was modified.

After publishing the complete ZIP contents to the existing GitHub Pages root,
refresh the schedule app and open More > Fans Gallery > Manage photos.
- Clear watermarked thumbnails use the signed-in administrator's private Storage
  session. They load on demand while scrolling, with up to four requests at a time.
- Tap a thumbnail for a full-screen image, next/previous arrows and a delete button.
- Select multiple to choose photos, then confirm deletion. Only the selected
  metadata and matching thumbnail/full/blurred-preview objects are removed.
- Choose photos to see a local staging preview before uploading. Remove unwanted
  files, add additional files, or clear the selection. Successful uploads are
  removed from the queue; failed files remain for retry.
- The Latest photo button jumps to the last gallery photo.
- Existing R100 paid memberships, renewal/restore/delete controls and notification
  workflow remain unchanged. Public visitors still receive blurred previews only.

LIVE PERMISSION CHECK: the signed-in admin role could access all 196 private
thumbnails and 196 private full images at the time of testing; unauthorised
visitors could access zero private storage objects. No private image content was
copied into the ZIP or viewed during this check. A simulated 205-photo UI test
verified lazy loading, fallback to full-size images for missing thumbs, viewer
navigation, exact selected-photo deletion, upload staging and private blob cleanup.
The complete ZIP has versioned assets to refresh installed PWA caches. Test on your
actual phone once GitHub publishes the updated files.

MASSAGE BY ASH — FANS GALLERY V3 MEMBERSHIP UPDATE
===================================================
R100 for 30 days • Renew revoked memberships • Restore access • Delete member

The existing Booking Schedule Supabase project has ALREADY been upgraded and
verified. Do not run another SQL script or create another project. The included
FANS-GALLERY-MEMBERSHIP-UPDATE.sql is a copy of the applied migration.

IMPORTANT: Publish the CONTENTS of the main Massage-by-Ash-main folder to the
existing GitHub Pages publishing root. The current public schedule site already
showed R100 before this revision, so a displayed R150 label on the installed app
is likely a cached older version. This package version-bumps the service worker,
forces fresh HTML/JS/CSS on network requests and adds Check for app updates.
After publishing, close and reopen the schedule app. If necessary visit
https://massagebyash.co.za/schedule/?fans=1 in your browser and refresh, then open
the installed app again. Do not erase all app data or push registrations unless
necessary.

MORE > FANS GALLERY > MEMBERS
* Renew R100: selects the member and brings the payment form into view. Verify a
  NEW R100 received payment and enter its unique bank transaction ID. Revoked or
  expired membership begins a new 30-day paid period. Active membership extends
  by another 30 days. A new reusable code is generated.
* Restore access: for a revoked member whose paid membership has not expired.
  This restores the remainder of the existing paid period with a replacement
  code. No payment is recorded and the expiry date stays unchanged.
* Reset access code: replace the code for an active membership.
* Revoke: lock gallery access immediately.
* Delete member: permanently remove membership, invalidate codes and sessions,
  and dismiss its pending requests. Historic payment receipts/revenue remain
  for reporting, with the deleted member ID removed. Previously loaded images
  cannot be remotely erased.

A payment that was already approved must not be counted twice. When a customer
uses the same recipient reference for another NEW payment, use the distinct
transaction ID from your bank instead. When reviewing a pending request, the
app links that request to the approval even if you enter this different bank ID.

LIVE TEST: restore, revoked renewal, duplicate rejection, replacement-code login,
delete and retained revenue were verified inside a rolled-back transaction.
No live membership was changed or deleted, and no test payment remained.
Existing photos and production payment data were preserved.
The app UI was also tested using simulated data; publish the website and check
the actual installed app after release. Existing notification functionality stays
in place; no background notification was triggered by the membership test.

REFERENCE — FANS GALLERY V2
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
- Existing uploaded images and all current member/payment records were retained.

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
