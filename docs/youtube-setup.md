# Set up Google sign-in for YouTube

1. Sign into the [Google Cloud Console](https://console.cloud.google.com/) with the account that should own the AInfluencer integration. Open the project menu at the top, choose **New project**, name it **AInfluencer**, and choose **Create**. Switch to that project once it appears.
2. Open the [YouTube Data API v3 page](https://console.cloud.google.com/apis/library/youtube.googleapis.com), check that your new project is selected, and choose **Enable**.
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and choose **Get started**. On **Branding**, enter **AInfluencer** as the app name, a support email creators can reach, and a contact email your team monitors. For a public launch, add your app homepage, privacy policy and terms links and register the domain you own. Google may ask you to verify domain ownership.
4. Open **Audience** and choose **External** so creators outside your organization can connect. Leave it in **Testing** for now. Under **Test users**, add the Google email addresses of the people who will try it. Use a Google account that can sign in to the YouTube channel being tested.
5. Open **Data Access**, choose **Add or remove scopes**, select or enter `https://www.googleapis.com/auth/youtube.force-ssl`, and save. This is the permission AInfluencer uses to bring in comments and post your public replies.
6. Open **Clients**, choose **Create client**, and select **Web application**. Name it **AInfluencer web**. Under **Authorized redirect URIs**, add the exact return address for each environment where you want to connect YouTube:
   - Live: `https://YOUR-AINFLUENCER-DOMAIN/inbox/youtube-callback` (replace `YOUR-AINFLUENCER-DOMAIN` with the same hostname creators use to sign in, including any subdomain).
   - Local testing, if needed: `http://127.0.0.1:3000/inbox/youtube-callback`.

   Put these under **redirect URIs**, not **JavaScript origins**. Do not add a trailing slash. Choose **Create** and copy the Client ID and Client secret to your team's secure credential store.

7. In the hosting dashboard for AInfluencer, have someone with deployment access set these server environment variables, then redeploy. For local testing, set them in `.env.local` after running `pnpm supabase:env`:

   | Variable                | What to put there                                                                                                                |
   | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
   | `YOUTUBE_CLIENT_ID`     | The Client ID from step 6                                                                                                        |
   | `YOUTUBE_CLIENT_SECRET` | The Client secret from step 6                                                                                                    |
   | `YOUTUBE_REDIRECT_URI`  | The one exact return address for that environment from step 6                                                                    |
   | `SUPABASE_SECRET_KEY`   | The existing server-side secret key for that environment's Supabase project (used by the inbox to save connections and comments) |

   Don't send secrets by email or chat or add them to the repository. Have the deployment owner apply the database migrations before testing.

8. Sign into AInfluencer as a tester. Enter your YouTube handle and choose **Connect YouTube**. On Google's sign-in screen, choose the channel with that handle, then allow access. Check that its comments appear in the inbox. If you test a reply on a connected account, it posts publicly on YouTube.
9. Before inviting creators, go to **Audience** and use **Publish app**, and follow the **Verification Center** prompts to submit for Google's review. Google can require a verified domain, a public privacy policy, an explanation of the permission, and a short screen recording showing how it's used. Wait for approval before rolling out broadly. In Testing, only listed test users can connect, and Google refresh tokens for this permission generally expire after seven days.
