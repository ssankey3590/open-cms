Feature: Limits on how fast the API may be called
  So that nobody can overload OpenCMS by sending it requests as fast as they can, the app's
  API answers a limited number of requests a minute: 1000, unless whoever runs OpenCMS sets
  another limit. Requests from someone signed in to the app count for that person, wherever
  they come from. Everything else (scripts and Claude using a personal access token,
  signing in, requests from no one signed in) counts for the address it comes from. Past the
  limit, requests are refused with "Too many requests" and how many seconds to wait, until
  that minute is up.

  Background:
    Given a user "Ada Lovelace"
    And the API allows 3 requests a minute

  Scenario: Someone who sends too many requests in a minute is asked to wait
    Given "Ada Lovelace" has made 3 requests
    When "Ada Lovelace" sends GET "/api/teams"
    Then the request is refused with status 429 and code "rate_limited"
    And the error message contains "Too many requests. Try again in"
    And the response says to try again within a minute

  Scenario: Requests are answered again once the minute is up
    Given "Ada Lovelace" made 3 requests over a minute ago
    When "Ada Lovelace" sends GET "/api/teams"
    Then the request succeeds

  Scenario: Everyone has their own allowance
    Given a user "Charles Babbage"
    And "Ada Lovelace" has made 3 requests
    When "Charles Babbage" sends GET "/api/teams"
    Then the request succeeds

  Scenario: A script using an access token is counted by the address it comes from
    Given "Ada Lovelace" has a personal access token named "Script"
    And the token "Script" has been used for 3 requests from the address "198.51.100.7"
    When the token "Script" is used to send GET "/api/teams" from the address "198.51.100.7"
    Then the request is refused with status 429 and code "rate_limited"
    When the token "Script" is used to send GET "/api/teams" from the address "198.51.100.8"
    Then the request succeeds
    When "Ada Lovelace" sends GET "/api/teams"
    Then the request succeeds

  Scenario: Signing in counts for the address too
    Given someone who isn't signed in has made 3 requests from the address "192.0.2.9"
    When "Ada Lovelace" signs in with the right password from the address "192.0.2.9"
    Then the request is refused with status 429 and code "rate_limited"
    When "Ada Lovelace" signs in with the right password from the address "192.0.2.10"
    Then the request succeeds
