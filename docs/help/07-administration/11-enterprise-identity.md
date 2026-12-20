# Single sign-on (SSO) and two-factor authentication (MFA)

OpenCMS supports **two-factor authentication (TOTP MFA)** for every user account and **OpenID Connect (OIDC) single sign-on** for organizations using Microsoft Entra ID, Okta, Google, or any standards-compliant OIDC provider.

## Two-factor authentication (MFA)

Every user can enable TOTP two-factor authentication under **Settings → Two-factor authentication**:

1. Click **Set up two-factor authentication** to generate a setup key and `otpauth://` URI.
2. Add the key to an authenticator app (such as Microsoft Authenticator, 1Password, or Google Authenticator) and enter the 6-digit code to confirm.
3. Save the 8 single-use recovery codes shown once after enrollment.

When MFA is enabled, signing in asks for your 6-digit authenticator code (or an unused recovery code) after your password. If someone loses their device, an **Org admin** can reset MFA from **Users → Reset MFA**.

## Single sign-on (OIDC)

Org admins configure identity providers under **SSO** in the top bar:

- Choose a preset (**Microsoft Entra ID**, **Okta**, **Google**, or **OpenID Connect**) and enter the provider's **Issuer URL**, **Client ID**, and **Client secret**.
- Register the callback URL shown in OpenCMS (`/api/auth/sso/<slug>/callback`) as a redirect URI in your identity provider.
- Turn on **Auto-provision new users** if people without an OpenCMS account should be created on their first SSO sign-in.
- Optionally specify a **Directory group claim** (such as `groups`) and **Group-to-team mappings** so directory group memberships automatically grant team roles on sign-in.
