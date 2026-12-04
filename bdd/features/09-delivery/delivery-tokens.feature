Feature: Delivery tokens
  A delivery token lets a website or app read one environment of one project through the
  Delivery API. Each site gets its own token, so one can be revoked without affecting the
  others. The token is shown once; afterwards only its first characters are listed.

  Background:
    Given a project "Shop" with members:
      | name          | role      |
      | Olive Owner   | owner     |
      | Pia Publisher | publisher |
    And the project has a content type "Product" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created a "Product" entry titled "Mug"
    And the entry "Mug" has been published to "production"
    And "Olive Owner" has created a "Product" entry titled "Lamp"
    And the entry "Lamp" has been published to "staging"

  Scenario: A new token is shown once, then only by its first characters
    When "Olive Owner" creates a delivery token "Shop website" for the "production" environment
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Shop website", "environment": "production", "createdBy": { "name": "Olive Owner" } }
      """
    And the new token starts with "gdt_" and is shown only this once

  Scenario: A new token works straight away
    When "Olive Owner" creates a delivery token "Shop website" for the "production" environment
    And the website requests "/content-types/product/entries"
    Then the delivered entries are "Mug"

  Scenario: The token list shows when a token was last used
    Given a delivery token for the "production" environment
    When the website requests "/content-types"
    And "Olive Owner" lists the delivery tokens
    Then the delivery token is listed as last used just now

  Scenario: A token is for an environment that exists
    When "Olive Owner" creates a delivery token "Moon base" for the "moon" environment
    Then the request is refused with status 400
    And the error message contains "No such environment: moon"

  Scenario: A token can expire, but not in the past
    When "Olive Owner" creates a delivery token "Old site" for the "production" environment expiring "2020-01-01"
    Then the request is refused with status 400
    And the error message contains "The expiry date must be in the future"
    When "Olive Owner" creates a delivery token "Campaign site" for the "production" environment expiring in 30 days
    Then the request succeeds with status 201
    When the website requests "/content-types/product/entries"
    Then the delivered entries are "Mug"

  Scenario: An expired token is refused
    Given a delivery token for the "production" environment
    And the delivery token has expired
    When the website requests "/content-types/product/entries"
    Then the request is refused with status 401
    And the error message contains "This delivery token has expired"

  Scenario: Revoking a token stops it working at once
    Given a delivery token for the "production" environment
    When the website requests "/content-types/product/entries"
    Then the request succeeds
    When "Olive Owner" revokes the delivery token
    Then the request succeeds with status 204
    When the website requests "/content-types/product/entries"
    Then the request is refused with status 401
    And the error message contains "Unknown or revoked delivery token"

  Scenario Outline: Requests without a valid delivery token are refused
    When the website requests "/content-types" with the authorization "<authorization>"
    Then the request is refused with status 401
    And the response has the header "WWW-Authenticate" containing "Bearer"

    Examples:
      | authorization                     |
      | Bearer gdt_not-a-real-token       |
      | Bearer gpat_a-personal-token      |
      | Basic b2xpdmU6cGFzc3dvcmQ=        |

  Scenario: A request with no token at all is refused
    When an anonymous visitor sends GET "/v1/delivery/content-types"
    Then the request is refused with status 401
    And the error message contains "Send a delivery token"

  Scenario: A token reads only its own environment
    Given a delivery token "Staging site" for the "staging" environment
    And a delivery token "Live site" for the "production" environment
    When the website using "Staging site" requests "/content-types/product/entries"
    Then the delivered entries are "Lamp"
    When the website using "Live site" requests "/content-types/product/entries"
    Then the delivered entries are "Mug"
    When the website using "Live site" requests "/content-types/product/entries/{entry:Lamp}"
    Then the request is refused with status 404

  Scenario: A token reads only its own project
    Given a delivery token for the "production" environment
    And a project "Other shop" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Product" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created a "Product" entry titled "Secret prototype"
    And the entry "Secret prototype" has been published to "production"
    When the website requests "/content-types/product/entries/{entry:Secret prototype}"
    Then the request is refused with status 404
    When the website requests "/content-types/product/entries"
    Then the delivered entries are "Mug"

  Scenario: Only people who manage tokens see and create them
    When "Pia Publisher" lists the delivery tokens
    Then the request is refused with status 403
    When "Pia Publisher" creates a delivery token "Mine" for the "production" environment
    Then the request is refused with status 403
