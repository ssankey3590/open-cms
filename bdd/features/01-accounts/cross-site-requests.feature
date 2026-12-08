Feature: Protection against requests from other websites
  A page on another website can make your browser send requests to OpenCMS, and the browser
  sends your sign-in cookie along with them. So that such a page can't change anything in
  your name, every request signed in with the cookie that changes something must also carry
  your sign-in's security token. OpenCMS's own pages read it from a second cookie, which pages
  of other websites can't read. Requests without it are refused and change nothing. Reading
  needs no token, and neither do scripts and Claude: they use a personal access token, which
  browsers never send on their own.

  Background:
    Given a user "Ada Lovelace"

  Scenario: Signing in gives OpenCMS's pages the security token
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then a session cookie that scripts can't read is set
    And a security token cookie that OpenCMS's pages can read is set

  Scenario: Changes made in OpenCMS go through
    When "Ada Lovelace" creates a personal access token named "Laptop"
    Then the request succeeds

  Scenario: A change sent from another website is refused and changes nothing
    Given "Ada Lovelace" has a personal access token named "Laptop"
    When a page on another website makes the browser of "Ada Lovelace" send POST "/api/account/tokens" with:
      """
      { "name": "Stolen" }
      """
    Then the request is refused with status 403 and code "csrf_failed"
    And the error message contains "Reload the page"
    When "Ada Lovelace" lists their personal access tokens
    Then the personal access tokens listed are:
      | name   |
      | Laptop |

  Scenario: Another website can't sign you out
    When a page on another website makes the browser of "Ada Lovelace" send POST "/api/auth/logout"
    Then the request is refused with status 403 and code "csrf_failed"
    And "Ada Lovelace" is still signed in on the browser

  Scenario: Reading needs no security token
    When a page on another website makes the browser of "Ada Lovelace" send GET "/api/account/tokens"
    Then the request succeeds

  Scenario: Scripts and Claude with a personal access token need no security token
    Given "Ada Lovelace" has a personal access token named "Script"
    When the token "Script" is used to send PATCH "/api/account/preferences" with:
      """
      { "colorScheme": "dark" }
      """
    Then the request succeeds

  Scenario: A sign-in from before security tokens gets one when OpenCMS loads
    Given "Ada Lovelace" signed in on the laptop before security tokens
    When "Ada Lovelace" opens OpenCMS on the laptop
    Then a security token cookie that OpenCMS's pages can read is set
    When "Ada Lovelace" signs out of all other sessions on the laptop
    Then the request succeeds
