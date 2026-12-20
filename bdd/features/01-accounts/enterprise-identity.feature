Feature: Enterprise identity (TOTP MFA and OIDC SSO)
  Users can protect their accounts with a 6-digit authenticator code (TOTP MFA) and single-use
  recovery codes, and org admins can reset MFA for locked-out users or configure OpenID Connect
  identity providers (Entra ID, Okta, Google, generic OIDC) with optional JIT provisioning and
  directory-group team synchronization.

  Scenario: Enrolling TOTP MFA requires a verification code at sign-in and supports recovery codes
    Given an org admin "Ada Admin"
    And a user "Eli Editor"
    And "Eli Editor" is signed in
    When "Eli Editor" sets up and confirms two-factor authentication
    Then "Eli Editor" receives 8 recovery codes
    When "Eli Editor" signs in with email "eli.editor@example.com" and the right password
    Then the request succeeds with status 200
    And the response contains:
      """
      { "mfaRequired": true }
      """
    When "Eli Editor" completes two-factor verification with a valid authenticator code
    Then the request succeeds with status 200
    And a session cookie that scripts can't read is set
    When "Eli Editor" signs in with email "eli.editor@example.com" and the right password
    And "Eli Editor" completes two-factor verification with recovery code 1
    Then the request succeeds with status 200
    And the response contains:
      """
      { "usedRecoveryCode": true }
      """
    When "Eli Editor" signs in with email "eli.editor@example.com" and the right password
    And "Eli Editor" completes two-factor verification with recovery code 1
    Then the request is refused with status 401
    When "Ada Admin" resets two-factor authentication for "Eli Editor"
    Then the request succeeds with status 200
    And the response contains:
      """
      { "mfaEnabled": false }
      """

  Scenario: Org admins configure an OIDC provider with JIT provisioning and group-to-team sync
    Given an org admin "Ada Admin"
    And a team "Harbor" with members:
      | name      | role  |
      | Ada Admin | owner |
    When "Ada Admin" configures an OIDC provider "Contoso Entra" with slug "contoso" for team "Harbor" group "harbor-admins" as "team_admin"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "slug": "contoso", "hasClientSecret": true, "enabled": true }
      """
    And the public SSO provider list includes "contoso"
    When "sam.sso@example.com" signs in through OIDC provider "contoso" in directory group "harbor-admins"
    Then the OIDC callback redirects to "/" with a session cookie
    And "sam.sso@example.com" is a "team_admin" of team "Harbor"
