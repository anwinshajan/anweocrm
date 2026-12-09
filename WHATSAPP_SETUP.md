# WhatsApp Business (Cloud API) setup

The CRM talks to Meta's official WhatsApp Business Platform. You need it set up once, by the admin.

## What you need

- A **Meta Business account** (business.facebook.com), verified for higher sending limits.
- A **phone number** that is not already on the WhatsApp app or WhatsApp Business app.
  To use the number your team has now, you must first delete its WhatsApp account in the app, or move it with Meta's migration.
- Billing set up in WhatsApp Manager. Meta charges per message or conversation, depending on its pricing at the time. Marketing templates cost the most; replies inside the 24-hour window are free.

## 1. Create the app

1. Go to developers.facebook.com → **My Apps → Create app**, type **Business**, and connect your Business account.
2. Add the **WhatsApp** product.
3. Under **WhatsApp → API Setup**, add and verify your phone number.
4. Copy:
   - **Phone number ID** → `WA_PHONE_NUMBER_ID`
   - **WhatsApp Business Account ID** → `WA_BUSINESS_ACCOUNT_ID`
5. **App settings → Basic → App secret** → `WA_APP_SECRET`

## 2. Make a permanent access token

The token on the API Setup page expires in 24 hours. Make one that doesn't:

1. business.facebook.com → **Settings → Users → System users → Add** (role: Admin).
2. **Assign assets**: your app (full control) and your WhatsApp account (full control).
3. **Generate token** for the app, with `whatsapp_business_messaging` and `whatsapp_business_management`, expiry **Never**.
4. Put it in `WA_ACCESS_TOKEN`.

## 3. Add the keys to Vercel

In the Vercel project → **Settings → Environment Variables**, add:

| Variable | Value |
| --- | --- |
| `WA_PHONE_NUMBER_ID` | from step 1 |
| `WA_BUSINESS_ACCOUNT_ID` | from step 1 |
| `WA_ACCESS_TOKEN` | from step 2 |
| `WA_APP_SECRET` | from step 1 |
| `WA_VERIFY_TOKEN` | any long random text you choose |
| `WA_DEFAULT_COUNTRY_CODE` | `91` (added to 10-digit numbers) |
| `WA_API_VERSION` | optional, default `v23.0` |

Redeploy after adding them. For local testing, put the same lines in `.env.local`.

## 4. Connect the webhook

1. Developers app → **WhatsApp → Configuration → Webhook → Edit**.
2. Callback URL: `https://<your-crm-domain>/api/whatsapp/webhook`
3. Verify token: the same text as `WA_VERIFY_TOKEN`.
4. Click **Verify and save**, then subscribe to the **messages** field.

From now on, incoming messages show up in **WhatsApp Inbox**, and sent/delivered/read ticks update by themselves.

## 5. Create templates

WhatsApp only lets you start a chat, or write after 24 hours of silence, with an **approved template**.

1. WhatsApp Manager → **Message templates → Create template**.
2. Pick **Marketing** for offers or **Utility** for updates. Use `{{1}}`, `{{2}}` for the parts that change (e.g. `Hi {{1}}, we help businesses in {{2}}…`).
3. Submit. Approval usually takes minutes, sometimes a day.

Approved templates appear in the CRM on their own. Templates with an image, video or document header aren't supported in the CRM yet.

## 6. Give your team access

Admin → **Users → Edit** a member:

| Permission | What it allows | Default |
| --- | --- | --- |
| WhatsApp inbox | Read and reply to their own and unassigned chats | on |
| See all chats | See and reassign everyone's chats | off |
| Send campaigns | Send a template to many leads at once | off |
| Campaign analytics | See the whole team's numbers | off |

Admins have everything. Changes apply at once; no new login needed.

## Rules worth knowing

- **Opt-in is required.** Only send marketing templates to people who agreed to get WhatsApp messages from Anweo. Sending to scraped numbers that never opted in leads to blocks, a lower quality rating and limits on the number.
- When someone replies **STOP** (or "unsubscribe"), the chat is marked opted out and is left out of every campaign.
- New numbers start with a daily cap on new conversations. It rises as you send good-quality messages and complete business verification.
- One campaign run sends to at most 250 leads; run it again for the rest.

## How it's stored

Three new tabs are added to the CRM's Google Sheet on first use: `WaConversations`, `WaMessages`, `WaCampaigns`.
Messages sent from the inbox are also copied to the lead's **Messages** history.

## The old WhatsApp bot

`scripts/whatsapp-worker.js` (the WhatsApp Web bot) is unchanged. Don't run it on the same number as the Cloud API: a number can only be on one of the two.
