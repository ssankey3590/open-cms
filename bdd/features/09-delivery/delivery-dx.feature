Feature: Delivery API search, field projection, and Sync / Delta API
  Websites and apps can search published content with ?q=, trim response payloads with
  ?only= or ?except=, and keep local caches up to date with GET /v1/delivery/sync.

  Background:
    Given a project "Shop" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Product" with fields:
      | uid     | name    | type      | required |
      | title   | Title   | text      | yes      |
      | summary | Summary | multiline |          |
      | price   | Price   | number    |          |
    And "Olive Owner" has published these "Product" entries to "production":
      """
      [
        { "title": "Ceramic Mug", "summary": "Handcrafted stoneware", "price": 18 },
        { "title": "Floor Lamp", "summary": "Warm brass lighting", "price": 120 }
      ]
      """
    And a delivery token for the "production" environment

  Scenario: Searching published entries with ?q=
    When the website requests "/content-types/product/entries?q=stoneware"
    Then the delivered entries are "Ceramic Mug"

  Scenario: Projecting fields with ?only= and ?except=
    When the website requests "/content-types/product/entries/{entry:Ceramic Mug}?only=title,price"
    Then the response contains:
      """
      { "entry": { "fields": { "title": "Ceramic Mug", "price": 18 } } }
      """
    When the website requests "/content-types/product/entries?only=title&except=price"
    Then the request is refused with status 400 and code "invalid_query"

  Scenario: Syncing initial published entries and incremental changes
    When the website starts a delivery sync
    Then the sync returns 2 items
    And the sync returns a sync token
    When "Olive Owner" unpublishes "Ceramic Mug" from the "production" environment
    And the website continues the delivery sync with the last sync token
    Then the sync returns a deleted_entry tombstone for "Ceramic Mug"
    When the website requests "/sync?syncToken=tampered.token"
    Then the request is refused with status 400 and code "invalid_sync_token"
