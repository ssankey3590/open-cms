Feature: Content modeling essentials
  Content types can be singletons (one entry only, such as Site Settings or Homepage),
  fields can define default values applied when new entries are created, slug fields can
  auto-generate from a sibling text field, and date fields can include time as ISO-8601
  UTC date-time strings.

  Background:
    Given a project "Site" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Eddie Editor | editor |

  Scenario: A singleton content type allows at most one live entry
    When "Olive Owner" creates a content type titled "Site Settings" with:
      """
      {
        "singleton": true,
        "schema": [
          { "uid": "title", "displayName": "Site Name", "type": "text", "required": true },
          { "uid": "tagline", "displayName": "Tagline", "type": "text", "defaultValue": "Welcome" }
        ]
      }
      """
    Then the request succeeds with status 201
    When "Eddie Editor" saves a new "Site Settings" entry with:
      """
      { "title": "Acme" }
      """
    Then the request succeeds with status 201
    And the entry "Acme" has the values:
      """
      { "title": "Acme", "tagline": "Welcome" }
      """
    When "Eddie Editor" saves a new "Site Settings" entry with:
      """
      { "title": "Second" }
      """
    Then the request is refused with status 409 and code "singleton_exists"

  Scenario: A content type with multiple live entries cannot become a singleton
    Given the project has a content type "Page" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "First" }
      """
    And "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Second" }
      """
    When "Olive Owner" saves the content type "Page" with:
      """
      { "singleton": true }
      """
    Then the request is refused with status 409 and code "singleton_has_multiple_entries"

  Scenario: Auto-generated slugs fill from their source field on create
    When "Olive Owner" creates a content type titled "Post" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "slug", "displayName": "Slug", "type": "text", "options": { "format": "slug", "slugSource": "title" } }
      ]
      """
    Then the request succeeds with status 201
    When "Eddie Editor" saves a new "Post" entry with:
      """
      { "title": "Hello, Café World!" }
      """
    Then the request succeeds with status 201
    And the entry "Hello, Café World!" has the values:
      """
      { "title": "Hello, Café World!", "slug": "hello-cafe-world" }
      """

  Scenario: Date fields with includeTime validate and normalize ISO-8601 date-times
    When "Olive Owner" creates a content type titled "Event" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "starts_at", "displayName": "Starts at", "type": "date", "options": { "includeTime": true } }
      ]
      """
    Then the request succeeds with status 201
    When "Eddie Editor" saves a new "Event" entry with:
      """
      { "title": "Kickoff", "starts_at": "2026-07-01T12:00:00+02:00" }
      """
    Then the request succeeds with status 201
    And the entry "Kickoff" has the values:
      """
      { "title": "Kickoff", "starts_at": "2026-07-01T10:00:00Z" }
      """
    When "Eddie Editor" saves a new "Event" entry with:
      """
      { "title": "Bad", "starts_at": "2026-07-01" }
      """
    Then the request is refused with status 400 and code "invalid_entry"
