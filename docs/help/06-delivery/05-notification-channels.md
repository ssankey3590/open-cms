# Outbound notification channels & SMTP email

OpenCMS can deliver workflow and publishing notifications beyond the in-app notification bell:

## Slack and Microsoft Teams channels

Open a project's **Delivery** tab and scroll to **Outbound notification channels**:

1. Enter a **Channel name** (for example, `Editorial Slack`).
2. Choose **Slack** or **Microsoft Teams**.
3. Paste the platform's **Incoming webhook URL** (public `https://` address).
4. Choose which events should post to the channel (such as **Entry submitted for review** or **Entry published**).
5. Click **Add channel**, then click **Test** to send a sample message.

Slack channels receive Block Kit messages; Microsoft Teams channels receive MessageCard payloads. You can pause, resume, or delete channels at any time.

## Optional SMTP email and self-service password reset

When the server is configured with `SMTP_HOST` (and optional `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `APP_URL`):

- **Self-service password reset**: Users can click **Forgot password?** on the sign-in screen to request a 1-hour single-use password reset link.
- **Email notifications**: In-app notifications are also emailed to recipients unless they turn off **Also send email notifications** under **Settings → Notifications**.
