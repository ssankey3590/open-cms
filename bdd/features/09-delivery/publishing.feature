Feature: Publishing to environments
  Publishing copies an entry's saved version into one or more environments. The Delivery
  API reads only those copies, so websites never see drafts: later edits stay unpublished
  until the entry is published again. Publishing doesn't need approval, but the entry must
  be complete.

  Background:
    Given a project "Shop" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Pia Publisher    | publisher   |
      | Andy Author      | author      |
      | Cora Contributor | contributor |
    And the project has a content type "Product" with fields:
      | uid   | name  | type   | required |
      | title | Title | text   | yes      |
      | price | Price | number | yes      |
    And a delivery token for the "production" environment

  Scenario: Publishing copies the saved entry into each environment chosen
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    When "Andy Author" publishes the entry "Mug" to "staging, production"
    Then the request succeeds
    And the entry "Mug" is live in "production, staging"
    When the website requests "/content-types/product/entries/{entry:Mug}"
    Then the response contains:
      """
      { "entry": { "id": "{entry:Mug}", "contentType": "product", "title": "Mug", "version": 1, "locale": "en-us", "fields": { "title": "Mug", "price": 5 } } }
      """

  Scenario: Later edits stay off the website until the entry is published again
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    And the entry "Mug" has been published to "production"
    When "Andy Author" saves the entry "Mug" with:
      """
      { "title": "Mug", "price": 6 }
      """
    And the website requests "/content-types/product/entries/{entry:Mug}"
    Then the response contains:
      """
      { "entry": { "version": 1, "fields": { "price": 5 } } }
      """
    When "Andy Author" publishes the entry "Mug" to "production"
    And the website requests "/content-types/product/entries/{entry:Mug}"
    Then the response contains:
      """
      { "entry": { "version": 2, "fields": { "price": 6 } } }
      """

  Scenario: Entries that were never published aren't delivered
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    And the entry "Mug" has been published to "production"
    And "Andy Author" has created a "Product" entry with:
      """
      { "title": "Lamp", "price": 40 }
      """
    When the website requests "/content-types/product/entries"
    Then the delivered entries are "Mug"
    When the website requests "/content-types/product/entries/{entry:Lamp}"
    Then the request is refused with status 404

  Scenario: Only complete entries can be published
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Half done" }
      """
    When "Andy Author" publishes the entry "Half done" to "production"
    Then the request is refused with status 400 and code "invalid_entry"
    And the response contains:
      """
      { "details": { "errors": { "price": "Required" } } }
      """
    And the entry "Half done" isn't live anywhere

  Scenario: Publishing a version that has since changed is refused
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    And "Olive Owner" saves the entry "Mug" with:
      """
      { "title": "Mug", "price": 7 }
      """
    When "Andy Author" publishes version 1 of the entry "Mug" to "production"
    Then the request is refused with status 409 and code "stale_version"
    And the entry "Mug" isn't live anywhere

  Scenario: Publishing to an environment that doesn't exist is refused
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    When "Andy Author" publishes the entry "Mug" to "production, moon"
    Then the request is refused with status 400
    And the error message contains "No such environment: moon"
    And the entry "Mug" isn't live anywhere

  Scenario: Unpublishing takes the entry off one environment only
    Given "Andy Author" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    And the entry "Mug" has been published to "staging, production"
    When "Andy Author" unpublishes "Mug" from the "production" environment
    Then the request succeeds
    And the entry "Mug" is live in "staging"
    When the website requests "/content-types/product/entries/{entry:Mug}"
    Then the request is refused with status 404

  Scenario: Deleting an entry takes it off every environment
    Given "Olive Owner" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    And the entry "Mug" has been published to "staging, production"
    When "Olive Owner" sends DELETE "/api/projects/{project}/entries/{entry:Mug}"
    Then the request succeeds with status 204
    When the website requests "/content-types/product/entries"
    Then no entries are delivered

  Scenario: Translations are published with the entry
    Given the project delivers content in the locales:
      | code  | name    |
      | en-us | English |
      | fr-fr | French  |
    And the project has a content type "Poster" with fields:
      | uid     | name    | type   | required | localized |
      | title   | Title   | text   | yes      | yes       |
      | caption | Caption | text   |          | yes       |
      | size    | Size    | number |          |           |
    And "Olive Owner" has created a "Poster" entry with:
      """
      { "title": "Sunrise", "caption": "Morning light", "size": 3 }
      """
    And "Olive Owner" has translated the entry "Sunrise" into "fr-fr" with:
      """
      { "title": "Lever du soleil" }
      """
    And the entry "Sunrise" has been published to "production"
    And "Olive Owner" has translated the entry "Sunrise" into "fr-fr" with:
      """
      { "title": "Lever du soleil", "caption": "Lumière du matin" }
      """
    When the website requests "/content-types/poster/entries/{entry:Sunrise}?locale=fr-fr"
    Then the response contains:
      """
      { "entry": { "locale": "fr-fr", "fields": { "title": "Lever du soleil", "caption": "Morning light", "size": 3 } } }
      """
    When "Olive Owner" publishes the entry "Sunrise" to "production"
    And the website requests "/content-types/poster/entries/{entry:Sunrise}?locale=fr-fr"
    Then the response contains:
      """
      { "entry": { "fields": { "title": "Lever du soleil", "caption": "Lumière du matin" } } }
      """

  Scenario Outline: Who may publish
    Given "<creator>" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    When "<publisher>" publishes the entry "Mug" to "production"
    Then the request <outcome>

    Examples:
      | creator          | publisher        | outcome                     |
      | Andy Author      | Andy Author      | succeeds                    |
      | Cora Contributor | Pia Publisher    | succeeds                    |
      | Cora Contributor | Cora Contributor | is refused with status 403  |
      | Cora Contributor | Andy Author      | is refused with status 403  |

  Scenario: Authors unpublish only their own entries; publishers anyone's
    Given "Cora Contributor" has created a "Product" entry with:
      """
      { "title": "Mug", "price": 5 }
      """
    And the entry "Mug" has been published to "production"
    When "Andy Author" unpublishes "Mug" from the "production" environment
    Then the request is refused with status 403
    When "Pia Publisher" unpublishes "Mug" from the "production" environment
    Then the request succeeds
    And the entry "Mug" isn't live anywhere

  Scenario: Publishing and unpublishing individual languages
    Given the project delivers content in the locales:
      | code  | name            | fallback |
      | en-us | English         |          |
      | fr-fr | French          |          |
      | fr-ca | Canadian French | fr-fr    |
    And the project has a content type "Poster" with fields:
      | uid   | name  | type | required | localized |
      | title | Title | text | yes      | yes       |
    And "Olive Owner" has created a "Poster" entry with:
      """
      { "title": "Sunrise" }
      """
    And "Olive Owner" has translated the entry "Sunrise" into "fr-fr" with:
      """
      { "title": "Lever du soleil" }
      """
    When "Olive Owner" sends POST "/api/projects/{project}/entries/{entry:Sunrise}/publish" with:
      """
      { "environments": ["production"], "version": 2, "locales": ["fr-fr"] }
      """
    Then the request succeeds
    And the response contains:
      """
      { "publishedLocales": { "production": ["fr-fr"] } }
      """
    When the website requests "/content-types/poster/entries/{entry:Sunrise}"
    Then the request is refused with status 404
    When the website requests "/content-types/poster/entries/{entry:Sunrise}?locale=fr-ca"
    Then the response contains:
      """
      { "entry": { "locale": "fr-fr", "fields": { "title": "Lever du soleil" } } }
      """
    When the website requests "/content-types/poster/entries/{entry:Sunrise}?locale=fr-ca&strictLocale=true"
    Then the request is refused with status 404
    When "Olive Owner" sends POST "/api/projects/{project}/entries/{entry:Sunrise}/publish" with:
      """
      { "environments": ["production"], "version": 2, "locales": ["en-us"] }
      """
    Then the request succeeds
    When "Olive Owner" sends POST "/api/projects/{project}/entries/{entry:Sunrise}/unpublish" with:
      """
      { "environments": ["production"], "locales": ["fr-fr"] }
      """
    Then the request succeeds
    And the response contains:
      """
      { "publishedLocales": { "production": ["en-us"] } }
      """
    When the website requests "/content-types/poster/entries/{entry:Sunrise}"
    Then the response contains:
      """
      { "entry": { "locale": "en-us", "fields": { "title": "Sunrise" } } }
      """
