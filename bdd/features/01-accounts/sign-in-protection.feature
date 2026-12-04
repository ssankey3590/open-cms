Feature: Protection against password guessing
  After too many wrong passwords, OpenCMS pauses sign-in for a while, so nobody can guess a
  password by trying many. It counts wrong passwords over the last 15 minutes: 5 for one
  account from one address, 20 for one account from anywhere, and 50 from one address for
  any accounts. While sign-in is paused even the right password is refused, and the refused
  attempts don't count, so they don't make the pause longer. Unknown email addresses are
  paused the same way, so the answer never shows whether an account exists. Org admins see
  which accounts are paused and can let someone sign in again straight away.

  Background:
    Given a user "Ada Lovelace"

  Scenario: Five wrong passwords pause sign-in, even with the right one
    Given "Ada Lovelace" has got the password wrong 5 times
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then the request is refused with status 429 and code "too_many_attempts"
    And the error message contains "Too many sign-in attempts. Try again in 15 minutes."
    And the response says to wait about 15 minutes before trying again

  Scenario: Four wrong passwords still let the right one in
    Given "Ada Lovelace" has got the password wrong 4 times
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then the request succeeds

  Scenario: The pause is for that address; the same person elsewhere can still sign in
    Given "Ada Lovelace" has got the password wrong 5 times from the address "198.51.100.1"
    When "Ada Lovelace" signs in with the right password from the address "198.51.100.2"
    Then the request succeeds

  Scenario: Twenty wrong passwords from different addresses pause the account everywhere
    Given someone has got the password of "Ada Lovelace" wrong 20 times from different addresses
    When "Ada Lovelace" signs in with the right password from the address "192.0.2.200"
    Then the request is refused with status 429 and code "too_many_attempts"

  Scenario: Fifty wrong passwords from one address pause it for every account
    Given someone has got passwords wrong 50 times for different accounts from the address "192.0.2.7"
    When "Ada Lovelace" signs in with the right password from the address "192.0.2.7"
    Then the request is refused with status 429 and code "too_many_attempts"
    When "Ada Lovelace" signs in with the right password from the address "192.0.2.8"
    Then the request succeeds

  Scenario: An email address with no account is paused the same way
    Given someone has got the password for "nobody@example.com" wrong 5 times
    When someone signs in with email "Nobody@Example.com" and the right password
    Then the request is refused with status 429 and code "too_many_attempts"

  Scenario: Sign-in works again once the wrong passwords are 15 minutes old
    Given "Ada Lovelace" has got the password wrong 5 times
    And 15 minutes have passed since those sign-ins
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then the request succeeds

  Scenario: Trying again while paused doesn't make the pause longer
    Given "Ada Lovelace" has got the password wrong 5 times
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and password "still-wrong"
    Then the request is refused with status 429
    Given 15 minutes have passed since those sign-ins
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then the request succeeds

  Scenario: Signing in starts the count again
    Given "Ada Lovelace" has got the password wrong 4 times
    And "Ada Lovelace" has signed in with the right password
    And "Ada Lovelace" has got the password wrong 4 times
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then the request succeeds

  Scenario: A deactivated account's refused sign-ins don't count
    Given a deactivated user "Charles Babbage"
    And "Charles Babbage" has tried to sign in 6 times with the right password
    When an org admin reactivates "Charles Babbage"
    And "Charles Babbage" signs in with email "charles.babbage@example.com" and the right password
    Then the request succeeds

  Scenario: Org admins see who can't sign in, and let them in again
    Given an org admin "Ada Admin"
    And "Ada Lovelace" has got the password wrong 5 times
    When "Ada Admin" lists the organization's users
    Then the response shows the sign-in of "Ada Lovelace" is paused for about 15 minutes
    And the response shows the sign-in of "Ada Admin" isn't paused
    When "Ada Admin" unlocks the sign-in of "Ada Lovelace"
    Then the request succeeds
    And the response contains:
      """
      { "name": "Ada Lovelace", "signInLockedUntil": null }
      """
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then the request succeeds

  Scenario: Unlocking someone's sign-in is recorded in the audit log
    Given an org admin "Ada Admin"
    And "Ada Lovelace" has got the password wrong 5 times
    When "Ada Admin" unlocks the sign-in of "Ada Lovelace"
    Then the audit log has "Ada Admin" unlocking the sign-in of "Ada Lovelace"

  Scenario: Only org admins unlock sign-ins
    Given a user "Mo Member"
    And "Ada Lovelace" has got the password wrong 5 times
    When "Mo Member" unlocks the sign-in of "Ada Lovelace"
    Then the request is refused with status 403
