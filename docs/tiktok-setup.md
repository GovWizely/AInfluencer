# Setting up TikTok for AInfluencer

Until these steps are done, the inbox shows sample TikTok comments in local development and "Connecting TikTok is coming soon" elsewhere. Nothing changes for creators once it's live: they still pick TikTok, type their handle, and tap **Connect TikTok**.

Plan for TikTok's review to take days to weeks.

## What you'll need

- A TikTok account you control (it signs you in to the developer portal).
- The live site address, for example `https://app.ainfluencer.example`.
- Someone who can set server settings on the hosting provider.

## 1. Create a TikTok for Business developer account

1. Go to https://business-api.tiktok.com/portal and choose **Register**.
2. Sign in with your TikTok account and fill in the company details (GovWizely, website, contact email).
3. Confirm your email when TikTok asks.

TikTok for Developers (developers.tiktok.com) is a different site and cannot read comments or messages, so use the Business portal above.

## 2. Ask for Accounts access

Since March 2026 TikTok requires a short form before an app may use TikTok accounts.

1. In the portal, open the documentation for **Accounts API** and find the **Accounts API Access Application Form**.
2. Describe the use: "Creators connect their own TikTok Business account to read comments on their own videos and reply to them from one inbox."
3. Submit and wait for TikTok's approval email.

## 3. Create the app

1. In the portal go to **My Apps** and choose **Create an App** (or **Become a Developer** first, if asked).
2. Name it `AInfluencer`, add a short description like the one above, and upload a logo (JPG or PNG, at most 512×512 pixels). TikTok refuses sign-ins for apps without one.
3. Under the TikTok accounts permissions, tick:
   - `user.info.basic`
   - `user.info.username`
   - `user.info.stats`
   - `video.list`
   - `comment.list`
   - `comment.list.manage`
4. For **TikTok account holder redirect URL**, enter your site address followed by `/inbox/tiktok-callback/` (keep the slash at the end; TikTok requires it, and it must be `https` with no port), for example `https://app.ainfluencer.example/inbox/tiktok-callback/`.
5. Submit the app for review. TikTok may ask for a screen recording of the connect flow; we can make one when needed.

Optional, for direct messages later: TikTok's Business Messaging API needs its own access request from the same portal. We left DMs out until TikTok grants it.

## 4. Copy four values to the server

Once the app is approved, open it in **My Apps** and copy:

| Server setting             | Where to find it                                                |
| -------------------------- | --------------------------------------------------------------- |
| `TIKTOK_APP_ID`            | App detail > Basic Information > **App ID**                     |
| `TIKTOK_APP_SECRET`        | App detail > Basic Information > **Secret**                     |
| `TIKTOK_REDIRECT_URI`      | The redirect address from step 3.4, exactly as entered          |
| `TIKTOK_AUTHORIZATION_URL` | The **TikTok account holder authorization URL** on the app page |

Send them to whoever manages hosting (keep the secret private: a password manager or the host's settings page, not email or chat). After they're set and the site restarts, **Connect TikTok** goes live.

## 5. Check it

1. Sign in to the site and open the inbox.
2. Pick **TikTok**, type a Business account handle you own, and tap **Connect TikTok**.
3. Approve on TikTok. You return to the inbox and comments from your recent videos appear within a few minutes.

Creators on personal TikTok accounts will be shown how to switch to a Business account in the app.
