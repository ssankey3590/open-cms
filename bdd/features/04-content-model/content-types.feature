Feature: Content types
  A content type is a kind of entry, such as "Press release" or "Meeting notes", with its own
  fields. Its uid is its fixed identifier in the Delivery API and templates. Every save makes a
  new version, and changes that could hide data or invalidate existing entries are confirmed
  first, so nobody breaks the content by accident.

  Background:
    Given a project "Website" with members:
      | name             | role       |
      | Olive Owner      | owner      |
      | Adam Admin       | admin      |
      | Ethan Editor     | editor     |
      | Sam Subscriber   | subscriber |

  Scenario: A new content type starts with a required title field
    When "Olive Owner" creates a content type titled "Blog Post"
    Then the request succeeds with status 201
    And the response contains:
      """
      {
        "uid": "blog_post", "title": "Blog Post", "titleField": "title", "version": 1,
        "schema": [{ "uid": "title", "displayName": "Title", "type": "text", "required": true }]
      }
      """
    And the history of the content type "Blog Post" lists:
      | version | reason  | by          |
      | 1       | created | Olive Owner |

  Scenario Outline: The uid comes from the title unless one is given
    When "Olive Owner" creates a content type titled "<title>"
    Then the request succeeds with status 201
    And the response's "uid" is "<uid>"

    Examples:
      | title             | uid               |
      | Press release     | press_release     |
      | FAQ & Answers!    | faq_answers       |
      | 2026 Report       | f_2026_report     |

  Scenario: A uid of your own must be lowercase letters, numbers and underscores
    When "Olive Owner" creates a content type titled "Blog Post" with uid "Blog-Post"
    Then the request is refused with status 400
    When "Olive Owner" creates a content type titled "Blog Post" with uid "post"
    Then the request succeeds with status 201
    And the response's "uid" is "post"

  Scenario: Two content types can't share a uid in a project
    Given "Olive Owner" creates a content type titled "Page"
    When "Adam Admin" creates a content type titled "Page"
    Then the request is refused with status 409
    And the error message contains "A content type with uid \"page\" already exists"

  Scenario: The same uid can be used in another project
    Given "Olive Owner" creates a content type titled "Page"
    And a project "Intranet" with members:
      | name        | role  |
      | Olive Owner | owner |
    When "Olive Owner" creates a content type titled "Page"
    Then the request succeeds with status 201

  Scenario: The title field must be a required single line text field
    When "Olive Owner" creates a content type titled "Counter" with:
      """
      { "titleField": "count", "schema": [{ "uid": "count", "displayName": "Count", "type": "number" }] }
      """
    Then the schema is refused with the issues:
      | path   | message                                                |
      | 0.type | The title field must be single line text with one value |
    When "Olive Owner" creates a content type titled "Counter" with:
      """
      { "titleField": "name", "schema": [{ "uid": "name", "displayName": "Name", "type": "text" }] }
      """
    Then the schema is refused with the issues:
      | path       | message                       |
      | 0.required | The title field must be required |

  Scenario: Safe changes save straight away and make a new version
    Given the project has a content type "Page" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    When "Adam Admin" saves the content type "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Body", "type": "multiline" }
      ]
      """
    Then the request succeeds
    And the content type "Page" is at version 2
    And the content type "Page" has the fields "title, body"
    And the history of the content type "Page" lists:
      | version | reason  | by          |
      | 2       | updated | Adam Admin  |
      | 1       | created | Olive Owner |

  Scenario: Changes that affect existing entries are confirmed first
    Given the project has a content type "Page" with fields:
      | uid      | name     | type      | required |
      | title    | Title    | text      | yes      |
      | body     | Body     | multiline |          |
      | rating   | Rating   | number    |          |
      | subtitle | Subtitle | text      |          |
    When "Olive Owner" saves the content type "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Headline", "type": "text", "required": true },
        { "uid": "rating", "displayName": "Rating", "type": "number", "options": { "max": 5 } },
        { "uid": "subtitle", "displayName": "Subtitle", "type": "text", "required": true },
        { "uid": "summary", "displayName": "Summary", "type": "text", "required": true }
      ]
      """
    Then the save asks to confirm these changes:
      | field    | change                                                    |
      | Body     | Removed (uid "body"). Existing values will be hidden.     |
      | Rating   | Maximum lowered to 5                                      |
      | Subtitle | Now required. Existing entries may be missing a value.    |
      | Summary  | Added as required. Existing entries will need a value.    |
    And the content type "Page" is at version 1
    When "Olive Owner" confirms the changes
    Then the request succeeds
    And the content type "Page" is at version 2
    And the content type "Page" has the fields "title, rating, subtitle, summary"

  Scenario: Values of a removed field stay in the entries, hidden
    Given the project has a content type "Page" with fields:
      | uid   | name  | type      | required |
      | title | Title | text      | yes      |
      | body  | Body  | multiline |          |
    And "Olive Owner" has created a "Page" entry with:
      """
      { "title": "Home", "body": "Welcome" }
      """
    When "Olive Owner" saves the content type "Page" with:
      """
      { "schema": [{ "uid": "title", "displayName": "Title", "type": "text", "required": true }], "acknowledgeBreakingChanges": true }
      """
    And "Olive Owner" saves the entry "Home" with:
      """
      { "title": "Home page" }
      """
    Then the request succeeds
    And the entry "Home page" holds exactly:
      """
      { "title": "Home page", "body": "Welcome" }
      """

  Scenario: A save based on an older version is refused
    Given the project has a content type "Page" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Adam Admin" saves the content type "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "intro", "displayName": "Intro", "type": "text" }
      ]
      """
    When "Olive Owner" saves the content type "Page" as of version 1 with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "footer", "displayName": "Footer", "type": "text" }
      ]
      """
    Then the request is refused with status 409 and code "stale_version"
    And the error message contains "changed by someone else"
    And the content type "Page" has the fields "title, intro"

  Scenario: Deleting a content type with no entries
    Given the project has a content type "Page" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    When "Olive Owner" deletes the content type "Page"
    Then the request succeeds with status 204
    And the content type "Page" no longer exists

  Scenario: A content type with entries can't be deleted
    Given the project has a content type "Page" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created a "Page" entry titled "Home"
    When "Olive Owner" deletes the content type "Page"
    Then the request is refused with status 409 and code "has_entries"
    And the error message contains "This content type has 1 entry. Delete them first."

  Scenario: Owners and admins manage content types; everyone in the project reads them
    Given the project has a content type "Page" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    When "Ethan Editor" creates a content type titled "Article"
    Then the request is refused with status 403
    When "Ethan Editor" saves the content type "Page" with schema:
      """
      [{ "uid": "title", "displayName": "Name", "type": "text", "required": true }]
      """
    Then the request is refused with status 403
    When "Ethan Editor" deletes the content type "Page"
    Then the request is refused with status 403
    When "Sam Subscriber" lists the content types
    Then the request succeeds
    And the response contains:
      """
      [{ "uid": "page", "title": "Page", "fieldCount": 1, "entryCount": 0, "version": 1 }]
      """
    When "Adam Admin" creates a content type titled "Article"
    Then the request succeeds with status 201

  Scenario: Team admins who aren't in the project can view and manage its content types
    Given "Tina Teamadmin" is a team admin of "Website team"
    When "Tina Teamadmin" lists the content types
    Then the request succeeds
    When "Tina Teamadmin" creates a content type titled "Guide"
    Then the request succeeds with status 201
